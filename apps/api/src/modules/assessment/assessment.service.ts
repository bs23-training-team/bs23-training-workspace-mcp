import { ASSESSMENT_MINUTES_MESSAGE, isAssessmentMinutes } from '@bs23/contracts';
import { newestFirst } from './inbox-order.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUserPayload } from '../identity/types.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { needsRetakeIntake, parseIntake } from './intake-input.js';
import { AiTaskService } from '../ai-tasks/ai-task.service.js';
import { skillResultScope } from './expertise-skill-results.service.js';

const initialVersion = 1;
const intakeConfiguration = {
  id: true,
  status: true,
  durationMin: true,
  totalMarks: true,
  startedAt: true,
} as const;
const allowedResources = new Set([
  'TRAINEE',
  'CENTRAL_RND',
  'INDUSTRIAL_ATTACHMENT',
  'SBU',
]);

@Injectable()
export class AssessmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly aiTasks: AiTaskService,
  ) {}

  async current(actor: AuthUserPayload) {
    await this.requireEligibleUser(actor);
    const { sub: userId, workspaceId } = actor;
    const attempt = await this.prisma.expertiseVersion.findFirst({
      where: { userId, workspaceId },
      orderBy: { version: 'desc' },
      select: {
        ...intakeConfiguration,
        version: true,
        intake: true,
        submittedAt: true,
        endReason: true,
        marksObtained: true,
        questionsGeneratedAt: true,
        retakeRequestId: true,
      },
    });
    if (!attempt) return null;
    const { retakeRequestId: _retakeRequestId, ...current } = attempt;
    const intake = current.intake;
    return {
      ...current,
      intake: needsRetakeIntake(attempt) ? null :
        intake && typeof intake === 'object' && 'retakeIntakeSubmitted' in intake
          ? parseIntake(intake, 'stored')
          : intake,
    };
  }

  async readIntake(actor: AuthUserPayload, id: string) {
    const intake = await this.prisma.expertiseVersion.findFirst({
      where: this.pmIntakeScope(actor, id),
      select: {
        ...intakeConfiguration,
        version: true,
        intake: true,
        retakeRequestId: true,
        questionsGeneratedAt: true,
        user: { select: { userId: true, name: true, resource: true } },
      },
    });
    if (!intake) throw new NotFoundException('Assessment intake not found.');
    const { retakeRequestId: _retakeRequestId, questionsGeneratedAt: _questionsGeneratedAt, ...result } = intake;
    return { ...result, intake: needsRetakeIntake(intake) ? null : result.intake };
  }

  async inbox(actor: AuthUserPayload) {
    if (actor.role === 'USER') return this.userRetakeNotices(actor);
    if (actor.role !== 'PM') throw new ForbiddenException();
    const { workspaceId, sub: pmId } = actor;
    const pendingRetakes = await this.prisma.retakeRequest.findMany({
      where: {
        workspaceId,
        status: 'PENDING',
        user: { workspaceId, archivedAt: null },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, createdAt: true, user: { select: { name: true } } },
      take: 50,
    });
    const intakeNotices = await this.prisma.notification.findMany({
      where: {
        workspaceId,
        pmId,
        category: 'Assessment',
        link: { startsWith: '/pm/assessment/intakes/' },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        message: true,
        link: true,
        createdAt: true,
      },
      take: 50,
    });
    return newestFirst([
      ...pendingRetakes.map(({ id, createdAt, user }) => ({
        id,
        createdAt,
        title: 'Retake requested',
        message: `${user.name} requested an assessment retake.`,
        link: '/pm/assessment#retake-requests',
        awaitsDecision: true,
      })),
      ...intakeNotices,
    ]);
  }

  private async userRetakeNotices({ workspaceId, sub: userId }: AuthUserPayload) {
    const decisions = await this.prisma.retakeRequest.findMany({
      where: {
        workspaceId,
        userId,
        status: { in: ['PENDING', 'APPROVED', 'USED', 'REJECTED'] },
      },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, status: true, createdAt: true, decidedAt: true },
      take: 50,
    });
    // A decision made now is a saved "Retake decided" notice (it shows in the bell as such). Only the decisions made before that
    // existed are still worked out here, so the bell never shows the same decision twice.
    const decidedIds = decisions.filter((d) => d.status !== 'PENDING').map((d) => d.id);
    const saved = decidedIds.length
      ? await this.prisma.notification.findMany({
          where: { workspaceId, userId, category: 'Retake decided', retakeRequestId: { in: decidedIds } },
          select: { retakeRequestId: true },
        })
      : [];
    const savedFor = new Set(saved.map((n) => n.retakeRequestId));
    return decisions.filter((d) => !savedFor.has(d.id)).map(({ id, status, createdAt, decidedAt }) => {
      if (status === 'PENDING') {
        return {
          id: `pending-${id}`,
          createdAt,
          title: 'Retake request sent',
          message: 'Your assessment retake request is waiting for PM approval.',
          link: '/trainee/dashboard',
        };
      }
      const rejected = status === 'REJECTED';
      return {
        id,
        createdAt: decidedAt ?? createdAt,
        title: rejected ? 'Retake rejected' : 'Retake approved',
        message: rejected
          ? 'Your PM rejected your assessment retake request.'
          : 'Your PM approved your assessment retake request.',
        link: rejected ? '/trainee/skill-analysis' : '/trainee/onboarding',
      };
    });
  }

  async configureIntake(actor: AuthUserPayload, id: string, raw: unknown) {
    const scope = this.pmIntakeScope(actor, id);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new BadRequestException('Provide durationMin and totalMarks.');
    }
    const { durationMin, totalMarks } = raw as Record<string, unknown>;
    if (!isAssessmentMinutes(durationMin)) {
      throw new BadRequestException(
        `durationMin: ${ASSESSMENT_MINUTES_MESSAGE}`,
      );
    }
    if (
      typeof totalMarks !== 'number' ||
      !Number.isInteger(totalMarks) ||
      totalMarks < 1 ||
      totalMarks > 1000
    ) {
      throw new BadRequestException(
        'totalMarks must be an integer from 1 to 1000.',
      );
    }

    // The status change and the AI task that asks an agent for the question set are saved together, or not at all.
    const configuration = await this.prisma.$transaction(async (tx) => {
      const [updated] = await tx.expertiseVersion.updateManyAndReturn({
        where: {
          ...scope,
          status: 'PENDING_CONFIGURATION',
          startedAt: null,
          intake: { not: Prisma.AnyNull },
        },
        data: { durationMin, totalMarks, status: 'READY_TO_START' },
        select: intakeConfiguration,
      });
      if (updated) await this.aiTasks.enqueue(actor.workspaceId, 'QUESTION_SET', id, tx, actor.sub);
      return updated;
    });
    if (configuration) return configuration;
    const visible = await this.prisma.expertiseVersion.findFirst({
      where: scope,
      select: { id: true },
    });
    if (!visible) throw new NotFoundException('Assessment intake not found.');
    throw new ConflictException('Assessment is not awaiting configuration.');
  }

  private pmIntakeScope(
    actor: AuthUserPayload,
    id: string,
  ): Prisma.ExpertiseVersionWhereInput {
    if (actor.role !== 'PM') throw new ForbiddenException();
    const { workspaceId } = actor;
    return {
      id,
      workspaceId,
      OR: [
        { intake: { not: Prisma.AnyNull } },
        { retakeRequestId: { not: null } },
      ],
      user: { workspaceId },
    };
  }

  private async requireEligibleUser(
    actor: AuthUserPayload,
    db: Pick<PrismaService, 'user'> = this.prisma,
  ) {
    const { sub: userId, workspaceId } = actor;
    const user = await db.user.findFirst({
      where: { userId, workspaceId, archivedAt: null },
      select: { resource: true, name: true },
    });
    if (
      actor.role !== 'USER' ||
      !user ||
      !allowedResources.has(user.resource)
    ) {
      throw new ForbiddenException(
        'This account cannot access assessment intake.',
      );
    }
    return user;
  }

  async submitIntake(actor: AuthUserPayload, body: unknown) {
    const { sub: userId, workspaceId } = actor;
    return this.prisma.$transaction(
      async (tx) => {
        const user = await this.requireEligibleUser(actor, tx);
        const intake = parseIntake(body);
        // Only the request that inserts the unique initial version creates a notification.
        const { count } = await tx.expertiseVersion.createMany({
          data: {
            userId,
            workspaceId,
            version: initialVersion,
            intake,
            status: 'PENDING_CONFIGURATION',
            startedAt: null,
            joiningRole: intake.q3.join(', '),
            experience: intake.q1,
            confidence:
              intake.q10 === 'Not sure yet'
                ? intake.q10
                : intake.q10.skills.join(', '),
            improvements: [],
            goals: '',
          },
          skipDuplicates: true,
        });
        const record = await tx.expertiseVersion.findFirst({
          where: { userId, workspaceId, version: initialVersion },
          select: {
            id: true,
            version: true,
            status: true,
            startedAt: true,
            intake: true,
          },
        });
        if (!record || !isDeepStrictEqual(record.intake, intake)) {
          throw new ConflictException(
            'An initial assessment already exists for this account.',
          );
        }
        const { id, version, status, startedAt } = record;
        if (count === 1) {
          await this.notifications.notifyAllPms(tx, {
            workspaceId,
            category: 'Assessment',
            title: 'About you submitted',
            message: `${user.name} (${userId}) submitted the About you form.`,
            link: `/pm/assessment/intakes/${encodeURIComponent(id)}`,
          });
        }
        return { id, version, status, startedAt };
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }

  async submittedAttempts(actor: AuthUserPayload, userId: string) {
    if (actor.role !== 'PM') throw new ForbiddenException();
    const { workspaceId } = actor;
    const userScope = { userId, workspaceId };
    const user = await this.prisma.user.findFirst({
      where: userScope,
      select: { userId: true },
    });
    if (!user) throw new NotFoundException('User not found.');
    return this.prisma.expertiseVersion.findMany({
      where: { workspaceId, userId, user: userScope, status: 'SUBMITTED' },
      orderBy: { version: 'desc' },
      select: { id: true, version: true },
    });
  }

  async latestGradedResult(actor: AuthUserPayload, id: string) {
    const scope = skillResultScope(actor, id);
    const anchor = await this.prisma.expertiseVersion.findFirst({
      where: scope,
      select: { userId: true },
    });
    if (!anchor) throw new NotFoundException('Assessment not found.');
    return this.prisma.expertiseVersion.findFirst({
      where: {
        workspaceId: actor.workspaceId,
        userId: anchor.userId,
        user: scope.user,
        status: 'SUBMITTED',
        marksObtained: { not: null },
      },
      orderBy: { version: 'desc' },
      select: { id: true, version: true },
    });
  }

  retakes(actor: AuthUserPayload) {
    const { workspaceId, sub } = actor;
    return this.prisma.retakeRequest.findMany({
      where: {
        workspaceId,
        user: {
          workspaceId,
          ...(actor.role === 'PM' ? {} : { userId: sub }),
        },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        status: true,
        createdAt: true,
        expertiseVersion: { select: { id: true } },
        user: { select: { name: true } },
      },
      take: 50,
    });
  }

  async requestRetake(actor: AuthUserPayload, id: string) {
    await this.requireEligibleUser(actor);
    const { workspaceId, sub: userId } = actor;
    return this.prisma.$transaction(async (tx) => {
      const previous = await tx.expertiseVersion.findFirst({
        where: { workspaceId, userId },
        orderBy: { version: 'desc' },
      });
      if (!previous || previous.id !== id)
        throw new NotFoundException('Current assessment not found.');
      await tx.expertiseVersion.update({
        where: { id, workspaceId, userId },
        data: { updatedAt: new Date() },
      });
      const newer = await tx.expertiseVersion.findFirst({
        where: { workspaceId, userId, version: { gt: previous.version } },
        select: { id: true },
      });
      if (newer)
        throw new ConflictException('A newer assessment already exists.');
      if (
        previous.status !== 'SUBMITTED' ||
        previous.marksObtained === null ||
        previous.intake === null
      ) {
        throw new ConflictException(
          'Complete grading before requesting a retake.',
        );
      }
      const scope = { workspaceId, userId };
      await tx.retakeRequest.createMany({ data: scope, skipDuplicates: true });
      return tx.retakeRequest.findFirstOrThrow({
        where: { ...scope, status: { in: ['PENDING', 'APPROVED'] } },
        select: { id: true, status: true },
      });
    });
  }

  async decideRetake(actor: AuthUserPayload, id: string, body: unknown) {
    if (actor.role !== 'PM') throw new ForbiddenException();
    const input = body as { approve?: unknown } | null;
    if (typeof input?.approve !== 'boolean')
      throw new BadRequestException('Provide an approve decision.');
    const { approve } = input;
    const { workspaceId, sub: pmId } = actor;
    return this.prisma.$transaction(async (tx) => {
      const scope = {
        id,
        workspaceId,
        user: { workspaceId, archivedAt: null },
      };
      const pending = await tx.retakeRequest.findFirst({
        where: { ...scope, status: 'PENDING' },
        select: { userId: true },
      });
      const previous =
        pending &&
        (await tx.expertiseVersion.findFirst({
          where: { workspaceId, userId: pending.userId },
          orderBy: { version: 'desc' },
        }));
      if (previous) {
        await tx.expertiseVersion.update({
          where: { id: previous.id, workspaceId },
          data: { updatedAt: new Date() },
        });
      }
      const [request] = await tx.retakeRequest.updateManyAndReturn({
        where: { ...scope, status: 'PENDING' },
        data: {
          status: approve ? 'USED' : 'REJECTED',
          decidedById: pmId,
          decidedAt: new Date(),
        },
        select: { id: true, userId: true, status: true },
      });
      if (!request) {
        const saved = await tx.retakeRequest.findFirst({
          where: scope,
          select: {
            id: true,
            status: true,
            expertiseVersion: { select: { id: true } },
          },
        });
        if (!saved) throw new NotFoundException('Retake request not found.');
        return saved;
      }
      // The decision and the trainee's notice are ONE transaction: a later refusal below (the previous assessment is not graded)
      // rolls the notice back with the decision.
      await this.notifications.notifyUser(tx, {
        workspaceId,
        userId: request.userId,
        category: 'Retake decided',
        title: 'Retake decided',
        message: approve
          ? 'Your PM approved your assessment retake request. Fill in the About you form to start the retake.'
          : 'Your PM declined your assessment retake request.',
        link: approve ? '/trainee/onboarding' : '/trainee/skill-analysis',
        retakeRequestId: id,
      });
      if (!approve)
        return { id, status: request.status, expertiseVersion: null };
      if (
        !previous ||
        previous.status !== 'SUBMITTED' ||
        previous.marksObtained === null ||
        previous.intake === null
      ) {
        throw new ConflictException('Previous assessment must be graded.');
      }
      const expertiseVersion = await tx.expertiseVersion.create({
        data: {
          workspaceId,
          userId: request.userId,
          version: previous.version + 1,
          retakeRequestId: id,
          status: 'PENDING_CONFIGURATION',
          startedAt: null,
          joiningRole: '',
          experience: '',
          confidence: '',
          improvements: [],
          goals: '',
        },
        select: { id: true },
      });
      return { id, status: request.status, expertiseVersion };
    });
  }

  async readSubmittedAnswers(actor: AuthUserPayload, id: string) {
    const scope = skillResultScope(actor, id);
    const assessment = await this.prisma.expertiseVersion.findFirst({
      where: scope,
      select: {
        status: true,
        allocatedQuestions: {
          orderBy: { position: 'asc' },
          select: {
            questionId: true,
            position: true,
            marks: true,
            rubric: true,
            question: {
              select: {
                text: true,
                questionOptions: { select: { id: true, text: true, isCorrect: true } },
              },
            },
          },
        },
        expertiseAnswers: {
          where: { workspaceId: scope.workspaceId },
          select: {
            questionId: true,
            selectedOptionId: true,
            answerText: true,
            skipped: true,
            marksAwarded: true,
          },
        },
      },
    });
    if (!assessment) throw new NotFoundException('Assessment not found.');
    if (assessment.status !== 'SUBMITTED')
      throw new ConflictException('Assessment is not submitted.');

    const answers = new Map(assessment.expertiseAnswers.map((answer) => [answer.questionId, answer]));
    return {
      questions: assessment.allocatedQuestions.map(({ question, questionId, position, marks, rubric }) => {
        const answer = answers.get(questionId);
        const correctOption = question.questionOptions.find((option) => option.isCorrect);
        const skipped = !answer || answer.skipped;
        const marksAwarded = answer?.marksAwarded?.toNumber() ?? null;
        let outcome: 'skipped' | 'pending' | 'correct' | 'incorrect' | 'partial' = 'pending';
        if (skipped) outcome = 'skipped';
        else if (correctOption) outcome = answer.selectedOptionId === correctOption.id ? 'correct' : 'incorrect';
        else if (marksAwarded === marks) outcome = 'correct';
        else if (marksAwarded === 0) outcome = 'incorrect';
        else if (marksAwarded !== null) outcome = 'partial';
        return {
          questionId,
          position,
          marks,
          question: question.text,
          submittedAnswer: answer?.answerText ??
            question.questionOptions.find((option) => option.id === answer?.selectedOptionId)?.text ?? null,
          skipped,
          marksAwarded,
          outcome,
          correctAnswer: correctOption?.text ?? null,
          expectedPoints: Array.isArray(rubric) ? rubric.flatMap((item) =>
            item && typeof item === 'object' && !Array.isArray(item) && typeof item.criterion === 'string'
              ? [item.criterion]
              : [],
          ) : [],
        };
      }),
    };
  }

  async submitRetakeIntake(actor: AuthUserPayload, id: string, body: unknown) {
    const intake = parseIntake(body);
    return this.prisma.$transaction(async (tx) => {
      const user = await this.requireEligibleUser(actor, tx);
      const scope = {
        id,
        workspaceId: actor.workspaceId,
        userId: actor.sub,
        retakeRequest: { status: 'USED' as const },
      };
      const existing = await tx.expertiseVersion.findFirst({
        where: scope,
        select: { ...intakeConfiguration, intake: true, retakeRequestId: true, questionsGeneratedAt: true },
      });
      if (!existing) throw new NotFoundException('Retake assessment not found.');
      const submitted = { ...intake, retakeIntakeSubmitted: true };
      if (!needsRetakeIntake(existing)) {
        if (isDeepStrictEqual(existing.intake, submitted)) {
          const { id, status, startedAt, durationMin, totalMarks } = existing;
          return { id, status, startedAt, durationMin, totalMarks };
        }
        throw new ConflictException('About you has already been submitted for this retake.');
      }
      const [saved] = await tx.expertiseVersion.updateManyAndReturn({
        where: {
          ...scope,
          status: existing.status,
          questionsGeneratedAt: null,
          intake: { equals: existing.intake ?? Prisma.DbNull },
        },
        data: {
          intake: submitted,
          status: 'PENDING_CONFIGURATION',
          durationMin: null,
          totalMarks: null,
          joiningRole: intake.q3.join(', '),
          experience: intake.q1,
          confidence: typeof intake.q10 === 'string' ? intake.q10 : intake.q10.skills.join(', '),
        },
        select: intakeConfiguration,
      });
      if (saved) {
        await this.notifications.notifyAllPms(tx, {
          workspaceId: actor.workspaceId,
          category: 'Assessment',
          title: 'Retake About you submitted',
          message: `${user.name} (${actor.sub}) submitted the retake About you form. Set the time and total marks.`,
          link: `/pm/assessment/intakes/${encodeURIComponent(id)}`,
        });
        return saved;
      }
      const latest = await tx.expertiseVersion.findFirst({
        where: scope,
        select: { ...intakeConfiguration, intake: true },
      });
      if (latest) {
        const { intake: savedIntake, ...configuration } = latest;
        if (isDeepStrictEqual(savedIntake, submitted)) return configuration;
      }
      throw new ConflictException('About you has already been submitted for this retake.');
    });
  }
}
