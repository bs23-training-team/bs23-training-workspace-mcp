import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ROLES_KEY } from '../../../../src/modules/identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { UserArchiveController } from '../../../../src/modules/directory/user-archive.controller.js';

const pm = { user: { sub: 'PM001', sid: 's1', workspaceId: 'ws1', role: 'PM' as const } };

describe('UserArchiveController', () => {
  const archive = { archiveUser: vi.fn() };
  const controller = new UserArchiveController(archive as never);

  beforeEach(() => vi.clearAllMocks());

  it('is behind the login guard and limited to PMs', () => {
    expect(Reflect.getMetadata('__guards__', UserArchiveController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, UserArchiveController)).toEqual(['PM']);
  });

  it('takes the PM from req.user and passes the reason and note', async () => {
    await controller.archiveUser('BS23001', pm as never, { reason: 'OTHER', note: 'Why.' });
    expect(archive.archiveUser).toHaveBeenCalledWith({ pmId: 'PM001', workspaceId: 'ws1' }, 'BS23001', { reason: 'OTHER', note: 'Why.' });
  });

  it('rejects a missing or unknown reason before the service', () => {
    expect(() => controller.archiveUser('BS23001', pm as never, { note: 'x' })).toThrow(BadRequestException);
    expect(() => controller.archiveUser('BS23001', pm as never, { reason: 'BORED', note: 'x' })).toThrow(BadRequestException);
    expect(archive.archiveUser).not.toHaveBeenCalled();
  });

  it('answers 401 without req.user', () => {
    expect(() => controller.archiveUser('BS23001', {} as never, { reason: 'OTHER', note: 'x' })).toThrow(UnauthorizedException);
  });
});
