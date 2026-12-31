import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import type { Priority, SkillStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUserPayload } from '../identity/types.js';
import { assessmentReviewScope as skillResultScope } from './expertise-timer.service.js';

const priorities: Record<SkillStatus, Priority> = {
  NEEDS_REVISION: 'HIGH',
  DEVELOPING: 'MEDIUM',
  STRONG: 'LOW',
  NOT_ASSESSED: 'LOW',
};

type ResultScope = Prisma.ExpertiseVersionWhereInput & {
  id: string;
  workspaceId: string;
};

export { skillResultScope };
export type SkillResults = Awaited<ReturnType<ExpertiseSkillResultsService['read']>>;

@Injectable()
export class ExpertiseSkillResultsService {
  constructor(private readonly prisma: PrismaService) {}

  read(actor: AuthUserPayload, id: string) {
    return this.calculate(this.prisma, skillResultScope(actor, id));
  }

  /** The same result for a read-only view of the workspace (the directory's skill profile): scope is the workspace, nothing is written. */
  readForReview(workspaceId: string, id: string) {
    return this.calculate(this.prisma, { id, workspaceId });
  }

  /** Saves the per-skill results of a graded version and returns them. */
  async recordGrading(
    tx: Prisma.TransactionClient,
    id: string,
    workspaceId: string,
  ) {
    return this.calculate(tx, { id, workspaceId }, true);
  }

  private async calculate(
    db: Pick<
      PrismaService,
      'expertiseVersion' | 'expertiseTechnologyResult' | 'skill'
    >,
    scope: ResultScope,
    persist = false,
  ) {
    const { id, workspaceId } = scope;
    const assessment = await db.expertiseVersion.findFirst({
      where: scope,
      select: {
        status: true,
        marksObtained: true,
        totalMarks: true,
        allocatedQuestions: {
          select: {
            questionId: true,
            marks: true,
            question: {
              select: {
                skill: { select: { id: true, name: true, workspaceId: true } },
              },
            },
          },
        },
        expertiseAnswers: {
          where: { workspaceId },
          select: { questionId: true, marksAwarded: true, skipped: true },
        },
        expertiseTechnologyResults: {
          where: { workspaceId, skill: { workspaceId } },
          select: { skillId: true, skill: { select: { name: true } } },
        },
      },
    });
    if (!assessment) throw new NotFoundException('Assessment not found.');
    const {
      status,
      marksObtained,
      totalMarks,
      allocatedQuestions,
      expertiseAnswers,
      expertiseTechnologyResults,
    } = assessment;
    if (
      status !== 'SUBMITTED' ||
      marksObtained === null ||
      totalMarks === null ||
      !allocatedQuestions.length
    ) {
      throw new ConflictException('Assessment grading is not complete.');
    }

    const newSnapshot = expertiseTechnologyResults.length === 0;
    const names = new Map(
      expertiseTechnologyResults.map(({ skillId, skill }) => [
        skillId,
        skill.name,
      ]),
    );
    if (newSnapshot) {
      const catalog = await db.skill.findMany({
        where: { workspaceId, isActive: true },
        select: { id: true, name: true },
      });
      for (const skill of catalog) names.set(skill.id, skill.name);
    }
    const saved = new Set(
      expertiseTechnologyResults.map(({ skillId }) => skillId),
    );
    const answers = new Map(
      expertiseAnswers.map((answer) => [answer.questionId, answer]),
    );
    const bySkill = new Map<
      string,
      {
        marksAwarded: Prisma.Decimal;
        marksPossible: number;
        total: number;
        correct: number;
        skipped: number;
      }
    >();
    for (const {
      questionId,
      marks,
      question: { skill },
    } of allocatedQuestions) {
      const answer = answers.get(questionId);
      if (!answer || answer.marksAwarded === null)
        throw new ConflictException('Assessment grading is not complete.');
      if (!skill || skill.workspaceId !== workspaceId) continue;
      names.set(skill.id, skill.name);
      const summary = bySkill.get(skill.id) ?? {
        marksAwarded: new Prisma.Decimal(0),
        marksPossible: 0,
        total: 0,
        correct: 0,
        skipped: 0,
      };
      summary.total++;
      summary.marksPossible += marks;
      if (answer.skipped) {
        summary.skipped++;
      } else {
        summary.marksAwarded = summary.marksAwarded.plus(answer.marksAwarded);
        if (answer.marksAwarded.equals(marks)) summary.correct++;
      }
      bySkill.set(skill.id, summary);
    }

    const skills = [...names]
      .map(([skillId, name]) => {
        const summary = bySkill.get(skillId);
        const marksAwarded = summary?.marksAwarded ?? new Prisma.Decimal(0);
        const marksPossible = summary?.marksPossible ?? 0;
        const total = summary?.total ?? 0;
        const correct = summary?.correct ?? 0;
        const skipped = summary?.skipped ?? 0;
        let status: SkillStatus = 'NOT_ASSESSED';
        // Assessment grading bands are STRONG at 80%, DEVELOPING at 60%, and NEEDS_REVISION below.
        // Compare exact marks before rounding the percentage for display.
        const scaled = marksAwarded.times(100);
        if (total > skipped) {
          status = scaled.greaterThanOrEqualTo(marksPossible * 80)
            ? 'STRONG'
            : scaled.greaterThanOrEqualTo(marksPossible * 60)
              ? 'DEVELOPING'
              : 'NEEDS_REVISION';
        }
        return {
          skillId,
          name,
          status,
          priority: priorities[status],
          total,
          correct,
          skipped,
          marksAwarded: marksAwarded.toNumber(),
          marksPossible,
          percentage: marksPossible
            ? scaled.dividedBy(marksPossible).toDecimalPlaces(2).toNumber()
            : null,
        };
      })
      .sort((left, right) => left.name.localeCompare(right.name));

    const missing = skills
      .filter(({ skillId }) => !saved.has(skillId))
      .map(({ skillId, status, priority, total, correct, skipped }) => ({
        workspaceId,
        expertiseVersionId: id,
        skillId,
        status,
        priority,
        total,
        correct,
        skipped,
      }));
    if (persist && missing.length) {
      await db.expertiseTechnologyResult.createMany({
        data: missing,
        skipDuplicates: true,
      });
    }
    return { id, marksObtained: marksObtained.toNumber(), totalMarks, skills };
  }
}
