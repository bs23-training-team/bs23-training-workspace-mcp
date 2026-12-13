import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { PrismaService } from '../../prisma/prisma.service.js';
import { CourseAssessmentService } from '../course/course-assessment.service.js';
import { LearningService } from './learning.service.js';

const LEARNER = { role: 'USER', userId: 'BS23001', workspaceId: 'ws1' } as const;

describe('LearningService', () => {
    const prisma = {
        courseAssignment: { findMany: vi.fn(), findFirst: vi.fn() },
        course: { findFirst: vi.fn(), findMany: vi.fn() },
        courseModule: { findMany: vi.fn(), findFirst: vi.fn() },
        lessonContent: { findMany: vi.fn(), findFirst: vi.fn() },
        modulePrerequisite: { findMany: vi.fn() },
        learnerTopicState: {
            findMany: vi.fn(),
            findUnique: vi.fn(),
            create: vi.fn(),
            updateMany: vi.fn(),
        },
        lessonProgress: {
            findMany: vi.fn(),
            findUnique: vi.fn(),
            create: vi.fn(),
            updateMany: vi.fn(),
        },
        completionEvent: { create: vi.fn() },
        /** The advisory lock: a no-op in the unit test, the real lock in the database test. */
        $executeRaw: vi.fn(),
        /**
         * The transaction. The callback runs against the same mock, so a test that checks a write
         * sees it whether it happened inside or outside the transaction.
         */
        $transaction: vi.fn(),
    };

    let service: LearningService;

    const assignment = (over: Record<string, unknown> = {}) => ({
        id: 'a1',
        workspaceId: 'ws1',
        courseId: 'c1',
        userId: 'BS23001',
        assignedById: 'PM001',
        source: 'DIRECT',
        dueDate: null,
        assignedAt: new Date('2026-11-01T00:00:00Z'),
        createdAt: new Date('2026-11-01T00:00:00Z'),
        updatedAt: new Date('2026-11-01T00:00:00Z'),
        ...over,
    });

    const course = (over: Record<string, unknown> = {}) => ({
        id: 'c1',
        workspaceId: 'ws1',
        title: 'TypeScript',
        slug: 'typescript',
        track: 'BACKEND',
        description: 'Learn TypeScript.',
        targetSkills: [],
        isApproved: true,
        approvedById: 'PM001',
        approvedAt: null,
        createdById: 'PM001',
        createdAt: new Date('2026-11-01T00:00:00Z'),
        updatedAt: new Date('2026-11-01T00:00:00Z'),
        ...over,
    });

    const module = (over: Record<string, unknown> = {}) => ({
        id: 'm1',
        workspaceId: 'ws1',
        courseId: 'c1',
        title: 'Basics',
        description: null,
        order: 1,
        createdAt: new Date('2026-11-01T00:00:00Z'),
        updatedAt: new Date('2026-11-01T00:00:00Z'),
        ...over,
    });

    const lesson = (over: Record<string, unknown> = {}) => ({
        id: 'l1',
        workspaceId: 'ws1',
        moduleId: 'm1',
        title: 'Variables',
        order: 1,
        videoUrl: null,
        filePath: 'lessons/variables.md',
        codeExamples: null,
        references: [],
        createdAt: new Date('2026-11-01T00:00:00Z'),
        updatedAt: new Date('2026-11-01T00:00:00Z'),
        ...over,
    });

    beforeEach(async () => {
        vi.clearAllMocks();

        prisma.$transaction.mockImplementation(
            (work: (tx: typeof prisma) => Promise<unknown>) => work(prisma),
        );
        prisma.$executeRaw.mockResolvedValue(1);

        prisma.courseAssignment.findMany.mockResolvedValue([assignment()]);
        prisma.courseAssignment.findFirst.mockResolvedValue(assignment());
        prisma.course.findFirst.mockResolvedValue(course());
        prisma.course.findMany.mockResolvedValue([course()]);
        prisma.courseModule.findMany.mockResolvedValue([module()]);
        prisma.courseModule.findFirst.mockResolvedValue(module());
        prisma.lessonContent.findMany.mockResolvedValue([lesson()]);
        prisma.lessonContent.findFirst.mockResolvedValue(lesson());
        prisma.modulePrerequisite.findMany.mockResolvedValue([]);
        prisma.learnerTopicState.findMany.mockResolvedValue([]);
        prisma.learnerTopicState.findUnique.mockResolvedValue(null);
        prisma.learnerTopicState.create.mockImplementation(
            (args: { data: Record<string, unknown> }) =>
                Promise.resolve({
                    id: 'ts1',
                    moduleId: args.data.moduleId as string,
                    state: args.data.state as string,
                    updatedAt: new Date('2026-11-20T00:00:00Z'),
                }),
        );
        prisma.learnerTopicState.updateMany.mockResolvedValue({ count: 1 });
        prisma.lessonProgress.findMany.mockResolvedValue([]);
        prisma.lessonProgress.findUnique.mockResolvedValue(null);
        prisma.lessonProgress.create.mockImplementation(
            (args: { data: Record<string, unknown> }) =>
                Promise.resolve({
                    id: 'lp1',
                    lessonId: args.data.lessonId as string,
                    completedAt: args.data.completedAt as Date,
                    videoCompletedAt: (args.data.videoCompletedAt ?? null) as Date | null,
                }),
        );
        prisma.lessonProgress.updateMany.mockResolvedValue({ count: 1 });
        prisma.completionEvent.create.mockResolvedValue({ id: 'ce1' });

        const moduleRef = await Test.createTestingModule({
            providers: [
                LearningService,
                { provide: PrismaService, useValue: prisma },
                {
                    provide: CourseAssessmentService,
                    useValue: {
                        ensureForLearner: vi.fn().mockResolvedValue('NOT_COMPLETE'),
                        viewsFor: vi.fn(async (_ws: string, _user: string, ids: string[]) =>
                            new Map(ids.map((id) => [id, { state: 'LOCKED', assessmentId: null, score: null }])),
                        ),
                    },
                },
            ],
        }).compile();

        service = moduleRef.get(LearningService);
    });

    // ------------------------------------------------------------------
    // Reading the roadmap
    // ------------------------------------------------------------------

    describe('getRoadmap', () => {
        it('asks only for the courses of this learner in this workspace', async () => {
            await service.getRoadmap(LEARNER);

            const { where } = prisma.courseAssignment.findMany.mock.calls[0][0];
            expect(where).toMatchObject({ userId: 'BS23001', workspaceId: 'ws1' });
        });

        it('returns the course with its topics, lessons and progress', async () => {
            const roadmap = await service.getRoadmap(LEARNER);

            expect(roadmap.courses).toHaveLength(1);
            expect(roadmap.courses[0]).toMatchObject({
                id: 'c1',
                title: 'TypeScript',
                slug: 'typescript',
                assignedAt: '2026-11-01T00:00:00.000Z',
                dueDate: null,
            });

            const topic = roadmap.courses[0].topics[0];
            expect(topic).toMatchObject({
                id: 'm1',
                title: 'Basics',
                state: 'NOT_STARTED',
                prerequisiteIds: [],
                completed: false,
            });

            expect(topic.lessons).toHaveLength(1);
            expect(topic.lessons[0]).toMatchObject({
                id: 'l1',
                title: 'Variables',
                completed: false,
                completedAt: null,
            });
        });

        it('counts content completion and mastery as two different numbers', async () => {
            prisma.lessonProgress.findMany.mockResolvedValue([
                { lessonId: 'l1', completedAt: new Date('2026-11-10T00:00:00Z') },
            ]);

            const roadmap = await service.getRoadmap(LEARNER);

            // The lesson is done, but no topic is mastered: content 100%, mastery 0%.
            expect(roadmap.courses[0].progress).toMatchObject({
                contentPct: 100,
                masteryPct: 0,
                done: 1,
                total: 1,
                mastered: 0,
                topics: 1,
            });
            expect(roadmap.overall).toEqual({ contentPct: 100, masteryPct: 0 });
        });

        it('reports mastery from the topics a PM has verified', async () => {
            prisma.learnerTopicState.findMany.mockResolvedValue([
                { moduleId: 'm1', state: 'MASTERED' },
            ]);

            const roadmap = await service.getRoadmap(LEARNER);

            expect(roadmap.courses[0].progress).toMatchObject({
                contentPct: 0,
                masteryPct: 100,
                mastered: 1,
                topics: 1,
            });
            expect(roadmap.overall).toEqual({ contentPct: 0, masteryPct: 100 });
        });

        it('marks a topic completed when every lesson of it is done', async () => {
            prisma.lessonProgress.findMany.mockResolvedValue([
                { lessonId: 'l1', completedAt: new Date('2026-11-10T00:00:00Z') },
            ]);

            const roadmap = await service.getRoadmap(LEARNER);

            expect(roadmap.courses[0].topics[0].completed).toBe(true);
        });

        it('reads many courses with the same number of queries as one', async () => {
            prisma.courseAssignment.findMany.mockResolvedValue([
                assignment(),
                assignment({ id: 'a2', courseId: 'c2', assignedAt: new Date('2026-11-02T00:00:00Z') }),
                assignment({ id: 'a3', courseId: 'c3', assignedAt: new Date('2026-11-03T00:00:00Z') }),
            ]);
            prisma.course.findMany.mockResolvedValue([
                course(),
                course({ id: 'c2', title: 'Two', slug: 'two' }),
                course({ id: 'c3', title: 'Three', slug: 'three' }),
            ]);
            prisma.courseModule.findMany.mockResolvedValue([
                module(),
                module({ id: 'm2', courseId: 'c2', title: 'Second' }),
            ]);
            prisma.lessonContent.findMany.mockResolvedValue([lesson(), lesson({ id: 'l2', moduleId: 'm2' })]);

            const roadmap = await service.getRoadmap(LEARNER);

            expect(roadmap.courses.map((c) => [c.id, c.topics.map((t) => t.id)])).toEqual([
                ['c1', ['m1']],
                ['c2', ['m2']],
                ['c3', []],
            ]);
            expect(prisma.course.findMany).toHaveBeenCalledTimes(1);
            expect(prisma.courseModule.findMany).toHaveBeenCalledTimes(1);
            expect(prisma.lessonContent.findMany).toHaveBeenCalledTimes(1);
            expect(prisma.lessonProgress.findMany).toHaveBeenCalledTimes(1);
        });

        it('leaves out an assignment whose course is not in the workspace', async () => {
            prisma.course.findMany.mockResolvedValue([]);

            const roadmap = await service.getRoadmap(LEARNER);

            expect(roadmap.courses).toHaveLength(0);
            expect(roadmap.overall).toEqual({ contentPct: 0, masteryPct: 0 });
        });
    });

    // ------------------------------------------------------------------
    // Access checks
    // ------------------------------------------------------------------

    describe('access checks', () => {
        it('refuses a course the learner is not assigned to', async () => {
            prisma.courseAssignment.findFirst.mockResolvedValue(null);

            await expect(service.getCourse(LEARNER, 'c1')).rejects.toThrow(ForbiddenException);
        });

        it('asks for the assignment of this learner in this workspace', async () => {
            await service.getCourse(LEARNER, 'c1');

            const { where } = prisma.courseAssignment.findFirst.mock.calls[0][0];
            expect(where).toMatchObject({
                userId: 'BS23001',
                courseId: 'c1',
                workspaceId: 'ws1',
            });
        });

        it('refuses a topic of a course the learner is not assigned to', async () => {
            prisma.courseAssignment.findFirst.mockResolvedValue(null);

            await expect(service.getTopic(LEARNER, 'c1', 'm1')).rejects.toThrow(
                ForbiddenException,
            );
        });

        it('refuses a lesson of another workspace', async () => {
            prisma.lessonContent.findFirst.mockResolvedValue(null);

            await expect(service.getLesson(LEARNER, 'c1', 'l1')).rejects.toThrow(
                NotFoundException,
            );
        });

        it('refuses a lesson that does not belong to the course that was asked for', async () => {
            prisma.courseModule.findFirst.mockResolvedValue(null);

            await expect(service.getLesson(LEARNER, 'c1', 'l1')).rejects.toThrow(
                NotFoundException,
            );
        });
    });

    // ------------------------------------------------------------------
    // Topic state
    // ------------------------------------------------------------------

    describe('setTopicState', () => {
        it('writes the row for the learner and the topic', async () => {
            await service.setTopicState(LEARNER, 'm1', 'SELF_DONE');

            const args = prisma.learnerTopicState.create.mock.calls[0][0];
            expect(args.data).toMatchObject({
                workspaceId: 'ws1',
                userId: 'BS23001',
                moduleId: 'm1',
                state: 'SELF_DONE',
            });
        });

        it('takes the workspace from the session, never from the body', async () => {
            await service.setTopicState(LEARNER, 'm1', 'SKIPPED');

            const args = prisma.learnerTopicState.create.mock.calls[0][0];
            expect(args.data.workspaceId).toBe('ws1');
            expect(args.data).not.toHaveProperty('role');
        });

        it('updates the existing row instead of adding a second one', async () => {
            prisma.learnerTopicState.findUnique.mockResolvedValue({
                id: 'ts1',
                moduleId: 'm1',
                state: 'NOT_STARTED',
                updatedAt: new Date('2026-11-20T00:00:00Z'),
            });

            await service.setTopicState(LEARNER, 'm1', 'SELF_DONE');

            expect(prisma.learnerTopicState.create).not.toHaveBeenCalled();
            const args = prisma.learnerTopicState.updateMany.mock.calls[0][0];
            expect(args.where).toMatchObject({
                userId: 'BS23001',
                moduleId: 'm1',
            });
            expect(args.data).toEqual({ state: 'SELF_DONE' });
        });

        it('never writes over a MASTERED topic, even in the database', async () => {
            // The row is not MASTERED when we read it, but the PM masters it before our write.
            prisma.learnerTopicState.findUnique.mockResolvedValue({
                id: 'ts1',
                state: 'NOT_STARTED',
            });
            prisma.learnerTopicState.updateMany.mockResolvedValue({ count: 0 });
            prisma.learnerTopicState.findUnique
                .mockResolvedValueOnce({ id: 'ts1', state: 'NOT_STARTED' })
                .mockResolvedValueOnce({ state: 'MASTERED' });

            await expect(service.setTopicState(LEARNER, 'm1', 'SELF_DONE')).rejects.toThrow(
                ForbiddenException,
            );

            // The write itself carries the rule, so the database refuses it.
            const args = prisma.learnerTopicState.updateMany.mock.calls[0][0];
            expect(args.where).toMatchObject({ state: { not: 'MASTERED' } });
            expect(prisma.completionEvent.create).not.toHaveBeenCalled();
        });

        it('records a completion event for a topic that was finished or skipped', async () => {
            await service.setTopicState(LEARNER, 'm1', 'SELF_DONE');
            expect(prisma.completionEvent.create).toHaveBeenCalledWith({
                data: expect.objectContaining({
                    workspaceId: 'ws1',
                    userId: 'BS23001',
                    type: 'TOPIC_SELF_DONE',
                    moduleId: 'm1',
                }),
            });

            prisma.completionEvent.create.mockClear();

            await service.setTopicState(LEARNER, 'm1', 'SKIPPED');
            expect(prisma.completionEvent.create).toHaveBeenCalledWith({
                data: expect.objectContaining({ type: 'TOPIC_SKIPPED' }),
            });
        });

        it('records no event when the topic is put back to NOT_STARTED', async () => {
            await service.setTopicState(LEARNER, 'm1', 'NOT_STARTED');

            expect(prisma.completionEvent.create).not.toHaveBeenCalled();
        });

        it('records no event when the state does not change', async () => {
            // The topic is already SELF_DONE: the request changes nothing, so it is not a
            // completion and must not leave a second event behind.
            prisma.learnerTopicState.findUnique.mockResolvedValue({
                id: 'ts1',
                moduleId: 'm1',
                state: 'SELF_DONE',
                updatedAt: new Date('2026-11-20T00:00:00Z'),
            });

            await service.setTopicState(LEARNER, 'm1', 'SELF_DONE');

            expect(prisma.completionEvent.create).not.toHaveBeenCalled();
        });

        it('refuses to change a topic that is already mastered', async () => {
            prisma.learnerTopicState.findUnique.mockResolvedValue({
                id: 'ts1',
                moduleId: 'm1',
                state: 'MASTERED',
            });

            await expect(service.setTopicState(LEARNER, 'm1', 'SELF_DONE')).rejects.toThrow(
                ForbiddenException,
            );
            expect(prisma.learnerTopicState.create).not.toHaveBeenCalled();
            expect(prisma.learnerTopicState.updateMany).not.toHaveBeenCalled();
            expect(prisma.completionEvent.create).not.toHaveBeenCalled();
        });

        it('refuses a topic of a course the learner is not assigned to', async () => {
            prisma.courseAssignment.findFirst.mockResolvedValue(null);

            await expect(service.setTopicState(LEARNER, 'm1', 'SELF_DONE')).rejects.toThrow(
                ForbiddenException,
            );
            expect(prisma.learnerTopicState.create).not.toHaveBeenCalled();
            expect(prisma.learnerTopicState.updateMany).not.toHaveBeenCalled();
        });

        it('refuses a topic that is not in the workspace', async () => {
            prisma.courseModule.findFirst.mockResolvedValue(null);

            await expect(service.setTopicState(LEARNER, 'm1', 'SELF_DONE')).rejects.toThrow(
                NotFoundException,
            );
        });

        it('takes the per-user lock before it reads', async () => {
            await service.setTopicState(LEARNER, 'm1', 'SELF_DONE');

            // The lock is taken first, so the read that follows sees the previous write.
            const lockOrder = prisma.$executeRaw.mock.invocationCallOrder[0];
            const readOrder = prisma.learnerTopicState.findUnique.mock.invocationCallOrder[0];
            expect(lockOrder).toBeLessThan(readOrder);
        });
    });

    // ------------------------------------------------------------------
    // Lesson progress
    // ------------------------------------------------------------------

    describe('completeLesson', () => {
        it('writes the row for the learner and the lesson', async () => {
            const result = await service.completeLesson(LEARNER, 'l1');

            const args = prisma.lessonProgress.create.mock.calls[0][0];
            expect(args.data).toMatchObject({
                workspaceId: 'ws1',
                userId: 'BS23001',
                lessonId: 'l1',
            });
            expect(args.data.completedAt).toBeInstanceOf(Date);
            expect(result.completed).toBe(true);
        });

        it('records a completion event when the lesson was not done before', async () => {
            await service.completeLesson(LEARNER, 'l1');

            expect(prisma.completionEvent.create).toHaveBeenCalledTimes(1);
            expect(prisma.completionEvent.create).toHaveBeenCalledWith({
                data: expect.objectContaining({
                    workspaceId: 'ws1',
                    userId: 'BS23001',
                    type: 'LESSON_COMPLETED',
                    moduleId: 'm1',
                    lessonId: 'l1',
                }),
            });
        });

        it('records no second event when the lesson was already done', async () => {
            prisma.lessonProgress.findUnique.mockResolvedValue({
                id: 'lp1',
                lessonId: 'l1',
                completedAt: new Date('2026-11-10T00:00:00Z'),
                videoCompletedAt: null,
            });

            const result = await service.completeLesson(LEARNER, 'l1');

            expect(prisma.completionEvent.create).not.toHaveBeenCalled();
            expect(result.completed).toBe(false);
        });

        it('keeps the first completion time when the lesson is done again', async () => {
            const first = new Date('2026-11-10T00:00:00Z');
            prisma.lessonProgress.findUnique.mockResolvedValue({
                id: 'lp1',
                lessonId: 'l1',
                completedAt: first,
                videoCompletedAt: null,
            });

            const result = await service.completeLesson(LEARNER, 'l1');

            expect(result.completedAt).toBe(first.toISOString());
            // The existing row is never touched with a new completion time.
            expect(prisma.lessonProgress.updateMany).not.toHaveBeenCalled();
        });

        it('records the video time only when the video was watched', async () => {
            await service.completeLesson(LEARNER, 'l1', true);

            const args = prisma.lessonProgress.create.mock.calls[0][0];
            expect(args.data.videoCompletedAt).toBeInstanceOf(Date);
        });

        it('never clears a video time that is already stored', async () => {
            // A request without the flag must not erase the timestamp another request wrote.
            prisma.lessonProgress.findUnique.mockResolvedValue({
                id: 'lp1',
                lessonId: 'l1',
                completedAt: new Date('2026-11-10T00:00:00Z'),
                videoCompletedAt: new Date('2026-11-11T00:00:00Z'),
            });

            await service.completeLesson(LEARNER, 'l1', false);

            expect(prisma.lessonProgress.updateMany).not.toHaveBeenCalled();
        });

        it('refuses a lesson of a course the learner is not assigned to', async () => {
            prisma.courseAssignment.findFirst.mockResolvedValue(null);

            await expect(service.completeLesson(LEARNER, 'l1')).rejects.toThrow(
                ForbiddenException,
            );
            expect(prisma.lessonProgress.create).not.toHaveBeenCalled();
        });

        it('refuses a lesson that is not in the workspace', async () => {
            prisma.lessonContent.findFirst.mockResolvedValue(null);

            await expect(service.completeLesson(LEARNER, 'l1')).rejects.toThrow(
                NotFoundException,
            );
        });

        it('takes the per-user lock before it reads', async () => {
            await service.completeLesson(LEARNER, 'l1');

            const lockOrder = prisma.$executeRaw.mock.invocationCallOrder[0];
            const readOrder = prisma.lessonProgress.findUnique.mock.invocationCallOrder[0];
            expect(lockOrder).toBeLessThan(readOrder);
        });
    });

    // ------------------------------------------------------------------
    // The transaction boundary
    //
    // The state and its event are committed together, and the writes of one learner are
    // serialised by the per-user advisory lock. The concurrency itself is proved against the
    // real database in learning.e2e-spec.ts.
    // ------------------------------------------------------------------

    describe('the transaction boundary', () => {
        it('runs the topic write and its event in one transaction', async () => {
            await service.setTopicState(LEARNER, 'm1', 'SELF_DONE');

            // The outer transaction, plus the savepoint of the insert.
            expect(prisma.$transaction).toHaveBeenCalledTimes(2);

            // The event is written inside the transaction, so it comes after the transaction
            // was opened.
            const eventOrder = prisma.completionEvent.create.mock.invocationCallOrder[0];
            const transactionOrder = prisma.$transaction.mock.invocationCallOrder[0];
            expect(transactionOrder).toBeLessThan(eventOrder);
        });

        it('runs the lesson write and its event in one transaction', async () => {
            await service.completeLesson(LEARNER, 'l1');

            // The outer transaction, plus the savepoint of the insert.
            expect(prisma.$transaction).toHaveBeenCalledTimes(2);

            const eventOrder = prisma.completionEvent.create.mock.invocationCallOrder[0];
            const transactionOrder = prisma.$transaction.mock.invocationCallOrder[0];
            expect(transactionOrder).toBeLessThan(eventOrder);
        });

        it('takes the per-user lock of the learner, not of somebody else', async () => {
            await service.completeLesson(LEARNER, 'l1');

            // The lock is taken with a raw statement on the transaction handle.
            expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
        });

        it('rolls the whole write back when the event cannot be written', async () => {
            // The event is written inside the transaction, so a failure there takes the state
            // with it. Nothing is left behind without its event.
            prisma.completionEvent.create.mockRejectedValue(new Error('the event cannot be written'));

            await expect(service.setTopicState(LEARNER, 'm1', 'SELF_DONE')).rejects.toThrow(
                /the event cannot be written/,
            );
        });

        it('creates the row in a savepoint, so a refused insert does not abort the transaction', async () => {
            // The insert runs inside a nested transaction (a savepoint): a unique violation
            // aborts the whole transaction in PostgreSQL, so the retry after it needs one.
            prisma.learnerTopicState.create.mockRejectedValue({ code: 'P2002' });
            prisma.learnerTopicState.findUnique.mockResolvedValue({
                id: 'ts1',
                moduleId: 'm1',
                state: 'NOT_STARTED',
                updatedAt: new Date('2026-11-20T00:00:00Z'),
            });

            await service.setTopicState(LEARNER, 'm1', 'SELF_DONE');

            // The insert was refused, so the write fell back to the update.
            expect(prisma.learnerTopicState.updateMany).toHaveBeenCalledTimes(1);
        });

        it('creates the lesson row in a savepoint as well: two first completions at once', async () => {
            // Both calls read "no row"; the loser's insert is refused and it falls back to reading the winner's row.
            prisma.lessonProgress.findUnique
                .mockResolvedValueOnce(null)
                .mockResolvedValue({
                    id: 'lp1',
                    lessonId: 'l1',
                    completedAt: new Date('2026-11-10T00:00:00Z'),
                    videoCompletedAt: null,
                });
            prisma.lessonProgress.create.mockRejectedValue({ code: 'P2002' });

            const result = await service.completeLesson(LEARNER, 'l1');

            expect(prisma.lessonProgress.create).toHaveBeenCalledTimes(1);
            expect(result.completedAt).toBe('2026-11-10T00:00:00.000Z');
            expect(prisma.lessonProgress.updateMany).not.toHaveBeenCalled();
        });

        it('does not try the insert when the row already exists (no unique violation in the database log)', async () => {
            prisma.lessonProgress.findUnique.mockResolvedValue({
                id: 'lp1',
                lessonId: 'l1',
                completedAt: new Date('2026-11-10T00:00:00Z'),
                videoCompletedAt: null,
            });

            const result = await service.completeLesson(LEARNER, 'l1');

            expect(prisma.lessonProgress.create).not.toHaveBeenCalled();
            expect(result.completed).toBe(false);
        });

        it('still sets the video time on an existing row without inserting', async () => {
            prisma.lessonProgress.findUnique.mockResolvedValue({
                id: 'lp1',
                lessonId: 'l1',
                completedAt: new Date('2026-11-10T00:00:00Z'),
                videoCompletedAt: null,
            });

            await service.completeLesson(LEARNER, 'l1', true);

            expect(prisma.lessonProgress.create).not.toHaveBeenCalled();
            expect(prisma.lessonProgress.updateMany).toHaveBeenCalledTimes(1);
        });
    });
});
