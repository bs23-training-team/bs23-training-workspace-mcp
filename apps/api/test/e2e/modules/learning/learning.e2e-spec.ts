import { randomUUID } from 'node:crypto';

import { Test } from '@nestjs/testing';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';

import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { createTestPrisma } from '../../../support/modules/growth-core/testing/test-db.js';
import { CourseAssessmentService } from '../../../../src/modules/course/course-assessment.service.js';
import { RewardService } from '../../../../src/modules/growth-core/index.js';
import { LearningService } from '../../../../src/modules/learning/learning.service.js';

/** The final assessment is not under test here: its own e2e covers it. This stand-in keeps the roadmap tests about the roadmap. */
const assessmentStub = {
    provide: CourseAssessmentService,
    useValue: {
        ensureForLearner: async () => 'NOT_COMPLETE',
        viewsFor: async (_workspaceId: string, _userId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, { state: 'LOCKED', assessmentId: null, score: null }])),
    },
};
import type { LearnerActor } from '../../../../src/modules/learning/learning.actor.js';

/**
 * The module XP is growth-core's job and has its own database test (test/course-xp.e2e-spec.ts). This stand-in only records
 * what the roadmap asked for, so these tests can say that a module is reported once.
 */
const moduleXpCalls: { moduleId: string; moduleTitle?: string; mastered: boolean }[] = [];
const rewardStub = {
    provide: RewardService,
    useValue: {
        recordVerifiedModule: async (input: { moduleId: string; moduleTitle?: string; mastered: boolean }) => {
            moduleXpCalls.push(input);
            return { created: true, eventId: 'stub' };
        },
    },
};

/**
 * The learning roadmap against a REAL PostgreSQL database.
 *
 * The point of this suite is the persistence: every write is read back with a SECOND Prisma
 * client, so a row that only exists in the service's memory cannot pass.
 *
 * The catalog rows (course, topic, lesson, assignment) are the course module's tables and learning never writes
 * them through a service, so this test builds them itself, in its own temporary workspace, and
 * removes them again. The seed does not create any catalog rows.
 *
 * Needs the local database. Run: pnpm --filter api test:e2e
 */

