import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { ResultStateResponse } from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUserPayload } from '../identity/types.js';
import { ExpertiseResultsPipeline } from './expertise-results-pipeline.js';
import { assessmentReviewScope, ownedAssessment } from './expertise-timer.service.js';

@Injectable()
export class ExpertiseGradingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pipeline: ExpertiseResultsPipeline,
  ) {}

  read(actor: AuthUserPayload, id: string) {
    return this.readResult(this.prisma, ownedAssessment(actor, id));
  }

  /** No AI. READY with the marks when graded; otherwise PREPARING or WAITING_FOR_PM (see ExpertiseResultsPipeline.taskState). */
  async grade(actor: AuthUserPayload, id: string): Promise<ResultStateResponse<Awaited<ReturnType<ExpertiseGradingService['readResult']>>>> {
    const scope = assessmentReviewScope(actor, id);
    const row = await this.prisma.expertiseVersion.findFirst({ where: scope, select: { status: true } });
    if (!row) throw new NotFoundException('Assessment not found.');
    if (row.status !== 'SUBMITTED') throw new ConflictException('Assessment is not submitted.');
    const state = await this.pipeline.ensureGraded(scope.workspaceId, id);
    if (state !== 'READY') return { status: state };
    return { status: 'READY', data: await this.readResult(this.prisma, scope) };
  }

  private async readResult(
    db: Pick<PrismaService, 'expertiseVersion'>,
    scope: ReturnType<typeof assessmentReviewScope>,
  ) {
    const result = await db.expertiseVersion.findFirst({
      where: scope,
      select: {
        id: true,
        status: true,
        endReason: true,
        totalMarks: true,
        marksObtained: true,
        allocatedQuestions: {
          where: { question: { workspaceId: scope.workspaceId } },
          orderBy: { position: 'asc' },
          select: { questionId: true, marks: true, position: true },
        },
        expertiseAnswers: {
          where: { workspaceId: scope.workspaceId },
          select: { questionId: true, marksAwarded: true },
        },
      },
    });
    if (!result) throw new NotFoundException('Assessment not found.');
    const {
      id,
      status,
      endReason,
      totalMarks,
      marksObtained,
      allocatedQuestions,
      expertiseAnswers,
    } = result;
    if (
      status !== 'SUBMITTED' ||
      marksObtained === null ||
      !allocatedQuestions.length
    ) {
      throw new ConflictException('Assessment grading is not complete.');
    }
    const saved = new Map(
      expertiseAnswers.map((answer) => [
        answer.questionId,
        answer.marksAwarded,
      ]),
    );
    const questions = allocatedQuestions.map(
      ({ questionId, marks, position }) => {
        const marksAwarded = saved.get(questionId);
        if (marksAwarded == null)
          throw new ConflictException('Assessment grading is not complete.');
        return {
          questionId,
          position,
          marks,
          marksAwarded: marksAwarded.toNumber(),
        };
      },
    );
    return {
      id,
      status,
      endReason,
      totalMarks,
      marksObtained: marksObtained.toNumber(),
      questions,
    };
  }
}
