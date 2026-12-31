import { UnauthorizedException } from '@nestjs/common';
import { ROLES_KEY } from '../../../../src/modules/identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { MyPmProfileController } from '../../../../src/modules/directory/my-pm-profile.controller.js';

const pmReq = { user: { sub: 'pm1', sid: 's1', workspaceId: 'ws1', role: 'PM' } };

describe('MyPmProfileController', () => {
  const mine = { getMine: vi.fn(), updateMine: vi.fn(), setPhoto: vi.fn(), removePhoto: vi.fn() };
  const controller = new MyPmProfileController(mine as never);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is behind the login guard and limited to PMs', () => {
    expect(Reflect.getMetadata('__guards__', MyPmProfileController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, MyPmProfileController)).toEqual(['PM']);
  });

  it('takes the caller only from req.user', async () => {
    await controller.get(pmReq);
    expect(mine.getMine).toHaveBeenCalledWith('pm1');
    await controller.update(pmReq, { name: 'Ann', bio: 'Hi', pmId: 'other' });
    expect(mine.updateMine).toHaveBeenCalledWith('pm1', 'Ann', 'Hi');
  });

  it('sets and removes the picture of the caller only', async () => {
    await controller.setPhoto(pmReq, { dataUrl: 'data:image/png;base64,AAAA', pmId: 'other' });
    expect(mine.setPhoto).toHaveBeenCalledWith('pm1', 'data:image/png;base64,AAAA');
    await controller.removePhoto(pmReq);
    expect(mine.removePhoto).toHaveBeenCalledWith('pm1');
    await controller.setPhoto(pmReq, undefined);
    expect(mine.setPhoto).toHaveBeenLastCalledWith('pm1', '');
  });

  it('answers 401 when there is no req.user', () => {
    expect(() => controller.setPhoto({}, { dataUrl: 'x' })).toThrow(UnauthorizedException);
    expect(() => controller.removePhoto({})).toThrow(UnauthorizedException);
    expect(() => controller.get({})).toThrow(UnauthorizedException);
    expect(() => controller.update({}, { name: 'Ann', bio: 'Hi' })).toThrow(UnauthorizedException);
    expect(mine.updateMine).not.toHaveBeenCalled();
  });
});
