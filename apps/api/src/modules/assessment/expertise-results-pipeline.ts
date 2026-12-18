import type { ResultState } from '@bs23/contracts';
import { Prisma } from '../../generated/prisma/client.js';
import type { AiTaskKind } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AiTaskService } from '../ai-tasks/ai-task.service.js';
import { applyGrading, loadGrading } from './expertise-grading-core.js';
import { proposalEvidence } from './expertise-course-proposals.js';
import { writeRuleAnalysis } from './expertise-skill-rule.js';
import { ExpertiseSkillResultsService, type SkillResults } from './expertise-skill-results.service.js';

type Enqueue = Pick<AiTaskService, 'enqueue'>;

/** An open task a save made the server queue: what the agent finds next in list_ai_tasks. */
export type NextTask = { kind: AiTaskKind; targetId: string };

/**
 * What happens to a Skill Assessment after it is handed in: grading, the skill analysis (a server rule) and the course suggestions.
 * The steps that need a person's judgement (written grading, course titles) are MCP tasks; the rest runs here, in the caller's transaction.
 */
export class ExpertiseResultsPipeline {
  constructor(
    private readonly prisma: PrismaService,
    private readonly skillResults: ExpertiseSkillResultsService,
    private readonly aiTasks: Enqueue,
  ) {}

  /**
   * Called in the same transaction that sets the version to SUBMITTED. Without a written answer to mark it grades at once
   * (MCQ marks, skipped = 0) and carries on; otherwise it queues one ASSESSMENT_GRADING task.
   */
  async afterSubmit(tx: Prisma.TransactionClient, id: string, workspaceId: string) {
    const loaded = await loadGrading(tx, workspaceId, id);
    if (!loaded) return;
    if (loaded.plan.written.length) {
      await this.aiTasks.enqueue(workspaceId, 'ASSESSMENT_GRADING', id, tx);
      return;
    }
    await this.gradeAtOnce(tx, id, workspaceId, loaded.plan.grades);
  }

  /** The server part of grading, then F4 and F5. Returns false when somebody else graded first. */
  async gradeAtOnce(tx: Prisma.TransactionClient, id: string, workspaceId: string, grades: Parameters<typeof applyGrading>[4]) {
    const results = await applyGrading(tx, this.skillResults, id, workspaceId, grades);
    if (!results) return false;
    await this.afterGrading(tx, id, workspaceId, results);
    return true;
  }

  /**
   * F4 by rule, then F5: no suggestions to make is final; otherwise one COURSE_SUGGESTIONS task.
   * Returns the open task the agent has to do next (empty when none was queued).
   */
  async afterGrading(tx: Prisma.TransactionClient, id: string, workspaceId: string, results: Pick<SkillResults, 'marksObtained' | 'totalMarks' | 'skills'>): Promise<NextTask[]> {
    await writeRuleAnalysis(tx, id, workspaceId, results);
    return this.startSuggestions(tx, id, workspaceId, true);
  }

  /** Nothing to suggest is final (recorded as done). Otherwise one COURSE_SUGGESTIONS task, unless `enqueue` is false. */
  private async startSuggestions(tx: Prisma.TransactionClient, id: string, workspaceId: string, enqueue: boolean): Promise<NextTask[]> {
    const version = await tx.expertiseVersion.findFirst({
      where: { id, workspaceId },
      select: {
        recommendationsGeneratedAt: true,
        allocatedQuestions: { select: { questionId: true, topic: true, marks: true } },
        expertiseAnswers: { where: { workspaceId }, select: { questionId: true, marksAwarded: true } },
      },
    });
    if (!version || version.recommendationsGeneratedAt) return [];
    if (proposalEvidence(version.allocatedQuestions, version.expertiseAnswers).length === 0) {
      await tx.expertiseVersion.updateMany({
        where: { id, workspaceId, status: 'SUBMITTED', marksObtained: { not: null }, recommendationsGeneratedAt: null },
        data: { recommendationsGeneratedAt: new Date() },
      });
      return [];
    }
    if (!enqueue) return [];
    await this.aiTasks.enqueue(workspaceId, 'COURSE_SUGGESTIONS', id, tx);
    return [{ kind: 'COURSE_SUGGESTIONS', targetId: id }];
  }

  /**
   * The state of one task kind for the page that asks. A plain read comes first; a task is queued only when none is open and the
   * latest one did not fail (a failed or cancelled task waits for a PM).
   */
  async taskState(kind: AiTaskKind, workspaceId: string, id: string): Promise<Exclude<ResultState, 'READY'>> {
    const where = { workspaceId, kind, targetId: id };
    const open = await this.prisma.aiTask.findFirst({ where: { ...where, status: { in: ['QUEUED', 'CLAIMED'] } }, select: { id: true } });
    if (open) return 'PREPARING';
    const latest = await this.prisma.aiTask.findFirst({ where, orderBy: { createdAt: 'desc' }, select: { status: true } });
    if (latest?.status === 'FAILED' || latest?.status === 'CANCELLED') return 'WAITING_FOR_PM';
    await this.aiTasks.enqueue(workspaceId, kind, id);
    return 'PREPARING';
  }

  /** READY when graded. A version that needs no written grading (handed in before this change) is graded now; else the task state. */
  async ensureGraded(workspaceId: string, id: string): Promise<ResultState> {
    const row = await this.prisma.expertiseVersion.findFirst({ where: { id, workspaceId }, select: { marksObtained: true } });
    if (row?.marksObtained != null) return 'READY';
    const done = await this.prisma.$transaction(async (tx) => {
      const loaded = await loadGrading(tx, workspaceId, id);
      if (!loaded) return false;
      if (loaded.marksObtained !== null) return true;
      if (loaded.plan.written.length) return false;
      await this.gradeAtOnce(tx, id, workspaceId, loaded.plan.grades);
      return true;
    }, { isolationLevel: 'ReadCommitted', timeout: 30_000 });
    return done ? 'READY' : this.taskState('ASSESSMENT_GRADING', workspaceId, id);
  }

  /** A graded version without an analysis (graded before this change): writes it by rule and starts the suggestions. */
  async ensureAnalysed(workspaceId: string, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const results = await this.skillResults.recordGrading(tx, id, workspaceId);
      await this.afterGrading(tx, id, workspaceId, results);
    }, { isolationLevel: 'ReadCommitted', timeout: 30_000 });
  }

  /** READY when the suggestions are saved; otherwise whether the COURSE_SUGGESTIONS task is open or waiting for a PM. */
  async ensureSuggested(workspaceId: string, id: string): Promise<ResultState> {
    const row = await this.prisma.expertiseVersion.findFirst({ where: { id, workspaceId }, select: { recommendationsGeneratedAt: true } });
    if (row?.recommendationsGeneratedAt) return 'READY';
    await this.prisma.$transaction((tx) => this.startSuggestions(tx, id, workspaceId, false), { isolationLevel: 'ReadCommitted' });
    const after = await this.prisma.expertiseVersion.findFirst({ where: { id, workspaceId }, select: { recommendationsGeneratedAt: true } });
    if (after?.recommendationsGeneratedAt) return 'READY';
    return this.taskState('COURSE_SUGGESTIONS', workspaceId, id);
  }
}
