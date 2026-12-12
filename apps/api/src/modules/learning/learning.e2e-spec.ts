import { randomUUID } from 'node:crypto';

import { Test } from '@nestjs/testing';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';

import { PrismaService } from '../../prisma/prisma.service.js';
import { createTestPrisma } from '../growth-core/testing/test-db.js';
import { CourseAssessmentService } from '../course/course-assessment.service.js';
import { LearningService } from './learning.service.js';

/** The final assessment is not under test here: its own e2e covers it. This stand-in keeps the roadmap tests about the roadmap. */
const assessmentStub = {
    provide: CourseAssessmentService,
    useValue: {
        ensureForLearner: async () => 'NOT_COMPLETE',
        viewsFor: async (_workspaceId: string, _userId: string, ids: string[]) =>
            new Map(ids.map((id) => [id, { state: 'LOCKED', assessmentId: null, score: null }])),
    },
};
import type { LearnerActor } from './learning.actor.js';

/**
 * The learning roadmap against a REAL PostgreSQL database.
 *
 * The point of this suite is the persistence: every write is read back with a SECOND Prisma
 * client, so a row that only exists in the service's memory cannot pass.
 *
 * The catalog rows (course, topic, lesson, assignment) are E04's tables and E05 never writes
 * them through a service, so this test builds them itself, in its own temporary workspace, and
 * removes them again. The seed does not create any catalog rows.
 *
 * Needs the local database. Run: pnpm --filter api test:e2e
 */

