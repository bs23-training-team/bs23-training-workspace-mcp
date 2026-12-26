import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  PmReportRecord,
  PmReportResponse,
  PrepareReportInput,
  PublishReportInput,
  ReportFileDto,
  ReportPeriodTypeDto,
  ReportSectionData,
  ReportVersionDetail,
  ReportVersionSummary,
  SaveReportVersionInput,
  MyLiveReport,
  MyPublishedReport,
  MyPublishedReportList,
  MyPublishedReportSummary,
} from '@bs23/contracts';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { PmActor, UserActor } from './reports.actor.js';
import { ReportsAggregator } from './reports.aggregator.js';
import { ReportsRepository, type OnPublished } from './reports.repository.js';
import {
  buildReportPdfFilePath,
  evaluateTrainingPeriod,
  canonicalSections,
  nextVersionString,
  parseIsoDate,
  sectionsEqual,
  toIsoDate,
  validateNonEmptyString,
  validatePeriodType,
  validateSectionsInput,
} from './reports.validation.js';

const PERIOD_WORDS: Record<string, string> = { WEEKLY: 'weekly', BIWEEKLY: 'bi-weekly', MONTHLY: 'monthly', FULL: 'full-period' };

@Injectable()
export class ReportsService {
  constructor(
    private readonly repo: ReportsRepository,
    private readonly aggregator: ReportsAggregator,
    private readonly notifications: NotificationsService,
  ) {}

  async getPmReport(
    actor: PmActor,
    query: {
      userId: string;
      periodType: ReportPeriodTypeDto;
      periodStart: string;
      periodEnd: string;
    },
  ): Promise<PmReportResponse> {
    const userId = validateNonEmptyString(query.userId, 'userId');
    const periodType = validatePeriodType(query.periodType);

    const user = await this.repo.findScopedUser(actor.workspaceId, userId);
    if (!user) {
      throw new ForbiddenException('This user is not in your scope');
    }

    const onboardIso = toIsoDate(user.onboardDate);
    const departureIso = user.departureDate ? toIsoDate(user.departureDate) : null;
    const todayIso = toIsoDate(new Date());

    const startIso =
      periodType === 'FULL'
        ? onboardIso
        : toIsoDate(parseIsoDate(query.periodStart, 'periodStart'));
    const endIso =
      periodType === 'FULL'
        ? departureIso && departureIso < todayIso
          ? departureIso
          : todayIso
        : toIsoDate(parseIsoDate(query.periodEnd, 'periodEnd'));

    const periodCheck = evaluateTrainingPeriod({
      periodType,
      periodStart: startIso,
      periodEnd: endIso,
      onboardDate: onboardIso,
      departureDate: departureIso,
      today: todayIso,
    });

    const resolvedStartDate = parseIsoDate(periodCheck.resolvedStart, 'periodStart');
    const resolvedEndDate = parseIsoDate(periodCheck.resolvedEnd, 'periodEnd');

    const [existing, evidence] = await Promise.all([
      this.repo.findReportByPeriod({
        workspaceId: actor.workspaceId,
        userId: user.userId,
        periodType,
        periodStart: resolvedStartDate,
        periodEnd: resolvedEndDate,
      }),
      this.aggregator.buildEvidence({
        workspaceId: actor.workspaceId,
        userId: user.userId,
        periodStart: resolvedStartDate,
        periodEnd: resolvedEndDate,
      }),
    ]);

    return {
      report: existing ? this.toReportRecord(existing) : null,
      user: {
        userId: user.userId,
        name: user.name,
        onboardDate: onboardIso,
        departureDate: departureIso,
        archivedAt: user.archivedAt ? user.archivedAt.toISOString() : null,
      },
      period: {
        periodType,
        periodStart: periodCheck.resolvedStart,
        periodEnd: periodCheck.resolvedEnd,
        inTrainingPeriod: periodCheck.inTrainingPeriod,
        outsidePeriodReason: periodCheck.outsidePeriodReason,
      },
      visualSummary: evidence.visualSummary,
      liveSections: evidence.sections,
      versions: existing ? existing.reportVersions.map((v) => this.toVersionSummary(v)) : [],
    };
  }

