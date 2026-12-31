import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ROLES_KEY } from '../../../../src/modules/identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { UserActivateController } from '../../../../src/modules/directory/user-activate.controller.js';

const pm = { user: { sub: 'PM001', sid: 's1', workspaceId: 'ws1', role: 'PM' as const } };

describe('UserActivateController', () => {
  const activate = { activateUser: vi.fn() };
  const controller = new UserActivateController(activate as never);

  beforeEach(() => vi.clearAllMocks());

  it('is behind the login guard and limited to PMs', () => {
    expect(Reflect.getMetadata('__guards__', UserActivateController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, UserActivateController)).toEqual(['PM']);
  });

  it('takes the PM from req.user and passes the date, if any', () => {
    void controller.activateUser('BS23001', pm as never, { departureDate: '2027-03-01' });
    void controller.activateUser('BS23001', pm as never, undefined);
    expect(activate.activateUser).toHaveBeenNthCalledWith(1, { pmId: 'PM001', workspaceId: 'ws1' }, 'BS23001', { departureDate: '2027-03-01' });
    expect(activate.activateUser).toHaveBeenNthCalledWith(2, { pmId: 'PM001', workspaceId: 'ws1' }, 'BS23001', { departureDate: undefined });
  });

  it('rejects a date that is not text, and answers 401 without req.user', () => {
    expect(() => controller.activateUser('BS23001', pm as never, { departureDate: 5 })).toThrow(BadRequestException);
    expect(() => controller.activateUser('BS23001', {} as never, {})).toThrow(UnauthorizedException);
  });
});
