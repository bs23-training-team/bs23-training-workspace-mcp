import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { ResultState, SuggestionsReason } from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUserPayload } from '../identity/types.js';
import { proposalEvidence, suggestionsReason } from './expertise-course-proposals.js';
import { ExpertiseResultsPipeline } from './expertise-results-pipeline.js';
import { skillResultScope } from './expertise-skill-results.service.js';

type Recommendations = ReturnType<ExpertiseRecommendationsService['response']>;

@Injectable()
export class ExpertiseRecommendationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pipeline: ExpertiseResultsPipeline,
  ) {}

  async read(actor: AuthUserPayload, id: string) {
    const assessment = await this.find(this.prisma, actor, id);
    const evidence = proposalEvidence(assessment.allocatedQuestions, assessment.expertiseAnswers);
    const result = this.response(id, assessment, evidence);
    if (
      (!assessment.recommendationsGeneratedAt && !assessment.recommendations.length) ||
      result.recommendations.length !== evidence.length
    ) {
      throw new ConflictException('Course recommendations are not ready.');
    }
    return result;
  }

  /** No AI. READY with the suggestions when saved; otherwise PREPARING or WAITING_FOR_PM. Grading and the analysis come first. */
  async generate(actor: AuthUserPayload, id: string): Promise<
    | { status: 'READY'; data: Recommendations }
    | { status: 'PREPARING' | 'WAITING_FOR_PM'; suggestionsReason?: SuggestionsReason }
  > {
    const { workspaceId } = skillResultScope(actor, id);
    const row = await this.prisma.expertiseVersion.findFirst({
      where: skillResultScope(actor, id),
      select: { status: true, marksObtained: true, analysis: true, analysedAt: true },
    });
    if (!row) throw new NotFoundException('Assessment not found.');
    if (row.status !== 'SUBMITTED') throw new ConflictException('Assessment is not submitted.');
    if (row.marksObtained === null) {
      const graded = await this.pipeline.ensureGraded(workspaceId, id);
      if (graded !== 'READY') return { status: graded };
    }
    if (row.analysis === null || row.analysedAt === null) await this.pipeline.ensureAnalysed(workspaceId, id);
    const state = await this.pipeline.ensureSuggested(workspaceId, id);
    if (state !== 'READY') return { status: state, suggestionsReason: await this.waitingReason(actor, id, state) };
    const assessment = await this.find(this.prisma, actor, id);
    return { status: 'READY', data: this.response(id, assessment, proposalEvidence(assessment.allocatedQuestions, assessment.expertiseAnswers)) };
  }

  /** The reason for a suggestions step that is not ready: the agent has not saved it, or a PM must retry the task. */
  private async waitingReason(actor: AuthUserPayload, id: string, state: Exclude<ResultState, 'READY'>) {
    const assessment = await this.find(this.prisma, actor, id);
    const evidence = proposalEvidence(assessment.allocatedQuestions, assessment.expertiseAnswers);
    return suggestionsReason(assessment.allocatedQuestions, evidence, false, state);
  }

  private async find(
    db: Pick<PrismaService, 'expertiseVersion'>,
    actor: AuthUserPayload,
    id: string,
  ) {
    const assessment = await db.expertiseVersion.findFirst({
      where: skillResultScope(actor, id),
      select: {
        userId: true,
        status: true,
        marksObtained: true,
        analysis: true,
        analysedAt: true,
        intake: true,
        recommendationsGeneratedAt: true,
        allocatedQuestions: {
          select: { questionId: true, topic: true, marks: true },
        },
        expertiseAnswers: {
          where: { workspaceId: actor.workspaceId },
          select: { questionId: true, marksAwarded: true },
        },
        recommendations: {
          where: {
            workspaceId: actor.workspaceId,
            OR: [
              { courseId: null },
              { course: { workspaceId: actor.workspaceId } },
            ],
          },
          select: {
            id: true,
            courseId: true,
            proposedTitle: true,
            proposedSkill: true,
            priority: true,
            reason: true,
            status: true,
            course: { select: { title: true, track: true } },
          },
        },
      },
    });
    if (!assessment) throw new NotFoundException('Assessment not found.');
    if (
      assessment.status !== 'SUBMITTED' ||
      assessment.marksObtained === null ||
      assessment.analysis === null ||
      assessment.analysedAt === null
    )
      throw new ConflictException(
        'Assessment grading and skill analysis must be complete.',
      );
    return assessment;
  }

  private response(
    id: string,
    assessment: Awaited<ReturnType<ExpertiseRecommendationsService['find']>>,
    evidence: ReturnType<typeof proposalEvidence>,
  ) {
    const bySkill = new Map(assessment.recommendations
      .sort((a, b) =>
        Number(a.status === 'APPROVED') - Number(b.status === 'APPROVED') ||
        a.id.localeCompare(b.id),
      )
      .map(item => [item.proposedSkill, item]));
    const recommendations = evidence.flatMap(({ skill, priority }) => {
        const saved = bySkill.get(skill);
        if (!saved) return [];
        const { proposedTitle, proposedSkill, ...item } = saved;
        return [{ ...item, priority, title: proposedTitle ?? item.course?.title ?? null, skill: proposedSkill }];
      });
    return {
      id,
      recommendations,
      suggestionsReason: suggestionsReason(
        assessment.allocatedQuestions,
        evidence,
        recommendations.length === evidence.length,
      ),
    };
  }
}
