import { Injectable, OnModuleInit } from '@nestjs/common';
import { AiTaskHandlerRegistry } from '../ai-tasks/ai-task-handler.registry.js';
import { AiTaskRejection, type AiTaskHandler, type AiTaskRecord, type AiTaskTx } from '../ai-tasks/ai-task.types.js';
import { labelByTarget } from '../ai-tasks/pm-labels.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { matchCatalogCourse, proposalEvidence, validateCourseSuggestions } from './expertise-course-proposals.js';
import { COURSE_SUGGESTIONS_INSTRUCTIONS, COURSE_SUGGESTIONS_OUTPUT_FORMAT } from './expertise-result-instructions.js';
import { parseIntakeContext } from './intake-input.js';

const NOT_READY = 'The Skill Assessment is not ready for course suggestions (missing, not graded or analysed, or already done).';

/**
 * AI task handler for COURSE_SUGGESTIONS (F5): a Claude agent proposes one course per weak skill of a graded Skill Assessment through MCP.
 * `task.targetId` is the ExpertiseVersion id. Every query is scoped by `task.workspaceId`.
 */
@Injectable()
export class CourseSuggestionsTaskHandler implements AiTaskHandler, OnModuleInit {
  readonly kind = 'COURSE_SUGGESTIONS' as const;

  constructor(
    private readonly registry: AiTaskHandlerRegistry,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  summary(): string {
    return 'Course suggestions';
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
        tx.expertiseVersion.findMany({ where: { id: { in: ids }, workspaceId: { in: workspaceIds } }, select: { id: true, workspaceId: true, user: { select: { name: true } } } }),
      (row) => `${this.summary()} for ${row.user.name}`,
      this.summary(),
    );
  }

  /** The weak skills (reference, skill, percentage, priority) and the roles the trainee prefers. No name, email or id. */
  async getContext(task: AiTaskRecord, tx: AiTaskTx) {
    const { evidence, roles } = await this.ready(task, tx);
    return {
      instructions: [...COURSE_SUGGESTIONS_INSTRUCTIONS],
      preferredRoles: roles,
      skills: evidence,
      outputFormat: COURSE_SUGGESTIONS_OUTPUT_FORMAT,
    };
  }

  /** Validates strictly, writes the recommendation rows with a conditional update, then tells the trainee and every PM. */
  async save(task: AiTaskRecord, result: unknown, tx: AiTaskTx) {
    const { evidence, version } = await this.ready(task, tx);
    let choices: ReturnType<typeof validateCourseSuggestions>;
    try {
      choices = validateCourseSuggestions(result, evidence);
    } catch (error) {
      throw new AiTaskRejection('validation_failed', error instanceof Error ? error.message : 'The suggestions are not valid.');
    }
    const { workspaceId, targetId: id } = task;
    const { count } = await tx.expertiseVersion.updateMany({
      where: {
        id,
        workspaceId,
        status: 'SUBMITTED',
        marksObtained: { not: null },
        analysis: { not: Prisma.AnyNull },
        analysedAt: { not: null },
        recommendationsGeneratedAt: null,
      },
      data: { recommendationsGeneratedAt: new Date() },
    });
    if (count === 0) throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    const approved = await tx.course.findMany({
      where: { workspaceId, isApproved: true },
      select: { id: true, title: true, targetSkills: true },
    });
    const titles = new Set<string>();
    await tx.recommendation.createMany({
      data: choices.map((choice) => {
        let proposedTitle = choice.proposedTitle;
        while (titles.has(proposedTitle)) proposedTitle += ' · ' + choice.proposedSkill;
        titles.add(proposedTitle);
        return {
          ...choice,
          proposedTitle,
          courseId: matchCatalogCourse(proposedTitle, choice.proposedSkill, approved),
          workspaceId,
          expertiseVersionId: id,
          userId: version.userId,
        };
      }),
    });
    const message = `Skill Assessment results for ${version.user.name} are ready.`;
    await this.notifications.notifyUser(tx, {
      workspaceId,
      userId: version.userId,
      category: 'Assessment result',
      title: 'Skill Assessment results',
      message,
      link: '/trainee/skill-analysis',
    });
    await this.notifications.notifyAllPms(tx, {
      workspaceId,
      category: 'Skill report submitted',
      title: 'Skill Assessment results',
      message,
      link: '/pm/assessment',
    });
    return { recommendations: choices.length };
  }

  private async ready(task: AiTaskRecord, tx: AiTaskTx) {
    const version = await tx.expertiseVersion.findFirst({
      where: { id: task.targetId, workspaceId: task.workspaceId },
      select: {
        userId: true,
        status: true,
        marksObtained: true,
        analysis: true,
        analysedAt: true,
        intake: true,
        recommendationsGeneratedAt: true,
        user: { select: { name: true } },
        allocatedQuestions: { select: { questionId: true, topic: true, marks: true } },
        expertiseAnswers: { where: { workspaceId: task.workspaceId }, select: { questionId: true, marksAwarded: true } },
      },
    });
    if (
      !version ||
      version.status !== 'SUBMITTED' ||
      version.marksObtained === null ||
      version.analysis === null ||
      version.analysedAt === null ||
      version.recommendationsGeneratedAt !== null
    ) {
      throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    }
    const evidence = proposalEvidence(version.allocatedQuestions, version.expertiseAnswers);
    if (!evidence.length) throw new AiTaskRejection('target_not_ready', NOT_READY, true);
    let roles: string[];
    try {
      roles = parseIntakeContext(version.intake).q3;
    } catch {
      throw new AiTaskRejection('target_not_ready', 'The saved About you answers are incomplete.', true);
    }
    return { version, evidence, roles };
  }
}
