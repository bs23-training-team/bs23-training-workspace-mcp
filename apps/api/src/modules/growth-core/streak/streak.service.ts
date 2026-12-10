import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { FreezeSource } from '../../../generated/prisma/enums.js';
import { GrowthError } from '../errors.js';
import { lockUser } from '../locks.js';
import { CALENDAR_SOURCE, type CalendarSourcePort } from '../ports/calendar-source.port.js';
import type { Db, Tx } from '../ports/db.js';
import { SPRINT_SOURCE, type SprintSourcePort } from '../ports/sprint-source.port.js';
import { CLOCK, type ClockPort } from '../time/clock.port.js';
import { isWeekend, orgToday, parseDay, sundayWeek, type DayString } from '../time/org-time.js';
import { computeStreak, type StreakResult } from './compute-streak.js';

export interface GrantFreezeInput {
  workspaceId: string;
  /** The granting PM, from the session. Never trusted from a request body. */
  pmId: string;
  userId: string;
  date: DayString;
  source: FreezeSource;
  /** Private: only PMs ever see it. */
  reason: string;
}

/**
 * One day of the streak week. DONE: an on-time sprint. FROZEN: leave, holiday or PM freeze. MISSED: a past working
 * day without an on-time sprint. UPCOMING: today without one yet, or a later working day.
 */
export interface StreakWeekDay {
  date: DayString;
  state: 'DONE' | 'FROZEN' | 'WEEKEND' | 'MISSED' | 'UPCOMING';
}

/** What a PM sees of a freeze. */
export interface FreezeForPm {
  id: string;
  date: DayString;
  source: FreezeSource;
  reason: string;
  grantedById: string;
  /** Always true: any PM of the workspace may grant another freeze (FR-GRW-59). */
  managedByYou: boolean;
}

/** What the user sees of a freeze: never the reason. */
export interface FreezeForUser {
  date: DayString;
  source: FreezeSource;
}

const SOURCES: FreezeSource[] = ['LEAVE', 'HOLIDAY'];
const dayOf = (date: Date): DayString => date.toISOString().slice(0, 10);

/**
 * The sprint streak and PM freezes. The Streak row is a CACHE: it is always recomputed from
 * the sprint submissions, the calendar (leave, holidays) and the PM freezes, never counted up.
 * A streak creates no XP (D-03).
 */
