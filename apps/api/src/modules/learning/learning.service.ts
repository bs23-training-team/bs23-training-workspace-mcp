import {
    ForbiddenException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';

import type {
    CompletionEventType,
    CourseProgress,
    LearnerRoadmap,
    LearnerSettableTopicState,
    LessonCompletionResult,
    RoadmapCourse,
    RoadmapLesson,
    RoadmapTopic,
    TopicState,
    TopicStateResult,
} from '@bs23/contracts';

import { PrismaService } from '../../prisma/prisma.service.js';
import { CourseAssessmentService } from '../course/course-assessment.service.js';
import { assertModuleUnlocked, unlockedModuleIds } from '../course/module-unlock.js';
import { lockUser, type Tx } from '../growth-core/index.js';
import type { LearnerActor } from './learning.actor.js';

/**
 * The learning roadmap of one learner: the courses they are assigned, the topics of each course
 * with their state, and the lessons of each topic with their progress.
 *
 * E05 owns `LearnerTopicState`, `LessonProgress` and `CompletionEvent`. It reads the E04 catalog
 * tables (`Course`, `CourseModule`, `LessonContent`, `CourseAssignment`, `ModulePrerequisite`)
 * but never writes them: the assignment of a course is E04's job, not ours.
 */
@Injectable()
export class LearningService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly assessments: CourseAssessmentService,
    ) {}

    // ------------------------------------------------------------------
    // Reading
    // ------------------------------------------------------------------

    /** Every course the learner is assigned, with its topics, lessons and progress. */
    async getRoadmap(actor: LearnerActor): Promise<LearnerRoadmap> {
        const assignments = await this.prisma.courseAssignment.findMany({
            where: { userId: actor.userId, workspaceId: actor.workspaceId },
            orderBy: { assignedAt: 'asc' },
        });

        // Every course and every topic of the learner is read at once (a fixed number of queries,
        // however many courses are assigned), then split by course.
        const courseRows = await this.prisma.course.findMany({
            where: {
                id: { in: assignments.map((assignment) => assignment.courseId) },
                workspaceId: actor.workspaceId,
            },
        });
        const courseById = new Map(courseRows.map((course) => [course.id, course]));

        const modules = courseRows.length
            ? await this.prisma.courseModule.findMany({
                  where: { courseId: { in: courseRows.map((course) => course.id) }, workspaceId: actor.workspaceId },
                  orderBy: { order: 'asc' },
              })
            : [];
        const allTopics = await this.buildTopics(actor, modules);
        const topicsByCourse = new Map<string, RoadmapTopic[]>();
        modules.forEach((module, index) => {
            const list = topicsByCourse.get(module.courseId) ?? [];
            list.push(allTopics[index]!);
            topicsByCourse.set(module.courseId, list);
        });

        const finalAssessments = await this.assessments.viewsFor(
            actor.workspaceId,
            actor.userId,
            courseRows.map((course) => course.id),
        );

        const courses: RoadmapCourse[] = [];

        for (const assignment of assignments) {
            const course = courseById.get(assignment.courseId);

            // An assignment whose course is gone (or is in another workspace) is not shown.
            if (!course) {
                continue;
            }

            const topics = topicsByCourse.get(course.id) ?? [];

            courses.push({
                id: course.id,
                title: course.title,
                slug: course.slug,
                track: course.track,
                description: course.description,
                assignedAt: assignment.assignedAt.toISOString(),
                dueDate: assignment.dueDate ? this.toDay(assignment.dueDate) : null,
                topics,
                progress: this.progressOf(topics),
                finalAssessment: finalAssessments.get(course.id)!,
            });
        }

        return {
            courses,
            overall: {
                contentPct: this.average(courses.map((course) => course.progress.contentPct)),
                masteryPct: this.average(courses.map((course) => course.progress.masteryPct)),
            },
        };
    }

    /**
     * The content progress (0-100) of many assigned courses, for the PM dashboard, in ONE query that
     * counts in the database (not one roadmap per learner, and not every progress row sent to Node).
     * The key is `<userId>:<courseId>`.
     *
     * Same rule as `getRoadmap`: the lessons of the course's topics in the workspace, and the share of them
     * that the learner has completed, rounded. A course that is not in the workspace has no entry.
     */
    async getContentProgress(
        workspaceId: string,
        assignments: { userId: string; courseId: string }[],
    ): Promise<Map<string, number>> {
        const progress = new Map<string, number>();

        if (assignments.length === 0) {
            return progress;
        }

        const userIds = [...new Set(assignments.map((assignment) => assignment.userId))];

        const rows = await this.prisma.$queryRaw<
            { userId: string; courseId: string; total: bigint; done: bigint }[]
        >`
            WITH lessons AS (
                SELECT m."courseId", l."id"
                FROM "CourseModule" m
                JOIN "LessonContent" l ON l."moduleId" = m."id" AND l."workspaceId" = ${workspaceId}
                WHERE m."workspaceId" = ${workspaceId}
            ),
            totals AS (
                SELECT "courseId", COUNT(*) AS n FROM lessons GROUP BY "courseId"
            ),
            done AS (
                SELECT lp."userId", ls."courseId", COUNT(*) AS n
                FROM "LessonProgress" lp
                JOIN lessons ls ON ls."id" = lp."lessonId"
                WHERE lp."workspaceId" = ${workspaceId} AND lp."userId" = ANY(${userIds})
                GROUP BY lp."userId", ls."courseId"
            )
            SELECT a."userId", a."courseId",
                   COALESCE(t.n, 0) AS total,
                   COALESCE(d.n, 0) AS done
            FROM "CourseAssignment" a
            JOIN "Course" c ON c."id" = a."courseId" AND c."workspaceId" = ${workspaceId}
            LEFT JOIN totals t ON t."courseId" = a."courseId"
            LEFT JOIN done d ON d."userId" = a."userId" AND d."courseId" = a."courseId"
            WHERE a."workspaceId" = ${workspaceId} AND a."userId" = ANY(${userIds})
        `;

        for (const row of rows) {
            const total = Number(row.total);
            progress.set(
                `${row.userId}:${row.courseId}`,
                total > 0 ? Math.round((Number(row.done) / total) * 100) : 0,
            );
        }

        return progress;
    }

    /** One assigned course of the learner, with its topics, lessons and progress. */
    async getCourse(actor: LearnerActor, courseId: string): Promise<RoadmapCourse> {
        await this.requireAssignedCourse(actor, courseId);

        const course = await this.prisma.course.findFirst({
            where: { id: courseId, workspaceId: actor.workspaceId },
        });

        if (!course) {
            throw new NotFoundException('Course not found.');
        }

        const assignment = await this.prisma.courseAssignment.findFirst({
            where: { userId: actor.userId, courseId, workspaceId: actor.workspaceId },
        });

        if (!assignment) {
            throw new NotFoundException('Course not found.');
        }

        const topics = await this.getCourseTopics(actor, course.id);
        const finalAssessments = await this.assessments.viewsFor(actor.workspaceId, actor.userId, [course.id]);

        return {
            id: course.id,
            title: course.title,
            slug: course.slug,
            track: course.track,
            description: course.description,
            assignedAt: assignment.assignedAt.toISOString(),
            dueDate: assignment.dueDate ? this.toDay(assignment.dueDate) : null,
            topics,
            progress: this.progressOf(topics),
            finalAssessment: finalAssessments.get(course.id)!,
        };
    }

    /** One topic of an assigned course, with its lessons. */
    async getTopic(
        actor: LearnerActor,
        courseId: string,
        moduleId: string,
    ): Promise<RoadmapTopic> {
        await this.requireAssignedCourse(actor, courseId);

        const topic = await this.findTopic(actor, moduleId, courseId);

        if (!topic) {
            throw new NotFoundException('Topic not found.');
        }

        await assertModuleUnlocked(this.prisma, actor.workspaceId, actor.userId, moduleId);

        const [lessons, prerequisites, state] = await Promise.all([
            this.prisma.lessonContent.findMany({
                where: { moduleId, workspaceId: actor.workspaceId },
                orderBy: { order: 'asc' },
            }),
            this.prisma.modulePrerequisite.findMany({
                where: { moduleId, workspaceId: actor.workspaceId },
                select: { prerequisiteId: true },
            }),
            this.prisma.learnerTopicState.findUnique({
                where: { userId_moduleId: { userId: actor.userId, moduleId } },
            }),
        ]);

        const progress = await this.prisma.lessonProgress.findMany({
            where: {
                userId: actor.userId,
                workspaceId: actor.workspaceId,
                lessonId: { in: lessons.map((lesson) => lesson.id) },
            },
        });

        const completedAtByLesson = new Map(
            progress.map((row) => [row.lessonId, row.completedAt.toISOString()]),
        );

        const roadmapLessons: RoadmapLesson[] = lessons.map((lesson) => ({
            id: lesson.id,
            title: lesson.title,
            order: lesson.order,
            videoUrl: lesson.videoUrl,
            filePath: lesson.filePath,
            codeExamples: lesson.codeExamples,
            references: lesson.references,
            completed: completedAtByLesson.has(lesson.id),
            completedAt: completedAtByLesson.get(lesson.id) ?? null,
        }));

        return {
            id: topic.id,
            title: topic.title,
            description: topic.description,
            order: topic.order,
            state: state?.state ?? 'NOT_STARTED',
            lessons: roadmapLessons,
            prerequisiteIds: prerequisites.map((row) => row.prerequisiteId),
            completed: roadmapLessons.length > 0 && roadmapLessons.every((lesson) => lesson.completed),
            locked: false,
        };
    }

    /** One lesson of an assigned course. */
    async getLesson(
        actor: LearnerActor,
        courseId: string,
        lessonId: string,
    ): Promise<RoadmapLesson & { moduleId: string }> {
        await this.requireAssignedCourse(actor, courseId);

        const lesson = await this.prisma.lessonContent.findFirst({
            where: { id: lessonId, workspaceId: actor.workspaceId },
        });

        if (!lesson) {
            throw new NotFoundException('Lesson not found.');
        }

        const module = await this.prisma.courseModule.findFirst({
            where: { id: lesson.moduleId, courseId, workspaceId: actor.workspaceId },
        });

        // The lesson must belong to the course that was asked for.
        if (!module) {
            throw new NotFoundException('Lesson not found.');
        }

        await assertModuleUnlocked(this.prisma, actor.workspaceId, actor.userId, module.id);

        const progress = await this.prisma.lessonProgress.findUnique({
            where: { userId_lessonId: { userId: actor.userId, lessonId } },
        });

        return {
            id: lesson.id,
            moduleId: lesson.moduleId,
            title: lesson.title,
            order: lesson.order,
            videoUrl: lesson.videoUrl,
            filePath: lesson.filePath,
            codeExamples: lesson.codeExamples,
            references: lesson.references,
            completed: progress !== null,
            completedAt: progress ? progress.completedAt.toISOString() : null,
        };
    }

    // ------------------------------------------------------------------
    // Writing
    // ------------------------------------------------------------------

    /**
     * Put one topic of an assigned course in the state the learner chose.
     *
     * Only NOT_STARTED, SELF_DONE and SKIPPED are accepted. MASTERED belongs to the PM who
     * finalises an assessment (FR-ASM-06), so it can neither be set nor undone from here.
     *
     * The state is stored as one row per learner and topic (`@@unique([userId, moduleId])`), so a
     * second change updates the same row.
     *
     * The write runs in a transaction under the per-user advisory lock, so two requests of the
     * same learner are **serialised**: the second one reads what the first one wrote. The
     * completion event is written in that same transaction, so the state and its event always
     * commit together (architecture.md section 3.4: "domain state and its outbox event are
     * committed together").
     *
     * A topic that is already MASTERED is protected by the **database**, not by a check that
     * ran a moment earlier: the write carries `state <> 'MASTERED'` in its `where`, so a PM who
     * masters the topic between our read and our write wins. The row is not overwritten and the
     * learner is refused.
     */
    async setTopicState(
        actor: LearnerActor,
        moduleId: string,
        state: LearnerSettableTopicState,
    ): Promise<TopicStateResult> {
        await this.requireAssignedModule(actor, moduleId);
        // SELF_DONE and SKIPPED never unlock the next module, and no state may be set on a locked one.
        await assertModuleUnlocked(this.prisma, actor.workspaceId, actor.userId, moduleId);

        return this.prisma.$transaction(async (tx) => {
            // Serialises the writes of this learner: the read below sees the previous write.
            await lockUser(tx, actor.userId);

            const existing = await tx.learnerTopicState.findUnique({
                where: { userId_moduleId: { userId: actor.userId, moduleId } },
                select: { id: true, state: true },
            });

            // A topic that the PM has mastered cannot be moved by the learner.
            if (existing?.state === 'MASTERED') {
                throw new ForbiddenException(
                    'This topic is already mastered and cannot be changed.',
                );
            }

            const saved = await this.writeTopicState(tx, actor, moduleId, state, existing);

            // The event belongs to a **change** of state: putting a topic in the state it is
            // already in records nothing, and putting it back to NOT_STARTED is a reset, not a
            // completion. Two different states that arrive together are two real transitions, so
            // each of them records its own event.
            const eventType = this.eventTypeOf(state);

            if (eventType && existing?.state !== state) {
                await this.recordCompletionEvent(tx, actor, {
                    type: eventType,
                    moduleId,
                });
            }

            return {
                moduleId: saved.moduleId,
                state: saved.state,
                updatedAt: saved.updatedAt.toISOString(),
            };
        });
    }

    /**
     * Writes the state of a topic without ever overwriting a MASTERED row.
     *
     * The update carries `state <> 'MASTERED'` in its `where`, so the database itself refuses a
     * write that would downgrade a topic the PM has mastered. The sprint module uses the same
     * shape (`updateMany` with the condition in the `where`) for its "decide once" rule: a plain
     * `update` cannot express "only while it is still in this state".
     *
     * A row that does not exist yet is created. The unique index on `[userId, moduleId]` is the
     * one that decides who creates it, so a second creator gets a unique violation and retries
     * as an update. That insert runs in a **savepoint**: a unique violation aborts the whole
     * transaction in PostgreSQL, so without the savepoint the retry would fail as well. The
     * sprint module does the same for its carry-forward copy.
     */
    private async writeTopicState(
        tx: Tx,
        actor: LearnerActor,
        moduleId: string,
        state: LearnerSettableTopicState,
        existing: { id: string; state: string } | null,
    ): Promise<{ moduleId: string; state: TopicState; updatedAt: Date }> {
        if (!existing) {
            try {
                return await tx.$transaction(
                    async (savepoint) =>
                        savepoint.learnerTopicState.create({
                            data: {
                                workspaceId: actor.workspaceId,
                                userId: actor.userId,
                                moduleId,
                                state,
                            },
                            select: { moduleId: true, state: true, updatedAt: true },
                        }),
                    { isolationLevel: 'ReadCommitted' },
                );
            } catch (error) {
                // Somebody created the row in the meantime: the index refused the second one.
                // Fall through to the conditional update below.
                if (!isUniqueViolation(error)) {
                    throw error;
                }
            }
        }

        const { count } = await tx.learnerTopicState.updateMany({
            where: {
                userId: actor.userId,
                moduleId,
                state: { not: 'MASTERED' },
            },
            data: { state },
        });

        if (count === 0) {
            // The row is MASTERED (the PM mastered it while we were working) or it is gone.
            const current = await tx.learnerTopicState.findUnique({
                where: { userId_moduleId: { userId: actor.userId, moduleId } },
                select: { state: true },
            });

            if (current?.state === 'MASTERED') {
                throw new ForbiddenException(
                    'This topic is already mastered and cannot be changed.',
                );
            }

            throw new NotFoundException('Topic not found.');
        }

        const saved = await tx.learnerTopicState.findUnique({
            where: { userId_moduleId: { userId: actor.userId, moduleId } },
            select: { moduleId: true, state: true, updatedAt: true },
        });

        if (!saved) {
            throw new NotFoundException('Topic not found.');
        }

        return saved;
    }

    /**
     * Mark one lesson of an assigned course as done.
     *
     * The progress is one row per learner and lesson (`@@unique([userId, lessonId])`), so a
     * second call updates that row instead of adding another one. The completion event is written
     * only by the call that completed the lesson: doing the same lesson twice must not leave two
     * events behind (`CompletionEvent` has no unique index, so this rule is ours to keep).
     *
     * The read and the write run in one transaction under the per-user advisory lock, so two
     * requests of the same learner are **serialised**: the second one sees the row the first one
     * wrote and therefore records no second event. Without the lock both would read "not done
     * yet" and both would write an event.
     *
     * The event is written in the same transaction as the progress, so a failure cannot leave a
     * completed lesson without its event (which could never be repaired: every later call would
     * take the "already done" path).
     */
    async completeLesson(
        actor: LearnerActor,
        lessonId: string,
        videoCompleted = false,
    ): Promise<LessonCompletionResult> {
        const lesson = await this.prisma.lessonContent.findFirst({
            where: { id: lessonId, workspaceId: actor.workspaceId },
        });

        if (!lesson) {
            throw new NotFoundException('Lesson not found.');
        }

        // The learner must be assigned the course the lesson belongs to.
        const module = await this.requireAssignedModule(actor, lesson.moduleId);
        await assertModuleUnlocked(this.prisma, actor.workspaceId, actor.userId, lesson.moduleId);

        return this.prisma.$transaction(async (tx) => {
            // Serialises the writes of this learner: the read below sees the previous write.
            await lockUser(tx, actor.userId);

            const existing = await tx.lessonProgress.findUnique({
                where: { userId_lessonId: { userId: actor.userId, lessonId } },
                select: { id: true, completedAt: true, videoCompletedAt: true },
            });

            const completedAt = existing?.completedAt ?? new Date();

            // The video time is only ever **set**, never cleared: a request without the flag must
            // not erase a timestamp that another request has already written.
            const videoCompletedAt = videoCompleted
                ? (existing?.videoCompletedAt ?? completedAt)
                : (existing?.videoCompletedAt ?? null);

            const saved = await this.writeLessonProgress(tx, actor, lessonId, {
                completedAt,
                videoCompletedAt,
                exists: existing !== null,
                videoStored: existing?.videoCompletedAt != null,
            });

            // Only the call that completed the lesson records the event.
            if (!existing) {
                await this.recordCompletionEvent(tx, actor, {
                    type: 'LESSON_COMPLETED',
                    moduleId: lesson.moduleId,
                    lessonId,
                });
                // The last lesson of the course gives the final assessment, in the same transaction as the completion.
                await this.assessments.ensureForLearner(tx, actor.workspaceId, actor.userId, module.courseId);
            }

            return {
                lessonId: saved.lessonId,
                moduleId: lesson.moduleId,
                completed: existing === null,
                completedAt: saved.completedAt.toISOString(),
                videoCompletedAt: saved.videoCompletedAt
                    ? saved.videoCompletedAt.toISOString()
                    : null,
            };
        });
    }

    /**
     * Writes the progress of a lesson, keeping one row per learner and lesson.
     *
     * The row is created when it does not exist yet; the unique index on `[userId, lessonId]`
     * decides who creates it, so a second creator gets a unique violation and retries as an
     * update. The update never touches `completedAt`: the first completion time is the one that
     * counts.
     *
     * The video time is only ever **set**: an update that carries no video time leaves the
     * stored one alone, so a request without the flag cannot erase a timestamp another request
     * has already written.
     *
     * The insert runs in a **savepoint**: a unique violation aborts the whole transaction in
     * PostgreSQL, so without the savepoint the update after it would fail as well. The sprint
     * module does the same for its carry-forward copy.
     */
    private async writeLessonProgress(
        tx: Tx,
        actor: LearnerActor,
        lessonId: string,
        data: { completedAt: Date; videoCompletedAt: Date | null; exists: boolean; videoStored: boolean },
    ): Promise<{
        lessonId: string;
        completedAt: Date;
        videoCompletedAt: Date | null;
    }> {
        // A row the caller has already read is not inserted again: the refused insert would show as an ERROR in the
        // PostgreSQL log on every repeated complete. Only a first completion tries the insert (and keeps the race path).
        if (!data.exists) try {
            return await tx.$transaction(
                async (savepoint) =>
                    savepoint.lessonProgress.create({
                        data: {
                            workspaceId: actor.workspaceId,
                            userId: actor.userId,
                            lessonId,
                            completedAt: data.completedAt,
                            videoCompletedAt: data.videoCompletedAt,
                        },
                        select: { lessonId: true, completedAt: true, videoCompletedAt: true },
                    }),
                { isolationLevel: 'ReadCommitted' },
            );
        } catch (error) {
            // The row is already there: the index refused the second one.
            if (!isUniqueViolation(error)) {
                throw error;
            }
        }

        if (data.videoCompletedAt && !data.videoStored) {
            await tx.lessonProgress.updateMany({
                where: { userId: actor.userId, lessonId },
                data: { videoCompletedAt: data.videoCompletedAt },
            });
        }

        const saved = await tx.lessonProgress.findUnique({
            where: { userId_lessonId: { userId: actor.userId, lessonId } },
            select: { lessonId: true, completedAt: true, videoCompletedAt: true },
        });

        if (!saved) {
            throw new NotFoundException('Lesson not found.');
        }

        return saved;
    }

    // ------------------------------------------------------------------
    // Access checks
    // ------------------------------------------------------------------

    /**
     * The learner must be assigned the course, and the course must be in the learner's
     * workspace. A course of another workspace is not found here, not merely refused.
     */
    private async requireAssignedCourse(
        actor: LearnerActor,
        courseId: string,
    ): Promise<void> {
        const assignment = await this.prisma.courseAssignment.findFirst({
            where: { userId: actor.userId, courseId, workspaceId: actor.workspaceId },
            select: { id: true },
        });

        if (!assignment) {
            throw new ForbiddenException('You are not assigned to this course.');
        }
    }

    /**
     * The module must belong to a course the learner is assigned, and must be in the learner's
     * workspace.
     */
    private async requireAssignedModule(
        actor: LearnerActor,
        moduleId: string,
    ): Promise<{ id: string; courseId: string }> {
        const module = await this.prisma.courseModule.findFirst({
            where: { id: moduleId, workspaceId: actor.workspaceId },
            select: { id: true, courseId: true },
        });

        if (!module) {
            throw new NotFoundException('Topic not found.');
        }

        await this.requireAssignedCourse(actor, module.courseId);

        return module;
    }

    /** A topic of a course, in the learner's workspace. */
    private async findTopic(
        actor: LearnerActor,
        moduleId: string,
        courseId: string,
    ): Promise<{ id: string; title: string; description: string | null; order: number } | null> {
        return this.prisma.courseModule.findFirst({
            where: { id: moduleId, courseId, workspaceId: actor.workspaceId },
            select: { id: true, title: true, description: true, order: true },
        });
    }

    // ------------------------------------------------------------------
    // Reading the topics of a course
    // ------------------------------------------------------------------

    private async getCourseTopics(
        actor: LearnerActor,
        courseId: string,
    ): Promise<RoadmapTopic[]> {
        const modules = await this.prisma.courseModule.findMany({
            where: { courseId, workspaceId: actor.workspaceId },
            orderBy: { order: 'asc' },
        });

        return this.buildTopics(actor, modules);
    }

    /**
     * The topics (with lessons, prerequisites, state and progress) of the given modules, in the order of
     * `modules`. The modules may belong to several courses: the reads are the same few queries either way.
     */
    private async buildTopics(
        actor: LearnerActor,
        modules: { id: string; courseId: string; title: string; description: string | null; order: number }[],
    ): Promise<RoadmapTopic[]> {
        if (modules.length === 0) {
            return [];
        }

        const moduleIds = modules.map((module) => module.id);

        const lessons = await this.prisma.lessonContent.findMany({
            where: { moduleId: { in: moduleIds }, workspaceId: actor.workspaceId },
            orderBy: { order: 'asc' },
        });

        const [prerequisites, states, progresses] = await Promise.all([
            this.prisma.modulePrerequisite.findMany({
                where: { moduleId: { in: moduleIds }, workspaceId: actor.workspaceId },
                select: { moduleId: true, prerequisiteId: true },
            }),
            this.prisma.learnerTopicState.findMany({
                where: { userId: actor.userId, moduleId: { in: moduleIds } },
            }),
            this.prisma.lessonProgress.findMany({
                where: {
                    userId: actor.userId,
                    workspaceId: actor.workspaceId,
                    lessonId: { in: lessons.map((lesson) => lesson.id) },
                },
            }),
        ]);

        const completedAtByLesson = new Map(
            progresses.map((row) => [row.lessonId, row.completedAt.toISOString()]),
        );

        const stateByModule = new Map(states.map((row) => [row.moduleId, row.state]));

        const prerequisiteIdsByModule = new Map<string, string[]>();
        for (const row of prerequisites) {
            const list = prerequisiteIdsByModule.get(row.moduleId) ?? [];
            list.push(row.prerequisiteId);
            prerequisiteIdsByModule.set(row.moduleId, list);
        }

        const lessonsByModule = new Map<string, RoadmapLesson[]>();
        for (const lesson of lessons) {
            const list = lessonsByModule.get(lesson.moduleId) ?? [];
            list.push({
                id: lesson.id,
                title: lesson.title,
                order: lesson.order,
                videoUrl: lesson.videoUrl,
                filePath: lesson.filePath,
                codeExamples: lesson.codeExamples,
                references: lesson.references,
                completed: completedAtByLesson.has(lesson.id),
                completedAt: completedAtByLesson.get(lesson.id) ?? null,
            });
            lessonsByModule.set(lesson.moduleId, list);
        }

        // Which modules the learner may open, course by course.
        const open = new Set<string>();
        const byCourse = new Map<string, typeof modules>();
        for (const module of modules) byCourse.set(module.courseId, [...(byCourse.get(module.courseId) ?? []), module]);
        for (const courseModules of byCourse.values()) {
            const ids = unlockedModuleIds(
                courseModules.map((m) => ({ id: m.id, order: m.order, lessonIds: (lessonsByModule.get(m.id) ?? []).map((l) => l.id) })),
                progresses.map((row) => row.lessonId),
            );
            ids.forEach((id) => open.add(id));
        }

        return modules.map((module) => {
            const topicLessons = lessonsByModule.get(module.id) ?? [];

            return {
                id: module.id,
                title: module.title,
                description: module.description,
                order: module.order,
                state: stateByModule.get(module.id) ?? 'NOT_STARTED',
                lessons: topicLessons,
                prerequisiteIds: prerequisiteIdsByModule.get(module.id) ?? [],
                completed:
                    topicLessons.length > 0 && topicLessons.every((lesson) => lesson.completed),
                locked: !open.has(module.id),
            };
        });
    }

    // ------------------------------------------------------------------
    // Completion events
    // ------------------------------------------------------------------

    /**
     * Writes a completion event.
     *
     * The event is written **inside the caller's transaction**, so the state it belongs to and
     * the event itself commit together or not at all.
     */
    private async recordCompletionEvent(
        tx: Tx,
        actor: LearnerActor,
        event: { type: CompletionEventType; moduleId?: string; lessonId?: string },
    ): Promise<void> {
        await tx.completionEvent.create({
            data: {
                workspaceId: actor.workspaceId,
                userId: actor.userId,
                type: event.type,
                moduleId: event.moduleId ?? null,
                lessonId: event.lessonId ?? null,
            },
        });
    }

    /** The event a topic state records, or null when the state is not a completion. */
    private eventTypeOf(state: TopicState): CompletionEventType | null {
        if (state === 'SELF_DONE') {
            return 'TOPIC_SELF_DONE';
        }

        if (state === 'SKIPPED') {
            return 'TOPIC_SKIPPED';
        }

        return null;
    }

    // ------------------------------------------------------------------
    // Progress numbers
    // ------------------------------------------------------------------

    /**
     * The progress of one course.
     *
     * Content completion and verified mastery are two different numbers (FR-LRN-03): the content
     * is the lessons that are done, the mastery is the topics a PM has verified.
     */
    private progressOf(topics: RoadmapTopic[]): CourseProgress {
        const lessons = topics.flatMap((topic) => topic.lessons);
        const done = lessons.filter((lesson) => lesson.completed).length;
        const total = lessons.length;
        const mastered = topics.filter((topic) => topic.state === 'MASTERED').length;

        return {
            contentPct: total > 0 ? Math.round((done / total) * 100) : 0,
            masteryPct: topics.length > 0 ? Math.round((mastered / topics.length) * 100) : 0,
            done,
            total,
            mastered,
            topics: topics.length,
        };
    }

    /** The mean of a list of percentages, rounded. An empty list is 0. */
    private average(values: number[]): number {
        if (values.length === 0) {
            return 0;
        }

        return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
    }

    /** A date as "YYYY-MM-DD" in UTC, the way the database stores a date. */
    private toDay(date: Date): string {
        return date.toISOString().slice(0, 10);
    }
}

/**
 * True when the database refused a write because of a unique index.
 *
 * Prisma raises `P2002` for a unique-constraint violation. The check is on the error's `code`
 * rather than on its class, the way the sprint module does it, so it works for the error Prisma
 * raises without depending on how that error is built.
 *
 * The learning module uses it for the one-row-per-learner rules (`@@unique([userId, moduleId])`
 * and `@@unique([userId, lessonId])`): the index decides who creates the row, and the other
 * request updates it instead.
 */
const isUniqueViolation = (error: unknown): boolean =>
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === 'P2002';
