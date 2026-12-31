import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { GrowthTriggersService } from '../../growth-core/index.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { daysInclusive, isValidYmd } from '../calc/dhaka-date.js';
import type { AttendanceActor } from '../dto/erp-attendance.dto.js';
import { bodyObject, cleanText, ymd, ymdToDate } from '../request-actor.js';
import {
  LEAVE_STATUSES,
  LEAVE_TYPE_FROM_LABEL,
  LEAVE_TYPE_LABELS,
  type LeaveItem,
  type LeaveStatus,
  type LeaveTypeDb,
  type LeaveTypeLabel,
} from './leave.dto.js';

interface LeaveRow {
  id: string;
  userId: string;
  startDate: Date;
  endDate: Date;
  type: LeaveTypeDb;
  reason: string;
  status: LeaveStatus;
  createdAt: Date;
}
interface DecisionRow {
  leaveRequestId: string;
  decidedById: string;
  outcome: 'APPROVED' | 'DECLINED';
  note: string;
  decidedAt: Date;
}

const LEAVE_SELECT = { id: true, userId: true, startDate: true, endDate: true, type: true, reason: true, status: true, createdAt: true } as const;
/** The PM page opens on its "Leave requests" tab, the trainee page on its "Leave" tab. */
const PM_LEAVE_LIST_LINK = '/pm/attendance?tab=leave';
const TRAINEE_LEAVE_LINK = '/trainee/erp?tab=leave';

/** "on 2026-11-25" for one day, "from 2026-11-25 to 2026-11-26" for a longer leave. */
function period(start: string, end: string): string {
  return start === end ? `on ${start}` : `from ${start} to ${end}`;
}

const DECISION_SELECT = { leaveRequestId: true, decidedById: true, outcome: true, note: true, decidedAt: true } as const;

