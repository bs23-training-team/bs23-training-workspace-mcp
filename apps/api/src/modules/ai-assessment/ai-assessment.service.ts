import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import type {
  AiAssessmentDraftResponse,
  AiAssessmentDraftStart,
  AiAssessmentPeriod,
  AiAssessmentQuestion,
  AiAssessmentSetup,
  AiAssessmentStart,
} from '@bs23/contracts';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AiTaskService } from '../ai-tasks/ai-task.service.js';
import { RateLimitStore } from '../identity/rate-limit.js';
import { AiAssessmentEvidenceService } from './ai-assessment-evidence.service.js';

/** How many question drafts one PM may ask for in a minute. Per API instance, in memory (same store the Skill Assessment uses). */
const QUESTION_SETS_PER_PM_PER_MINUTE = 5;
const QUESTION_SET_WINDOW_MS = 60_000;

/**
 * How many questions to ask: a weekly assessment is shorter than a monthly one, and the more the user did in the period
 * (sprint tasks plus courses), the more questions: one more for every three items. Weekly 3 to 8, monthly 6 to 15.
 */
export function questionCount(period: AiAssessmentPeriod, workItems: number): number {
  const base = period === 'WEEKLY' ? 3 : 6;
  const max = period === 'WEEKLY' ? 8 : 15;
  return Math.min(max, base + Math.floor(Math.max(0, workItems) / 3));
}

export function todayIso(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * PM AI Assessment (F6). A PM's request is saved as an AiQuestionDraft (WRITING) and a PROGRESS_QUESTIONS AI task is queued in the same
 * transaction. A Claude agent writes the questions through the MCP task queue (progress-questions.handler.ts); the PM polls the draft,
 * reviews the questions and assigns them. Nothing here calls OpenRouter.
 */
@Injectable()
export class AiAssessmentService {
  private readonly questionRequests = new RateLimitStore();

  constructor(
    private readonly prisma: PrismaService,
    private readonly evidence: AiAssessmentEvidenceService,
    private readonly aiTasks: AiTaskService,
  ) {}

  /** Reads the user's work of the last week or month, saves the request as a draft and queues the task. Returns at once. */
  async createDraft(pm: { pmId: string; workspaceId: string }, start: AiAssessmentStart): Promise<AiAssessmentDraftStart> {
    if (!this.questionRequests.hit(JSON.stringify([pm.workspaceId, pm.pmId]), QUESTION_SETS_PER_PM_PER_MINUTE, QUESTION_SET_WINDOW_MS).allowed)
      throw new HttpException('Too many question-set requests. Try again in a minute.', HttpStatus.TOO_MANY_REQUESTS);
    const work = await this.evidence.readWork(pm, start.userId, start.period, new Date());
    const count = questionCount(start.period, work.taskCount + work.courseCount);
    const setup: AiAssessmentSetup = { ...work.setup, depth: start.depth, durationMin: count * 5, types: start.types };
    const draft = await this.prisma.$transaction(async (tx) => {
      const created = await tx.aiQuestionDraft.create({
        data: {
          workspaceId: pm.workspaceId,
          requestedByPmId: pm.pmId,
          userId: start.userId,
          period: start.period,
          depth: start.depth,
          types: start.types as unknown as Prisma.InputJsonValue,
          instruction: start.instruction ?? null,
          setup: setup as unknown as Prisma.InputJsonValue,
          periodStart: new Date(`${work.periodStart}T00:00:00.000Z`),
          periodEnd: new Date(`${work.periodEnd}T00:00:00.000Z`),
          assessmentDate: new Date(`${todayIso()}T00:00:00.000Z`),
          count,
          taskCount: work.taskCount,
          courseCount: work.courseCount,
        },
        select: { id: true },
      });
      await this.aiTasks.enqueue(pm.workspaceId, 'PROGRESS_QUESTIONS', created.id, tx, pm.pmId);
      return created;
    });
    return { draftId: draft.id, status: 'WRITING' };
  }

  /** The draft of a PM's workspace: where it stands, and the questions when they are ready. Another workspace's draft is "not found". */
  async getDraft(pm: { pmId: string; workspaceId: string }, id: string): Promise<AiAssessmentDraftResponse> {
    const draft = await this.prisma.aiQuestionDraft.findFirst({
      where: { id, workspaceId: pm.workspaceId },
      include: { user: { select: { name: true } } },
    });
    if (!draft) throw new NotFoundException('Draft not found.');
    if (draft.status === 'READY' && draft.questions !== null && draft.durationMin !== null) {
      const setup = { ...(draft.setup as unknown as AiAssessmentSetup), durationMin: draft.durationMin };
      return {
        draftId: draft.id,
        status: 'READY',
        taskState: 'DONE',
        userId: draft.userId,
        userName: draft.user.name,
        period: draft.period as AiAssessmentPeriod,
        assessmentDate: draft.assessmentDate.toISOString().slice(0, 10),
        periodStart: draft.periodStart.toISOString().slice(0, 10),
        periodEnd: draft.periodEnd.toISOString().slice(0, 10),
        setup,
        taskCount: draft.taskCount,
        courseCount: draft.courseCount,
        questions: draft.questions as unknown as AiAssessmentQuestion[],
      };
    }
    if (draft.status === 'USED') return { draftId: draft.id, status: 'USED', taskState: 'DONE' };
    return { draftId: draft.id, status: 'WRITING', taskState: await this.taskState(pm.workspaceId, draft.id) };
  }

  /** WRITING while a task is open (or none was found), WAITING_FOR_PM when the latest task FAILED or was cancelled. */
  private async taskState(workspaceId: string, draftId: string): Promise<'WRITING' | 'WAITING_FOR_PM'> {
    const where = { workspaceId, kind: 'PROGRESS_QUESTIONS' as const, targetId: draftId };
    const open = await this.prisma.aiTask.findFirst({ where: { ...where, status: { in: ['QUEUED', 'CLAIMED'] } }, select: { id: true } });
    if (open) return 'WRITING';
    const latest = await this.prisma.aiTask.findFirst({ where, orderBy: { createdAt: 'desc' }, select: { status: true } });
    return latest?.status === 'FAILED' || latest?.status === 'CANCELLED' ? 'WAITING_FOR_PM' : 'WRITING';
  }
}
