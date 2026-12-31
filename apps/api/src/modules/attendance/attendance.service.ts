import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { computeDayStatuses } from './calc/day-status.js';
import { daysInclusive, isValidYmd, todayDhaka } from './calc/dhaka-date.js';
import {
  MAX_RANGE_DAYS,
  type AttendanceActor,
  type ErpAttendanceQuery,
  type ErpAttendanceResponse,
} from './dto/erp-attendance.dto.js';
import { ERP_CLIENT, type ErpClient } from './erp/erp.client.js';

const ymd = (d: Date): string => d.toISOString().slice(0, 10);
const ymdToDate = (s: string): Date => new Date(`${s}T00:00:00Z`);
// @db.Time(0) columns: Prisma returns the stored Dhaka clock time in the UTC fields of a 1970 date.
const hhmmss = (d: Date | null): string | null => (d ? d.toISOString().slice(11, 19) : null);

@Injectable()
export class AttendanceService {
  /** Replaceable clock (tests). */
  now: () => Date = () => new Date();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ERP_CLIENT) private readonly erp: ErpClient,
  ) {}

  /** GET /attendance/erp. Read only. Scope is decided here, never by the client. */
  async getErpAttendance(actor: AttendanceActor, query: ErpAttendanceQuery): Promise<ErpAttendanceResponse> {
    const { from, to } = this.parseRange(query);
    const { workspaceId } = actor;

    // Scope: a trainee reads only the own data (traineeId is ignored); a PM reads any user of the workspace (every PM sees every
    // user, docs/architecture.md section 4.3). Leave, reconciliation and PM-entered attendance are open to every PM of the workspace too.
    let userId: string;
    if (actor.role === 'USER') {
      userId = actor.sub;
    } else {
      if (!query.traineeId) throw new BadRequestException('traineeId is required for a PM.');
      userId = query.traineeId;
    }
    const user = await this.prisma.user.findFirst({
      where: { userId, workspaceId },
      select: { userId: true, name: true, attendanceMode: true, onboardDate: true, departureDate: true },
    });
    if (!user) throw new ForbiddenException('You do not have access to this trainee.');

    const range = { gte: ymdToDate(from), lte: ymdToDate(to) };
    const [rows, holidays, leave, mapping, lastRun, lastSucceeded] = await Promise.all([
      this.prisma.attendance.findMany({
        where: { workspaceId, userId, date: range },
        select: { date: true, entryTime: true, exitTime: true, hours: true, lateMinutes: true, isOfficeTrip: true, source: true },
      }),
      this.prisma.publicHoliday.findMany({ where: { workspaceId, date: range }, select: { date: true, name: true } }),
      this.prisma.leaveRequest.findMany({
        where: { workspaceId, userId, status: 'APPROVED', startDate: { lte: range.lte }, endDate: { gte: range.gte } },
        select: { startDate: true, endDate: true, status: true },
      }),
      this.prisma.identityMapping.findFirst({
        where: { workspaceId, userId, kind: 'ERP' },
        select: { id: true },
      }),
      this.prisma.syncRun.findFirst({
        where: { workspaceId, integrationKey: 'ERP' },
        orderBy: { startedAt: 'desc' },
        select: { status: true },
      }),
      this.prisma.syncRun.findFirst({
        where: { workspaceId, integrationKey: 'ERP', status: 'SUCCEEDED' },
        orderBy: { finishedAt: 'desc' },
        select: { finishedAt: true },
      }),
    ]);

    const lastSucceededAt = lastSucceeded?.finishedAt ?? null;
    const { days, summary } = computeDayStatuses({
      from,
      to,
      today: todayDhaka(this.now()),
      user: {
        onboardDate: ymd(user.onboardDate),
        departureDate: user.departureDate ? ymd(user.departureDate) : null,
        attendanceMode: user.attendanceMode,
      },
      hasErpMapping: mapping !== null,
      lastSuccessfulSyncAt: lastSucceededAt,
      attendance: rows.map((r) => ({
        date: ymd(r.date),
        source: r.source,
        isOfficeTrip: r.isOfficeTrip,
        entryTime: hhmmss(r.entryTime),
        exitTime: hhmmss(r.exitTime),
        hours: r.hours === null ? null : Number(r.hours),
        lateMinutes: r.lateMinutes,
      })),
      holidays: holidays.map((h) => ({ date: ymd(h.date), name: h.name })),
      leaveRequests: leave.map((l) => ({ startDate: ymd(l.startDate), endDate: ymd(l.endDate), status: l.status })),
    });

    return {
      sourceMode: this.erp.mode,
      trainee: { userId: user.userId, name: user.name },
      sync: { lastRunStatus: lastRun?.status ?? null, lastSucceededAt: lastSucceededAt?.toISOString() ?? null },
      days,
      summary,
    };
  }

  private parseRange(query: ErpAttendanceQuery): { from: string; to: string } {
    const { from, to } = query;
    if (!from || !to || !isValidYmd(from) || !isValidYmd(to)) {
      throw new BadRequestException('from and to must be valid dates in the form YYYY-MM-DD.');
    }
    if (from > to) throw new BadRequestException('from must not be after to.');
    if (daysInclusive(from, to) > MAX_RANGE_DAYS) {
      throw new BadRequestException(`The range must not be longer than ${MAX_RANGE_DAYS} days.`);
    }
    return { from, to };
  }
}