  async prepareReport(actor: PmActor, input: PrepareReportInput): Promise<PmReportRecord> {
    const userId = validateNonEmptyString(input.userId, 'userId');
    const periodType = validatePeriodType(input.periodType);

    const user = await this.repo.findScopedUser(actor.workspaceId, userId);
    if (!user) {
      throw new ForbiddenException('This user is not in your scope');
    }

    const onboardIso = toIsoDate(user.onboardDate);
    const departureIso = user.departureDate ? toIsoDate(user.departureDate) : null;
    const todayIso = toIsoDate(new Date());

    const startIso =
      periodType === 'FULL'
        ? onboardIso
        : toIsoDate(parseIsoDate(input.periodStart, 'periodStart'));
    const endIso =
      periodType === 'FULL'
        ? departureIso && departureIso < todayIso
          ? departureIso
          : todayIso
        : toIsoDate(parseIsoDate(input.periodEnd, 'periodEnd'));

    const periodCheck = evaluateTrainingPeriod({
      periodType,
      periodStart: startIso,
      periodEnd: endIso,
      onboardDate: onboardIso,
      departureDate: departureIso,
      today: todayIso,
    });

    if (!periodCheck.inTrainingPeriod) {
      throw new BadRequestException(
        `Outside the training period (${onboardIso} – ${departureIso ?? 'ongoing'}).`,
      );
    }

    const resolvedStartDate = parseIsoDate(periodCheck.resolvedStart, 'periodStart');
    const resolvedEndDate = parseIsoDate(periodCheck.resolvedEnd, 'periodEnd');

    const existing = await this.repo.findReportByPeriod({
      workspaceId: actor.workspaceId,
      userId: user.userId,
      periodType,
      periodStart: resolvedStartDate,
      periodEnd: resolvedEndDate,
    });
    if (existing) {
      return this.toReportRecord(existing);
    }

    const evidence = await this.aggregator.buildEvidence({
      workspaceId: actor.workspaceId,
      userId: user.userId,
      periodStart: resolvedStartDate,
      periodEnd: resolvedEndDate,
    });

    const created = await this.repo.createReport({
      workspaceId: actor.workspaceId,
      userId: user.userId,
      periodType,
      periodStart: resolvedStartDate,
      periodEnd: resolvedEndDate,
      sections: evidence.sections,
    });

    return this.toReportRecord(created);
  }

  /**
   * PRD FR-RPT-04 / US-82:
   * Every save creates a new draft ReportVersion (v1.0, v2.0, ...) and updates
   * the editable report copy only. Never touches source tables.
   */
  async saveVersion(
    actor: PmActor,
    reportId: string,
    input: SaveReportVersionInput,
  ): Promise<ReportVersionDetail> {
    const report = await this.repo.findScopedReportById(actor.workspaceId, reportId);
    if (!report) {
      throw new NotFoundException('Report not found in your scope.');
    }

    const sections = validateSectionsInput(input.sections);
    const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim() : null;
    const version = nextVersionString(report.reportVersions.map((v) => v.version));

    const created = await this.repo.createVersionAndUpdateReport({
      workspaceId: actor.workspaceId,
      reportId: report.id,
      version,
      sections,
      note,
      savedById: actor.pmId,
      publishNow: false,
    });

    return this.toVersionDetail(created);
  }

  async getVersion(
    actor: PmActor,
    reportId: string,
    versionId: string,
  ): Promise<ReportVersionDetail> {
    const report = await this.repo.findScopedReportById(actor.workspaceId, reportId);
    if (!report) {
      throw new NotFoundException('Report not found in your scope.');
    }

    const version = await this.repo.findVersionForReport(actor.workspaceId, report.id, versionId);
    if (!version) {
      throw new NotFoundException('Report version not found.');
    }

    return this.toVersionDetail(version);
  }

