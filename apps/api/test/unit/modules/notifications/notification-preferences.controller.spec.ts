import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ROLES_KEY } from '../../../../src/modules/identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { NotificationPreferencesController } from '../../../../src/modules/notifications/notification-preferences.controller.js';

const pmReq = { user: { sub: 'PM001', sid: 's1', workspaceId: 'ws1', role: 'PM' } };
const userReq = { user: { sub: 'BS23001', sid: 's2', workspaceId: 'ws1', role: 'USER' } };

describe('NotificationPreferencesController', () => {
  const preferences = { list: vi.fn(), set: vi.fn() };
  const controller = new NotificationPreferencesController(preferences as never);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is behind the login guard and limited to PMs (a user has no check boxes)', () => {
    expect(Reflect.getMetadata('__guards__', NotificationPreferencesController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, NotificationPreferencesController)).toEqual(['PM']);
  });

  it('takes the PM only from req.user', async () => {
    await controller.list(pmReq);
    expect(preferences.list).toHaveBeenCalledWith({ workspaceId: 'ws1', pmId: 'PM001' });
    await controller.set(pmReq, { group: 'Course request', enabled: false });
    expect(preferences.set).toHaveBeenCalledWith({ workspaceId: 'ws1', pmId: 'PM001' }, 'Course request', false);
  });

  it('answers 401 without req.user and 403 for a user', () => {
    expect(() => controller.list({})).toThrow(UnauthorizedException);
    expect(() => controller.list(userReq)).toThrow(ForbiddenException);
    expect(() => controller.set(userReq, { group: 'Course request', enabled: true })).toThrow(ForbiddenException);
    expect(preferences.list).not.toHaveBeenCalled();
    expect(preferences.set).not.toHaveBeenCalled();
  });

  it('answers 400 for a missing, empty, too long or wrong-typed body value', () => {
    expect(() => controller.set(pmReq, undefined)).toThrow(BadRequestException);
    expect(() => controller.set(pmReq, { group: '', enabled: true })).toThrow(BadRequestException);
    expect(() => controller.set(pmReq, { group: 'x'.repeat(81), enabled: true })).toThrow(BadRequestException);
    expect(() => controller.set(pmReq, { group: 5, enabled: true })).toThrow(BadRequestException);
    expect(() => controller.set(pmReq, { group: 'Course request' })).toThrow(BadRequestException);
    expect(() => controller.set(pmReq, { group: 'Course request', enabled: 'false' })).toThrow(BadRequestException);
    expect(preferences.set).not.toHaveBeenCalled();
  });
});
