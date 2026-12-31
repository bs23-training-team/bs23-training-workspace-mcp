import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { ExpertiseSubmissionService } from './expertise-submission.service.js';
import { expertiseDeadline } from './expertise-timer.service.js';

export class ExpertiseSubmissionJob {
  private readonly logger = new Logger(ExpertiseSubmissionJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly submissions: ExpertiseSubmissionService,
  ) {}

  async sweep(now = new Date()): Promise<number> {
    let submitted = 0;
    let lastId: string | undefined;
    while (true) {
      const assessments = await this.prisma.expertiseVersion.findMany({
        where: {
          id: lastId === undefined ? undefined : { gt: lastId },
          status: 'IN_PROGRESS',
          startedAt: { lte: new Date(now.getTime() - 60_000) },
          durationMin: { gt: 0 },
          questionsGeneratedAt: { not: null },
        },
        select: {
          id: true,
          workspaceId: true,
          startedAt: true,
          durationMin: true,
        },
        orderBy: { id: 'asc' },
        take: 100,
      });
      for (const { id, workspaceId, startedAt, durationMin } of assessments) {
        if (
          !startedAt ||
          durationMin === null ||
          expertiseDeadline(startedAt, durationMin) > now.getTime()
        )
          continue;
        try {
          if (await this.submissions.submitExpired(id, workspaceId))
            submitted++;
        } catch (error) {
          const reason = error instanceof Error ? error.name : 'UnknownError';
          this.logger.error(
            `Could not finalize expired assessment ${id} (${reason}). A later sweep will retry it.`,
          );
        }
      }
      if (assessments.length < 100) return submitted;
      lastId = assessments.at(-1)!.id;
    }
  }
}