  /**
   * PRD FR-RPT-06 / US-84:
   * Publish marks the latest saved version published, OR saves the current copy
   * as a new version first if it changed (or if no version has been saved yet).
   * Publishing unchanged content does NOT create a duplicate version.
   */
  async publishReport(
    actor: PmActor,
    reportId: string,
    input: PublishReportInput = {},
  ): Promise<ReportVersionDetail> {
    const report = await this.repo.findScopedReportById(actor.workspaceId, reportId);
    if (!report) {
      throw new NotFoundException('Report not found in your scope.');
    }

    const incomingSections =
      input.sections !== undefined
        ? validateSectionsInput(input.sections)
        : canonicalSections(report.sections as unknown as ReportSectionData[]);
    const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim() : null;

    const latestVersion = report.reportVersions[0] ?? null;

    if (
      !latestVersion ||
      !sectionsEqual(incomingSections, canonicalSections(latestVersion.sections as unknown as ReportSectionData[]))
    ) {
      const version = nextVersionString(report.reportVersions.map((v) => v.version));
      const created = await this.repo.createVersionAndUpdateReport({
        workspaceId: actor.workspaceId,
        reportId: report.id,
        version,
        sections: incomingSections,
        note,
        savedById: actor.pmId,
        publishNow: true,
        onPublished: this.tellTraineeItIsPublished(actor.workspaceId, report),
      });
      return this.toVersionDetail(created);
    }

    if (latestVersion.publishedAt !== null) {
      return this.toVersionDetail(latestVersion);
    }

    const published = await this.repo.markVersionPublished(latestVersion.id, actor.pmId, this.tellTraineeItIsPublished(actor.workspaceId, report));
    return this.toVersionDetail(published);
  }

  /**
   * The "Report published" notice to the trainee, written in the transaction that publishes the version. Publishing a version
   * that is already published sends nothing (publishReport returns it before this runs).
   */
  private tellTraineeItIsPublished(
    workspaceId: string,
    report: { userId: string; periodType: string; periodStart: Date; periodEnd: Date },
  ): OnPublished {
    return (tx, version) =>
      this.notifications.notifyUser(tx, {
        workspaceId,
        userId: report.userId,
        category: 'Report published',
        title: 'Report published',
        message: `Your ${PERIOD_WORDS[report.periodType] ?? 'training'} report for ${toIsoDate(report.periodStart)} to ${toIsoDate(report.periodEnd)} (version ${version.version}) was published.`,
        link: `/trainee/reports?version=${encodeURIComponent(version.id)}`,
      });
  }

  async generatePdfRecord(
    actor: PmActor,
    reportId: string,
    versionId: string,
  ): Promise<ReportFileDto> {
    const report = await this.repo.findScopedReportById(actor.workspaceId, reportId);
    if (!report) {
      throw new NotFoundException('Report not found in your scope.');
    }

    const version = await this.repo.findVersionForReport(actor.workspaceId, report.id, versionId);
    if (!version) {
      throw new NotFoundException('Report version not found.');
    }

    const filePath = buildReportPdfFilePath(
      report.userId,
      report.periodType as ReportPeriodTypeDto,
      toIsoDate(report.periodStart),
      toIsoDate(report.periodEnd),
    );

    const record = await this.repo.createReportFile({
      workspaceId: actor.workspaceId,
      versionId: version.id,
      filePath,
      generatedById: actor.pmId,
    });

    return {
      id: record.id,
      versionId: record.versionId,
      filePath: record.filePath,
      generatedById: record.generatedById,
      generatedAt: record.generatedAt.toISOString(),
    };
  }

