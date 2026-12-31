import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';

import { AssessmentService } from '../../../../src/modules/assessment/assessment.service.js';

const PM = { sub: 'PM001', workspaceId: 'W1', role: 'PM' } as never;
const TRAINEE = { sub: 'BS23001', workspaceId: 'W1', role: 'USER' } as never;

const GRADED_PREVIOUS = { id: 'EV1', version: 1, status: 'SUBMITTED', marksObtained: 30, intake: { goals: 'x' } };

type Options = {
  pending?: unknown;
  previous?: unknown;
  decided?: unknown[];
  already?: unknown;
};

function setup(options: Options = {}) {
  const has = <K extends keyof Options>(key: K, fallback: Options[K]) => (key in options ? options[key] : fallback);
  const tx = {
    retakeRequest: {
      findFirst: vi.fn(async (args: { where: { status?: string } }) =>
        args.where.status === 'PENDING' ? has('pending', { userId: 'BS23001' }) : has('already', { id: 'R1', status: 'USED', expertiseVersion: { id: 'EV2' } }),
      ),
      updateManyAndReturn: vi.fn(async (args: { data: { status: string } }) =>
        has('pending', { userId: 'BS23001' }) ? [{ id: 'R1', userId: 'BS23001', status: args.data.status }] : [],
      ),
    },
    expertiseVersion: {
      findFirst: vi.fn(async () => has('previous', GRADED_PREVIOUS)),
      update: vi.fn(async () => ({})),
      create: vi.fn(async () => ({ id: 'EV2' })),
    },
  };
  const prisma = { $transaction: vi.fn(async (work: (t: unknown) => unknown) => work(tx)) };
  const notifications = { notifyUser: vi.fn(async (..._args: unknown[]) => undefined), notifyAllPms: vi.fn(async (..._args: unknown[]) => 0) };
  const service = new AssessmentService(prisma as never, notifications as never, {} as never);
  return { service, tx, prisma, notifications };
}

