import { NotFoundException } from '@nestjs/common';
import { PmLearnerService } from '../../../../../src/modules/learning/pm-learner/pm-learner.service.js';

describe('PmLearnerService', () => {
    const prisma = { user: { findFirst: vi.fn() } };
    const learning = { getRoadmap: vi.fn() };
    const service = new PmLearnerService(prisma as never, learning as never);

    beforeEach(() => {
        vi.clearAllMocks();
        prisma.user.findFirst.mockResolvedValue({ userId: 'BS23001' });
        learning.getRoadmap.mockResolvedValue({ courses: [] });
    });

    it('reads any user of the workspace, whoever manages the user (no pmId in the lookup)', async () => {
        await service.getRoadmap('ws1', 'BS23001');
        expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ userId: 'BS23001', workspaceId: 'ws1' });
    });

    it('answers the roadmap the user would see', async () => {
        await expect(service.getRoadmap('ws1', 'BS23001')).resolves.toEqual({ courses: [] });
        expect(learning.getRoadmap).toHaveBeenCalledWith({ role: 'USER', userId: 'BS23001', workspaceId: 'ws1' });
    });

    it('is "not found" for a user of another workspace or an unknown user', async () => {
        prisma.user.findFirst.mockResolvedValue(null);
        await expect(service.getRoadmap('ws1', 'NOPE')).rejects.toBeInstanceOf(NotFoundException);
        expect(learning.getRoadmap).not.toHaveBeenCalled();
    });
});
