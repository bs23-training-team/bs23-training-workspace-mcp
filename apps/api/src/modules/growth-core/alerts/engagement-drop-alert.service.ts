import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { lockUser } from '../locks.js';
import { NOTIFICATIONS, type NotificationPort } from '../ports/notification.port.js';
import { addDays, isMonday, orgToday, parseDay, type DayString } from '../time/org-time.js';
import { XpLedgerService } from '../xp/xp-ledger.service.js';
import type { XpLedger } from '../xp/xp-ledger.types.js';
import { XpRulesService } from '../xp/xp-rules.service.js';
import type { XpRulesReader } from '../xp/xp-rules.types.js';
import { dropPercent, droppedBy } from './engagement-drop.js';

export interface EngagementDropResult {
  /** Active trainees whose two weeks were compared. */
  checked: number;
  /** Trainees whose drop was reported to the PMs by this run (a trainee reported earlier is not counted again). */
  alerted: number;
  /** Notices written: one per PM per trainee. */
  notices: number;
  /** Workspaces or trainees that could not be checked (logged). */
  failed: number;
}

/**
 * Every Monday, as part of the nightly run, compares each active trainee's AWARDED XP of the last full week (Monday to Sunday,
 * org time) with the week before. When the week before had XP and the last week is lower by the rule `engagementDropAlertPct`
 * percent or more, every PM of the workspace gets an "Engagement drop" notice naming the trainee and both weekly totals.
 *
 * Each notice link holds the trainee and the Monday of the week that was checked, so the same trainee and week is reported to a
 * PM once however many times the run happens (a restart, a second run on the same Monday). On any other day it does nothing.
 */
@Injectable()
export class EngagementDropAlertService {
  private readonly logger = new Logger(EngagementDropAlertService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(XpLedgerService) private readonly ledger: XpLedger,
    @Inject(XpRulesService) private readonly rules: XpRulesReader,
    @Inject(NOTIFICATIONS) private readonly notifications: NotificationPort,
  ) {}

  async runWeekly(now: Date, workspaceId?: string): Promise<EngagementDropResult> {
    const result: EngagementDropResult = { checked: 0, alerted: 0, notices: 0, failed: 0 };
    const today = orgToday(now);
    if (!isMonday(today)) return result;
    const weeks = {
      lastFrom: addDays(today, -7),
      lastTo: addDays(today, -1),
      beforeFrom: addDays(today, -14),
      beforeTo: addDays(today, -8),
    };
    const workspaces = await this.prisma.workspace.findMany({ where: workspaceId ? { id: workspaceId } : {}, select: { id: true } });
    for (const { id } of workspaces) {
      try {
        await this.checkWorkspace(id, weeks, result);
      } catch (error) {
        result.failed += 1;
        this.logger.error(`Engagement drop check failed for workspace ${id}: ${String(error)}`);
      }
    }
    this.logger.log(
      `Engagement drop: ${result.checked} trainees checked, ${result.alerted} reported (${result.notices} notices), ${result.failed} failed`,
    );
    return result;
  }

  private async checkWorkspace(
    workspaceId: string,
    weeks: { lastFrom: DayString; lastTo: DayString; beforeFrom: DayString; beforeTo: DayString },
    result: EngagementDropResult,
  ): Promise<void> {
    const pms = await this.prisma.pm.findMany({ where: { workspaceId }, select: { pmId: true }, orderBy: { pmId: 'asc' } });
    if (pms.length === 0) return;
    const users = await this.prisma.user.findMany({
      where: { workspaceId, archivedAt: null },
      select: { userId: true, name: true },
      orderBy: { userId: 'asc' },
    });
    if (users.length === 0) return;
    const rule = await this.rules.get(workspaceId);
    const userIds = users.map((u) => u.userId);
    const [last, before] = await Promise.all([
      this.ledger.awardedTotals({ workspaceId, userIds, from: parseDay(weeks.lastFrom), to: parseDay(weeks.lastTo) }),
      this.ledger.awardedTotals({ workspaceId, userIds, from: parseDay(weeks.beforeFrom), to: parseDay(weeks.beforeTo) }),
    ]);

    for (const user of users) {
      result.checked += 1;
      const lastXp = last.get(user.userId) ?? 0;
      const beforeXp = before.get(user.userId) ?? 0;
      if (!droppedBy(beforeXp, lastXp, rule.engagementDropAlertPct)) continue;
      try {
        const sent = await this.alert({ workspaceId, userId: user.userId, name: user.name, lastXp, beforeXp, weekOf: weeks.lastFrom, pmIds: pms.map((p) => p.pmId) });
        result.notices += sent;
        if (sent > 0) result.alerted += 1;
      } catch (error) {
        result.failed += 1;
        this.logger.error(`Engagement drop alert failed for ${user.userId}: ${String(error)}`);
      }
    }
  }

  /** Tells each PM who has not been told about this trainee and week yet, in one transaction. Returns how many notices it wrote. */
  private async alert(input: {
    workspaceId: string;
    userId: string;
    name: string;
    lastXp: number;
    beforeXp: number;
    weekOf: DayString;
    pmIds: string[];
  }): Promise<number> {
    const link = `/pm/gamification?tab=trainees&trainee=${encodeURIComponent(input.userId)}&week=${input.weekOf}`;
    return this.prisma.$transaction(async (tx) => {
      await lockUser(tx, input.userId);
      const told = await tx.notification.findMany({
        where: { workspaceId: input.workspaceId, category: 'Engagement drop', link, pmId: { in: input.pmIds } },
        select: { pmId: true },
      });
      const alreadyTold = new Set(told.map((n) => n.pmId));
      let sent = 0;
      for (const pmId of input.pmIds) {
        if (alreadyTold.has(pmId)) continue;
        await this.notifications.notifyPm(tx, {
          workspaceId: input.workspaceId,
          pmId,
          category: 'Engagement drop',
          title: `Engagement drop: ${input.name}`,
          message: `${input.name} earned ${input.lastXp} XP last week, down from ${input.beforeXp} XP the week before (${dropPercent(input.beforeXp, input.lastXp)}% less).`,
          link,
        });
        sent += 1;
      }
      return sent;
    });
  }
}
