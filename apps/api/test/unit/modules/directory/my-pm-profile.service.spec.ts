import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MyPmProfileService } from '../../../../src/modules/directory/my-pm-profile.service.js';
import { MAX_PHOTO_BYTES } from '../../../../src/modules/directory/photo-data-url.js';

const row = { pmId: 'pm1', name: 'Ann', bio: null, photoPath: null, email: 'ann@x.com' };

describe('MyPmProfileService', () => {
  const prisma = { pm: { findUnique: vi.fn(), update: vi.fn() } };
  const service = new MyPmProfileService(prisma as never);

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.pm.findUnique.mockResolvedValue(row);
    prisma.pm.update.mockResolvedValue({ ...row, name: 'Ann B', bio: 'Hello' });
  });

  it('reads the own profile', async () => {
    await expect(service.getMine('pm1')).resolves.toEqual(row);
    expect(prisma.pm.findUnique.mock.calls[0]![0].where).toEqual({ pmId: 'pm1' });
  });

  it('answers not found for an unknown PM', async () => {
    prisma.pm.findUnique.mockResolvedValue(null);
    await expect(service.getMine('pm1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.updateMine('pm1', 'Ann', '')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('changes only name and bio, trimmed; an empty bio becomes null', async () => {
    await service.updateMine('pm1', '  Ann B ', '  Hello ');
    expect(prisma.pm.update.mock.calls[0]![0].data).toEqual({ name: 'Ann B', bio: 'Hello' });
    await service.updateMine('pm1', 'Ann', '   ');
    expect(prisma.pm.update.mock.calls[1]![0].data).toEqual({ name: 'Ann', bio: null });
  });

  it('refuses an empty or too long name and a too long bio', async () => {
    await expect(service.updateMine('pm1', '  ', '')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.updateMine('pm1', 'a'.repeat(101), '')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.updateMine('pm1', 'Ann', 'a'.repeat(1001))).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.pm.update).not.toHaveBeenCalled();
  });

  it('stores a small JPG, PNG or WebP picture and removes it again', async () => {
    const url = 'data:image/jpeg;base64,' + Buffer.from('tiny').toString('base64');
    await service.setPhoto('pm1', url);
    expect(prisma.pm.update.mock.calls[0]![0].data).toEqual({ photoPath: url });
    await service.removePhoto('pm1');
    expect(prisma.pm.update.mock.calls[1]![0].data).toEqual({ photoPath: null });
  });

  it('refuses a picture that is not an image data URL or is too big', async () => {
    const big = 'data:image/png;base64,' + Buffer.alloc(MAX_PHOTO_BYTES + 1).toString('base64');
    await expect(service.setPhoto('pm1', big)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setPhoto('pm1', 'data:image/svg+xml;base64,AAAA')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setPhoto('pm1', 'https://x.com/a.png')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setPhoto('pm1', '')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.pm.update).not.toHaveBeenCalled();
  });

  it('answers not found when the PM is gone', async () => {
    prisma.pm.findUnique.mockResolvedValue(null);
    await expect(service.removePhoto('pm1')).rejects.toBeInstanceOf(NotFoundException);
  });
});
