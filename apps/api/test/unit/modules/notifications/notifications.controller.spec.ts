import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ROLES_KEY } from '../../../../src/modules/identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { NotificationsController } from '../../../../src/modules/notifications/notifications.controller.js';

const pmReq = { user: { sub: 'PM001', sid: 's1', workspaceId: 'ws1', role: 'PM' } };
const userReq = { user: { sub: 'BS23001', sid: 's2', workspaceId: 'ws1', role: 'USER' } };

describe('NotificationsController', () => {
  const bell = { list: vi.fn(), unreadCount: vi.fn(), markRead: vi.fn(), markAllRead: vi.fn() };
  const controller = new NotificationsController(bell as never);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is behind the login guard and open to a PM and a user', () => {
    expect(Reflect.getMetadata('__guards__', NotificationsController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, NotificationsController)).toEqual(['PM', 'USER']);
  });

  it('a PM is identified by pmId, only from req.user', async () => {
    await controller.list(pmReq, 'n5', '10');
    expect(bell.list).toHaveBeenCalledWith({ workspaceId: 'ws1', pmId: 'PM001' }, { cursor: 'n5', limit: 10 });
    await controller.unreadCount(pmReq);
    expect(bell.unreadCount).toHaveBeenCalledWith({ workspaceId: 'ws1', pmId: 'PM001' });
  });

  it('a user is identified by userId, only from req.user', async () => {
    await controller.list(userReq);
    expect(bell.list).toHaveBeenCalledWith({ workspaceId: 'ws1', userId: 'BS23001' }, { cursor: undefined, limit: undefined });
    await controller.read(userReq, 'n1');
    expect(bell.markRead).toHaveBeenCalledWith({ workspaceId: 'ws1', userId: 'BS23001' }, 'n1');
    await controller.readAll(userReq);
    expect(bell.markAllRead).toHaveBeenCalledWith({ workspaceId: 'ws1', userId: 'BS23001' });
  });

  it('answers 401 without req.user or with an unknown role', () => {
    expect(() => controller.list({})).toThrow(UnauthorizedException);
    expect(() => controller.unreadCount({ user: { sub: 'X', workspaceId: 'ws1', role: 'ADMIN' } })).toThrow(UnauthorizedException);
    expect(() => controller.readAll({ user: { sub: 'X', role: 'PM' } })).toThrow(UnauthorizedException);
    expect(bell.list).not.toHaveBeenCalled();
    expect(bell.unreadCount).not.toHaveBeenCalled();
    expect(bell.markAllRead).not.toHaveBeenCalled();
  });

  it('answers 400, not 500, for a repeated, too long or non-numeric query value', () => {
    expect(() => controller.list(pmReq, ['a', 'b'])).toThrow(BadRequestException);
    expect(() => controller.list(pmReq, undefined, ['5', '6'])).toThrow(BadRequestException);
    expect(() => controller.list(pmReq, 'x'.repeat(65))).toThrow(BadRequestException);
    expect(() => controller.list(pmReq, undefined, 'ten')).toThrow(BadRequestException);
    expect(() => controller.list(pmReq, undefined, '2.5')).toThrow(BadRequestException);
    expect(bell.list).not.toHaveBeenCalled();
  });
});
