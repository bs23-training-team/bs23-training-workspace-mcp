import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ROLES_KEY } from '../../../../src/modules/identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { UserEditController } from '../../../../src/modules/directory/user-edit.controller.js';

const pmReq = { user: { sub: 'PM001', sid: 's1', workspaceId: 'ws1', role: 'PM' } };
const PM = { pmId: 'PM001', workspaceId: 'ws1' };
const body = {
  name: 'Ann',
  email: 'ann@bs23.test',
  position: 'FRONTEND',
  resource: 'TRAINEE',
  attendanceMode: 'PHYSICAL',
  onboardDate: '2026-05-01',
  departureDate: null,
  teamIds: [],
};

describe('UserEditController', () => {
  const edit = { updateUser: vi.fn(), changeBilling: vi.fn() };
  const controller = new UserEditController(edit as never);

  beforeEach(() => vi.clearAllMocks());

  it('is behind the login guard and limited to PMs', () => {
    expect(Reflect.getMetadata('__guards__', UserEditController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, UserEditController)).toEqual(['PM']);
  });

  it('takes the caller only from req.user', async () => {
    await controller.update('BS23001', pmReq, body);
    expect(edit.updateUser).toHaveBeenCalledWith(PM, 'BS23001', expect.objectContaining({ name: 'Ann' }));
  });

  it('answers 401 when there is no req.user', () => {
    expect(() => controller.update('BS23001', {}, body)).toThrow(UnauthorizedException);
    expect(edit.updateUser).not.toHaveBeenCalled();
    expect(() => controller.changeBilling('BS23001', {}, { billType: null, nonBilledSince: null })).toThrow(UnauthorizedException);
    expect(edit.changeBilling).not.toHaveBeenCalled();
  });

  describe('Central R&D details in the body', () => {
    it('passes only the fields that are sent: left out = unchanged, null = cleared', async () => {
      await controller.update('BS23001', pmReq, { ...body, billType: null, sbu: 'SBU 1', plannedStatus: 'Next project', nonBilledSince: '2026-12-01' });
      const request = edit.updateUser.mock.calls[0][2];
      expect(request).toMatchObject({ billType: null, sbu: 'SBU 1', plannedStatus: 'Next project', nonBilledSince: '2026-12-01' });
      for (const key of ['expertise', 'experience', 'notes']) expect(request).not.toHaveProperty(key);
    });

    it('does not pass the old duration text or a Duration (Days): they are not part of a request', async () => {
      await controller.update('BS23001', pmReq, { ...body, duration: '6 months', durationDays: 40 });
      const request = edit.updateUser.mock.calls[0][2];
      expect(request).not.toHaveProperty('duration');
      expect(request).not.toHaveProperty('durationDays');
    });

    it('does not turn a value of another type into text: the service refuses it', async () => {
      await controller.update('BS23001', pmReq, { ...body, notes: 42 });
      expect(edit.updateUser.mock.calls[0][2].notes).toBe(42);
    });

    it('lets a null departure date through (the service decides who may have none)', async () => {
      await controller.update('BS23001', pmReq, { ...body, resource: 'CENTRAL_RND', departureDate: null });
      expect(edit.updateUser.mock.calls[0][2]).toMatchObject({ resource: 'CENTRAL_RND', departureDate: null });
    });
  });

  describe('PATCH billing', () => {
    it('is the same PM-only controller and takes the PM only from req.user', async () => {
      edit.changeBilling.mockResolvedValue({ userId: 'BS23001' });
      await expect(controller.changeBilling('BS23001', pmReq, { billType: 'Billed', nonBilledSince: null })).resolves.toEqual({ userId: 'BS23001' });
      expect(edit.changeBilling).toHaveBeenCalledWith(PM, 'BS23001', { billType: 'Billed', nonBilledSince: null });
    });

    it('sends nothing but the two fields on, whatever else the body holds', async () => {
      await controller.changeBilling('BS23001', pmReq, { billType: 'Billed', nonBilledSince: null, notes: 'x', resource: 'SBU', userId: 'BS99999' });
      expect(edit.changeBilling.mock.calls[0][2]).toEqual({ billType: 'Billed', nonBilledSince: null });
    });

    it('answers 400 when a key is missing, so a half body never clears the other value', () => {
      expect(() => controller.changeBilling('BS23001', pmReq, { billType: 'Billed' })).toThrow(BadRequestException);
      expect(() => controller.changeBilling('BS23001', pmReq, { nonBilledSince: null })).toThrow(BadRequestException);
      expect(() => controller.changeBilling('BS23001', pmReq, undefined)).toThrow(BadRequestException);
      expect(edit.changeBilling).not.toHaveBeenCalled();
    });
  });
});
