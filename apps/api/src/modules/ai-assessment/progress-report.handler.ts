import { Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { AiTaskHandlerRegistry } from '../ai-tasks/ai-task-handler.registry.js';
import { AiTaskRejection, type AiTaskHandler, type AiTaskRecord, type AiTaskTx } from '../ai-tasks/ai-task.types.js';
import { labelByTarget } from '../ai-tasks/pm-labels.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { buildReport, writtenItems } from './ai-assessment-report.js';
import { loadProgressCheck, type LoadedProgressCheck } from './progress-report-input.js';
import { PROGRESS_REPORT_INSTRUCTIONS, PROGRESS_REPORT_OUTPUT_FORMAT, depthText } from './progress-report-instructions.js';
import { ReportResultError, validateReportResult } from './progress-report-result.js';

const NOT_READY = 'The Progress Check is not ready for a report (missing, not handed in, or the report is already written).';

/**
 * AI task handler for PROGRESS_REPORT (F7): a Claude agent grades the written answers of a handed-in Progress Check through MCP.
 * `task.targetId` is the FinalAssessment id. Every query is scoped by `task.workspaceId`.
 */
@Injectable()
export class ProgressReportTaskHandler implements AiTaskHandler, OnModuleInit {
  readonly kind = 'PROGRESS_REPORT' as const;

  constructor(
    private readonly registry: AiTaskHandlerRegistry,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  summary(): string {
    return 'Progress Check report';
  }

  /** For the PM page and PM notices only. */
  async pmLabel(task: AiTaskRecord, tx: AiTaskTx): Promise<string> {
    return (await this.pmLabels([task], tx)).get(task.id) ?? this.summary();
  }

  /** The same labels for many tasks with one query (the PM list). */
  async pmLabels(tasks: AiTaskRecord[], tx: AiTaskTx): Promise<Map<string, string>> {
    return labelByTarget(
      tasks,
      (ids, workspaceIds) =>
        tx.finalAssessment.findMany({ where: { id: { in: ids }, workspaceId: { in: workspaceIds } }, select: { id: true, workspaceId: true, user: { select: { name: true } } } }),
      (row) => `${this.summary()} for ${row.user.name}`,
      this.summary(),
    );
  }

  private async ready(tx: AiTaskTx, task: AiTaskRecord): Promise<LoadedProgressCheck> {
    const loaded = await loadProgressCheck(tx, task.workspaceId, task.targetId);
    if (!loaded || loaded.status !== 'SUBMITTED' || loaded.report !== null) throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    return loaded;
  }

  /**
   * Rules, depth and the written answers. The items hold a questionId, the type, topic, question, expected points and the answer:
   * no name, email, user id, employee ID, PM name or any other id. The answers are the trainee's text and are passed on as data.
   */
  async getContext(task: AiTaskRecord, tx: AiTaskTx) {
    const loaded = await this.ready(tx, task);
    return {
      instructions: [...PROGRESS_REPORT_INSTRUCTIONS, depthText(loaded.depth)],
      depth: loaded.depth,
      totalExperience: loaded.totalExperience,
      topicExperience: loaded.topicExperience,
      items: writtenItems(loaded.input),
      outputFormat: PROGRESS_REPORT_OUTPUT_FORMAT,
    };
  }

  /**
   * Validates strictly, builds the report with `buildReport` and writes it with a conditional update (SUBMITTED, report still null).
   * Tells every PM of the workspace in the same transaction.
   */
  async save(task: AiTaskRecord, result: unknown, tx: AiTaskTx) {
    const loaded = await this.ready(tx, task);
    const written = writtenItems(loaded.input).map((item) => item.questionId);
    let output: Record<string, unknown>;
    try {
      output = validateReportResult(result, written);
    } catch (error) {
      if (error instanceof ReportResultError) throw new AiTaskRejection('validation_failed', error.message);
      throw error;
    }
    const report = buildReport(loaded.input, output, loaded.awayOutsideQuestions);
    const json = report as unknown as Prisma.InputJsonValue;
    // A course final is a draft: the agent's report is kept as it is (agentReport) and waits for a PM to confirm it. Weekly and monthly are final.
    const isCourseFinal = loaded.courseId !== null;
    const { count } = await tx.finalAssessment.updateMany({
      where: { id: loaded.id, workspaceId: loaded.workspaceId, status: 'SUBMITTED', report: { equals: Prisma.DbNull } },
      data: isCourseFinal ? { report: json, agentReport: json } : { report: json },
    });
    if (count === 0) throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    if (isCourseFinal) {
      await this.notifications.notifyAllPms(tx, {
        workspaceId: loaded.workspaceId,
        category: 'Final assessment',
        title: 'Final assessment ready for review',
        message: `Final assessment of ${loaded.courseTitle ?? 'a course'} is ready for your review.`,
        link: '/pm/final-assessment',
      });
      return { score: report.score, verdict: report.verdict };
    }
    await this.notifications.notifyAllPms(tx, {
      workspaceId: loaded.workspaceId,
      category: 'Progress Check submitted',
      title: 'Progress Check report ready',
      message: `The Progress Check report for ${loaded.userName} is ready.`,
      link: '/pm/final-assessment',
    });
    return { score: report.score, verdict: report.verdict };
  }
}