  /**
   * The user's own report, live: skill result, courses and assessment results, XP and level, from the onboarding date
   * until today (or the departure date). Never the PM's feedback or notes; nothing is saved.
   */
  async getMyLiveReport(actor: UserActor): Promise<MyLiveReport> {
    const user = await this.repo.findOwnUser(actor.workspaceId, actor.userId);
    if (!user) throw new NotFoundException('User not found.');
    const todayIso = toIsoDate(new Date());
    const departureIso = user.departureDate ? toIsoDate(user.departureDate) : null;
    const startIso = toIsoDate(user.onboardDate);
    const endIso = departureIso && departureIso < todayIso ? departureIso : todayIso;

    const evidence = await this.aggregator.buildEvidence({
      workspaceId: actor.workspaceId,
      userId: actor.userId,
      periodStart: parseIsoDate(startIso, 'periodStart'),
      periodEnd: parseIsoDate(endIso, 'periodEnd'),
    });
    const OWN_SECTIONS = ['Skill analysis result', 'Courses result', 'Gamification'];
    return {
      periodStart: startIso,
      periodEnd: endIso,
      sections: evidence.sections.filter((s) => OWN_SECTIONS.includes(s.name)),
    };
  }

  /** The user's own published report versions, newest first. A draft, another user's report and another workspace's are never listed. */
  async listMyPublishedReports(actor: UserActor): Promise<MyPublishedReportList> {
    const versions = await this.repo.findPublishedVersionsOf(actor.workspaceId, actor.userId);
    return { items: versions.map((v) => this.toPublishedSummary(v)) };
  }

  /** One published version of the user's own report, read only. Anything else is "not found", so another user's id tells nothing. */
  async getMyPublishedReport(actor: UserActor, versionId: string): Promise<MyPublishedReport> {
    const version = await this.repo.findPublishedVersionOf(
      actor.workspaceId,
      actor.userId,
      validateNonEmptyString(versionId, 'versionId'),
    );
    if (!version) throw new NotFoundException('Published report not found.');
    return { ...this.toPublishedSummary(version), sections: canonicalSections(version.sections as unknown as ReportSectionData[]) };
  }

  private toPublishedSummary(v: {
    id: string;
    reportId: string;
    version: string;
    publishedAt: Date | null;
    publishedBy: { name: string } | null;
    report: { periodType: string; periodStart: Date; periodEnd: Date };
  }): MyPublishedReportSummary {
    return {
      versionId: v.id,
      reportId: v.reportId,
      version: v.version,
      periodType: v.report.periodType as ReportPeriodTypeDto,
      periodStart: toIsoDate(v.report.periodStart),
      periodEnd: toIsoDate(v.report.periodEnd),
      publishedAt: (v.publishedAt as Date).toISOString(),
      publishedByName: v.publishedBy?.name ?? null,
    };
  }

  private toReportRecord(report: {
    id: string;
    userId: string;
    periodType: string;
    periodStart: Date;
    periodEnd: Date;
    sections: unknown;
    updatedAt: Date;
  }): PmReportRecord {
    return {
      id: report.id,
      userId: report.userId,
      periodType: report.periodType as ReportPeriodTypeDto,
      periodStart: toIsoDate(report.periodStart),
      periodEnd: toIsoDate(report.periodEnd),
      sections: canonicalSections(report.sections as ReportSectionData[]),
      updatedAt: report.updatedAt.toISOString(),
    };
  }

  private toVersionSummary(v: {
    id: string;
    version: string;
    note: string | null;
    savedById: string;
    savedBy: { name: string };
    savedAt: Date;
    publishedById: string | null;
    publishedBy: { name: string } | null;
    publishedAt: Date | null;
  }): ReportVersionSummary {
    return {
      id: v.id,
      version: v.version,
      note: v.note,
      savedById: v.savedById,
      savedByName: v.savedBy.name,
      savedAt: v.savedAt.toISOString(),
      publishedById: v.publishedById,
      publishedByName: v.publishedBy?.name ?? null,
      publishedAt: v.publishedAt ? v.publishedAt.toISOString() : null,
    };
  }

  private toVersionDetail(v: {
    id: string;
    version: string;
    note: string | null;
    sections: unknown;
    savedById: string;
    savedBy: { name: string };
    savedAt: Date;
    publishedById: string | null;
    publishedBy: { name: string } | null;
    publishedAt: Date | null;
  }): ReportVersionDetail {
    return {
      ...this.toVersionSummary(v),
      sections: canonicalSections(v.sections as ReportSectionData[]),
    };
  }
}
