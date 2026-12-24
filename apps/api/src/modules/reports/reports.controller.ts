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
 * Thin User (trainee / resource) HTTP controller: the user's own live report.
 * Saved versions and drafts are never exposed here.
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
}
