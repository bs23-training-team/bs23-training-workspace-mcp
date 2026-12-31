import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ROLES_KEY } from '../../../../src/modules/identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../../../../src/modules/identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../../../src/modules/identity/guards/roles.guard.js';
import { DirectoryController } from '../../../../src/modules/directory/directory.controller.js';

const pmReq = { user: { sub: 'PM001', sid: 's1', workspaceId: 'ws1', role: 'PM' } };
const PM = { pmId: 'PM001', workspaceId: 'ws1' };

describe('DirectoryController', () => {
  const directory = { listUsers: vi.fn(), centralRndValues: vi.fn() };
  const controller = new DirectoryController(directory as never);

  beforeEach(() => vi.clearAllMocks());

  it('is behind the login guard and limited to PMs', () => {
    expect(Reflect.getMetadata('__guards__', DirectoryController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, DirectoryController)).toEqual(['PM']);
  });

  it('takes the caller only from req.user', async () => {
    await controller.listUsers(pmReq, 'bris', undefined, undefined, undefined, '2', '10');
    expect(directory.listUsers).toHaveBeenCalledWith(PM, expect.objectContaining({ q: 'bris', page: 2, pageSize: 10 }));
  });

  it('answers 400, not 500, when a query value is repeated or not text', () => {
    expect(() => controller.listUsers(pmReq, ['a', 'b'])).toThrow(BadRequestException);
    expect(() => controller.listUsers(pmReq, undefined, undefined, undefined, ['a', 'b'])).toThrow(BadRequestException);
    expect(() => controller.listUsers(pmReq, undefined, ['BACKEND', 'FRONTEND'])).toThrow(BadRequestException);
    expect(directory.listUsers).not.toHaveBeenCalled();
  });

  it('answers 401 when there is no req.user', () => {
    expect(() => controller.listUsers({})).toThrow(UnauthorizedException);
    expect(directory.listUsers).not.toHaveBeenCalled();
    expect(() => controller.centralRndValues({})).toThrow(UnauthorizedException);
    expect(directory.centralRndValues).not.toHaveBeenCalled();
  });

  describe('Central R&D query values', () => {
    const list = (...extra: unknown[]) => controller.listUsers(pmReq, undefined, undefined, undefined, undefined, undefined, undefined, ...(extra as []));

    it('passes the bill type, SBU, sort and direction to the service', async () => {
      await list('Billed', 'SBU 7', 'billType', 'desc');
      expect(directory.listUsers).toHaveBeenCalledWith(PM, expect.objectContaining({ billType: 'Billed', sbu: 'SBU 7', sort: 'billType', dir: 'desc' }));
    });

    it('leaves them out when they are not sent (the service uses its defaults)', async () => {
      await list();
      expect(directory.listUsers).toHaveBeenCalledWith(PM, expect.objectContaining({ billType: undefined, sbu: undefined, sort: undefined, dir: undefined }));
    });

    it('answers 400 for a repeated value, an unknown sort or an unknown direction', () => {
      expect(() => list(['a', 'b'])).toThrow(BadRequestException);
      expect(() => list(undefined, ['a', 'b'])).toThrow(BadRequestException);
      expect(() => list(undefined, undefined, 'email')).toThrow(/sort must be one of: name, billType, sbu/);
      expect(() => list(undefined, undefined, ['name', 'sbu'])).toThrow(BadRequestException);
      expect(() => list(undefined, undefined, undefined, 'up')).toThrow(/dir must be one of: asc, desc/);
      expect(directory.listUsers).not.toHaveBeenCalled();
    });
  });

  it('serves the filter values to the PM of the request only', async () => {
    directory.centralRndValues.mockResolvedValue({ billTypes: ['Billed'], sbus: [] });
    await expect(controller.centralRndValues(pmReq)).resolves.toEqual({ billTypes: ['Billed'], sbus: [] });
    expect(directory.centralRndValues).toHaveBeenCalledWith(PM);
  });
});
