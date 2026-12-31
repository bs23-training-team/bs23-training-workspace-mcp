import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { AttendanceActor } from '../../../../../src/modules/attendance/dto/erp-attendance.dto.js';
import { LeaveService } from '../../../../../src/modules/attendance/leave/leave.service.js';

// The notices of the leave flow: "Leave requested" to every PM of the workspace, "Leave decided" to the trainee. The Prisma client is
// mocked; the real transaction (a refused change leaves no notice) is covered by test/leave-notices.e2e-spec.ts.

const TRAINEE: AttendanceActor = { sub: 'BS1', workspaceId: 'w1', role: 'USER' };
const PM: AttendanceActor = { sub: 'PM001', workspaceId: 'w1', role: 'PM' };
const day = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

const row = (over: Record<string, unknown> = {}) => ({
  id: 'L1',
  userId: 'BS1',
  startDate: day('2026-11-25'),
  endDate: day('2026-11-26'),
  type: 'PERSONAL',
  reason: 'Family event',
  status: 'PENDING',
  createdAt: new Date('2026-11-24T04:00:00Z'),
  ...over,
});

function setup() {
  const tx = {
    leaveRequest: { create: vi.fn(), updateMany: vi.fn() },
    user: { findFirst: vi.fn() },
    leaveDecision: { create: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
    leaveRequest: { findFirst: vi.fn(), findMany: vi.fn() },
    user: { findMany: vi.fn().mockResolvedValue([{ userId: 'BS1', name: 'Trainee One' }]) },
    leaveDecision: { findMany: vi.fn().mockResolvedValue([]) },
    pm: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const notifications = { notifyAllPms: vi.fn().mockResolvedValue(2), notifyUser: vi.fn().mockResolvedValue(undefined) };
  const growth = { afterStreakChange: vi.fn().mockResolvedValue(undefined) };
  const service = new LeaveService(prisma as never, growth as never, notifications as never);
  return { service, tx, prisma, notifications, growth };
}

const REQUEST = { start: '2026-11-25', end: '2026-11-26', type: 'Personal', reason: 'Family event' };

describe('LeaveService.create: "Leave requested"', () => {
  it('tells every PM of the workspace once, in the transaction of the request, with the name, the dates, the type and the PM leave list link', async () => {
    const { service, tx, prisma, notifications } = setup();
    prisma.leaveRequest.findFirst.mockResolvedValue(null);
    tx.leaveRequest.create.mockResolvedValue(row());
    tx.user.findFirst.mockResolvedValue({ name: 'Trainee One' });

    await service.create(TRAINEE, REQUEST);

    expect(notifications.notifyAllPms).toHaveBeenCalledTimes(1);
    const [client, notice] = notifications.notifyAllPms.mock.calls[0]!;
    expect(client).toBe(tx);
    expect(notice).toEqual({
      workspaceId: 'w1',
      category: 'Leave requested',
      title: 'Leave requested',
      message: 'Trainee One asked for Personal leave from 2026-11-25 to 2026-11-26.',
      link: '/pm/attendance?tab=leave',
    });
    expect(notifications.notifyUser).not.toHaveBeenCalled();
  });

  it('names a one-day leave with "on <day>"', async () => {
    const { service, tx, prisma, notifications } = setup();
    prisma.leaveRequest.findFirst.mockResolvedValue(null);
    tx.leaveRequest.create.mockResolvedValue(row({ endDate: day('2026-11-25'), type: 'ANNUAL' }));
    tx.user.findFirst.mockResolvedValue({ name: 'Trainee One' });

    await service.create(TRAINEE, { ...REQUEST, end: '2026-11-25', type: 'Annual' });

    expect(notifications.notifyAllPms.mock.calls[0]![1].message).toBe('Trainee One asked for Annual leave on 2026-11-25.');
  });

  it.each([
    ['a start that is not a date', { ...REQUEST, start: 'tomorrow' }],
    ['an end before the start', { ...REQUEST, start: '2026-11-27' }],
    ['an unknown type', { ...REQUEST, type: 'Holiday' }],
    ['no reason', { ...REQUEST, reason: '   ' }],
  ])('sends nothing for %s', async (_name, body) => {
    const { service, prisma, notifications } = setup();
    await expect(service.create(TRAINEE, body)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(notifications.notifyAllPms).not.toHaveBeenCalled();
  });

  it('sends nothing when the dates overlap an open request (409)', async () => {
    const { service, prisma, notifications } = setup();
    prisma.leaveRequest.findFirst.mockResolvedValue({ id: 'L0' });
    await expect(service.create(TRAINEE, REQUEST)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(notifications.notifyAllPms).not.toHaveBeenCalled();
  });

  it('a failing notice fails the request: it runs inside the transaction, so the request is rolled back', async () => {
    const { service, tx, prisma, notifications } = setup();
    prisma.leaveRequest.findFirst.mockResolvedValue(null);
    tx.leaveRequest.create.mockResolvedValue(row());
    tx.user.findFirst.mockResolvedValue({ name: 'Trainee One' });
    notifications.notifyAllPms.mockRejectedValue(new Error('notice failed'));

    await expect(service.create(TRAINEE, REQUEST)).rejects.toThrow('notice failed');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});

describe('LeaveService.decide: "Leave decided"', () => {
  const approve = { approve: true, note: 'Enjoy your leave' };

  function pending(over: Record<string, unknown> = {}) {
    const ctx = setup();
    ctx.prisma.leaveRequest.findFirst.mockResolvedValue(row(over));
    ctx.tx.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
    return ctx;
  }

  it('tells the trainee once, in the transaction of the decision, that the leave was approved, with the dates and the PM note', async () => {
    const { service, tx, notifications, growth } = pending();

    await service.decide(PM, 'L1', approve);

    expect(notifications.notifyUser).toHaveBeenCalledTimes(1);
    const [client, notice] = notifications.notifyUser.mock.calls[0]!;
    expect(client).toBe(tx);
    expect(notice).toEqual({
      workspaceId: 'w1',
      userId: 'BS1',
      category: 'Leave decided',
      title: 'Leave decided',
      message: 'Your Personal leave from 2026-11-25 to 2026-11-26 was approved. Note from your PM: Enjoy your leave',
      link: '/trainee/erp?tab=leave',
    });
    expect(notifications.notifyAllPms).not.toHaveBeenCalled();
    expect(growth.afterStreakChange).toHaveBeenCalledWith('w1', 'BS1');
  });

  it('says declined for a decline, and a decline changes no streak', async () => {
    const { service, notifications, growth } = pending({ endDate: day('2026-11-25'), type: 'OTHER_APPROVED' });

    await service.decide(PM, 'L1', { approve: false, note: 'Not during the exam week' });

    expect(notifications.notifyUser).toHaveBeenCalledTimes(1);
    expect(notifications.notifyUser.mock.calls[0]![1].message).toBe(
      'Your Other approved leave on 2026-11-25 was declined. Note from your PM: Not during the exam week',
    );
    expect(growth.afterStreakChange).not.toHaveBeenCalled();
  });

  it.each([
    ['no approve decision', { note: 'ok' }],
    ['no note', { approve: true, note: '  ' }],
  ])('sends nothing for %s', async (_name, body) => {
    const { service, prisma, notifications } = pending();
    await expect(service.decide(PM, 'L1', body)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(notifications.notifyUser).not.toHaveBeenCalled();
  });

  it('sends nothing for a request that does not exist in the workspace (404)', async () => {
    const { service, prisma, notifications } = setup();
    prisma.leaveRequest.findFirst.mockResolvedValue(null);
    await expect(service.decide(PM, 'nope', approve)).rejects.toBeInstanceOf(NotFoundException);
    expect(notifications.notifyUser).not.toHaveBeenCalled();
  });

  it('sends nothing for a request that was already decided (409)', async () => {
    const { service, prisma, notifications } = pending({ status: 'APPROVED' });
    await expect(service.decide(PM, 'L1', approve)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(notifications.notifyUser).not.toHaveBeenCalled();
  });

  it('sends nothing when a second PM decided at the same moment (409)', async () => {
    const { service, tx, notifications, growth } = pending();
    tx.leaveRequest.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.decide(PM, 'L1', approve)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.leaveDecision.create).not.toHaveBeenCalled();
    expect(notifications.notifyUser).not.toHaveBeenCalled();
    expect(growth.afterStreakChange).not.toHaveBeenCalled();
  });

  it('a failing notice fails the decision: it runs inside the transaction, so the decision is rolled back and no streak is touched', async () => {
    const { service, notifications, growth } = pending();
    notifications.notifyUser.mockRejectedValue(new Error('notice failed'));
    await expect(service.decide(PM, 'L1', approve)).rejects.toThrow('notice failed');
    expect(growth.afterStreakChange).not.toHaveBeenCalled();
  });
});
