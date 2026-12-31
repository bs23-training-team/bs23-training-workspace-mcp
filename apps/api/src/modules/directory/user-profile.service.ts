import { Injectable, NotFoundException } from '@nestjs/common';
import type { AutoFilledField, UserProfileResponse } from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CENTRAL_RND_SELECT, centralRndOf } from '../identity/central-rnd-details.js';
import { parseIntakeContext } from '../assessment/intake-input.js';
import type { PmActor } from './directory.actor.js';

/** Rules of the user profile page (personal information + RND feedback history). */
@Injectable()
export class UserProfileService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * One user of the PM's workspace. An archived user can be opened too
   * (the Archive page uses the same profile). Another workspace's user is "not found".
   * Every PM can open any user and read the whole feedback history (every PM sees the same things).
   * Any PM of the workspace writes feedback (see FeedbackService).
   */
  async getProfile(actor: PmActor, userId: string): Promise<UserProfileResponse> {
    const user = await this.prisma.user.findFirst({
      where: { userId, workspaceId: actor.workspaceId },
      select: {
        userId: true,
        name: true,
        email: true,
        photoPath: true,
        bio: true,
        position: true,
        customPosition: true,
        resource: true,
        attendanceMode: true,
        onboardDate: true,
        departureDate: true,
        skillAssessmentMinutes: true,
        skillAssessmentMarks: true,
        mustChangePassword: true,
        archivedAt: true,
        autoFilledFields: true,
        ...CENTRAL_RND_SELECT,
        userSkills: { select: { skill: { select: { name: true } } } },
        // The skills the user chose in the first-login Skill Assessment (the assessment module's form), used when no skill was saved on the user.
        expertiseVersions: { orderBy: { version: 'desc' }, take: 1, select: { intake: true } },
        memberships: {
          where: { leftAt: null, team: { archivedAt: null } },
          select: { team: { select: { id: true, name: true } } },
        },
        feedbackVersions: {
          orderBy: { version: 'desc' },
          select: {
            version: true,
            text: true,
            authorId: true,
            createdAt: true,
            author: { select: { name: true } },
          },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found.');

    return {
      userId: user.userId,
      name: user.name,
      email: user.email,
      photoPath: user.photoPath,
      bio: user.bio,
      position: user.position,
      ...(user.customPosition && { customPosition: user.customPosition }),
      resource: user.resource,
      attendanceMode: user.attendanceMode,
      onboardDate: toDateOnly(user.onboardDate),
      departureDate: user.departureDate ? toDateOnly(user.departureDate) : null,
      skillAssessmentMinutes: user.skillAssessmentMinutes,
      skillAssessmentMarks: user.skillAssessmentMarks,
      skills: user.userSkills.length
        ? user.userSkills.map((s) => s.skill.name).sort()
        : chosenSkills(user.expertiseVersions[0]?.intake),
      teams: user.memberships.map((m) => m.team).sort((a, b) => a.name.localeCompare(b.name)),
      mustChangePassword: user.mustChangePassword,
      archivedAt: user.archivedAt ? user.archivedAt.toISOString() : null,
      managedByYou: true,
      autoFilledFields: user.autoFilledFields as AutoFilledField[],
      ...centralRndOf(user, new Date()),
      feedback: user.feedbackVersions.map((f) => ({
        version: f.version,
        text: f.text,
        authorId: f.authorId,
        authorName: f.author.name,
        createdAt: f.createdAt.toISOString(),
      })),
    };
  }
}

function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The skills picked in the Skill Assessment form, read by the assessment module's own parser. A form of another shape (a retake) gives no skills. */
function chosenSkills(intake: unknown): string[] {
  if (!intake) return [];
  try {
    return [...parseIntakeContext(intake).selectedSkills].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  } catch {
    return [];
  }
}