@Injectable()
export class StreakService {
  private readonly logger = new Logger(StreakService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SPRINT_SOURCE) private readonly sprints: SprintSourcePort,
    @Inject(CALENDAR_SOURCE) private readonly calendar: CalendarSourcePort,
    @Inject(CLOCK) private readonly clock: ClockPort,
  ) {}

  /**
   * Recomputes one user's streak and saves the cache row, in a transaction under the per-user
   * lock. Pass `tx` to join the caller's transaction. Safe to call any number of times.
   */
  async recalc(workspaceId: string, userId: string, asOf?: DayString, tx?: Tx): Promise<StreakResult> {
    const today = asOf ?? orgToday(this.clock.now());
    const run = async (t: Tx): Promise<StreakResult> => {
      await lockUser(t, userId);
      // The daily streak counts on-time sprints only: a late day is a missed day.
      const { onTime: result } = await this.measure(workspaceId, userId, today, t);
      const last = result.lastSubmissionDate ? parseDay(result.lastSubmissionDate) : null;
      await t.streak.upsert({
        where: { userId },
        create: { workspaceId, userId, current: result.current, longest: result.longest, lastSubmissionDate: last },
        update: { current: result.current, longest: result.longest, lastSubmissionDate: last },
      });
      return result;
    };
    return tx ? run(tx) : this.prisma.$transaction(run);
  }

  /** The Sunday-to-Saturday week around `today`, day by day, by the same rules the daily streak counts with. */
  async weekOf(workspaceId: string, userId: string, today: DayString): Promise<StreakWeekDay[]> {
    const [submissions, frozen] = await Promise.all([
      this.sprints.submissionsOf(this.prisma, userId),
      this.frozenDays(workspaceId, userId, this.prisma),
    ]);
    const onTime = new Set(submissions.filter((s) => s.onTime).map((s) => s.day));
    return sundayWeek(today).map((date) => {
      if (isWeekend(date)) return { date, state: 'WEEKEND' };
      if (frozen.has(date)) return { date, state: 'FROZEN' };
      if (date <= today && onTime.has(date)) return { date, state: 'DONE' };
      return { date, state: date < today ? 'MISSED' : 'UPCOMING' };
    });
  }

  private async frozenDays(workspaceId: string, userId: string, db: Db): Promise<Set<DayString>> {
    const [calendarDays, freezes] = await Promise.all([
      this.calendar.frozenDays(db, userId, workspaceId),
      db.streakFreeze.findMany({ where: { userId }, select: { date: true } }),
    ]);
    return new Set<DayString>([...calendarDays, ...freezes.map((f) => dayOf(f.date))]);
  }

  /**
   * The streak numbers, read from the sprint and calendar sources and the PM freezes, without
   * saving anything: `any` counts every submission, `onTime` only on-time ones. The saved daily
   * streak is `onTime`; badge rules use the `longest` of each.
   */
  async measure(
    workspaceId: string,
    userId: string,
    asOf: DayString,
    db: Db,
  ): Promise<{ any: StreakResult; onTime: StreakResult }> {
    const [submissions, frozen] = await Promise.all([
      this.sprints.submissionsOf(db, userId),
      this.frozenDays(workspaceId, userId, db),
    ]);
    return {
      any: computeStreak(submissions, frozen, asOf),
      onTime: computeStreak(submissions, frozen, asOf, 'ON_TIME'),
    };
  }

  /**
   * The nightly refresh: recalculates every active user so a missed day shows up without a new
   * event. Scheduling it (a cron) is wired separately; tests call this directly. One user's
   * failure is logged and does not stop the others.
   */
  async runStreakRefresh(now: Date, workspaceId?: string): Promise<{ handled: number; failed: number }> {
    const asOf = orgToday(now);
    const users = await this.prisma.user.findMany({
      where: { archivedAt: null, ...(workspaceId ? { workspaceId } : {}) },
      select: { userId: true, workspaceId: true },
    });
    let handled = 0;
    let failed = 0;
    for (const user of users) {
      try {
        await this.recalc(user.workspaceId, user.userId, asOf);
        handled += 1;
      } catch (error) {
        failed += 1;
        this.logger.error(`Streak refresh failed for ${user.userId}: ${String(error)}`);
      }
    }
    this.logger.log(`Streak refresh: ${handled} users handled, ${failed} failed`);
    return { handled, failed };
  }

  /**
   * A PM freezes one day for a user in their scope (leave or a holiday): that day neither counts
   * nor breaks the streak. One freeze per user and date. The streak is recomputed in the same
   * transaction.
   */
  async grantFreeze(input: GrantFreezeInput): Promise<{ freezeId: string }> {
    const reason = input.reason.trim();
    if (reason === '') {
      throw new GrowthError('REASON_REQUIRED', 'A reason is required.');
    }
    if (!SOURCES.includes(input.source)) {
      throw new GrowthError('VALIDATION', 'A freeze source must be LEAVE or HOLIDAY');
    }
    let date: Date;
    try {
      date = parseDay(input.date);
    } catch {
      throw new GrowthError('VALIDATION', 'A freeze date must be a real day written YYYY-MM-DD');
    }

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findFirst({
        where: { userId: input.userId, workspaceId: input.workspaceId },
        select: { userId: true },
      });
      if (!user) {
        throw new GrowthError('NOT_FOUND', 'User not found');
      }
      await lockUser(tx, user.userId);

      const { count } = await tx.streakFreeze.createMany({
        data: [
          {
            workspaceId: input.workspaceId,
            userId: user.userId,
            date,
            source: input.source,
            reason,
            grantedById: input.pmId,
          },
        ],
        skipDuplicates: true,
      });
      if (count === 0) {
        throw new GrowthError('ALREADY_FROZEN', `${input.date} is already frozen for this user`);
      }
      const freeze = await tx.streakFreeze.findUniqueOrThrow({
        where: { userId_date: { userId: user.userId, date } },
        select: { id: true },
      });
      await this.recalc(input.workspaceId, user.userId, undefined, tx);
      return { freezeId: freeze.id };
    });
  }

  /** The freezes of a user, with their private reasons: for PMs only, never for users (FR-GRW-37, FR-GRW-59). */
  async listFreezesForPm(workspaceId: string, userId: string): Promise<FreezeForPm[]> {
    const user = await this.prisma.user.findFirst({ where: { userId, workspaceId }, select: { userId: true } });
    if (!user) {
      throw new GrowthError('NOT_FOUND', 'User not found');
    }
    const rows = await this.prisma.streakFreeze.findMany({ where: { userId }, orderBy: { date: 'asc' } });
    return rows.map((r) => ({
      id: r.id,
      date: dayOf(r.date),
      source: r.source,
      reason: r.reason,
      grantedById: r.grantedById,
      managedByYou: true,
    }));
  }

  /** The user's own view of their freezes: the date and source, never the reason. */
  async listOwnFreezes(userId: string): Promise<FreezeForUser[]> {
    const rows = await this.prisma.streakFreeze.findMany({
      where: { userId },
      orderBy: { date: 'asc' },
      select: { date: true, source: true },
    });
    return rows.map((r) => ({ date: dayOf(r.date), source: r.source }));
  }
}
