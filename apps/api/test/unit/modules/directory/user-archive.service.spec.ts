import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { UserArchiveService } from '../../../../src/modules/directory/user-archive.service.js';

const PM = { pmId: 'PM001', workspaceId: 'ws1' };

describe('UserArchiveService', () => {
  const tx = {
    user: { updateMany: vi.fn() },
    feedbackVersion: { findFirst: vi.fn(), create: vi.fn() },
  };
  const prisma = { user: { findFirst: vi.fn() }, $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
  const profiles = { getProfile: vi.fn() };
  const service = new UserArchiveService(prisma as never, profiles as never);
  const input = { reason: 'MOVED_TO_SBU' as const, note: ' Moves to the SBU team. ' };

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.user.findFirst.mockResolvedValue({ archivedAt: null });
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    tx.feedbackVersion.findFirst.mockResolvedValue({ version: 2 });
    profiles.getProfile.mockResolvedValue({ userId: 'BS23001' });
  });

  it('archives the user and writes the reason and note into the history, without touching the identity tables', async () => {
    await expect(service.archiveUser(PM, 'BS23001', input)).resolves.toEqual({ userId: 'BS23001' });
    expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ userId: 'BS23001', workspaceId: 'ws1' });
    expect(tx.user.updateMany.mock.calls[0][0].where).toEqual({ userId: 'BS23001', workspaceId: 'ws1', archivedAt: null });
    expect(Object.keys(tx).sort()).toEqual(['feedbackVersion', 'user']);
    expect(tx.feedbackVersion.create.mock.calls[0][0].data).toEqual({
      workspaceId: 'ws1',
      userId: 'BS23001',
      authorId: 'PM001',
      version: 3,
      text: '[System] Archived - Moved to SBU. Moves to the SBU team.',
    });
  });

  it('needs a reason from the list and a note', async () => {
    await expect(service.archiveUser(PM, 'BS23001', { ...input, reason: 'BORED' as never })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.archiveUser(PM, 'BS23001', { ...input, note: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.archiveUser(PM, 'BS23001', { ...input, note: 'x'.repeat(501) })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is "not found" for a user of ANOTHER workspace and writes nothing', async () => {
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.archiveUser(PM, 'NOPE', input)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.user.findFirst.mock.calls[0][0].where).toEqual({ userId: 'NOPE', workspaceId: 'ws1' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('archives a user created by another PM of the same workspace', async () => {
    prisma.user.findFirst.mockResolvedValue({ pmId: 'PM002', archivedAt: null });
    await expect(service.archiveUser(PM, 'BS23002', input)).resolves.toEqual({ userId: 'BS23001' });
    expect(tx.user.updateMany.mock.calls[0][0].where).toEqual({ userId: 'BS23002', workspaceId: 'ws1', archivedAt: null });
  });

  it('answers 409 for a user who is already archived, also when another PM was faster', async () => {
    prisma.user.findFirst.mockResolvedValue({ archivedAt: new Date() });
    await expect(service.archiveUser(PM, 'BS23001', input)).rejects.toBeInstanceOf(ConflictException);
    prisma.user.findFirst.mockResolvedValue({ archivedAt: null });
    tx.user.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.archiveUser(PM, 'BS23001', input)).rejects.toBeInstanceOf(ConflictException);
  });
});