describe('learning roadmap (database)', () => {
    const tag = randomUUID().slice(0, 6);
    const WS = `ws-e05-${tag}`;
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
            providers: [LearningService, assessmentStub, { provide: PrismaService, useValue: prisma }],
        }).compile();
        service = moduleRef.get(LearningService);

        await prisma.workspace.create({ data: { id: WS, name: 'E05 Test', slug: WS } });

        await prisma.pm.create({
            data: {
                pmId: PM,
                workspaceId: WS,
                email: `${PM.toLowerCase()}@e05.invalid`,
                name: 'E05 PM',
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
            data: { ...user, userId: LEARNER, email: `${LEARNER.toLowerCase()}@e05.invalid`, name: 'E05 Learner' },
        });
        await prisma.user.create({
            data: { ...user, userId: OTHER_LEARNER, email: `${OTHER_LEARNER.toLowerCase()}@e05.invalid`, name: 'E05 Other' },
        });

        const course = await prisma.course.create({
            data: {
                workspaceId: WS,
                title: `E05 Course ${tag}`,
                slug: `e05-course-${tag}`,
                description: 'A course for the E05 test.',
                targetSkills: [],
                isApproved: true,
                approvedById: PM,
                createdById: PM,
            },
        });
        courseId = course.id;

        const topic = await prisma.courseModule.create({
            data: {
                workspaceId: WS,
                courseId,
                title: 'E05 Topic',
                description: 'The first topic.',
                order: 1,
            },
        });
        moduleId = topic.id;

        const first = await prisma.lessonContent.create({
            data: {
                workspaceId: WS,
                moduleId,
                title: 'E05 Lesson One',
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
                title: 'E05 Lesson Two',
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
                title: `E05 Race Course ${tag}`,
                slug: `e05-race-course-${tag}`,
                description: 'A course for the concurrent-write tests.',
                targetSkills: [],
                isApproved: true,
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

    it('stores the topic state in the database', async () => {
        const result = await service.setTopicState(actor(), moduleId, 'SELF_DONE');

        expect(result.state).toBe('SELF_DONE');

        // Read back with the second client: the row is really in the database.
        const row = await reader.learnerTopicState.findUnique({
            where: { userId_moduleId: { userId: LEARNER, moduleId } },
        });

        expect(row).not.toBeNull();
        expect(row?.state).toBe('SELF_DONE');
        expect(row?.workspaceId).toBe(WS);
        expect(row?.userId).toBe(LEARNER);
    });

    it('stores the completion event of the topic in the database', async () => {
        const events = await reader.completionEvent.findMany({
            where: { workspaceId: WS, userId: LEARNER, type: 'TOPIC_SELF_DONE' },
        });

        expect(events).toHaveLength(1);
        expect(events[0].moduleId).toBe(moduleId);
        expect(events[0].lessonId).toBeNull();
    });

    it('keeps one row per learner and topic when the state changes again', async () => {
        await service.setTopicState(actor(), moduleId, 'SKIPPED');

        const rows = await reader.learnerTopicState.findMany({
            where: { workspaceId: WS, userId: LEARNER },
        });

        expect(rows).toHaveLength(1);
        expect(rows[0].state).toBe('SKIPPED');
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

        expect(course.progress).toMatchObject({
            contentPct: 100,
            masteryPct: 0,
            done: 2,
            total: 2,
            mastered: 0,
        });
        expect(course.topics[0].completed).toBe(true);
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

    it('refuses to change a topic that is already mastered', async () => {
        // The PM verifies the mastery: E05 only reads it, it never writes it.
        await reader.learnerTopicState.update({
            where: { userId_moduleId: { userId: LEARNER, moduleId } },
            data: { state: 'MASTERED' },
        });

        await expect(service.setTopicState(actor(), moduleId, 'SELF_DONE')).rejects.toThrow(
            /mastered/i,
        );

        const row = await reader.learnerTopicState.findUnique({
            where: { userId_moduleId: { userId: LEARNER, moduleId } },
        });
        expect(row?.state).toBe('MASTERED');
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
                    title: `E05 Race Topic ${raceCounter}`,
                    description: 'A topic of the concurrent-write tests.',
                    // The lowest order of the course so far, so the first module (always open) is this one.
                    order: -raceCounter,
                },
            });

            const lesson = await prisma.lessonContent.create({
                data: {
                    workspaceId: WS,
                    moduleId: topic.id,
                    title: `E05 Race Lesson ${raceCounter}`,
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

        /**
         * The topic completion events of one topic, read back with the second client.
         *
         * The order is a **total** order: `occurredAt` alone is a millisecond timestamp, and two
         * transitions that are serialised by the advisory lock can land in the same millisecond.
         * `id` breaks that tie, so the history this returns has one definite order and the test
         * can compare it with the stored state without guessing.
         */
        const topicEvents = async (moduleId: string) =>
            reader.completionEvent.findMany({
                where: {
                    workspaceId: WS,
                    userId: LEARNER,
                    moduleId,
                    type: { in: ['TOPIC_SELF_DONE', 'TOPIC_SKIPPED'] },
                },
                orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
            });

        /** The topic state that an event type means. */
        const stateOfEvent = (type: string): 'SELF_DONE' | 'SKIPPED' =>
            type === 'TOPIC_SKIPPED' ? 'SKIPPED' : 'SELF_DONE';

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

        it('writes one state row and one event when the same state is set twice at once', async () => {
            const { moduleId } = await freshRace();

            await Promise.all([
                service.setTopicState(actor(), moduleId, 'SELF_DONE'),
                service.setTopicState(actor(), moduleId, 'SELF_DONE'),
            ]);

            const rows = await reader.learnerTopicState.findMany({
                where: { workspaceId: WS, userId: LEARNER, moduleId },
            });
            expect(rows).toHaveLength(1);
            expect(rows[0].state).toBe('SELF_DONE');

            // The second request changed nothing, so it recorded no second event.
            const events = await topicEvents(moduleId);
            expect(events).toHaveLength(1);
            expect(events[0].type).toBe('TOPIC_SELF_DONE');
        });

        it('records both transitions when two different states arrive at once', async () => {
            const { moduleId } = await freshRace();

            // Two different states are two real transitions. The advisory lock serialises the two
            // requests, but **which** one goes first is not known here and must not be assumed:
            // `Promise.all` fires them together and the lock hands the topic to whichever
            // transaction asks first. The test therefore reads the order back from the database
            // instead of predicting it.
            await Promise.all([
                service.setTopicState(actor(), moduleId, 'SELF_DONE'),
                service.setTopicState(actor(), moduleId, 'SKIPPED'),
            ]);

            const row = await reader.learnerTopicState.findUnique({
                where: { userId_moduleId: { userId: LEARNER, moduleId } },
            });

            const events = await topicEvents(moduleId);
            const types = events.map((event) => event.type);

            // Both transitions are represented. The comparison is on a **copy**, so the history
            // keeps its real order for the assertions below.
            expect([...types].sort()).toEqual(['TOPIC_SELF_DONE', 'TOPIC_SKIPPED']);

            // The history has exactly two entries and they are the two different states, so the
            // last one is the transition that won the race.
            expect(events).toHaveLength(2);
            expect(types[0]).not.toBe(types[1]);

            // The stored state is the one the **last** event in the real history means. This is
            // the order the database reports, not an assumed one.
            const lastType = types[types.length - 1];
            expect(row?.state).toBe(stateOfEvent(lastType));

            // And the other way round: the first event means the state that was replaced, so the
            // two events together tell the whole story of the two transitions.
            expect(stateOfEvent(types[0])).not.toBe(row?.state);
            expect(stateOfEvent(types[0])).toBe(types[0] === 'TOPIC_SELF_DONE' ? 'SELF_DONE' : 'SKIPPED');
        });

        it('never overwrites a topic the PM masters while the learner writes', async () => {
            const { moduleId } = await freshRace();

            // The topic is mastered by the PM while the learner is putting it in a state. The
            // write carries the rule in the database, so the mastery wins.
            await reader.learnerTopicState.upsert({
                where: { userId_moduleId: { userId: LEARNER, moduleId } },
                create: {
                    workspaceId: WS,
                    userId: LEARNER,
                    moduleId,
                    state: 'MASTERED',
                },
                update: { state: 'MASTERED' },
            });

            await expect(service.setTopicState(actor(), moduleId, 'SELF_DONE')).rejects.toThrow(
                /mastered/i,
            );

            const row = await reader.learnerTopicState.findUnique({
                where: { userId_moduleId: { userId: LEARNER, moduleId } },
            });
            expect(row?.state).toBe('MASTERED');
        });

        it('writes the state and its event together, or writes neither', async () => {
            const { moduleId } = await freshRace();

            // The event cannot be written on its own: when it fails, the state rolls back too.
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
                    { provide: PrismaService, useValue: brokenPrisma },
                ],
            }).compile();

            const broken = failing.get(LearningService);

            await expect(
                broken.setTopicState(actor(), moduleId, 'SELF_DONE'),
            ).rejects.toThrow(/the event cannot be written/);

            // The state was not left behind without its event.
            const row = await reader.learnerTopicState.findUnique({
                where: { userId_moduleId: { userId: LEARNER, moduleId } },
            });
            expect(row).toBeNull();
        });
    });
});
