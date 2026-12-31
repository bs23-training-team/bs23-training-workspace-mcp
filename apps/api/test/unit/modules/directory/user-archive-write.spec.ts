import { ARCHIVE_NOTE_MAX, ARCHIVE_REASONS } from '@bs23/contracts';
import { BadRequestException, ConflictException } from '@nestjs/common';

import { archiveUserInTransaction, checkArchiveInput, type ArchiveTx } from '../../../../src/modules/directory/user-archive-write.js';

describe('checkArchiveInput', () => {
  it('takes a reason from the list and trims the note', () => {
    expect(checkArchiveInput('MOVED_TO_SBU', '  Moves to the SBU team.  ')).toEqual({ reason: 'MOVED_TO_SBU', note: 'Moves to the SBU team.' });
  });

  it.each(ARCHIVE_REASONS)('accepts the reason %s', (reason) => {
    expect(checkArchiveInput(reason, 'Note.').reason).toBe(reason);
  });

  it.each([[undefined], [null], [''], ['BORED'], [5], ['moved_to_sbu']])('refuses the reason %s with "Choose a reason."', (reason) => {
    expect(() => checkArchiveInput(reason, 'Note.')).toThrow(new BadRequestException('Choose a reason.'));
  });

  it.each([[undefined], [null], [''], ['   '], [5]])('refuses the note %s: a note is required', (note) => {
    expect(() => checkArchiveInput('OTHER', note)).toThrow(new BadRequestException('Write a note: why is this user archived?'));
  });

  it(`allows a note of ${ARCHIVE_NOTE_MAX} characters and refuses one more`, () => {
    expect(checkArchiveInput('OTHER', 'x'.repeat(ARCHIVE_NOTE_MAX)).note).toHaveLength(ARCHIVE_NOTE_MAX);
    expect(() => checkArchiveInput('OTHER', 'x'.repeat(ARCHIVE_NOTE_MAX + 1))).toThrow(new BadRequestException(`The note can be at most ${ARCHIVE_NOTE_MAX} characters.`));
  });
});

describe('archiveUserInTransaction', () => {
  const makeTx = () => {
    const tx = {
      user: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      feedbackVersion: { findFirst: vi.fn().mockResolvedValue({ version: 2 }), create: vi.fn().mockResolvedValue({}) },
    };
    return { tx, client: tx as unknown as ArchiveTx };
  };
  const args = { workspaceId: 'ws1', userId: 'BS23001', authorId: 'PM001', reason: 'MOVED_TO_SBU' as const, note: 'Moves to the SBU team.' };

  it('writes exactly what Archive user writes: the date, then the next version of the history, and nothing else', async () => {
    const { tx, client } = makeTx();
    const now = new Date('2026-12-30T10:00:00Z');
    await archiveUserInTransaction(client, { ...args, now });
    expect(Object.keys(tx).sort()).toEqual(['feedbackVersion', 'user']);
    expect(tx.user.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.user.updateMany.mock.calls[0]![0]).toEqual({ where: { userId: 'BS23001', workspaceId: 'ws1', archivedAt: null }, data: { archivedAt: now } });
    expect(tx.feedbackVersion.findFirst.mock.calls[0]![0]).toEqual({ where: { userId: 'BS23001' }, orderBy: { version: 'desc' }, select: { version: true } });
    expect(tx.feedbackVersion.create.mock.calls[0]![0]).toEqual({
      data: { workspaceId: 'ws1', userId: 'BS23001', authorId: 'PM001', version: 3, text: '[System] Archived - Moved to SBU. Moves to the SBU team.' },
    });
  });

  it.each([
    ['COMPLETED_TRAINING', 'Completed training'],
    ['MOVED_TO_SBU', 'Moved to SBU'],
    ['MOVED_TO_OTHER_SIDE', 'Moved to another side'],
    ['LEFT_COMPANY', 'Left the company'],
    ['OTHER', 'Other'],
  ] as const)('writes the words of the reason %s into the history', async (reason, words) => {
    const { tx, client } = makeTx();
    await archiveUserInTransaction(client, { ...args, reason });
    expect(tx.feedbackVersion.create.mock.calls[0]![0].data.text).toBe(`[System] Archived - ${words}. Moves to the SBU team.`);
  });

  it('starts the history at version 1 for a user who has none, and uses the current time when none is given', async () => {
    const { tx, client } = makeTx();
    tx.feedbackVersion.findFirst.mockResolvedValue(null);
    await archiveUserInTransaction(client, args);
    expect(tx.feedbackVersion.create.mock.calls[0]![0].data.version).toBe(1);
    expect(tx.user.updateMany.mock.calls[0]![0].data.archivedAt).toBeInstanceOf(Date);
  });

  it('answers 409 "This user is already archived." when the conditional write finds nobody, and writes no history', async () => {
    const { tx, client } = makeTx();
    tx.user.updateMany.mockResolvedValue({ count: 0 });
    await expect(archiveUserInTransaction(client, args)).rejects.toThrow(new ConflictException('This user is already archived.'));
    expect(tx.feedbackVersion.create).not.toHaveBeenCalled();
  });

  it('with `onlyResource` the write also needs the user to still be of that type, and the 409 names the user (many are archived at once)', async () => {
    const { tx, client } = makeTx();
    await archiveUserInTransaction(client, { ...args, onlyResource: 'CENTRAL_RND' });
    expect(tx.user.updateMany.mock.calls[0]![0].where).toEqual({ userId: 'BS23001', workspaceId: 'ws1', archivedAt: null, resource: 'CENTRAL_RND' });

    tx.user.updateMany.mockResolvedValue({ count: 0 });
    await expect(archiveUserInTransaction(client, { ...args, onlyResource: 'CENTRAL_RND' })).rejects.toThrow(
      new ConflictException('BS23001 is already archived or is no longer in this list.'),
    );
  });

  it('lets a failure of the history write reach the caller, so the caller\'s transaction rolls the archive back', async () => {
    const { tx, client } = makeTx();
    tx.feedbackVersion.create.mockRejectedValue(new Error('history failed'));
    await expect(archiveUserInTransaction(client, args)).rejects.toThrow('history failed');
  });
});
