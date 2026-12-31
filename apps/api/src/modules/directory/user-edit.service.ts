import { ASSESSMENT_MINUTES_MESSAGE, isAssessmentMinutes } from '@bs23/contracts';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  SYSTEM_FEEDBACK_PREFIX,
  type ChangeBillingRequest,
  type UpdateUserRequest,
  type UserProfileResponse,
} from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { orgToday } from '../identity/account.js';
import { centralRndColumns, readCentralRndDetails } from '../identity/central-rnd-details.js';
import type { PmActor } from './directory.actor.js';
import { checkDepartureDate } from './departure-rules.js';
import { UserProfileService } from './user-profile.service.js';

// Same matches as /^[^\s@]+@[^\s@]+\.[^\s@]+$/ (a dot with a character on both sides in the domain), written so a long
// input without a dot cannot make the engine retry the same text again and again.
export const EMAIL = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]*[^\s@]$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Edit user. Rules (same as the UI):
 *  - the User ID never changes (ADR 0003)
 *  - the departure date must be after the onboarding date, and a changed date must be after today
 *  - an archived user needs a new departure date after today; saving brings them back to All Users
 *  - at least one team; leaving a team keeps the row (`leftAt`), going back clears `leftAt`
 *  - a CENTRAL_RND user may have no departure date (such a user is never archived by the nightly job); a user who stops being
 *    CENTRAL_RND needs one
 *  - the Central R&D details are optional: left out = unchanged, null = cleared
 *  - the list of fields a user upload filled with a default (`autoFilledFields`) is emptied: the user is no longer "Incomplete"
 */
