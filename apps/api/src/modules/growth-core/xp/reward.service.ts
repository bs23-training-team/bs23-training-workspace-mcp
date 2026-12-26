import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { lockUser } from '../locks.js';
import type { Db, Tx } from '../ports/db.js';
import { LEVELS, type LevelsPort } from '../ports/levels.port.js';
import { USER_DIRECTORY, type UserDirectoryPort } from '../ports/user-directory.port.js';
import { isBeforeCutoff, orgToday, parseDay } from '../time/org-time.js';
import { finalAssessmentKey, moduleKey, sprintKey } from './xp-keys.js';
import { XpLedgerService } from './xp-ledger.service.js';
import type { XpLedger } from './xp-ledger.types.js';
import { XpRulesService } from './xp-rules.service.js';
import type { XpRulesReader } from './xp-rules.types.js';

type RewardSkipReason = 'LATE' | 'NOT_MASTERED' | 'UNKNOWN_USER';

export interface RewardOutcome {
  /** true only when this call created a new event. */
  created: boolean;
  /** The event id when one exists (new or earlier); null when nothing was awarded. */
  eventId: string | null;
  /** Why no event was created, when that is not simply "it already existed". */
  skipped?: RewardSkipReason;
}

/**
 * The reward core: other modules report a FACT (a sprint, a completed module, a passed course final assessment) and this
 * service decides the day, the amount and the key. The caller never sends an amount, a day or an "on time" flag. The three
 * facts are AWARDED at once, with the level-up notice when the XP crosses a threshold: the caller has already checked the one
 * condition (the sprint cutoff, the last lesson of the module, the READY_FOR_INDUSTRY verdict) and a PM can still reverse
 * the XP afterwards. Kudos XP is the one that waits for a PM (it is created by the engagement module, not here).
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
   * A learner completed every lesson of a module (the learning module reports it, once). Creates the module XP, AWARDED at once.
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
        amount: rule.verifiedModule, // always the full amount: the daily cap is not enforced in v1
        key: moduleKey(input.userId, input.moduleId),
        evidence: `Module completed: ${input.moduleTitle?.trim() || input.moduleId}`,
        occurredOn: parseDay(orgToday(input.occurredAt)),
      },
      db,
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
   * Creates an AWARDED event and, when it is new, the "Level up" notice if it crossed a threshold. The total is read before and
   * after under the user's lock, so a level is announced once. Pass the caller's transaction as `db`; without one this opens its own.
   */
  private async awardAtOnce(event: Omit<Parameters<XpLedger['createEvent']>[0], 'status'>, db?: Db): Promise<RewardOutcome> {
    const run = async (tx: Tx): Promise<RewardOutcome> => {
      await lockUser(tx, event.userId);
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
      return outcome;
    };
    return db ? run(db as Tx) : this.prisma.$transaction(run);
  }

  private async award(
    event: Parameters<XpLedger['createEvent']>[0],
    db?: Db,
  ): Promise<RewardOutcome> {
    const { event: row, created } = await this.ledger.createEvent(event, db);
    return { created, eventId: row.id };
  }
}
