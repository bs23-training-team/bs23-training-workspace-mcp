import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ROLES_KEY } from '../../../../src/modules/identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { DashboardController } from '../../../../src/modules/dashboard/dashboard.controller.js';

const pmReq = { user: { sub: 'PM001', sid: 's1', workspaceId: 'ws1', role: 'PM' } };
const userReq = { user: { sub: 'BS0001', sid: 's2', workspaceId: 'ws1', role: 'USER' } };

describe('DashboardController', () => {
  const dashboard = { pmDashboard: vi.fn(), traineeDashboard: vi.fn() };
  const userSummaries = { summaries: vi.fn() };
  const controller = new DashboardController(dashboard as never, userSummaries as never);

  // The route handler as a plain function: the roles are stored on it, not on the class.
  const handler = (name: 'pm' | 'me' | 'summaries'): object => Object.getOwnPropertyDescriptor(DashboardController.prototype, name)?.value as object;

  beforeEach(() => vi.clearAllMocks());

  it('is behind the login guard, one role per route', () => {
    expect(Reflect.getMetadata('__guards__', DashboardController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, handler('pm'))).toEqual(['PM']);
    expect(Reflect.getMetadata(ROLES_KEY, handler('me'))).toEqual(['USER']);
    expect(Reflect.getMetadata(ROLES_KEY, handler('summaries'))).toEqual(['PM']);
  });

  it('takes the caller only from req.user', async () => {
    await controller.pm(pmReq);
    expect(dashboard.pmDashboard).toHaveBeenCalledWith({ pmId: 'PM001', workspaceId: 'ws1' });
    await controller.me(userReq);
    expect(dashboard.traineeDashboard).toHaveBeenCalledWith({ userId: 'BS0001', workspaceId: 'ws1' });
  });

  it('refuses a missing login and the wrong role', () => {
    expect(() => controller.pm({})).toThrow(UnauthorizedException);
    expect(() => controller.pm(userReq)).toThrow(ForbiddenException);
    expect(() => controller.me(pmReq)).toThrow(ForbiddenException);
    expect(dashboard.pmDashboard).not.toHaveBeenCalled();
  });

  it('reads the user summaries for the ids asked, with the PM from req.user', async () => {
    await controller.summaries(pmReq, 'BS23001,BS23002');
    expect(userSummaries.summaries).toHaveBeenCalledWith({ pmId: 'PM001', workspaceId: 'ws1' }, ['BS23001', 'BS23002']);
  });

  it('refuses a bad ids query and the wrong role for the user summaries', () => {
    expect(() => controller.summaries(pmReq, undefined)).toThrow(BadRequestException);
    expect(() => controller.summaries(pmReq, 'a b')).toThrow(BadRequestException);
    expect(() => controller.summaries(userReq, 'BS23001')).toThrow(ForbiddenException);
    expect(userSummaries.summaries).not.toHaveBeenCalled();
  });
});
