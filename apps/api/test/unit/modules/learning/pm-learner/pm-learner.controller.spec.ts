import { UnauthorizedException } from '@nestjs/common';
import { ROLES_KEY } from '../../../../../src/modules/identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../../src/modules/identity/guards/roles.guard.js';
import { PmLearnerController } from '../../../../../src/modules/learning/pm-learner/pm-learner.controller.js';

const pm = { user: { sub: 'PM001', sid: 's1', workspaceId: 'ws1', role: 'PM' as const } };

describe('PmLearnerController', () => {
    const learner = { getRoadmap: vi.fn() };
    const controller = new PmLearnerController(learner as never);

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('is behind the login guard and limited to PMs', () => {
        expect(Reflect.getMetadata('__guards__', PmLearnerController)).toEqual([JwtAuthGuard, RolesGuard]);
        expect(Reflect.getMetadata(ROLES_KEY, PmLearnerController)).toEqual(['PM']);
    });

    it('takes the workspace from req.user and the user id from the URL', () => {
        void controller.getRoadmap(pm as never, 'BS23001');
        expect(learner.getRoadmap).toHaveBeenCalledWith('ws1', 'BS23001');
    });

    it('answers 401 without req.user', () => {
        expect(() => controller.getRoadmap({} as never, 'BS23001')).toThrow(UnauthorizedException);
        expect(learner.getRoadmap).not.toHaveBeenCalled();
    });
});
