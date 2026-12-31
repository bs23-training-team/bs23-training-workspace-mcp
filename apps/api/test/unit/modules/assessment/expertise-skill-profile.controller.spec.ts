import { UnauthorizedException } from '@nestjs/common';
import { ROLES_KEY } from '../../../../src/modules/identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { ExpertiseSkillProfileController } from '../../../../src/modules/assessment/expertise-skill-profile.controller.js';

const pm = { user: { sub: 'PM001', sid: 's1', workspaceId: 'ws1', role: 'PM' as const } };

describe('ExpertiseSkillProfileController', () => {
  const profile = { readLatest: vi.fn() };
  const controller = new ExpertiseSkillProfileController(profile as never);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is behind the login guard and limited to PMs', () => {
    expect(Reflect.getMetadata('__guards__', ExpertiseSkillProfileController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, ExpertiseSkillProfileController)).toEqual(['PM']);
  });

  it('takes the PM from req.user and the user id from the URL', async () => {
    await controller.read(pm, 'BS23001');
    expect(profile.readLatest).toHaveBeenCalledWith(pm.user, 'BS23001');
  });

  it('answers 401 without req.user', () => {
    expect(() => controller.read({}, 'BS23001')).toThrow(UnauthorizedException);
    expect(profile.readLatest).not.toHaveBeenCalled();
  });
});
