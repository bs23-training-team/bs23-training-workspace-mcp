import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { ResultStateResponse } from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUserPayload } from '../identity/types.js';
import { ExpertiseResultsPipeline } from './expertise-results-pipeline.js';
import { skillResultScope } from './expertise-skill-results.service.js';

@Injectable()
export class ExpertiseSkillAnalysisService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pipeline: ExpertiseResultsPipeline,
  ) {}

  async read(actor: AuthUserPayload, id: string) {
    const record = await this.find(actor, id);
    if (record.analysis === null || record.analysedAt === null) throw new ConflictException('Skill analysis is not ready.');
    return { id, analysedAt: record.analysedAt, analysis: record.analysis };
  }

  /** No AI. READY with the analysis when it exists; otherwise the state of the grading it waits for. */
  async generate(actor: AuthUserPayload, id: string): Promise<ResultStateResponse<{ id: string; analysedAt: Date; analysis: unknown }>> {
    const scope = skillResultScope(actor, id);
    const record = await this.find(actor, id);
    if (record.marksObtained === null) {
      const state = await this.pipeline.ensureGraded(scope.workspaceId, id);
      if (state !== 'READY') return { status: state };
    }
    if (record.analysis === null || record.analysedAt === null) await this.pipeline.ensureAnalysed(scope.workspaceId, id);
    return { status: 'READY', data: await this.read(actor, id) };
  }

  private async find(actor: AuthUserPayload, id: string) {
    const record = await this.prisma.expertiseVersion.findFirst({
      where: skillResultScope(actor, id),
      select: { status: true, marksObtained: true, analysis: true, analysedAt: true },
    });
    if (!record) throw new NotFoundException('Assessment not found.');
    if (record.status !== 'SUBMITTED') throw new ConflictException('Assessment is not submitted.');
    return record;
  }
}
