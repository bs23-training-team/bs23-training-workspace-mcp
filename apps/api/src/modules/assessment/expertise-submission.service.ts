import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUserPayload } from '../identity/types.js';
import { ExpertiseResultsPipeline } from './expertise-results-pipeline.js';
import {
  expertiseDeadline,
  ownedAssessment,
} from './expertise-timer.service.js';

const submissionFields = {
  id: true,
  status: true,
  submittedAt: true,
  endReason: true,
} as const;

type AssessmentScope = Prisma.ExpertiseVersionWhereInput & {
  id: string;
  workspaceId: string;
};
type ActiveAssessment = {
  id: string;
  workspaceId: string;
  startedAt: Date;
  durationMin: number;
};

@Injectable()
export class ExpertiseSubmissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly results: ExpertiseResultsPipeline,
  ) {}

  submit(actor: AuthUserPayload, id: string) {
    return this.finalize(ownedAssessment(actor, id), false);
  }

  submitExpired(id: string, workspaceId: string) {
    return this.finalize({ id, workspaceId }, true);
  }

  async lockActive(
    tx: Prisma.TransactionClient,
    scope: AssessmentScope,
  ): Promise<ActiveAssessment | undefined> {
    // Draft writes take this same row lock before changing answers.
    const [active] = await tx.expertiseVersion.updateManyAndReturn({
      where: {
        ...scope,
        status: 'IN_PROGRESS',
        startedAt: { not: null },
        durationMin: { gt: 0 },
        questionsGeneratedAt: { not: null },
      },
      data: { updatedAt: new Date() },
      select: { startedAt: true, durationMin: true },
    });
    if (!active?.startedAt || active.durationMin === null) return;
    return {
      id: scope.id,
      workspaceId: scope.workspaceId,
      startedAt: active.startedAt,
      durationMin: active.durationMin,
    };
  }

  async finalizeLocked(
    tx: Prisma.TransactionClient,
    active: ActiveAssessment,
    reason: 'SUBMITTED' | 'VIOLATIONS',
    submittedAt = new Date(),
  ) {
    const { id, workspaceId, startedAt, durationMin } = active;
    const hasExpired =
      submittedAt.getTime() >= expertiseDeadline(startedAt, durationMin);
    const allocations = await tx.expertiseQuestion.findMany({
      where: { expertiseVersionId: id, question: { workspaceId } },
      select: { questionId: true, question: { select: { skillId: true } } },
    });
    if (!allocations.length)
      throw new ConflictException('Assessment has no allocated questions.');
    await tx.expertiseAnswer.createMany({
      data: allocations.map(({ questionId, question }) => ({
        expertiseVersionId: id,
        workspaceId,
        questionId,
        skillId: question.skillId,
        skipped: true,
      })),
      skipDuplicates: true,
    });
    const submitted = await tx.expertiseVersion.update({
      where: { id, workspaceId },
      data: {
        status: 'SUBMITTED',
        submittedAt,
        endReason: hasExpired ? 'TIME_UP' : reason,
      },
      select: submissionFields,
    });
    // Every path that hands a version in (trainee, time-up job, violations) ends here, so grading starts in the same transaction.
    await this.results.afterSubmit(tx, id, workspaceId);
    return submitted;
  }

  private async finalize(scope: AssessmentScope, expiredOnly: boolean) {
    return this.prisma.$transaction(
      async (tx) => {
        const active = await this.lockActive(tx, scope);
        if (!active) {
          if (expiredOnly) return;
          const existing = await tx.expertiseVersion.findFirst({
            where: scope,
            select: submissionFields,
          });
          if (!existing) throw new NotFoundException('Assessment not found.');
          if (existing.status === 'SUBMITTED') return existing;
          throw new ConflictException('Assessment is not in progress.');
        }

        const submittedAt = new Date();
        const hasExpired =
          submittedAt.getTime() >=
          expertiseDeadline(active.startedAt, active.durationMin);
        if (expiredOnly && !hasExpired) return;

        return this.finalizeLocked(tx, active, 'SUBMITTED', submittedAt);
      },
      // Grading a MCQ-only hand-in runs in this transaction too, so it gets the same room as the grading save.
      { isolationLevel: 'ReadCommitted', timeout: 30_000 },
    );
  }
}
