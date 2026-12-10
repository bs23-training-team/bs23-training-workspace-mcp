import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { daysInclusive, isValidYmd } from '../calc/dhaka-date.js';
import { MAX_RANGE_DAYS, type AttendanceActor } from '../dto/erp-attendance.dto.js';
import { ymd, ymdToDate } from '../request-actor.js';
import { parseBlockerText } from './blocker-parser.js';
import { MEETINGS_NOTE, TRAINEE_LABEL, type MeetingRecord, type MeetingsQuery, type MeetingsResponse } from './meetings.dto.js';

@Injectable()
export class MeetingsService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /**
   * GET /attendance/meetings. Read only. Nothing is stored: every call reads the BLOCKERS cells of the
   * DS sheet and turns the PM's notes into records. Scope is decided here, never by the client.
   */
  async getMeetings(actor: AttendanceActor, query: MeetingsQuery): Promise<MeetingsResponse> {
    const { from, to } = this.parseRange(query);
    const { workspaceId } = actor;

    // A trainee sees only their own notes. A PM sees any user of the workspace when traineeId is given (every PM sees every user),
    // or every active user of the workspace when traineeId is left out.
    let users: { userId: string; name: string }[];
    if (actor.role === 'USER') {
      users = await this.prisma.user.findMany({ where: { userId: actor.sub, workspaceId }, select: { userId: true, name: true } });
    } else if (query.traineeId) {
      users = await this.prisma.user.findMany({
        where: { userId: query.traineeId, workspaceId },
        select: { userId: true, name: true },
      });
      if (!users.length) throw new ForbiddenException('You do not have access to this trainee.');
    } else {
      users = await this.prisma.user.findMany({
        where: { workspaceId, archivedAt: null },
        select: { userId: true, name: true },
      });
    }
    const names = new Map(users.map((u) => [u.userId, u.name]));

    // Cross-module read: DsSheetCell belongs to the sprint module (E06). Read only, explicit select.
    const cells = await this.prisma.dsSheetCell.findMany({
      where: {
        workspaceId,
        userId: { in: users.map((u) => u.userId) },
        column: 'BLOCKERS',
        date: { gte: ymdToDate(from), lte: ymdToDate(to) },
      },
      select: { userId: true, date: true, value: true },
    });

    const items: MeetingRecord[] = [];
    for (const cell of cells) {
      const date = ymd(cell.date);
      const user = { userId: cell.userId, name: names.get(cell.userId) ?? cell.userId };
      for (const { kind } of parseBlockerText(cell.value)) {
        items.push({
          id: `${user.userId}|${date}|${kind}`,
          traineeUserId: user.userId,
          traineeName: user.name,
          teamsIdentity: null,
          date,
          meeting: kind === 'FILE_NOT_UPDATED_ON_TIME' ? 'DS file' : 'DS meeting',
          kind,
          status: kind,
          scheduledStart: null,
          firstJoin: null,
          intervals: [],
          durationMinutes: null,
          lateMinutes: null,
          // The DS sheet is a PM area: a trainee gets only a fixed label of the kind, never the PM's own words.
          text: actor.role === 'PM' ? cell.value : TRAINEE_LABEL[kind],
          recordedBy: 'PM note',
        });
      }
    }
    // Newest first; the id keeps the order stable for the same day.
    items.sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? 1 : -1));

    return { source: 'DS_SHEET_BLOCKERS', note: MEETINGS_NOTE, trainee: users.length === 1 && (actor.role === 'USER' || query.traineeId) ? users[0]! : null, items };
  }

  private parseRange(query: MeetingsQuery): { from: string; to: string } {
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