describe('AssessmentService.decideRetake: the "Retake decided" notice', () => {
  it('approve: tells the trainee once, in the same transaction, with the link to the About you form', async () => {
    const s = setup();
    const result = await s.service.decideRetake(PM, 'R1', { approve: true });

    expect(result).toMatchObject({ id: 'R1', status: 'USED' });
    expect(s.notifications.notifyUser).toHaveBeenCalledTimes(1);
    expect(s.notifications.notifyUser).toHaveBeenCalledWith(s.tx, {
      workspaceId: 'W1',
      userId: 'BS23001',
      category: 'Retake decided',
      title: 'Retake decided',
      message: 'Your PM approved your assessment retake request. Fill in the About you form to start the retake.',
      link: '/trainee/onboarding',
      retakeRequestId: 'R1',
    });
    expect(s.notifications.notifyAllPms).not.toHaveBeenCalled();
    expect(s.tx.expertiseVersion.create).toHaveBeenCalledTimes(1);
  });

  it('decline: tells the trainee once, says declined, and links to the trainee assessment page', async () => {
    const s = setup();
    const result = await s.service.decideRetake(PM, 'R1', { approve: false });

    expect(result).toEqual({ id: 'R1', status: 'REJECTED', expertiseVersion: null });
    expect(s.notifications.notifyUser).toHaveBeenCalledTimes(1);
    expect(s.notifications.notifyUser).toHaveBeenCalledWith(s.tx, {
      workspaceId: 'W1',
      userId: 'BS23001',
      category: 'Retake decided',
      title: 'Retake decided',
      message: 'Your PM declined your assessment retake request.',
      link: '/trainee/skill-analysis',
      retakeRequestId: 'R1',
    });
    expect(s.tx.expertiseVersion.create).not.toHaveBeenCalled();
  });

  it('sends nothing when a trainee tries to decide (403)', async () => {
    const s = setup();
    await expect(s.service.decideRetake(TRAINEE, 'R1', { approve: true })).rejects.toBeInstanceOf(ForbiddenException);
    expect(s.notifications.notifyUser).not.toHaveBeenCalled();
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([[null], [{}], [{ approve: 'yes' }], [{ approve: 1 }]])('sends nothing when approve is not true or false (%j)', async (body) => {
    const s = setup();
    await expect(s.service.decideRetake(PM, 'R1', body)).rejects.toBeInstanceOf(BadRequestException);
    expect(s.notifications.notifyUser).not.toHaveBeenCalled();
  });

  it('sends nothing when the request is not found (404)', async () => {
    const s = setup({ pending: null, already: null });
    await expect(s.service.decideRetake(PM, 'R9', { approve: false })).rejects.toBeInstanceOf(NotFoundException);
    expect(s.notifications.notifyUser).not.toHaveBeenCalled();
  });

  it('sends nothing when the request was already decided: the first decision keeps its one notice', async () => {
    const s = setup({ pending: null });
    const result = await s.service.decideRetake(PM, 'R1', { approve: false });
    expect(result).toMatchObject({ id: 'R1', status: 'USED' });
    expect(s.notifications.notifyUser).not.toHaveBeenCalled();
  });

  it('approve with an ungraded previous assessment is refused (409) and the notice is part of the transaction that fails', async () => {
    const s = setup({ previous: { ...GRADED_PREVIOUS, marksObtained: null } });
    await expect(s.service.decideRetake(PM, 'R1', { approve: true })).rejects.toBeInstanceOf(ConflictException);
    // The notice was written through the SAME transaction client, so the database rolls it back with the decision.
    expect(s.notifications.notifyUser).toHaveBeenCalledTimes(1);
    expect(s.notifications.notifyUser.mock.calls[0]![0]).toBe(s.tx);
    expect(s.tx.expertiseVersion.create).not.toHaveBeenCalled();
  });

  it('a notice that fails fails the decision (nothing is created after it)', async () => {
    const s = setup();
    s.notifications.notifyUser.mockRejectedValueOnce(new Error('notice failed'));
    await expect(s.service.decideRetake(PM, 'R1', { approve: true })).rejects.toThrow('notice failed');
    expect(s.tx.expertiseVersion.create).not.toHaveBeenCalled();
  });
});

describe('AssessmentService.inbox: the trainee does not see one decision twice', () => {
  const at = new Date('2026-12-20T10:00:00Z');

  function inboxSetup(requests: unknown[], saved: unknown[]) {
    const prisma = {
      retakeRequest: { findMany: vi.fn(async () => requests) },
      notification: { findMany: vi.fn(async () => saved) },
    };
    const service = new AssessmentService(prisma as never, {} as never, {} as never);
    return { service, prisma };
  }

  it('a decision that has its saved notice is left out, a pending request is still worked out', async () => {
    const s = inboxSetup(
      [
        { id: 'R2', status: 'PENDING', createdAt: at, decidedAt: null },
        { id: 'R1', status: 'REJECTED', createdAt: at, decidedAt: at },
      ],
      [{ retakeRequestId: 'R1' }],
    );
    const items = (await s.service.inbox(TRAINEE)) as { id: string; title: string }[];

    expect(items.map((i) => i.title)).toEqual(['Retake request sent']);
    expect(s.prisma.notification.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'W1', userId: 'BS23001', category: 'Retake decided', retakeRequestId: { in: ['R1'] } },
      select: { retakeRequestId: true },
    });
  });

  it('a decision made before the notice existed (no saved notice) is still shown', async () => {
    const s = inboxSetup(
      [
        { id: 'R1', status: 'USED', createdAt: at, decidedAt: at },
        { id: 'R0', status: 'REJECTED', createdAt: at, decidedAt: at },
      ],
      [],
    );
    const items = (await s.service.inbox(TRAINEE)) as { title: string }[];
    expect(items.map((i) => i.title).toSorted()).toEqual(['Retake approved', 'Retake rejected']);
  });

  it('with only a pending request it does not even look for saved notices', async () => {
    const s = inboxSetup([{ id: 'R2', status: 'PENDING', createdAt: at, decidedAt: null }], []);
    const items = (await s.service.inbox(TRAINEE)) as { title: string }[];
    expect(items.map((i) => i.title)).toEqual(['Retake request sent']);
    expect(s.prisma.notification.findMany).not.toHaveBeenCalled();
  });
});
