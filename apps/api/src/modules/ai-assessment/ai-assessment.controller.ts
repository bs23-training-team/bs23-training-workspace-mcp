import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type {
  AiAssessmentDraftResponse,
  AiAssessmentDraftStart,
  PmFinalAssessmentDetail,
  PmFinalAssessmentItem,
  UserFinalAssessmentItem,
  UserFinalAssessmentView,
} from '@bs23/contracts';
import { Roles } from '../identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';
import { requirePmActor, requireUserActor, type RequestWithActor } from '../reports/reports.actor.js';
import { AiAssessmentService } from './ai-assessment.service.js';
import { isDraftAssign, validateAssignFromDraft, validateAssignRequest, validateStart } from './ai-assessment.validation.js';
import { FinalAssessmentService } from './final-assessment.service.js';

/** PM only. The AI routes keep nothing; the assessments routes are the saved ones. */
@Controller('pm/ai-assessment')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('PM')
export class AiAssessmentController {
  constructor(
    private readonly ai: AiAssessmentService,
    private readonly finals: FinalAssessmentService,
  ) {}

  /** Asks for questions on the work (sprint tasks and courses) the user did in the last week or month. Saved as a draft a Claude agent fills in. */
  @Post('questions')
  createQuestions(@Req() req: RequestWithActor, @Body() body: unknown): Promise<AiAssessmentDraftStart> {
    const pm = requirePmActor(req);
    return this.ai.createDraft(pm, validateStart(body));
  }

  /** Where a draft stands, and its questions when the agent has written them. */
  @Get('drafts/:id')
  draft(@Req() req: RequestWithActor, @Param('id') id: string): Promise<AiAssessmentDraftResponse> {
    return this.ai.getDraft(requirePmActor(req), id);
  }

  /**
   * Gives the reviewed questions to the user. The user gets a notice; the time starts when the user presses Start.
   * With a `draftId` the user, the period, the dates and the setup come from the draft, not from the body.
   */
  @Post('assessments')
  assign(@Req() req: RequestWithActor, @Body() body: unknown): Promise<PmFinalAssessmentItem> {
    const pm = requirePmActor(req);
    return isDraftAssign(body) ? this.finals.assignFromDraft(pm, validateAssignFromDraft(body)) : this.finals.assign(pm, validateAssignRequest(body));
  }

  @Get('assessments')
  list(@Req() req: RequestWithActor, @Query('courseId') courseId?: string): Promise<PmFinalAssessmentItem[]> {
    return this.finals.list(requirePmActor(req), courseId);
  }

  /** The report and what the user did while taking it (left the page, copied a question, pasted). */
  @Get('assessments/:id')
  detail(@Req() req: RequestWithActor, @Param('id') id: string): Promise<PmFinalAssessmentDetail> {
    return this.finals.detail(requirePmActor(req), id);
  }

  /** Writes the report again when the AI could not grade at the hand-in. */
  @Post('assessments/:id/report')
  regrade(@Req() req: RequestWithActor, @Param('id') id: string): Promise<PmFinalAssessmentDetail> {
    return this.finals.regrade(requirePmActor(req), id);
  }

  /** A PM confirms the grades of a course final, with the marks they changed. The server recomputes the score. */
  @Post('assessments/:id/confirm')
  confirm(@Req() req: RequestWithActor, @Param('id') id: string, @Body() body: unknown): Promise<PmFinalAssessmentDetail> {
    return this.finals.confirm(requirePmActor(req), id, body);
  }

  /** The user never handed in and the time is over: hands it in, writes the report. A POST because it changes data. */
  @Post('assessments/:id/close')
  close(@Req() req: RequestWithActor, @Param('id') id: string): Promise<PmFinalAssessmentDetail> {
    return this.finals.close(requirePmActor(req), id);
  }

  /** Takes back an assessment the user has not started. */
  @Delete('assessments/:id')
  @HttpCode(204)
  async cancel(@Req() req: RequestWithActor, @Param('id') id: string): Promise<void> {
    await this.finals.cancel(requirePmActor(req), id);
  }
}

/** The user takes the assessment here. The user is always the one in the token. */
@Controller('me/final-assessments')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('USER')
export class MyFinalAssessmentsController {
  constructor(private readonly finals: FinalAssessmentService) {}

  @Get()
  list(@Req() req: RequestWithActor): Promise<UserFinalAssessmentItem[]> {
    return this.finals.listMine(requireUserActor(req));
  }

  @Get(':id')
  get(@Req() req: RequestWithActor, @Param('id') id: string): Promise<UserFinalAssessmentView> {
    return this.finals.getMine(requireUserActor(req), id);
  }

  /** The time starts here. */
  @Post(':id/start')
  start(@Req() req: RequestWithActor, @Param('id') id: string): Promise<UserFinalAssessmentView> {
    return this.finals.start(requireUserActor(req), id);
  }

  @Put(':id/answers')
  saveAnswers(@Req() req: RequestWithActor, @Param('id') id: string, @Body() body: unknown): Promise<UserFinalAssessmentView> {
    return this.finals.saveAnswers(requireUserActor(req), id, body);
  }

  /** Left the page, copied a question, pasted into an answer. */
  @Post(':id/events')
  @HttpCode(204)
  async recordEvent(@Req() req: RequestWithActor, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    await this.finals.recordEvent(requireUserActor(req), id, body);
  }

  @Post(':id/submit')
  submit(@Req() req: RequestWithActor, @Param('id') id: string): Promise<UserFinalAssessmentView> {
    return this.finals.submit(requireUserActor(req), id);
  }
}
