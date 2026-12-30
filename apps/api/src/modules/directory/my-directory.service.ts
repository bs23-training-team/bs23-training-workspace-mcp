import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PROFILE_BIO_MAX, PROFILE_NAME_MAX, type MyDirectoryResponse } from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CENTRAL_RND_SELECT, centralRndOf } from '../identity/central-rnd-details.js';
import { checkPhotoDataUrl } from './photo-data-url.js';

export const MAX_NAME_LENGTH = PROFILE_NAME_MAX;
export const MAX_BIO_LENGTH = PROFILE_BIO_MAX;

const MY_SELECT = {
  userId: true,
  name: true,
  bio: true,
  photoPath: true,
  email: true,
  position: true,
  attendanceMode: true,
  onboardDate: true,
  ...CENTRAL_RND_SELECT,
  memberships: {
    where: { leftAt: null, team: { archivedAt: null } },
    select: { team: { select: { id: true, name: true } } },
  },
} as const;

/**
 * The user's own Profile & settings page (FR-PRF-01..03). A user can change only the display name and
 * the bio; position, team, onboarding date, attendance mode and the Central R&D details are managed by the PM (read only here).
 */
@Injectable()
export class MyDirectoryService {
  constructor(private readonly prisma: PrismaService) {}

  /** An archived (inactive) user has no page: they cannot be here, so it is "not found". */
  async getMine(userId: string): Promise<MyDirectoryResponse> {
    const user = await this.prisma.user.findFirst({ where: { userId, archivedAt: null }, select: MY_SELECT });
    if (!user) throw new NotFoundException('User not found.');
    return toResponse(user);
  }

  async updateMine(userId: string, rawName: string, rawBio: string): Promise<MyDirectoryResponse> {
    const name = rawName.trim();
    const bio = rawBio.trim();
    if (!name) throw new BadRequestException('Display name cannot be empty.');
    if (name.length > MAX_NAME_LENGTH) {
      throw new BadRequestException(`Display name must be at most ${MAX_NAME_LENGTH} characters.`);
    }
    if (bio.length > MAX_BIO_LENGTH) {
      throw new BadRequestException(`Bio must be at most ${MAX_BIO_LENGTH} characters.`);
    }

    const current = await this.prisma.user.findFirst({ where: { userId, archivedAt: null }, select: { userId: true } });
    if (!current) throw new NotFoundException('User not found.');

    // Only these two columns can ever change here, whatever else the caller sends.
    const user = await this.prisma.user.update({
      where: { userId },
      data: { name, bio: bio || null },
      select: MY_SELECT,
    });
    return toResponse(user);
  }

  /** Replaces the picture. Only a JPG, PNG or WebP data URL of at most MAX_PHOTO_BYTES is accepted. */
  async setPhoto(userId: string, dataUrl: string): Promise<MyDirectoryResponse> {
    checkPhotoDataUrl(dataUrl);
    return this.savePhoto(userId, dataUrl);
  }

  async removePhoto(userId: string): Promise<MyDirectoryResponse> {
    return this.savePhoto(userId, null);
  }

  private async savePhoto(userId: string, photoPath: string | null): Promise<MyDirectoryResponse> {
    const current = await this.prisma.user.findFirst({ where: { userId, archivedAt: null }, select: { userId: true } });
    if (!current) throw new NotFoundException('User not found.');
    const user = await this.prisma.user.update({ where: { userId }, data: { photoPath }, select: MY_SELECT });
    return toResponse(user);
  }
}

function toResponse(user: {
  userId: string;
  name: string;
  bio: string | null;
  photoPath: string | null;
  email: string;
  position: MyDirectoryResponse['position'];
  attendanceMode: MyDirectoryResponse['attendanceMode'];
  onboardDate: Date;
  expertise: string | null;
  billType: string | null;
  nonBilledSince: Date | null;
  sbu: string | null;
  plannedStatus: string | null;
  experience: string | null;
  notes: string | null;
  memberships: { team: { id: string; name: string } }[];
}): MyDirectoryResponse {
  return {
    userId: user.userId,
    name: user.name,
    bio: user.bio,
    photoPath: user.photoPath,
    email: user.email,
    position: user.position,
    attendanceMode: user.attendanceMode,
    teams: user.memberships.map((m) => m.team).sort((a, b) => a.name.localeCompare(b.name)),
    onboardDate: user.onboardDate.toISOString().slice(0, 10),
    ...centralRndOf(user, new Date()),
  };
}
