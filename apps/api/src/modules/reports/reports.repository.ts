import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import type { ReportPeriodTypeDto, ReportSectionData } from '@bs23/contracts';
import { PrismaService } from '../../prisma/prisma.service.js';

/** Runs inside the transaction that publishes a version (the notice to the trainee). */
export type OnPublished = (tx: Prisma.TransactionClient, version: { id: string; version: string }) => Promise<void>;

/** The most published versions one user's list shows. */
const MAX_PUBLISHED_LISTED = 100;

const PUBLISHED_INCLUDE = {
  report: { select: { id: true, periodType: true, periodStart: true, periodEnd: true } },
  publishedBy: { select: { name: true } },
} as const;

@Injectable()
export class ReportsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** The signed-in user's own dates; identity comes from the token, not from a request value. */
  findOwnUser(workspaceId: string, userId: string) {
    return this.prisma.user.findFirst({
      where: { workspaceId, userId },
      select: { onboardDate: true, departureDate: true },
    });
  }

  /** A user of the workspace (every PM reads every user of their own workspace). */
  findScopedUser(workspaceId: string, userId: string) {
    return this.prisma.user.findFirst({
      where: { workspaceId, userId },
      select: {
        userId: true,
        name: true,
        onboardDate: true,
        departureDate: true,
        archivedAt: true,
      },
    });
  }

  findReportByPeriod(params: {
    workspaceId: string;
    userId: string;
    periodType: ReportPeriodTypeDto;
    periodStart: Date;
    periodEnd: Date;
  }) {
    return this.prisma.report.findFirst({
      where: {
        workspaceId: params.workspaceId,
        userId: params.userId,
        periodType: params.periodType,
        periodStart: params.periodStart,
        periodEnd: params.periodEnd,
      },
      include: {
        reportVersions: {
          orderBy: { savedAt: 'desc' },
          include: {
            savedBy: { select: { name: true } },
            publishedBy: { select: { name: true } },
          },
        },
      },
    });
  }

  /** A report of the workspace (every PM works on every report of their own workspace). */
  findScopedReportById(workspaceId: string, reportId: string) {
    return this.prisma.report.findFirst({
      where: {
        id: reportId,
        workspaceId,
      },
      include: {
        user: {
          select: {
            userId: true,
            name: true,
            onboardDate: true,
            departureDate: true,
            archivedAt: true,
          },
        },
        reportVersions: {
          orderBy: { savedAt: 'desc' },
          include: {
            savedBy: { select: { name: true } },
            publishedBy: { select: { name: true } },
          },
        },
      },
    });
  }

  createReport(params: {
    workspaceId: string;
    userId: string;
    periodType: ReportPeriodTypeDto;
    periodStart: Date;
    periodEnd: Date;
    sections: ReportSectionData[];
  }) {
    return this.prisma.report.create({
      data: {
        workspaceId: params.workspaceId,
        userId: params.userId,
        periodType: params.periodType,
        periodStart: params.periodStart,
        periodEnd: params.periodEnd,
        sections: params.sections as unknown as Prisma.InputJsonValue,
      },
    });
  }

  /**
   * Saves a new version and the editable copy in one transaction. When it is saved published (`publishNow`), `onPublished` runs in
   * the same transaction, so a failure of the trainee's notice leaves no published version behind.
   */
  async createVersionAndUpdateReport(params: {
    workspaceId: string;
    reportId: string;
    version: string;
    sections: ReportSectionData[];
    note: string | null;
    savedById: string;
    publishNow?: boolean;
    onPublished?: OnPublished;
  }) {
    const now = new Date();
    const sectionsJson = params.sections as unknown as Prisma.InputJsonValue;

    return this.prisma.$transaction(async (tx) => {
      await tx.report.update({
        where: { id: params.reportId },
        data: { sections: sectionsJson },
      });
      const createdVersion = await tx.reportVersion.create({
        data: {
          workspaceId: params.workspaceId,
          reportId: params.reportId,
          version: params.version,
          sections: sectionsJson,
          note: params.note,
          savedById: params.savedById,
          savedAt: now,
          publishedById: params.publishNow ? params.savedById : null,
          publishedAt: params.publishNow ? now : null,
        },
        include: {
          savedBy: { select: { name: true } },
          publishedBy: { select: { name: true } },
        },
      });
      if (params.publishNow) await params.onPublished?.(tx, createdVersion);
      return createdVersion;
    });
  }

  /** Marks a saved version published; `onPublished` runs in the same transaction (the trainee's notice). */
  markVersionPublished(versionId: string, publishedById: string, onPublished?: OnPublished) {
    return this.prisma.$transaction(async (tx) => {
      const published = await tx.reportVersion.update({
        where: { id: versionId },
        data: {
          publishedById,
          publishedAt: new Date(),
        },
        include: {
          savedBy: { select: { name: true } },
          publishedBy: { select: { name: true } },
        },
      });
      await onPublished?.(tx, published);
      return published;
    });
  }

  /**
   * The published versions of one user's reports, newest published first. A draft (a version never published) is never listed.
   * The user and the workspace come from the token; a report of another user or workspace is never read.
   */
  findPublishedVersionsOf(workspaceId: string, userId: string) {
    return this.prisma.reportVersion.findMany({
      where: { workspaceId, publishedAt: { not: null }, report: { userId, workspaceId } },
      orderBy: [{ publishedAt: 'desc' }, { savedAt: 'desc' }],
      take: MAX_PUBLISHED_LISTED,
      include: PUBLISHED_INCLUDE,
    });
  }

  /** One published version of one user's own report, or null (a draft, another user's, another workspace's). */
  findPublishedVersionOf(workspaceId: string, userId: string, versionId: string) {
    return this.prisma.reportVersion.findFirst({
      where: { id: versionId, workspaceId, publishedAt: { not: null }, report: { userId, workspaceId } },
      include: PUBLISHED_INCLUDE,
    });
  }

  findVersionForReport(workspaceId: string, reportId: string, versionId: string) {
    return this.prisma.reportVersion.findFirst({
      where: { id: versionId, reportId, workspaceId },
      include: {
        savedBy: { select: { name: true } },
        publishedBy: { select: { name: true } },
      },
    });
  }

  createReportFile(params: {
    workspaceId: string;
    versionId: string;
    filePath: string;
    generatedById: string;
  }) {
    return this.prisma.reportFile.create({
      data: {
        workspaceId: params.workspaceId,
        versionId: params.versionId,
        filePath: params.filePath,
        generatedById: params.generatedById,
      },
    });
  }
}