describe('learning roadmap (database)', () => {
    const tag = randomUUID().slice(0, 6);
    const WS = `ws-learning-${tag}`;
    const PM = `E05PM${tag}`;
    const LEARNER = `E05U1${tag}`;
    const OTHER_LEARNER = `E05U2${tag}`;

    let prisma: PrismaService;
    /** A second client, so a read-back never comes from the same object that wrote. */
    let reader: PrismaService;
    let service: LearningService;

    const actor = (userId = LEARNER, workspaceId = WS): LearnerActor => ({
        role: 'USER',
        userId,
        workspaceId,
    });

    let courseId = '';
    let moduleId = '';
    let lessonId = '';
    let secondLessonId = '';
    /** A course of its own, for the concurrent-write tests. */
    let raceCourseId = '';

    beforeAll(async () => {
        prisma = createTestPrisma();
        reader = createTestPrisma();

        const moduleRef = await Test.createTestingModule({
            providers: [LearningService, assessmentStub, rewardStub, { provide: PrismaService, useValue: prisma }],
        }).compile();
        service = moduleRef.get(LearningService);

        await prisma.workspace.create({ data: { id: WS, name: 'Learning Test', slug: WS } });

        await prisma.pm.create({
            data: {
                pmId: PM,
                workspaceId: WS,
                email: `${PM.toLowerCase()}@learning.invalid`,
                name: 'Learning PM',
                mustChangePassword: false,
                emailVerified: true,
            },
        });

        const user = {
            workspaceId: WS,
            resource: 'TRAINEE' as const,
            pmId: PM,
            position: 'BACKEND' as const,
            attendanceMode: 'PHYSICAL' as const,
            onboardDate: new Date('2026-01-01T00:00:00Z'),
            mustChangePassword: false,
            emailVerified: true,
        };

        await prisma.user.create({
            data: { ...user, userId: LEARNER, email: `${LEARNER.toLowerCase()}@learning.invalid`, name: 'Learning Learner' },
        });
        await prisma.user.create({
            data: { ...user, userId: OTHER_LEARNER, email: `${OTHER_LEARNER.toLowerCase()}@learning.invalid`, name: 'Learning Other' },
        });

        const course = await prisma.course.create({
            data: {
                workspaceId: WS,
                title: `Learning Course ${tag}`,
                slug: `learning-course-${tag}`,
                description: 'A course for the Learning test.',
                targetSkills: [],
                approvedById: PM,
                createdById: PM,
            },
        });
        courseId = course.id;

        const topic = await prisma.courseModule.create({
            data: {
                workspaceId: WS,
                courseId,
                title: 'Learning Topic',
                description: 'The first topic.',
                order: 1,
            },
        });
        moduleId = topic.id;

        const first = await prisma.lessonContent.create({
            data: {
                workspaceId: WS,
                moduleId,
                title: 'Learning Lesson One',
                order: 1,
                filePath: 'lessons/one.md',
                references: [],
            },
        });
        lessonId = first.id;

        const second = await prisma.lessonContent.create({
            data: {
                workspaceId: WS,
                moduleId,
                title: 'Learning Lesson Two',
                order: 2,
                filePath: 'lessons/two.md',
                references: [],
            },
        });
        secondLessonId = second.id;

        // A course of its own, so the concurrent-write tests do not disturb the rows the other
        // tests read.
        const raceCourse = await prisma.course.create({
            data: {
                workspaceId: WS,
                title: `Learning Race Course ${tag}`,
                slug: `learning-race-course-${tag}`,
                description: 'A course for the concurrent-write tests.',
                targetSkills: [],
                approvedById: PM,
                createdById: PM,
            },
        });
        raceCourseId = raceCourse.id;

        await prisma.courseAssignment.create({
            data: {
                workspaceId: WS,
                courseId: raceCourseId,
                userId: LEARNER,
                assignedById: PM,
                source: 'DIRECT',
            },
        });

        await prisma.courseAssignment.create({
            data: {
                workspaceId: WS,
                courseId,
                userId: LEARNER,
                assignedById: PM,
                source: 'DIRECT',
            },
        });
    });

    afterAll(async () => {
        // Only what this test created. The order follows the RESTRICT foreign keys.
        await prisma.completionEvent.deleteMany({ where: { workspaceId: WS } });
        await prisma.lessonProgress.deleteMany({ where: { workspaceId: WS } });
        await prisma.learnerTopicState.deleteMany({ where: { workspaceId: WS } });
        await prisma.courseAssignment.deleteMany({ where: { workspaceId: WS } });
        await prisma.modulePrerequisite.deleteMany({ where: { workspaceId: WS } });
        await prisma.lessonContent.deleteMany({ where: { workspaceId: WS } });
        await prisma.courseModule.deleteMany({ where: { workspaceId: WS } });
        await prisma.course.deleteMany({ where: { workspaceId: WS } });
        await prisma.user.deleteMany({ where: { workspaceId: WS } });
        await prisma.pm.deleteMany({ where: { workspaceId: WS } });
        await prisma.workspace.deleteMany({ where: { id: WS } });

        await prisma.$disconnect();
        await reader.$disconnect();
    });

    // ------------------------------------------------------------------

    /**
     * The course of the roadmap by its id.
     *
     * The learner is assigned more than one course in this suite (the concurrent-write tests
     * have a course of their own), so the tests look their course up instead of taking the
     * first one.
     */
    const courseOf = (roadmap: Awaited<ReturnType<LearningService['getRoadmap']>>, id: string) => {
        const course = roadmap.courses.find((entry) => entry.id === id);

        if (!course) {
            throw new Error(`The roadmap has no course ${id}.`);
        }

        return course;
    };

    it('shows the assigned course with its topic and lessons', async () => {
        const roadmap = await service.getRoadmap(actor());

        const course = courseOf(roadmap, courseId);
        expect(course.topics).toHaveLength(1);
        expect(course.topics[0].lessons).toHaveLength(2);
        expect(course.topics[0].state).toBe('NOT_STARTED');
        expect(course.progress).toMatchObject({
            contentPct: 0,
            masteryPct: 0,
            done: 0,
            total: 2,
            mastered: 0,
            topics: 1,
        });
    });

    it('shows nothing to a learner who is not assigned', async () => {
        const roadmap = await service.getRoadmap(actor(OTHER_LEARNER));

        expect(roadmap.courses).toHaveLength(0);
    });

    it('stores the lesson progress in the database', async () => {
        const result = await service.completeLesson(actor(), lessonId);

        expect(result.completed).toBe(true);

        const row = await reader.lessonProgress.findUnique({
            where: { userId_lessonId: { userId: LEARNER, lessonId } },
        });

        expect(row).not.toBeNull();
        expect(row?.workspaceId).toBe(WS);
        expect(row?.completedAt).toBeInstanceOf(Date);
    });

    it('stores the completion event of the lesson in the database', async () => {
        const events = await reader.completionEvent.findMany({
            where: { workspaceId: WS, userId: LEARNER, type: 'LESSON_COMPLETED' },
        });

        expect(events).toHaveLength(1);
        expect(events[0].lessonId).toBe(lessonId);
        expect(events[0].moduleId).toBe(moduleId);
    });

    it('does not leave a second progress row or a second event when the lesson is done again', async () => {
        const result = await service.completeLesson(actor(), lessonId);

        expect(result.completed).toBe(false);

        const rows = await reader.lessonProgress.findMany({
            where: { workspaceId: WS, userId: LEARNER, lessonId },
        });
        const events = await reader.completionEvent.findMany({
            where: { workspaceId: WS, userId: LEARNER, type: 'LESSON_COMPLETED' },
        });

        expect(rows).toHaveLength(1);
        expect(events).toHaveLength(1);
    });

    it('shows the progress of the roadmap after the writes', async () => {
        await service.completeLesson(actor(), secondLessonId);

        const roadmap = await service.getRoadmap(actor());
        const course = courseOf(roadmap, courseId);

        // The second lesson was the last one of the topic, so the topic is now mastered.
        expect(course.progress).toMatchObject({
            contentPct: 100,
            masteryPct: 100,
            done: 2,
            total: 2,
            mastered: 1,
        });
        expect(course.topics[0].completed).toBe(true);
        expect(course.topics[0].state).toBe('MASTERED');
        // The overall number is the mean over the courses of the learner, and the course of the
        // concurrent-write tests has no progress of its own.
        expect(roadmap.overall.contentPct).toBe(50);
    });

    it('refuses a course the learner is not assigned to', async () => {
        await expect(service.getCourse(actor(OTHER_LEARNER), courseId)).rejects.toThrow(
            /not assigned/i,
        );
    });

    it('refuses a lesson of another workspace', async () => {
        await expect(
            service.completeLesson(actor(LEARNER, 'ws-somewhere-else'), lessonId),
        ).rejects.toThrow(/not found/i);
    });

    it('masters the topic with the last lesson: one state, one TOPIC_MASTERED event, one report of the module XP', async () => {
        const state = await reader.learnerTopicState.findUnique({
            where: { userId_moduleId: { userId: LEARNER, moduleId } },
        });
        expect(state?.state).toBe('MASTERED');

        const events = await reader.completionEvent.findMany({
            where: { workspaceId: WS, userId: LEARNER, type: 'TOPIC_MASTERED' },
        });
        expect(events).toHaveLength(1);
        expect(events[0].moduleId).toBe(moduleId);
        expect(events[0].lessonId).toBeNull();

        // Reported once, after the first lesson did not and the last one did.
        expect(moduleXpCalls.filter((call) => call.moduleId === moduleId)).toEqual([
            { workspaceId: WS, userId: LEARNER, moduleId, moduleTitle: 'Learning Topic', mastered: true, occurredAt: expect.any(Date) },
        ]);

        const topic = await service.getTopic(actor(), courseId, moduleId);
        expect(topic.state).toBe('MASTERED');
    });

    it('does nothing more when the lessons of a mastered topic are completed again', async () => {
        await service.completeLesson(actor(), lessonId);
        await service.completeLesson(actor(), secondLessonId);

        expect(await reader.completionEvent.count({ where: { workspaceId: WS, userId: LEARNER, type: 'TOPIC_MASTERED' } })).toBe(1);
        expect(moduleXpCalls.filter((call) => call.moduleId === moduleId)).toHaveLength(1);
    });

    it('shows the mastery in the progress once a topic is mastered', async () => {
        const roadmap = await service.getRoadmap(actor());
        const course = courseOf(roadmap, courseId);

        expect(course.progress).toMatchObject({
            contentPct: 100,
            masteryPct: 100,
            mastered: 1,
            topics: 1,
        });
    });

    // ------------------------------------------------------------------
    // Concurrent writes
    //
    // Two requests of the same learner at the same moment. The per-user advisory lock
    // serialises them, so the second one reads what the first one wrote. Without it both would
    // read "not done yet" and both would write a completion event.
    // ------------------------------------------------------------------

    describe('concurrent writes', () => {
        let raceCounter = 0;

        /**
         * A topic and a lesson of their own, so every test in this block starts from a clean
         * slate and does not disturb the rows the other tests read.
         */
        const freshRace = async () => {
            raceCounter += 1;

            const topic = await prisma.courseModule.create({
                data: {
                    workspaceId: WS,
                    courseId: raceCourseId,
                    title: `Learning Race Topic ${raceCounter}`,
                    description: 'A topic of the concurrent-write tests.',
                    // The lowest order of the course so far, so the first module (always open) is this one.
                    order: -raceCounter,
                },
            });

            const lesson = await prisma.lessonContent.create({
                data: {
                    workspaceId: WS,
                    moduleId: topic.id,
                    title: `Learning Race Lesson ${raceCounter}`,
                    order: 1,
                    filePath: `lessons/race-${raceCounter}.md`,
                    references: [],
                },
            });

            return { moduleId: topic.id, lessonId: lesson.id };
        };

        /** The completion events of one lesson, read back with the second client. */
        const lessonEvents = async (lessonId: string) =>
            reader.completionEvent.findMany({
                where: { workspaceId: WS, userId: LEARNER, type: 'LESSON_COMPLETED', lessonId },
                orderBy: { occurredAt: 'asc' },
            });

        it('writes one progress row and one event when a lesson is completed twice at once', async () => {
            const { lessonId } = await freshRace();

            const results = await Promise.all([
                service.completeLesson(actor(), lessonId),
                service.completeLesson(actor(), lessonId),
            ]);

            // Exactly one call reports "I completed it"; the other found it already done.
            expect(results.filter((result) => result.completed)).toHaveLength(1);

            const rows = await reader.lessonProgress.findMany({
                where: { workspaceId: WS, userId: LEARNER, lessonId },
            });
            expect(rows).toHaveLength(1);

            const events = await lessonEvents(lessonId);
            expect(events).toHaveLength(1);

            // The lesson is the only one of its topic: the topic is mastered once and the module XP is asked for once.
            const topicId = (await reader.lessonContent.findUniqueOrThrow({ where: { id: lessonId } })).moduleId;
            expect(await reader.completionEvent.count({ where: { workspaceId: WS, userId: LEARNER, type: 'TOPIC_MASTERED', moduleId: topicId } })).toBe(1);
            expect(await reader.learnerTopicState.count({ where: { userId: LEARNER, moduleId: topicId, state: 'MASTERED' } })).toBe(1);
            expect(moduleXpCalls.filter((call) => call.moduleId === topicId)).toHaveLength(1);
        });

        it('keeps the first completion time when a lesson is completed twice at once', async () => {
            const { lessonId } = await freshRace();

            await service.completeLesson(actor(), lessonId);
            const first = await reader.lessonProgress.findUnique({
                where: { userId_lessonId: { userId: LEARNER, lessonId } },
            });

            await Promise.all([
                service.completeLesson(actor(), lessonId),
                service.completeLesson(actor(), lessonId),
            ]);

            const row = await reader.lessonProgress.findUnique({
                where: { userId_lessonId: { userId: LEARNER, lessonId } },
            });

            expect(row?.completedAt).toEqual(first?.completedAt);
            expect(await lessonEvents(lessonId)).toHaveLength(1);
        });

        it('does not erase a video time that another request has just written', async () => {
            const { lessonId } = await freshRace();

            // One request watches the video, the other does not. They arrive together.
            await Promise.all([
                service.completeLesson(actor(), lessonId, true),
                service.completeLesson(actor(), lessonId, false),
            ]);

            const row = await reader.lessonProgress.findUnique({
                where: { userId_lessonId: { userId: LEARNER, lessonId } },
            });

            // The video time is only ever set, never cleared.
            expect(row?.videoCompletedAt).toBeInstanceOf(Date);
            expect(await lessonEvents(lessonId)).toHaveLength(1);
        });

        it('writes the progress and its event together, or writes neither', async () => {
            const { lessonId } = await freshRace();

            // The event cannot be written on its own: when it fails, the progress rolls back too.
            // The proxy replaces the event write on the transaction handle as well, because that
            // is where the service writes it.
            const brokenTx = (tx: unknown) =>
                new Proxy(tx as object, {
                    get(target, property, receiver) {
                        if (property === 'completionEvent') {
                            return {
                                create: () => Promise.reject(new Error('the event cannot be written')),
                            };
                        }

                        return Reflect.get(target, property, receiver);
                    },
                });

            const brokenPrisma = new Proxy(prisma, {
                get(target, property, receiver) {
                    if (property === '$transaction') {
                        return (work: (tx: unknown) => Promise<unknown>) =>
                            (target as unknown as {
                                $transaction: (w: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
                            }).$transaction((tx) => work(brokenTx(tx)));
                    }

                    return Reflect.get(target, property, receiver);
                },
            });

            const failing = await Test.createTestingModule({
                providers: [
                    LearningService,
                    assessmentStub,
                    rewardStub,
                    { provide: PrismaService, useValue: brokenPrisma },
                ],
            }).compile();

            const broken = failing.get(LearningService);

            await expect(broken.completeLesson(actor(), lessonId)).rejects.toThrow(
                /the event cannot be written/,
            );

            // The progress was not left behind without its event.
            const row = await reader.lessonProgress.findUnique({
                where: { userId_lessonId: { userId: LEARNER, lessonId } },
            });
            expect(row).toBeNull();
        });
    });
});
