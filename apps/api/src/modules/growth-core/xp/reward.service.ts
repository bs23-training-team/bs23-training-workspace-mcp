import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { lockUser } from '../locks.js';
import type { Db, Tx } from '../ports/db.js';
import { LEVELS, type LevelsPort } from '../ports/levels.port.js';
import { USER_DIRECTORY, type UserDirectoryPort } from '../ports/user-directory.port.js';
import { addDays, isBeforeCutoff, orgToday, parseDay, type DayString } from '../time/org-time.js';
import { finalAssessmentKey, moduleKey, sprintKey, streakMilestoneKey } from './xp-keys.js';
import { XpLedgerService } from './xp-ledger.service.js';
import type { XpLedger } from './xp-ledger.types.js';
import { XpRulesService } from './xp-rules.service.js';
import type { XpRulesReader } from './xp-rules.types.js';

type RewardSkipReason = 'LATE' | 'NOT_MASTERED' | 'UNKNOWN_USER';

/**
 * A milestone the streak reached more than this many days ago is not paid by a later run. A run that missed one (a failed
 * check, a freeze that joined two runs) still pays it within the week; a streak that was already running long before the
 * rule worked does not get a pile of old milestones at once.
 */
const STREAK_MILESTONE_CATCH_UP_DAYS = 7;

export interface RewardOutcome {
  /** true only when this call created a new event. */
  created: boolean;
  /** The event id when one exists (new or earlier); null when nothing was awarded. */
  eventId: string | null;
  /** Why no event was created, when that is not simply "it already existed". */
  skipped?: RewardSkipReason;
  /** The status of the event this call created: PENDING when the module XP went over the daily cap and waits for a PM. */
  status?: 'AWARDED' | 'PENDING';
}

/**
 * The reward core: other modules report a FACT (a sprint, a completed module, a passed course final assessment) and this
 * service decides the day, the amount and the key. The caller never sends an amount, a day or an "on time" flag. The three
 * facts are AWARDED at once, with the level-up notice when the XP crosses a threshold: the caller has already checked the one
 * condition (the sprint cutoff, the last lesson of the module, the READY_FOR_INDUSTRY verdict) and a PM can still reverse
 * the XP afterwards. Kudos XP is the one that waits for a PM (it is created by the engagement module, not here).
 *
 * A running streak earns the streak-milestone XP each time it reaches a multiple of the milestone days (recordStreakMilestones):
 * AWARDED at once, once per streak and length, never again for the same streak however often it is recomputed.
 *
 * Module XP has a daily cap (the rule verifiedModuleDailyCap): when a module's XP would take the AWARDED module XP of that org
 * day above the cap, the whole event is recorded PENDING instead, with the reason in its evidence, so a PM decides. The XP is
 * never split, and the module still counts as completed.
 *
 * Each fact is recorded once: the key is unique per learner and sprint day, per learner and module, and per learner and course
 * final assessment, so a repeat (a retry, a second request) creates nothing, even after a PM reversed the first event.
 *
 * It does not write sprint, learning or assessment data: those modules record their own rows and only tell us when it happened.
 */
