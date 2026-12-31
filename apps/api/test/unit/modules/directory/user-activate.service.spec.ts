import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { UserActivateService } from '../../../../src/modules/directory/user-activate.service.js';

const PM = { pmId: 'PM001', workspaceId: 'ws1' };
const iso = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const day = (d: string) => new Date(`${d}T00:00:00Z`);

describe('UserActivateService', () => {
  const tx = { user: { updateMany: vi.fn() }, feedbackVersion: { findFirst: vi.fn(), create: vi.fn() } };
  const prisma = { user: { findFirst: vi.fn() }, $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
  const profiles = { getProfile: vi.fn() };
  const service = new UserActivateService(prisma as never, profiles as never);
  const row = (over: Record<string, unknown> = {}) => ({ archivedAt: new Date(), onboardDate: day('2026-01-01'), departureDate: day(iso(-3)), ...over });

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.user.findFirst.mockResolvedValue(row());
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    tx.feedbackVersion.findFirst.mockResolvedValue({ version: 4 });
    profiles.getProfile.mockResolvedValue({ userId: 'BS23001' });
  });

  it('brings a user whose departure date has passed back with a new departure date, and writes the history', async () => {
    const later = iso(30);
    await expect(service.activateUser(PM, 'BS23001', { departureDate: later })).resolves.toEqual({ userId: 'BS23001' });
    expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ userId: 'BS23001', workspaceId: 'ws1' });
    expect(tx.user.updateMany.mock.calls[0][0].data).toEqual({ archivedAt: null, departureDate: day(later) });
    expect(tx.user.updateMany.mock.calls[0][0].data).not.toHaveProperty('autoFilledFields'); // only Edit user clears the incomplete mark
    expect(tx.feedbackVersion.create.mock.calls[0][0].data).toMatchObject({ authorId: 'PM001', version: 5, text: `[System] Activated. Departure date ${later}.` });
  });

  it('keeps the departure date of a user archived by hand before it', async () => {
    const future = iso(20);
    prisma.user.findFirst.mockResolvedValue(row({ departureDate: day(future) }));
    await service.activateUser(PM, 'BS23001', {});
    expect(tx.user.updateMany.mock.calls[0][0].data.departureDate).toEqual(day(future));
  });

  it('needs a new departure date after today when the old one has passed or is not set', async () => {
    await expect(service.activateUser(PM, 'BS23001', {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.activateUser(PM, 'BS23001', { departureDate: iso(-1) })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.activateUser(PM, 'BS23001', { departureDate: 'tomorrow' })).rejects.toBeInstanceOf(BadRequestException);
    prisma.user.findFirst.mockResolvedValue(row({ departureDate: null }));
    await expect(service.activateUser(PM, 'BS23001', {})).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('activates a user created by another PM of the same workspace', async () => {
    prisma.user.findFirst.mockResolvedValue(row({ pmId: 'PM002' }));
    await expect(service.activateUser(PM, 'BS23002', { departureDate: iso(9) })).resolves.toEqual({ userId: 'BS23001' });
    expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ userId: 'BS23002', workspaceId: 'ws1' });
  });

  it('is "not found" for a user of ANOTHER workspace and writes nothing', async () => {
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.activateUser(PM, 'X', { departureDate: iso(9) })).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers 409 when not archived or already activated', async () => {
    prisma.user.findFirst.mockResolvedValue(row({ archivedAt: null }));
    await expect(service.activateUser(PM, 'BS23001', { departureDate: iso(9) })).rejects.toBeInstanceOf(ConflictException);
    prisma.user.findFirst.mockResolvedValue(row());
    tx.user.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.activateUser(PM, 'BS23001', { departureDate: iso(9) })).rejects.toBeInstanceOf(ConflictException);
  });
});
