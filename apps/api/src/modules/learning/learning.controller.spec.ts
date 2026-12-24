import { UnauthorizedException } from '@nestjs/common';

import { ROLES_KEY } from '../identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';
import { LearningController } from './learning.controller.js';

const learnerReq = {
    user: { sub: 'BS23001', sid: 's2', workspaceId: 'ws1', role: 'USER' as const },
};

describe('LearningController', () => {
    const learning = {
        getRoadmap: vi.fn(),
        getCourse: vi.fn(),
        getTopic: vi.fn(),
        getLesson: vi.fn(),
        completeLesson: vi.fn(),
    };
    const controller = new LearningController(learning as never);

    beforeEach(() => vi.clearAllMocks());

    it('is behind the login guard and limited to learners', () => {
        expect(Reflect.getMetadata('__guards__', LearningController)).toEqual([
            JwtAuthGuard,
            RolesGuard,
        ]);
        expect(Reflect.getMetadata(ROLES_KEY, LearningController)).toEqual(['USER']);
    });

    it('takes the learner only from req.user', async () => {
        await controller.getRoadmap(learnerReq);
        expect(learning.getRoadmap).toHaveBeenCalledWith({
            role: 'USER',
            userId: 'BS23001',
            workspaceId: 'ws1',
        });

        await controller.getCourse(learnerReq, 'c1');
        expect(learning.getCourse).toHaveBeenCalledWith(
            { role: 'USER', userId: 'BS23001', workspaceId: 'ws1' },
            'c1',
        );

        await controller.getTopic(learnerReq, 'c1', 'm1');
        expect(learning.getTopic).toHaveBeenCalledWith(
            { role: 'USER', userId: 'BS23001', workspaceId: 'ws1' },
            'c1',
            'm1',
        );

        await controller.getLesson(learnerReq, 'c1', 'l1');
        expect(learning.getLesson).toHaveBeenCalledWith(
            { role: 'USER', userId: 'BS23001', workspaceId: 'ws1' },
            'c1',
            'l1',
        );
    });

    it('passes the video flag to the service', async () => {
        await controller.completeLesson(learnerReq, 'l1', { videoCompleted: true });
        expect(learning.completeLesson).toHaveBeenCalledWith(
            { role: 'USER', userId: 'BS23001', workspaceId: 'ws1' },
            'l1',
            true,
        );

        await controller.completeLesson(learnerReq, 'l1', {});
        expect(learning.completeLesson).toHaveBeenLastCalledWith(
            { role: 'USER', userId: 'BS23001', workspaceId: 'ws1' },
            'l1',
            false,
        );
    });

    it('answers 401 when there is no req.user', () => {
        expect(() => controller.getRoadmap({})).toThrow(UnauthorizedException);
        expect(() => controller.getCourse({}, 'c1')).toThrow(UnauthorizedException);
        expect(() => controller.getTopic({}, 'c1', 'm1')).toThrow(UnauthorizedException);
        expect(() => controller.getLesson({}, 'c1', 'l1')).toThrow(UnauthorizedException);
        expect(() => controller.completeLesson({}, 'l1', {})).toThrow(UnauthorizedException);

        expect(learning.getRoadmap).not.toHaveBeenCalled();
        expect(learning.completeLesson).not.toHaveBeenCalled();
    });
});