@Injectable()
export class UserEditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly profiles: UserProfileService,
  ) {}

  async updateUser(actor: PmActor, userId: string, input: UpdateUserRequest): Promise<UserProfileResponse> {
    const workspaceId = actor.workspaceId;

    const current = await this.prisma.user.findFirst({
      where: { userId, workspaceId },
      select: { archivedAt: true, departureDate: true, position: true, customPosition: true, resource: true },
    });
    if (!current) throw new NotFoundException('User not found.');

    if (input.position === 'OTHER' && (current.position !== 'OTHER' || !current.customPosition)) {
      throw new BadRequestException('Custom positions can only be set when creating a user.');
    }

    const name = input.name.trim();
    const email = input.email.trim();
    if (!name || !email || !input.onboardDate) throw new BadRequestException('Fill in every required field.');
    if (!EMAIL.test(email)) throw new BadRequestException('Enter a valid email address.');

    const teamIds = [...new Set(input.teamIds)];
    if (teamIds.length === 0) throw new BadRequestException('Choose a team.');

    const minutes = input.skillAssessmentMinutes;
    const marks = input.skillAssessmentMarks;
    if (minutes !== undefined && !isAssessmentMinutes(minutes)) {
      throw new BadRequestException(`Time allowed: ${ASSESSMENT_MINUTES_MESSAGE}`);
    }
    if (marks !== undefined && (!Number.isInteger(marks) || marks < 1 || marks > 1000)) {
      throw new BadRequestException('Total marks must be a whole number from 1 to 1000.');
    }

    const details = readCentralRndDetails(input);

    const onboard = input.onboardDate;
    const departure = input.departureDate || null;
    if (!isDate(onboard) || (departure !== null && !isDate(departure))) {
      throw new BadRequestException('Enter dates as YYYY-MM-DD.');
    }

    const today = orgToday().toISOString().slice(0, 10);
    const currentDeparture = current.departureDate ? current.departureDate.toISOString().slice(0, 10) : null;
    if (current.archivedAt && (!departure || departure <= today)) {
      throw new BadRequestException('Set a new departure date after today to move this user back to All Users.');
    }
    if (!departure) {
      // A Central R&D user may have none, even if they had one before. Anyone else keeps the rule: no date only if there never was one,
      // and a user who stops being Central R&D must get one.
      const stopsBeingCentralRnd = current.resource === 'CENTRAL_RND' && input.resource !== 'CENTRAL_RND';
      if (input.resource !== 'CENTRAL_RND' && (currentDeparture || stopsBeingCentralRnd)) {
        throw new BadRequestException('Choose a departure date.');
      }
    } else {
      // The same rules as Active on the Archive page; an unchanged date may already be in the past.
      checkDepartureDate(departure, onboard, today, currentDeparture !== departure);
    }

    // One email belongs to one account: a user OR a PM (case does not matter).
    // TODO(identity): the Pm lookup below reads the identity module's table until identity exports a service for it. Read only.
    const sameEmail = { email: { equals: email, mode: 'insensitive' as const } };
    const [otherUser, otherPm] = await Promise.all([
      this.prisma.user.findFirst({ where: { ...sameEmail, NOT: { userId } }, select: { userId: true } }),
      this.prisma.pm.findFirst({ where: sameEmail, select: { pmId: true } }),
    ]);
    if (otherUser || otherPm) throw new ConflictException('An account with this email already exists.');

    const teams = await this.prisma.team.findMany({
      where: { id: { in: teamIds }, workspaceId, archivedAt: null },
      select: { id: true },
    });
    if (teams.length !== teamIds.length) throw new BadRequestException('Choose a valid team.');

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { userId },
        data: {
          name,
          email,
          ...(input.position !== 'OTHER' && { position: input.position, customPosition: null }),
          resource: input.resource,
          attendanceMode: input.attendanceMode,
          onboardDate: toDate(onboard),
          departureDate: departure ? toDate(departure) : null,
          ...(minutes !== undefined && { skillAssessmentMinutes: minutes }),
          ...(marks !== undefined && { skillAssessmentMarks: marks }),
          ...centralRndColumns(details),
          // Saving Edit user is the PM's check of the user: the fields an upload filled with a default are no longer marked "Incomplete".
          autoFilledFields: [],
          ...(current.archivedAt && { archivedAt: null }), // a new departure date reactivates the user
        },
      });

      if (current.archivedAt) {
        // Bringing a user back by Edit leaves the same history line as Active does.
        const latest = await tx.feedbackVersion.findFirst({ where: { userId }, orderBy: { version: 'desc' }, select: { version: true } });
        await tx.feedbackVersion.create({
          data: { workspaceId, userId, authorId: actor.pmId, version: (latest?.version ?? 0) + 1, text: `${SYSTEM_FEEDBACK_PREFIX}Activated. Departure date ${departure}.` },
        });
      }

      const now = await tx.membership.findMany({
        where: { userId, leftAt: null },
        select: { teamId: true },
      });
      const nowIds = now.map((m) => m.teamId);

      const leaving = nowIds.filter((id) => !teamIds.includes(id));
      if (leaving.length) {
        await tx.membership.updateMany({
          where: { userId, teamId: { in: leaving }, leftAt: null },
          data: { leftAt: new Date() },
        });
      }
      for (const teamId of teamIds.filter((id) => !nowIds.includes(id))) {
        await tx.membership.upsert({
          where: { teamId_userId: { teamId, userId } },
          create: { workspaceId, teamId, userId },
          update: { leftAt: null },
        });
      }
    });

    return this.profiles.getProfile(actor, userId);
  }

  /**
   * Change billing: the bill type and the non-billed date of one user of the PM's workspace, nothing else. Another workspace's user is
   * "not found". Both values are checked like the same fields of Edit user (null or an empty text clears one).
   */
  async changeBilling(actor: PmActor, userId: string, input: ChangeBillingRequest): Promise<UserProfileResponse> {
    const current = await this.prisma.user.findFirst({ where: { userId, workspaceId: actor.workspaceId }, select: { userId: true } });
    if (!current) throw new NotFoundException('User not found.');

    const details = readCentralRndDetails({ billType: input.billType, nonBilledSince: input.nonBilledSince });
    // Only these two columns are written, whatever else the caller sent.
    await this.prisma.user.update({
      where: { userId },
      data: centralRndColumns({ billType: details.billType, nonBilledSince: details.nonBilledSince }),
    });
    return this.profiles.getProfile(actor, userId);
  }
}

function isDate(value: string): boolean {
  return DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && toDate(value).toISOString().startsWith(value);
}

function toDate(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}
