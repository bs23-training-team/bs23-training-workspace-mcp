import { ConflictException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import type { QuestionSetStatusResponse } from '@bs23/contracts';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AiTaskService } from '../ai-tasks/ai-task.service.js';
import type { AuthUserPayload } from '../identity/types.js';
import { RateLimitStore } from '../identity/rate-limit.js';
import { needsRetakeIntake } from './intake-input.js';
import { ownedAssessment, timing } from './expertise-timer.service.js';

const publicQuestions = {
  orderBy: { position: 'asc' },
  select: {
    position: true,
    category: true,
    topic: true,
    marks: true,
    estimatedMinutes: true,
    question: {
      select: {
        id: true,
        type: true,
        level: true,
        text: true,
        questionOptions: {
          orderBy: { order: 'asc' },
          select: { id: true, text: true },
        },
      },
    },
  },
} as const satisfies Prisma.ExpertiseVersion$allocatedQuestionsArgs;

@Injectable()
export class ExpertiseQuestionsService {
  private readonly requests = new RateLimitStore();

  constructor(
    private readonly prisma: PrismaService,
    private readonly aiTasks: AiTaskService,
  ) {}

  async read(actor: AuthUserPayload, id: string) {
    const assessment = await this.prisma.expertiseVersion.findFirst({
      where: ownedAssessment(actor, id),
      select: {
        id: true,
        status: true,
        startedAt: true,
        durationMin: true,
        totalMarks: true,
        allocatedQuestions: publicQuestions,
      },
    });
    if (!assessment) throw new NotFoundException('Assessment not found.');
    if (timing(assessment).remainingMs === 0)
      throw new ConflictException('The assessment time is over.');
    if (!assessment.allocatedQuestions.length)
      throw new ConflictException('Questions have not been generated.');
    const { allocatedQuestions: questions, ...summary } = assessment;
    return { ...summary, questions };
  }

  /**
   * The trainee's page asks this until the questions exist. The questions are written by a Claude agent through the MCP task queue:
   * READY when they are saved; PREPARING otherwise, after making sure an open AI task exists (enqueue is idempotent).
   * A plain read comes first; enqueue runs only when no QUEUED or CLAIMED task exists. When the latest task is FAILED or CANCELLED the answer
   * is WAITING_FOR_PM and nothing is queued: only a PM can requeue it.
   */
  async generate(actor: AuthUserPayload, id: string): Promise<QuestionSetStatusResponse> {
    const { workspaceId, userId } = ownedAssessment(actor, id);
    const assessment = await this.prisma.expertiseVersion.findFirst({
      where: ownedAssessment(actor, id),
      select: {
        status: true,
        retakeRequestId: true,
        questionsGeneratedAt: true,
        intake: true,
        durationMin: true,
        totalMarks: true,
        startedAt: true,
        _count: { select: { allocatedQuestions: true } },
      },
    });
    if (!assessment) throw new NotFoundException('Assessment not found.');
    const { status, startedAt, durationMin, totalMarks } = assessment;
    if (
      status !== 'READY_TO_START' ||
      startedAt !== null ||
      durationMin === null ||
      durationMin < 1 ||
      durationMin > 180 ||
      totalMarks === null ||
      totalMarks < 1 ||
      totalMarks > 1000
    ) {
      throw new ConflictException('Assessment is not ready for question generation.');
    }
    if (assessment._count.allocatedQuestions) {
      return { status: 'READY', questionCount: assessment._count.allocatedQuestions };
    }
    if (assessment.intake === null || needsRetakeIntake(assessment)) {
      throw new ConflictException('Submit About you before generating assessment questions.');
    }
    if (!this.requests.hit(JSON.stringify([workspaceId, userId]), 5, 60_000).allowed) {
      throw new HttpException('Too many question-set requests. Try again in a minute.', HttpStatus.TOO_MANY_REQUESTS);
    }

    const where = { workspaceId, kind: 'QUESTION_SET' as const, targetId: id };
    const open = await this.prisma.aiTask.findFirst({ where: { ...where, status: { in: ['QUEUED', 'CLAIMED'] } }, select: { id: true } });
    if (open) return { status: 'PREPARING' };
    const latest = await this.prisma.aiTask.findFirst({ where, orderBy: { createdAt: 'desc' }, select: { status: true } });
    if (latest?.status === 'FAILED' || latest?.status === 'CANCELLED') return { status: 'WAITING_FOR_PM' };
    await this.aiTasks.enqueue(workspaceId, 'QUESTION_SET', id);
    return { status: 'PREPARING' };
  }
}
