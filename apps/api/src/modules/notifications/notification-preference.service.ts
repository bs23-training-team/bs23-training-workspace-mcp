import { BadRequestException, Injectable } from '@nestjs/common';
import {
  ALWAYS_SHOWN_CATEGORIES,
  NOTIFICATION_TYPES,
  PM_NOTIFICATION_GROUPS,
  type NotificationPreferencesResponse,
} from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';

/** The signed-in PM, taken from `req.user`. */
export interface PreferenceOwner {
  workspaceId: string;
  pmId: string;
}

/**
 * The categories a PM must not see in the bell: the notices of every group the PM switched off, except the always-shown types.
 * Pure: the groups come from the saved choices, the types from NOTIFICATION_TYPES (packages/contracts).
 */
export function hiddenCategoriesOf(switchedOffGroups: readonly string[]): string[] {
  if (switchedOffGroups.length === 0) return [];
  const off = new Set(switchedOffGroups);
  return NOTIFICATION_TYPES.filter((t) => off.has(t.group) && !ALWAYS_SHOWN_CATEGORIES.includes(t.category)).map((t) => t.category);
}

/**
 * A PM's check boxes of Settings > Notifications. One `NotificationPreference` row per switched group: `category` holds the GROUP
 * name, `enabled` the box. No row means on. A user has no check boxes and no rows: a user always gets every notice.
 */
@Injectable()
export class NotificationPreferenceService {
  constructor(private readonly prisma: PrismaService) {}

  /** Every check box of a PM, in list order, with its saved state (no row = on, a locked box is always on). */
  async list(owner: PreferenceOwner): Promise<NotificationPreferencesResponse> {
    const rows = await this.prisma.notificationPreference.findMany({
      where: { workspaceId: owner.workspaceId, pmId: owner.pmId },
      select: { category: true, enabled: true },
    });
    const saved = new Map(rows.map((r) => [r.category, r.enabled]));
    return {
      items: PM_NOTIFICATION_GROUPS.map(({ group, locked }) => ({
        group,
        locked,
        enabled: locked ? true : (saved.get(group) ?? true),
      })),
    };
  }

  /** Switches one check box. An unknown name is refused; a locked box cannot be switched off. Answers every check box. */
  async set(owner: PreferenceOwner, group: string, enabled: boolean): Promise<NotificationPreferencesResponse> {
    const box = PM_NOTIFICATION_GROUPS.find((g) => g.group === group);
    if (!box) throw new BadRequestException('Unknown notification group.');
    if (box.locked && !enabled) throw new BadRequestException('This notification group cannot be switched off.');

    await this.prisma.notificationPreference.upsert({
      where: { pmId_category: { pmId: owner.pmId, category: group } },
      create: { workspaceId: owner.workspaceId, pmId: owner.pmId, category: group, enabled },
      update: { enabled },
    });
    return this.list(owner);
  }

  /** The groups this PM switched off (the bell hides their notices). */
  async switchedOffGroups(owner: PreferenceOwner): Promise<string[]> {
    const rows = await this.prisma.notificationPreference.findMany({
      where: { workspaceId: owner.workspaceId, pmId: owner.pmId, enabled: false },
      select: { category: true },
    });
    return rows.map((r) => r.category);
  }
}
