import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { ManualAttendanceResult } from '@bs23/contracts';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { LATE_AFTER_MINUTES, WEEKEND_DAYS } from '../calc/constants.js';
import { dayOfWeek, isValidYmd, todayDhaka } from '../calc/dhaka-date.js';
import type { AttendanceActor } from '../dto/erp-attendance.dto.js';
import { bodyObject, ymd, ymdToDate } from '../request-actor.js';

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export type { ManualAttendanceResult };

const minutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const timeToDate = (hhmm: string): Date => new Date(`1970-01-01T${hhmm}:00.000Z`);

@Injectable()
export class ManualAttendanceService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /**
   * POST /attendance/manual. A PM writes one attendance row for any user of the workspace, marked PM_ENTERED.
   * The ERP sync never changes such a row. A date that already has a row is refused (use a reconciliation).
   */
  async create(actor: AttendanceActor, body: unknown, now: Date = new Date()): Promise<ManualAttendanceResult> {
    if (actor.role !== 'PM') throw new ForbiddenException('Only a PM can enter attendance.');
    const b = bodyObject(body);
    const traineeUserId = typeof b['traineeUserId'] === 'string' ? b['traineeUserId'].trim() : '';
    const date = typeof b['date'] === 'string' ? b['date'] : '';
    const entry = typeof b['entry'] === 'string' ? b['entry'] : '';
    const exit = typeof b['exit'] === 'string' && b['exit'] !== '' ? b['exit'] : null;

    if (!traineeUserId || !isValidYmd(date) || !HHMM.test(entry)) {
      throw new BadRequestException('traineeUserId, date (YYYY-MM-DD) and entry (HH:MM) are required.');
    }
    if (exit !== null && !HHMM.test(exit)) throw new BadRequestException('exit must be HH:MM.');
    if (exit !== null && minutes(exit) <= minutes(entry)) throw new BadRequestException('Exit must be after entry.');
    if (date > todayDhaka(now)) throw new BadRequestException('The date cannot be in the future.');

    const { workspaceId } = actor;
    const user = await this.prisma.user.findFirst({
      where: { userId: traineeUserId, workspaceId },
      select: { userId: true, onboardDate: true, departureDate: true },
    });
    if (!user) throw new ForbiddenException('You do not have access to this trainee.');

    // A row on a day that is not a working day would be hidden by the day status, so it is refused.
    if (WEEKEND_DAYS.includes(dayOfWeek(date))) throw new BadRequestException('That day is a weekend.');
    const day = ymdToDate(date);
    const holiday = await this.prisma.publicHoliday.findFirst({ where: { workspaceId, date: day }, select: { id: true } });
    if (holiday) throw new BadRequestException('That day is a public holiday.');
    if ((user.onboardDate && date < ymd(user.onboardDate)) || (user.departureDate && date > ymd(user.departureDate))) {
      throw new BadRequestException('That day is outside the training period of this user.');
    }

    const existing = await this.prisma.attendance.findFirst({ where: { userId: traineeUserId, date: day }, select: { id: true } });
    if (existing) throw new ConflictException('A record already exists for this date. Use a reconciliation request instead.');

    const lateMinutes = Math.max(0, minutes(entry) - LATE_AFTER_MINUTES);
    const hours = exit === null ? null : Math.round(((minutes(exit) - minutes(entry)) / 60) * 10) / 10;
    let row: { id: string };
    try {
      row = await this.prisma.attendance.create({
        data: {
          workspaceId,
          userId: traineeUserId,
          date: day,
          entryTime: timeToDate(entry),
          exitTime: exit === null ? null : timeToDate(exit),
          hours,
          lateMinutes,
          source: 'PM_ENTERED',
          enteredById: actor.sub,
        },
        select: { id: true },
      });
    } catch (e) {
      // The unique index (userId, date) wins a race with the ERP sync or a second request.
      if ((e as { code?: string }).code === 'P2002') {
        throw new ConflictException('A record already exists for this date. Use a reconciliation request instead.');
      }
      throw e;
    }
    return { id: row.id, traineeUserId, date, entry, exit, hours, lateMinutes, source: 'PM_ENTERED' };
  }
}