@Injectable()
export class LeaveService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(GrowthTriggersService) private readonly growthTriggers: GrowthTriggersService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  /** POST /leave. A trainee asks for leave for the own user only. */
  async create(actor: AttendanceActor, body: unknown): Promise<LeaveItem> {
    const b = bodyObject(body);
    const start = b['start'];
    const end = b['end'];
    if (typeof start !== 'string' || !isValidYmd(start)) throw new BadRequestException('start must be a valid date (YYYY-MM-DD).');
    if (typeof end !== 'string' || !isValidYmd(end)) throw new BadRequestException('end must be a valid date (YYYY-MM-DD).');
    if (start > end) throw new BadRequestException('End date cannot precede start date');
    const typeLabel = b['type'];
    if (typeof typeLabel !== 'string' || !Object.hasOwn(LEAVE_TYPE_FROM_LABEL, typeLabel)) {
      throw new BadRequestException("type must be 'Personal', 'Annual' or 'Other approved'.");
    }
    const reason = cleanText(b['reason'], 1000); // 1000 characters: input hygiene, not a business rule
    if (!reason) throw new BadRequestException('Give a reason for your leave (1 to 1000 characters).');

    const { workspaceId, sub: userId } = actor;
    const overlap = await this.prisma.leaveRequest.findFirst({
      where: {
        workspaceId,
        userId,
        status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: ymdToDate(end) },
        endDate: { gte: ymdToDate(start) },
      },
      select: { id: true },
    });
    if (overlap) throw new ConflictException('You already have a pending or approved leave request in these dates.');

    // The request and the notice to every PM of the workspace are ONE transaction: no notice for a request that was refused, and
    // no request the PMs are never told about.
    const row = await this.prisma.$transaction(async (tx) => {
      const created = (await tx.leaveRequest.create({
        data: { workspaceId, userId, startDate: ymdToDate(start), endDate: ymdToDate(end), type: LEAVE_TYPE_FROM_LABEL[typeLabel as LeaveTypeLabel], reason },
        select: LEAVE_SELECT,
      })) as LeaveRow;
      const trainee = await tx.user.findFirst({ where: { userId, workspaceId }, select: { name: true } });
      await this.notifications.notifyAllPms(tx, {
        workspaceId,
        category: 'Leave requested',
        title: 'Leave requested',
        message: `${trainee?.name ?? userId} asked for ${LEAVE_TYPE_LABELS[created.type]} leave ${period(start, end)}.`,
        link: PM_LEAVE_LIST_LINK,
      });
      return created;
    });
    return (await this.toItems(workspaceId, [row]))[0]!;
  }

  /** GET /leave/mine. */
  async listMine(actor: AttendanceActor): Promise<{ items: LeaveItem[] }> {
    const rows = (await this.prisma.leaveRequest.findMany({
      where: { workspaceId: actor.workspaceId, userId: actor.sub },
      orderBy: { createdAt: 'desc' },
      select: LEAVE_SELECT,
    })) as LeaveRow[];
    return { items: await this.toItems(actor.workspaceId, rows) };
  }

  /** GET /leave. A PM sees the requests of every user of the workspace. */
  async listForPm(actor: AttendanceActor, status?: string): Promise<{ items: LeaveItem[] }> {
    if (status !== undefined && !LEAVE_STATUSES.includes(status as LeaveStatus)) {
      throw new BadRequestException('status must be PENDING, APPROVED or DECLINED.');
    }
    const { workspaceId } = actor;
    const rows = (await this.prisma.leaveRequest.findMany({
      where: { workspaceId, ...(status ? { status: status as LeaveStatus } : {}) },
      orderBy: { createdAt: 'desc' },
      select: LEAVE_SELECT,
    })) as LeaveRow[];
    return { items: await this.toItems(workspaceId, rows) };
  }

  /** PATCH /leave/:id/decision. Approve or decline once, with a note. */
  async decide(actor: AttendanceActor, id: string, body: unknown): Promise<LeaveItem> {
    const b = bodyObject(body);
    if (typeof b['approve'] !== 'boolean') throw new BadRequestException('approve must be true (approve) or false (decline).');
    const outcome = b['approve'] ? 'APPROVED' : 'DECLINED';
    const note = cleanText(b['note'], 500);
    if (!note) throw new BadRequestException('A note is required for the decision (1 to 500 characters).');

    const { workspaceId } = actor;
    const request = (await this.prisma.leaveRequest.findFirst({ where: { id, workspaceId }, select: LEAVE_SELECT })) as LeaveRow | null;
    if (!request) throw new NotFoundException('Leave request not found.');
    // Scope: the workspace (the lookup above). Any PM of the workspace may decide; another workspace's request is "not found".
    if (request.status !== 'PENDING') throw new ConflictException('This leave request has already been decided.');

    await this.prisma.$transaction(async (tx) => {
      // The status filter makes a concurrent second decision fail instead of overwriting the first.
      const changed = await tx.leaveRequest.updateMany({ where: { id, workspaceId, status: 'PENDING' }, data: { status: outcome } });
      if (changed.count !== 1) throw new ConflictException('This leave request has already been decided.');
      await tx.leaveDecision.create({ data: { workspaceId, leaveRequestId: id, decidedById: actor.sub, outcome, note } });
      // The decision and the trainee's notice are ONE transaction. The note is required, so the notice always carries it.
      await this.notifications.notifyUser(tx, {
        workspaceId,
        userId: request.userId,
        category: 'Leave decided',
        title: 'Leave decided',
        message: `Your ${LEAVE_TYPE_LABELS[request.type]} leave ${period(ymd(request.startDate), ymd(request.endDate))} was ${outcome === 'APPROVED' ? 'approved' : 'declined'}. Note from your PM: ${note}`,
        link: TRAINEE_LEAVE_LINK,
      });
    });

    // Approved leave freezes days of the user's streak. growth-core reads the saved leave, so this runs after the
    // transaction. It never throws and is safe to call twice (growth-core). A decline changes no streak.
    if (outcome === 'APPROVED') {
      await this.growthTriggers.afterStreakChange(workspaceId, request.userId);
    }

    const fresh = (await this.prisma.leaveRequest.findFirst({ where: { id, workspaceId }, select: LEAVE_SELECT })) as LeaveRow;
    return (await this.toItems(workspaceId, [fresh]))[0]!;
  }

  /** Adds user names and decisions. Only userName and decidedByName leave the server (no e-mail). */
  private async toItems(workspaceId: string, rows: LeaveRow[]): Promise<LeaveItem[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [users, decisions] = await Promise.all([
      this.prisma.user.findMany({ where: { workspaceId, userId: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { userId: true, name: true } }),
      this.prisma.leaveDecision.findMany({ where: { workspaceId, leaveRequestId: { in: ids } }, select: DECISION_SELECT }) as Promise<DecisionRow[]>,
    ]);
    const pms = decisions.length
      ? await this.prisma.pm.findMany({ where: { workspaceId, pmId: { in: [...new Set(decisions.map((d) => d.decidedById))] } }, select: { pmId: true, name: true } })
      : [];
    const userName = new Map(users.map((u: { userId: string; name: string }) => [u.userId, u.name]));
    const pmName = new Map(pms.map((p: { pmId: string; name: string }) => [p.pmId, p.name]));
    const decisionOf = new Map(decisions.map((d) => [d.leaveRequestId, d]));
    return rows.map((r) => {
      const d = decisionOf.get(r.id);
      return {
        id: r.id,
        traineeUserId: r.userId,
        traineeName: userName.get(r.userId) ?? r.userId,
        start: ymd(r.startDate),
        end: ymd(r.endDate),
        days: daysInclusive(ymd(r.startDate), ymd(r.endDate)),
        type: LEAVE_TYPE_LABELS[r.type],
        reason: r.reason,
        status: r.status,
        review: d ? d.note : null,
        reviewerId: d ? d.decidedById : null,
        reviewerName: d ? (pmName.get(d.decidedById) ?? d.decidedById) : null,
        reviewedAt: d ? d.decidedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      };
    });
  }
}
