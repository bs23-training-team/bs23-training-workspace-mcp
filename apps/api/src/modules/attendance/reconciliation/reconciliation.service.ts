import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { isValidYmd, todayDhaka } from '../calc/dhaka-date.js';
import type { AttendanceActor } from '../dto/erp-attendance.dto.js';
import { bodyObject, cleanText, ymd, ymdToDate } from '../request-actor.js';
import { RECON_STATUSES, type ReconItem, type ReconciliationStatus } from './reconciliation.dto.js';

interface ReconRow {
  id: string;
  userId: string;
  reason: string;
  status: ReconciliationStatus;
  resolvedById: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
}

const RECON_SELECT = { id: true, userId: true, reason: true, status: true, resolvedById: true, resolvedAt: true, createdAt: true } as const;

@Injectable()
export class ReconciliationService {
  /** Replaceable clock (tests). */
  now: () => Date = () => new Date();

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** POST /reconciliation. A trainee asks to correct attendance for some past dates of the own user. */
  async create(actor: AttendanceActor, body: unknown): Promise<ReconItem> {
    const b = bodyObject(body);
    const dates = b['dates'];
    if (!Array.isArray(dates) || dates.length < 1) {
      throw new BadRequestException('Select at least one date.');
    }
    const today = todayDhaka(this.now());
    for (const d of dates) {
      if (typeof d !== 'string' || !isValidYmd(d)) throw new BadRequestException('Every date must be a valid date (YYYY-MM-DD).');
      if (d > today) throw new BadRequestException('A date must not be in the future.');
    }
    const unique = [...new Set(dates as string[])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (unique.length !== dates.length) throw new BadRequestException('dates must not contain duplicates.');
    const reason = cleanText(b['reason'], 1000); // 1000 characters: input hygiene, not a business rule
    if (!reason) throw new BadRequestException('Give a reason for the correction (1 to 1000 characters).');

    const { workspaceId, sub: userId } = actor;
    const open = await this.prisma.reconciliationRequest.findMany({ where: { workspaceId, userId, status: 'OPEN' }, select: { id: true } });
    if (open.length > 0) {
      const clash = await this.prisma.reconciliationDate.findFirst({
        where: { workspaceId, requestId: { in: open.map((o: { id: string }) => o.id) }, date: { in: unique.map(ymdToDate) } },
        select: { id: true },
      });
      if (clash) throw new ConflictException('One of these dates is already in an open reconciliation request.');
    }

    const row = (await this.prisma.reconciliationRequest.create({
      data: { workspaceId, userId, reason, reconciliationDates: { create: unique.map((d) => ({ workspaceId, date: ymdToDate(d) })) } },
      select: RECON_SELECT,
    })) as ReconRow;
    return (await this.toItems(workspaceId, [row]))[0]!;
  }

  /** GET /reconciliation/mine. */
  async listMine(actor: AttendanceActor): Promise<{ items: ReconItem[] }> {
    const rows = (await this.prisma.reconciliationRequest.findMany({
      where: { workspaceId: actor.workspaceId, userId: actor.sub },
      orderBy: { createdAt: 'desc' },
      select: RECON_SELECT,
    })) as ReconRow[];
    return { items: await this.toItems(actor.workspaceId, rows) };
  }

  /** GET /reconciliation. A PM sees the requests of every user of the workspace. */
  async listForPm(actor: AttendanceActor, status?: string): Promise<{ items: ReconItem[] }> {
    if (status !== undefined && !RECON_STATUSES.includes(status as ReconciliationStatus)) {
      throw new BadRequestException('status must be OPEN or RESOLVED.');
    }
    const { workspaceId } = actor;
    const rows = (await this.prisma.reconciliationRequest.findMany({
      where: { workspaceId, ...(status ? { status: status as ReconciliationStatus } : {}) },
      orderBy: { createdAt: 'desc' },
      select: RECON_SELECT,
    })) as ReconRow[];
    return { items: await this.toItems(workspaceId, rows) };
  }

  /** PATCH /reconciliation/:id/resolve. Marks the request resolved. It does not change attendance rows. */
  async resolve(actor: AttendanceActor, id: string): Promise<ReconItem> {
    const { workspaceId } = actor;
    const request = (await this.prisma.reconciliationRequest.findFirst({ where: { id, workspaceId }, select: RECON_SELECT })) as ReconRow | null;
    if (!request) throw new NotFoundException('Reconciliation request not found.');
    if (request.status !== 'OPEN') throw new ConflictException('This reconciliation request is already resolved.');

    // The status filter makes a concurrent second resolve fail instead of overwriting the first.
    const changed = await this.prisma.reconciliationRequest.updateMany({
      where: { id, workspaceId, status: 'OPEN' },
      data: { status: 'RESOLVED', resolvedById: actor.sub, resolvedAt: this.now() },
    });
    if (changed.count !== 1) throw new ConflictException('This reconciliation request is already resolved.');

    const fresh = (await this.prisma.reconciliationRequest.findFirst({ where: { id, workspaceId }, select: RECON_SELECT })) as ReconRow;
    return (await this.toItems(workspaceId, [fresh]))[0]!;
  }

  private async toItems(workspaceId: string, rows: ReconRow[]): Promise<ReconItem[]> {
    if (rows.length === 0) return [];
    const [users, dateRows] = await Promise.all([
      this.prisma.user.findMany({ where: { workspaceId, userId: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { userId: true, name: true } }),
      this.prisma.reconciliationDate.findMany({ where: { workspaceId, requestId: { in: rows.map((r) => r.id) } }, select: { requestId: true, date: true } }) as Promise<
        { requestId: string; date: Date }[]
      >,
    ]);
    const resolverIds = [...new Set(rows.map((r) => r.resolvedById).filter((x): x is string => x !== null))];
    const pms = resolverIds.length ? await this.prisma.pm.findMany({ where: { workspaceId, pmId: { in: resolverIds } }, select: { pmId: true, name: true } }) : [];
    const userName = new Map(users.map((u: { userId: string; name: string }) => [u.userId, u.name]));
    const pmName = new Map(pms.map((p: { pmId: string; name: string }) => [p.pmId, p.name]));
    return rows.map((r) => {
      const dates = dateRows.filter((d) => d.requestId === r.id).map((d) => ymd(d.date)).sort();
      return {
        id: r.id,
        traineeUserId: r.userId,
        traineeName: userName.get(r.userId) ?? r.userId,
        dates,
        recordRef: `dates:${dates.join(',')}`,
        reason: r.reason,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
        resolvedById: r.resolvedById,
        resolvedByName: r.resolvedById ? (pmName.get(r.resolvedById) ?? r.resolvedById) : null,
      };
    });
  }
}
