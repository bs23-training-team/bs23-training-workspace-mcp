import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUserPayload } from '../identity/types.js';
import { needsRetakeIntake } from './intake-input.js';

const timingFields = {
  id: true,
  durationMin: true,
  startedAt: true,
  status: true,
} as const;

export function ownedAssessment(actor: AuthUserPayload, id: string) {
  if (actor.role !== 'USER') throw new ForbiddenException();
  const { sub: userId, workspaceId } = actor;
  return { id, userId, workspaceId, user: { workspaceId, archivedAt: null } };
}

export function assessmentReviewScope(actor: AuthUserPayload, id: string) {
  const { workspaceId } = actor;
  return actor.role === 'PM'
    ? { id, workspaceId, user: { workspaceId } }
    : ownedAssessment(actor, id);
}

export function expertiseDeadline(
  startedAt: Date,
  durationMin: number,
): number {
  return startedAt.getTime() + durationMin * 60_000;
}

export function timing(assessment: {
  id: string;
  startedAt: Date | null;
  durationMin: number | null;
  status: string;
}) {
  const { id, startedAt, durationMin, status } = assessment;
  if (
    status !== 'IN_PROGRESS' ||
    !startedAt ||
    durationMin === null ||
    durationMin < 1
  ) {
    throw new ConflictException('Assessment has no running timer.');
  }
  const expiresAt = new Date(expertiseDeadline(startedAt, durationMin));
  return {
    id,
    status,
    startedAt,
    expiresAt,
    remainingMs: Math.max(0, expiresAt.getTime() - Date.now()),
  };
}

@Injectable()
export class ExpertiseTimerService {
  constructor(private readonly prisma: PrismaService) {}

  async start(actor: AuthUserPayload, id: string) {
    const scope = ownedAssessment(actor, id);
    const assessment = await this.prisma.expertiseVersion.findFirst({
      where: scope,
      select: {
        ...timingFields,
        totalMarks: true,
        retakeRequestId: true,
        intake: true,
        questionsGeneratedAt: true,
        allocatedQuestions: {
          orderBy: { position: 'asc' },
          select: { position: true, marks: true, estimatedMinutes: true },
        },
      },
    });
    if (!assessment) throw new NotFoundException('Assessment not found.');
    if (assessment.status === 'IN_PROGRESS') return timing(assessment);
    if (needsRetakeIntake(assessment)) {
      throw new ConflictException('Submit About you before starting the retake.');
    }

    const {
      durationMin,
      totalMarks,
      questionsGeneratedAt,
      allocatedQuestions,
    } = assessment;
    if (
      assessment.status !== 'READY_TO_START' ||
      assessment.startedAt !== null
    ) {
      throw new ConflictException('Assessment is not ready to start.');
    }
    if (
      !questionsGeneratedAt ||
      durationMin === null ||
      totalMarks === null ||
      !allocatedQuestions.length ||
      allocatedQuestions.some(
        ({ position }, index) => position !== index + 1,
      ) ||
      allocatedQuestions.reduce((sum, question) => sum + question.marks, 0) !==
        totalMarks ||
      allocatedQuestions.reduce(
        (sum, question) => sum + question.estimatedMinutes,
        0,
      ) > durationMin
    ) {
      throw new ConflictException(
        'Assessment needs a complete question set before it can start.',
      );
    }

    // Only one request can transition this version. Losing requests read the winning timestamp.
    const [started] = await this.prisma.expertiseVersion.updateManyAndReturn({
      where: {
        ...scope,
        status: 'READY_TO_START',
        startedAt: null,
        durationMin,
        totalMarks,
        questionsGeneratedAt,
      },
      data: { startedAt: new Date(), status: 'IN_PROGRESS' },
      select: timingFields,
    });
    return started ? timing(started) : this.read(actor, id);
  }

  async read(actor: AuthUserPayload, id: string) {
    const assessment = await this.prisma.expertiseVersion.findFirst({
      where: ownedAssessment(actor, id),
      select: timingFields,
    });
    if (!assessment) throw new NotFoundException('Assessment not found.');
    return timing(assessment);
  }
}
