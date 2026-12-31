import { Injectable } from '@nestjs/common';
import {
  SYSTEM_FEEDBACK_PREFIX,
  type AutoFilledField,
  type CentralRndValuesResponse,
  type UserListItem,
  type UserListQuery,
  type UserListResponse,
} from '@bs23/contracts';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CENTRAL_RND_SELECT, centralRndOf } from '../identity/central-rnd-details.js';
import type { PmActor } from './directory.actor.js';
import { escapeLikeText } from './like-text.js';

const DEFAULT_PAGE_SIZE = 5;
const MAX_PAGE_SIZE = 50;

/** All the rules of the directory module live here (the controller only handles HTTP). */
@Injectable()
export class DirectoryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The All Users list: every active (not archived) user of the PM's workspace.
   * Decision (architecture owner, relayed in the PR #31 review): every PM sees every active
   * user of the workspace in this list. This deviates from PRD FR-ROLE-02 and FR-DIR-01; the PRD
   * update is with the team lead. Every PM also writes any user of the workspace (`managedByYou` is always true); reading is open:
   * `latestFeedback` is shown to every PM (every PM sees the same things).
   */
  async listUsers(actor: PmActor, query: UserListQuery): Promise<UserListResponse> {
    const q = query.q?.trim();
    const billType = query.billType?.trim();
    const sbu = query.sbu?.trim();
    const where: Prisma.UserWhereInput = {
      workspaceId: actor.workspaceId,
      archivedAt: null,
      ...(query.position && { position: query.position }),
      ...(query.resource && { resource: query.resource }),
      // The Central R&D filters: the value as the PM wrote it, upper/lower case does not matter (an exact match, not a search).
      // Prisma turns a case-insensitive `equals` into ILIKE, where `_` and `%` are wildcards: they are escaped, so a value like
      // "Non_billed" matches only itself.
      ...(billType && { billType: { equals: escapeLikeText(billType), mode: 'insensitive' } }),
      ...(sbu && { sbu: { equals: escapeLikeText(sbu), mode: 'insensitive' } }),
      // TODO(assessment): reads the assessment module's Skill table through the UserSkill relation; move to an assessment service when it exports one.
      ...(query.skill && { userSkills: { some: { skill: { name: query.skill } } } }),
      // PRD FR-DIR-02: search by name or User ID only. Not by email: every PM sees every user, so
      // an email search would let a PM look up another PM's users by address.
      ...(q && {
        OR: [
          { name: { contains: escapeLikeText(q), mode: 'insensitive' } },
          { userId: { contains: escapeLikeText(q), mode: 'insensitive' } },
        ],
      }),
    };

    const pageSize = Math.min(Math.max(query.pageSize ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const total = await this.prisma.user.count({ where });
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    // Like the UI: a page number past the end shows the last page.
    const page = Math.min(Math.max(query.page ?? 1, 1), totalPages);

    const rows = await this.prisma.user.findMany({
      where,
      orderBy: orderOf(query),
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        userId: true,
        name: true,
        email: true,
        photoPath: true,
        position: true,
        customPosition: true,
        resource: true,
        onboardDate: true,
        departureDate: true,
        autoFilledFields: true,
        ...CENTRAL_RND_SELECT,
        userSkills: { select: { skill: { select: { name: true } } } },
        feedbackVersions: {
          where: { NOT: { text: { startsWith: SYSTEM_FEEDBACK_PREFIX } } },
          orderBy: { version: 'desc' },
          take: 1,
          select: { text: true },
        },
      },
    });

    // One moment for every row, so Duration (Days) is the same for the whole page.
    const now = new Date();
    const items: UserListItem[] = rows.map((row) => ({
      userId: row.userId,
      name: row.name,
      email: row.email,
      photoPath: row.photoPath,
      position: row.position,
      ...(row.customPosition && { customPosition: row.customPosition }),
      resource: row.resource,
      skills: row.userSkills.map((s) => s.skill.name).sort(),
      onboardDate: toDateOnly(row.onboardDate),
      departureDate: row.departureDate ? toDateOnly(row.departureDate) : null,
      latestFeedback: row.feedbackVersions[0]?.text ?? null,
      managedByYou: true,
      autoFilledFields: row.autoFilledFields as AutoFilledField[],
      ...centralRndOf(row, now),
    }));

    return { items, total, page, pageSize, totalPages };
  }

  /**
   * What the Bill Type and SBU filters of the Central R&D view offer: the distinct values (as written, no empty ones) among the active
   * CENTRAL_RND users of the PM's workspace, sorted. Every PM of the workspace sees the same values.
   */
  async centralRndValues(actor: PmActor): Promise<CentralRndValuesResponse> {
    const base = { workspaceId: actor.workspaceId, resource: 'CENTRAL_RND' as const, archivedAt: null };
    const [billTypes, sbus] = await Promise.all([
      this.prisma.user.findMany({ where: { ...base, billType: { not: null } }, distinct: ['billType'], select: { billType: true } }),
      this.prisma.user.findMany({ where: { ...base, sbu: { not: null } }, distinct: ['sbu'], select: { sbu: true } }),
    ]);
    return {
      billTypes: sortedValues(billTypes.map((r) => r.billType)),
      sbus: sortedValues(sbus.map((r) => r.sbu)),
    };
  }
}

/**
 * The order of the list. Users with no value in the sorted column come last, whichever direction; the name and then the User ID break
 * ties, so a page never shows the same user twice or skips one.
 */
function orderOf(query: UserListQuery): Prisma.UserOrderByWithRelationInput[] {
  const dir = query.dir ?? 'asc';
  switch (query.sort) {
    case 'billType':
      return [{ billType: { sort: dir, nulls: 'last' } }, { name: 'asc' }, { userId: 'asc' }];
    case 'sbu':
      return [{ sbu: { sort: dir, nulls: 'last' } }, { name: 'asc' }, { userId: 'asc' }];
    default:
      return [{ name: dir }, { userId: 'asc' }];
  }
}

/** Distinct, non-empty, sorted without regard to upper/lower case (then by code point, so the order is the same everywhere). */
function sortedValues(values: (string | null)[]): string[] {
  const unique = [...new Set(values.filter((v): v is string => !!v && v.trim() !== ''))];
  return unique.sort((a, b) => {
    const x = a.toLowerCase();
    const y = b.toLowerCase();
    return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
  });
}

function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}