@Injectable()
export class RewardService {
  constructor(
    @Inject(XpLedgerService) private readonly ledger: XpLedger,
    @Inject(XpRulesService) private readonly rules: XpRulesReader,
    @Inject(USER_DIRECTORY) private readonly users: UserDirectoryPort,
    @Inject(LEVELS) private readonly levels: LevelsPort,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * A sprint was submitted. Creates XP only if it was strictly before the cutoff, and that XP is
   * AWARDED at once, with a level-up notice when it crosses a threshold. A PM can still reverse it.
   * Pass the transaction of the submission as `db`; without one this opens its own.
   */
  async recordSprint(
    input: { workspaceId: string; userId: string; submittedAt: Date },
    db?: Db,
  ): Promise<RewardOutcome> {
    if (!(await this.users.isActiveUser(input.workspaceId, input.userId, db))) {
      return { created: false, eventId: null, skipped: 'UNKNOWN_USER' };
    }
    const rule = await this.rules.get(input.workspaceId, db);
    if (!isBeforeCutoff(input.submittedAt, rule.sprintCutoff)) {
      return { created: false, eventId: null, skipped: 'LATE' };
    }
    const day = orgToday(input.submittedAt);
    return this.awardAtOnce(
      {
        workspaceId: input.workspaceId,
        userId: input.userId,
        source: 'ON_TIME_SPRINT',
        amount: rule.onTimeSprint,
        key: sprintKey(input.userId, day),
        evidence: `On-time sprint on ${day}`,
        occurredOn: parseDay(day),
      },
      db,
    );
  }

  /**
   * A learner completed every lesson of a module (the learning module reports it, once). Creates the module XP, AWARDED at once,
   * unless it would take that day's AWARDED module XP above the daily cap: then the whole event is PENDING for a PM.
   * `mastered` is that fact; false creates nothing.
   */
  async recordVerifiedModule(
    input: {
      workspaceId: string;
      userId: string;
      moduleId: string;
      moduleTitle?: string;
      mastered: boolean;
      occurredAt: Date;
    },
    db?: Db,
  ): Promise<RewardOutcome> {
    if (!input.mastered) {
      return { created: false, eventId: null, skipped: 'NOT_MASTERED' };
    }
    if (!(await this.users.isActiveUser(input.workspaceId, input.userId, db))) {
      return { created: false, eventId: null, skipped: 'UNKNOWN_USER' };
    }
    const rule = await this.rules.get(input.workspaceId, db);
    return this.awardAtOnce(
      {
        workspaceId: input.workspaceId,
        userId: input.userId,
        source: 'VERIFIED_MODULE',
        amount: rule.verifiedModule,
        key: moduleKey(input.userId, input.moduleId),
        evidence: `Module completed: ${input.moduleTitle?.trim() || input.moduleId}`,
        occurredOn: parseDay(orgToday(input.occurredAt)),
      },
      db,
      rule.verifiedModuleDailyCap,
    );
  }

  /**
   * A PM confirmed a course final assessment with the verdict READY_FOR_INDUSTRY. Creates the course-final XP, AWARDED at once.
   * `mastered` is that verdict; false creates nothing. `finalAssessmentId` is the id of the learner's FinalAssessment row (one per
   * learner and course), which makes the key unique per learner and course final.
   */
  async recordFinalAssessment(
    input: {
      workspaceId: string;
      userId: string;
      finalAssessmentId: string;
      mastered: boolean;
      occurredAt: Date;
    },
    db?: Db,
  ): Promise<RewardOutcome> {
    if (!input.mastered) {
      return { created: false, eventId: null, skipped: 'NOT_MASTERED' };
    }
    if (!(await this.users.isActiveUser(input.workspaceId, input.userId, db))) {
      return { created: false, eventId: null, skipped: 'UNKNOWN_USER' };
    }
    const rule = await this.rules.get(input.workspaceId, db);
    return this.awardAtOnce(
      {
        workspaceId: input.workspaceId,
        userId: input.userId,
        source: 'FINAL_ASSESSMENT',
        amount: rule.finalAssessment,
        key: finalAssessmentKey(input.userId, input.finalAssessmentId),
        evidence: 'Course final assessment passed',
        occurredOn: parseDay(orgToday(input.occurredAt)),
      },
      db,
    );
  }

  /**
   * The learner's current streak is `runDays` (its counted working days, oldest first). For each multiple of the milestone days
   * that the streak has reached, creates the streak-milestone XP, AWARDED at once, with a level-up notice when it crosses a
   * threshold. The key holds the first day of the streak and the length reached, so asking again for the same streak creates
   * nothing, and a streak that was broken and started again earns its own milestones from 0. A milestone reached more than
   * STREAK_MILESTONE_CATCH_UP_DAYS before `asOf` is left alone. Returns how many events this call created.
   * Pass the transaction of the streak recomputation as `db`; without one each event opens its own.
   */
  async recordStreakMilestones(
    input: { workspaceId: string; userId: string; runDays: readonly DayString[]; asOf: DayString },
    db?: Db,
  ): Promise<{ created: number }> {
    const firstDay = input.runDays[0];
    if (!firstDay) return { created: 0 };
    const rule = await this.rules.get(input.workspaceId, db);
    if (rule.streakMilestone <= 0 || input.runDays.length < rule.streakMilestoneDays) return { created: 0 };
    if (!(await this.users.isActiveUser(input.workspaceId, input.userId, db))) return { created: 0 };
    const oldest = addDays(input.asOf, -STREAK_MILESTONE_CATCH_UP_DAYS);
    let created = 0;
    for (let length = rule.streakMilestoneDays; length <= input.runDays.length; length += rule.streakMilestoneDays) {
      const reachedOn = input.runDays[length - 1] as DayString;
      if (reachedOn < oldest) continue;
      const outcome = await this.awardAtOnce(
        {
          workspaceId: input.workspaceId,
          userId: input.userId,
          source: 'STREAK_MILESTONE',
          amount: rule.streakMilestone,
          key: streakMilestoneKey(input.userId, firstDay, length),
          evidence: `Streak milestone: ${length} working days in a row since ${firstDay}`,
          occurredOn: parseDay(reachedOn),
        },
        db,
      );
      if (outcome.created) created += 1;
    }
    return { created };
  }

  /**
   * Creates an AWARDED event and, when it is new, the "Level up" notice if it crossed a threshold. The total is read before and
   * after under the user's lock, so a level is announced once. Pass the caller's transaction as `db`; without one this opens its own.
   *
   * With `dailyCap`, the AWARDED XP of the same source and day is read under the same lock. When it plus this event's amount is
   * more than the cap, the event is created PENDING (the whole amount, never a part) and no level-up is announced.
   */
  private async awardAtOnce(
    event: Omit<Parameters<XpLedger['createEvent']>[0], 'status'>,
    db?: Db,
    dailyCap?: number,
  ): Promise<RewardOutcome> {
    const run = async (tx: Tx): Promise<RewardOutcome> => {
      await lockUser(tx, event.userId);
      const overCap = dailyCap !== undefined ? await this.overDailyCap(event, dailyCap, tx) : null;
      if (overCap) {
        const outcome = await this.award({ ...event, evidence: `${event.evidence}. ${overCap}`, status: 'PENDING' }, tx);
        return outcome.created ? { ...outcome, status: 'PENDING' } : outcome;
      }
      const before = await this.ledger.awardedTotal(event.userId, tx);
      const outcome = await this.award({ ...event, status: 'AWARDED' }, tx);
      if (outcome.created) {
        await this.levels.notifyIfLeveledUp(tx, {
          workspaceId: event.workspaceId,
          userId: event.userId,
          before,
          after: before + event.amount,
        });
      }
      return outcome.created ? { ...outcome, status: 'AWARDED' } : outcome;
    };
    return db ? run(db as Tx) : this.prisma.$transaction(run);
  }

  /** The sentence for the evidence when the event would take the day's AWARDED XP of its source above the cap; null when it fits. */
  private async overDailyCap(
    event: Omit<Parameters<XpLedger['createEvent']>[0], 'status'>,
    cap: number,
    tx: Tx,
  ): Promise<string | null> {
    const awardedThatDay = await this.ledger.sumXp(
      { userId: event.userId, statuses: ['AWARDED'], source: event.source, from: event.occurredOn, to: event.occurredOn },
      tx,
    );
    if (awardedThatDay + event.amount <= cap) return null;
    return `Over the daily limit of ${cap} XP (${awardedThatDay} XP already awarded that day), so a PM decides`;
  }

  private async award(
    event: Parameters<XpLedger['createEvent']>[0],
    db?: Db,
  ): Promise<RewardOutcome> {
    const { event: row, created } = await this.ledger.createEvent(event, db);
    return { created, eventId: row.id };
  }
}
