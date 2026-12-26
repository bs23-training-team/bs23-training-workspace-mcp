import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type {
  PmReportRecord,
  PmReportResponse,
  PrepareReportInput,
  PublishReportInput,
  ReportFileDto,
  ReportPeriodTypeDto,
  ReportVersionDetail,
  SaveReportVersionInput,
  MyLiveReport,
  MyPublishedReport,
  MyPublishedReportList,
} from '@bs23/contracts';
import { Roles } from '../identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';
import { requirePmActor, requireUserActor, type RequestWithActor } from './reports.actor.js';
import { ReportsService } from './reports.service.js';

/**
 * Thin PM HTTP controller for reports (docs/architecture.md §3: no Prisma, no business rules).
 */
@Controller('pm/reports')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('PM')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  getReport(
    @Req() req: RequestWithActor,
    @Query('userId') userId: string,
    @Query('periodType') periodType: ReportPeriodTypeDto,
    @Query('periodStart') periodStart: string,
    @Query('periodEnd') periodEnd: string,
  ): Promise<PmReportResponse> {
    const actor = requirePmActor(req);
    return this.reports.getPmReport(actor, {
      userId,
      periodType,
      periodStart,
      periodEnd,
    });
  }

  @Post('prepare')
  prepareReport(
    @Req() req: RequestWithActor,
    @Body() body: PrepareReportInput,
  ): Promise<PmReportRecord> {
    const actor = requirePmActor(req);
    return this.reports.prepareReport(actor, body);
  }

  @Post(':id/versions')
  saveVersion(
    @Req() req: RequestWithActor,
    @Param('id') reportId: string,
    @Body() body: SaveReportVersionInput,
  ): Promise<ReportVersionDetail> {
    const actor = requirePmActor(req);
    return this.reports.saveVersion(actor, reportId, body);
  }

  @Get(':id/versions/:versionId')
  getVersion(
    @Req() req: RequestWithActor,
    @Param('id') reportId: string,
    @Param('versionId') versionId: string,
  ): Promise<ReportVersionDetail> {
    const actor = requirePmActor(req);
    return this.reports.getVersion(actor, reportId, versionId);
  }

  @Post(':id/publish')
  publishReport(
    @Req() req: RequestWithActor,
    @Param('id') reportId: string,
    @Body() body: PublishReportInput,
  ): Promise<ReportVersionDetail> {
    const actor = requirePmActor(req);
    return this.reports.publishReport(actor, reportId, body ?? {});
  }

  @Post(':id/versions/:versionId/pdf')
  generatePdf(
    @Req() req: RequestWithActor,
    @Param('id') reportId: string,
    @Param('versionId') versionId: string,
  ): Promise<ReportFileDto> {
    const actor = requirePmActor(req);
    return this.reports.generatePdfRecord(actor, reportId, versionId);
  }

}

/**
 * Thin User (trainee / resource) HTTP controller: the user's own live report and the versions a PM published for them.
 * Drafts (versions never published) are never exposed here, and nothing here writes.
 */
@Controller('me/reports')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('USER')
export class MyReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('live')
  getMyLiveReport(@Req() req: RequestWithActor): Promise<MyLiveReport> {
    const actor = requireUserActor(req);
    return this.reports.getMyLiveReport(actor);
  }

  /** The user's own published report versions, newest first. */
  @Get('published')
  listMyPublishedReports(@Req() req: RequestWithActor): Promise<MyPublishedReportList> {
    const actor = requireUserActor(req);
    return this.reports.listMyPublishedReports(actor);
  }

  /** One published version of the user's own report. Another user's version, a draft or an unknown id is 404. */
  @Get('published/:versionId')
  getMyPublishedReport(@Req() req: RequestWithActor, @Param('versionId') versionId: string): Promise<MyPublishedReport> {
    const actor = requireUserActor(req);
    return this.reports.getMyPublishedReport(actor, versionId);
  }
}
