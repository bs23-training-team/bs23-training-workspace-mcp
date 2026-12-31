import { BadRequestException, Injectable } from '@nestjs/common';
import type { AssessmentOverview, AssessmentOverviewRow, AssessmentStage, IntegrityCounts, IntegrityLevel } from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUserPayload } from '../identity/types.js';
import { INTEGRITY_RULES, deriveIntegrity, meetsIntegrity, noIntegrityCounts } from './assessment-integrity.js';
import { deriveAssessmentStage, taskStateFrom, waitingTaskKind } from './assessment-stage.js';

/** The most trainees one request reads. More than this and the answer says `capped`. */
export const OVERVIEW_USER_CAP = 500;
const OVERVIEW_PAGE_SIZE = 25;
const OVERVIEW_PAGE_SIZE_MAX = 100;

const ASSESSMENT_STAGES: readonly AssessmentStage[] = [
  'NO_ASSESSMENT',
  'WAITING_FOR_PM_CONFIG',
  'WAITING_FOR_QUESTIONS',
  'READY_TO_START',
  'IN_PROGRESS',
  'SUBMITTED_WAITING_FOR_GRADING',
  'GRADED_WAITING_FOR_SUGGESTIONS',
  'COMPLETE',
];

export type OverviewQuery = { page?: string; pageSize?: string; stage?: string; integrity?: string; search?: string };

function whole(value: string | undefined, name: string, min: number, max: number, fallback: number) {
  if (value === undefined || value === '') return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new BadRequestException(`${name} must be a whole number from ${min} to ${max}.`);
  }
  return number;
}

/** What the PM tracker shows: one row per trainee of the PM's workspace, built from three queries however many trainees there are. */
@Injectable()
export class AssessmentOverviewService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(actor: AuthUserPayload, query: OverviewQuery): Promise<AssessmentOverview> {
    const page = whole(query.page, 'page', 1, 10_000, 1);
    const pageSize = whole(query.pageSize, 'pageSize', 1, OVERVIEW_PAGE_SIZE_MAX, OVERVIEW_PAGE_SIZE);
    const stage = query.stage === undefined || query.stage === '' ? undefined : query.stage;
    if (stage !== undefined && !ASSESSMENT_STAGES.includes(stage as AssessmentStage)) {
      throw new BadRequestException('stage is not a known assessment stage.');
    }
    const integrity = query.integrity === undefined || query.integrity === '' ? undefined : query.integrity;
    if (integrity !== undefined && integrity !== 'REVIEW' && integrity !== 'HIGH') {
      throw new BadRequestException('integrity must be REVIEW or HIGH.');
    }
    const atLeast = integrity as Exclude<IntegrityLevel, 'CLEAR'> | undefined;
    const search = (query.search ?? '').trim();
    if (search.length > 100) throw new BadRequestException('search must be at most 100 characters.');

    const { workspaceId } = actor;
    const users = await this.prisma.user.findMany({
      where: { workspaceId, archivedAt: null, ...(search ? { name: { contains: search, mode: 'insensitive' as const } } : {}) },
      orderBy: [{ name: 'asc' }, { userId: 'asc' }],
      select: { userId: true, name: true },
      take: OVERVIEW_USER_CAP,
    });
    const versions = users.length
      ? await this.prisma.expertiseVersion.findMany({
          where: { workspaceId, userId: { in: users.map(({ userId }) => userId) } },
          orderBy: [{ userId: 'asc' }, { version: 'desc' }],
          distinct: ['userId'],
          select: {
            id: true,
            userId: true,
            version: true,
            status: true,
            questionsGeneratedAt: true,
            startedAt: true,
            submittedAt: true,
            recommendationsGeneratedAt: true,
            marksObtained: true,
            totalMarks: true,
            durationMin: true,
          },
        })
      : [];
    const latest = new Map(versions.map((version) => [version.userId, version]));
    const counts = await this.proctoringCounts(workspaceId, versions.map(({ id }) => id));

    const rows = users
      .map(({ userId, name }): AssessmentOverviewRow => {
        const version = latest.get(userId) ?? null;
        return {
          userId,
          name,
          versionId: version?.id ?? null,
          version: version?.version ?? null,
          stage: deriveAssessmentStage(version),
          taskState: null,
          questionsGeneratedAt: version?.questionsGeneratedAt?.toISOString() ?? null,
          startedAt: version?.startedAt?.toISOString() ?? null,
          submittedAt: version?.submittedAt?.toISOString() ?? null,
          marksObtained: version?.marksObtained?.toNumber() ?? null,
          totalMarks: version?.totalMarks ?? null,
          integrity: version ? deriveIntegrity(counts.get(version.id) ?? noIntegrityCounts()) : null,
          durationMin: version?.durationMin ?? null,
        };
      })
      .filter((row) => stage === undefined || row.stage === stage)
      .filter((row) => atLeast === undefined || (row.integrity !== null && meetsIntegrity(row.integrity.level, atLeast)));

    const items = rows.slice((page - 1) * pageSize, page * pageSize);
    await this.addTaskStates(workspaceId, items);
    return {
      items,
      page,
      pageSize,
      total: rows.length,
      capped: users.length === OVERVIEW_USER_CAP,
    };
  }

  /** One query for the tasks of every waiting row on the page. A row waits on the task of its own stage. */
  private async addTaskStates(workspaceId: string, items: AssessmentOverviewRow[]) {
    const waiting = items.filter((row) => row.versionId !== null && waitingTaskKind(row.stage) !== null);
    if (!waiting.length) return;
    const tasks = await this.prisma.aiTask.findMany({
      where: {
        workspaceId,
        kind: { in: ['QUESTION_SET', 'ASSESSMENT_GRADING', 'COURSE_SUGGESTIONS'] },
        targetId: { in: waiting.map(({ versionId }) => versionId as string) },
      },
      orderBy: { createdAt: 'desc' },
      select: { kind: true, targetId: true, status: true },
    });
    for (const row of waiting) {
      const kind = waitingTaskKind(row.stage);
      row.taskState = taskStateFrom(tasks.filter((task) => task.kind === kind && task.targetId === row.versionId).map(({ status }) => status));
    }
  }

  /** The three browser rules counted for every fetched attempt with one query. */
  private async proctoringCounts(workspaceId: string, versionIds: string[]) {
    const byVersion = new Map<string, IntegrityCounts>();
    if (!versionIds.length) return byVersion;
    const groups = await this.prisma.proctoringViolation.groupBy({
      by: ['expertiseVersionId', 'rule'],
      where: { workspaceId, expertiseVersionId: { in: versionIds }, rule: { in: [...INTEGRITY_RULES] } },
      _count: { _all: true },
    });
    for (const group of groups) {
      const counts = byVersion.get(group.expertiseVersionId) ?? noIntegrityCounts();
      counts[group.rule as keyof IntegrityCounts] = group._count._all;
      byVersion.set(group.expertiseVersionId, counts);
    }
    return byVersion;
  }
}
