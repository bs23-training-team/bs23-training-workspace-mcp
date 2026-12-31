import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthUserPayload } from '../identity/types.js';
import { ExpertiseSkillResultsService } from './expertise-skill-results.service.js';
import { parseIntakeContext } from './intake-input.js';

/**
 * What a PM sees about the skills of one user (the "Skills analysis" part of the user's profile in the directory): the first-login
 * Skill Assessment as the user filled it, the result per skill, and the saved skill analysis.
 *
 * Read only, and it never starts an AI request: the analysis is only returned when it was already generated. Every PM of the
 * workspace may read it (every PM sees every user, docs/architecture.md section 4.3); writing stays with the routes that have their
 * own scope (`PATCH intakes/:id/configuration`, `PATCH retakes/:id`).
 */
@Injectable()
export class ExpertiseSkillProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly skillResults: ExpertiseSkillResultsService,
  ) {}

  async readLatest(actor: AuthUserPayload, userId: string) {
    const { workspaceId } = actor;
    if (!workspaceId) throw new NotFoundException('User not found.');
    const user = await this.prisma.user.findFirst({
      where: { userId, workspaceId },
      select: { userId: true, name: true },
    });
    if (!user) throw new NotFoundException('User not found.');

    // The courses suggested to the user after the assessment (the assessment module's recommendations), for the Learning part of the profile.
    const recommendationRows = await this.prisma.recommendation.findMany({
      where: { userId, workspaceId },
      orderBy: [{ createdAt: 'desc' }],
      select: {
        id: true,
        courseId: true,
        proposedTitle: true,
        proposedSkill: true,
        reason: true,
        priority: true,
        status: true,
        course: { select: { title: true } },
      },
    });
    const recommendations = recommendationRows.map((r) => ({
      id: r.id,
      courseId: r.courseId,
      title: r.course?.title ?? r.proposedTitle ?? r.proposedSkill ?? 'Course',
      skill: r.proposedSkill,
      reason: r.reason,
      priority: r.priority,
      status: r.status,
    }));

    const latest = await this.prisma.expertiseVersion.findFirst({
      where: { userId, workspaceId },
      orderBy: { version: 'desc' },
      select: {
        id: true,
        version: true,
        status: true,
        level: true,
        submittedAt: true,
        intake: true,
        marksObtained: true,
        totalMarks: true,
        analysis: true,
        analysedAt: true,
      },
    });
    if (!latest) return { user, assessment: null, recommendations };

    // The first-login form. A retake keeps an intake of a different shape: then no skills are listed.
    let selectedSkills: string[] = [];
    try {
      selectedSkills = parseIntakeContext(latest.intake).selectedSkills;
    } catch {
      selectedSkills = [];
    }

    // The per-skill result exists only after grading; before that there is nothing to show (not an error for a profile).
    const graded = latest.status === 'SUBMITTED' && latest.marksObtained !== null;
    const results = graded ? await this.skillResults.readForReview(workspaceId, latest.id) : null;

    return {
      user,
      recommendations,
      assessment: {
        id: latest.id,
        version: latest.version,
        status: latest.status,
        level: latest.level,
        submittedAt: latest.submittedAt,
        intake: latest.intake,
        selectedSkills,
        results,
        analysis: latest.analysis,
        analysedAt: latest.analysedAt,
      },
    };
  }
}
