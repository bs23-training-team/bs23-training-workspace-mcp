import { LearningService } from '../../../../src/modules/learning/learning.service.js';

/** getContentProgress is the bulk form of getRoadmap's `progress.contentPct` (used by the PM dashboard). */
describe('LearningService.getContentProgress', () => {
    const prisma = { $queryRaw: vi.fn() };
    const service = new LearningService(prisma as never, {} as never, {} as never);

    beforeEach(() => vi.clearAllMocks());

    it('rounds done lessons over all lessons of the course, for each learner', async () => {
        prisma.$queryRaw.mockResolvedValue([
            { userId: 'A', courseId: 'c1', total: 3n, done: 1n },
            { userId: 'B', courseId: 'c1', total: 3n, done: 3n },
            { userId: 'A', courseId: 'c2', total: 0n, done: 0n },
        ]);

        const result = await service.getContentProgress('ws1', [
            { userId: 'A', courseId: 'c1' },
            { userId: 'B', courseId: 'c1' },
            { userId: 'A', courseId: 'c2' },
        ]);

        expect(result.get('A:c1')).toBe(33);
        expect(result.get('B:c1')).toBe(100);
        expect(result.get('A:c2')).toBe(0); // a course with no lessons has 0%
    });

    it('has no entry for a course that is not in the workspace (the query returns no row)', async () => {
        prisma.$queryRaw.mockResolvedValue([{ userId: 'A', courseId: 'c1', total: 3n, done: 1n }]);

        const result = await service.getContentProgress('ws1', [
            { userId: 'A', courseId: 'c1' },
            { userId: 'A', courseId: 'c9' },
        ]);

        expect(result.has('A:c9')).toBe(false);
    });

    it('runs one query for any number of learners, filtered by workspace and learners', async () => {
        prisma.$queryRaw.mockResolvedValue([]);

        await service.getContentProgress(
            'ws1',
            Array.from({ length: 50 }, (_, i) => ({ userId: `U${i}`, courseId: 'c1' })),
        );

        expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
        const [, ...values] = prisma.$queryRaw.mock.calls[0];
        expect(values).toContain('ws1');
        expect(values.some((v: unknown) => Array.isArray(v) && v.length === 50)).toBe(true);
    });

    it('does not query at all without assignments', async () => {
        expect((await service.getContentProgress('ws1', [])).size).toBe(0);
        expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
});
