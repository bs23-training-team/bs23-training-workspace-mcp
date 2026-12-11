import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';
import type { AuthenticatedRequest } from '../identity/types.js';
import { intakeFormOptions } from './intake-input.js';
import { AssessmentService } from './assessment.service.js';
import { ExpertiseRecommendationsService } from './expertise-recommendations.service.js';
import { ExpertiseSkillResultsService } from './expertise-skill-results.service.js';
import { ExpertiseSkillAnalysisService } from './expertise-skill-analysis.service.js';
import { ExpertiseGradingService } from './expertise-grading.service.js';
import { ExpertiseSubmissionService } from './expertise-submission.service.js';
import { ExpertiseProctoringService } from './expertise-proctoring.service.js';
import { ExpertiseAnswersService } from './expertise-answers.service.js';
import { ExpertiseQuestionsService } from './expertise-questions.service.js';
import { ExpertiseTimerService } from './expertise-timer.service.js';

@Controller('assessment')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('USER')
export class AssessmentController {
  constructor(
    private readonly assessment: AssessmentService,
    private readonly expertiseRecommendations: ExpertiseRecommendationsService,
    private readonly expertiseSkillResults: ExpertiseSkillResultsService,
    private readonly expertiseSkillAnalysis: ExpertiseSkillAnalysisService,
    private readonly expertiseGrading: ExpertiseGradingService,
    private readonly expertiseSubmission: ExpertiseSubmissionService,
    private readonly expertiseProctoring: ExpertiseProctoringService,
    private readonly expertiseAnswers: ExpertiseAnswersService,
    private readonly expertiseQuestions: ExpertiseQuestionsService,
    private readonly expertiseTimer: ExpertiseTimerService,
  ) {}

  @Get('current')
  @Header('Cache-Control', 'no-store')
  currentAssessment(@Req() request: Partial<AuthenticatedRequest>) {
    if (!request.user) throw new UnauthorizedException();
    return this.assessment.current(request.user);
  }

  @Get('intake/form')
  intakeForm() {
    return intakeFormOptions;
  }

  @Get('notifications')
  @Roles('USER', 'PM')
  @Header('Cache-Control', 'no-store')
  inbox(@Req() request: Partial<AuthenticatedRequest>) {
    if (!request.user) throw new UnauthorizedException();
    return this.assessment.inbox(request.user);
  }

  @Get('users/:userId/submitted-attempts')
  @Roles('PM')
  @Header('Cache-Control', 'no-store')
  submittedAttempts(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('userId') userId: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.assessment.submittedAttempts(request.user, userId);
  }

  @Get('intakes/:id')
  @Roles('PM')
  readIntake(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.assessment.readIntake(request.user, id);
  }

  @Patch('intakes/:id/configuration')
  @Roles('PM')
  configureIntake(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.assessment.configureIntake(request.user, id, body);
  }

  @Post('intake/questions')
  @HttpCode(200)
  intakeQuestions(
    @Req() request: Partial<AuthenticatedRequest>,
    @Body() body: unknown,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.assessment.intakeQuestions(request.user, body);
  }

  @Post('intake')
  @HttpCode(200)
  submitIntake(
    @Req() request: Partial<AuthenticatedRequest>,
    @Body() body: unknown,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.assessment.submitIntake(request.user, body);
  }

  @Get('intakes/:id/question-set')
  @Header('Cache-Control', 'no-store')
  readQuestionSet(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseQuestions.read(request.user, id);
  }

  @Post('intakes/:id/start')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  startAssessment(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseTimer.start(request.user, id);
  }

  @Get('intakes/:id/timer')
  @Header('Cache-Control', 'no-store')
  readAssessmentTimer(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseTimer.read(request.user, id);
  }

  @Post('intakes/:id/question-set')
  @HttpCode(200)
  generateQuestionSet(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseQuestions.generate(request.user, id);
  }

  @Get('intakes/:id/proctoring')
  @Roles('USER', 'PM')
  @Header('Cache-Control', 'no-store')
  readProctoring(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseProctoring.read(request.user, id);
  }

  @Post('intakes/:id/proctoring')
  @HttpCode(200)
  recordProctoringEvent(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseProctoring.record(request.user, id, body);
  }

  @Post('intakes/:id/submit')
  @HttpCode(200)
  submitAssessment(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseSubmission.submit(request.user, id);
  }

  @Get('intakes/:id/answers')
  @Header('Cache-Control', 'no-store')
  readAnswers(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseAnswers.read(request.user, id);
  }

  @Put('intakes/:id/answers/:questionId')
  saveAnswer(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Body() body: unknown,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseAnswers.save(request.user, id, questionId, body);
  }

  @Delete('intakes/:id/answers/:questionId')
  clearAnswer(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
    @Param('questionId') questionId: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseAnswers.clear(request.user, id, questionId);
  }

  @Post('intakes/:id/skill-analysis')
  @HttpCode(200)
  @Roles('USER', 'PM')
  generateSkillAnalysis(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseSkillAnalysis.generate(request.user, id);
  }

  @Get('intakes/:id/skill-analysis')
  @Roles('USER', 'PM')
  @Header('Cache-Control', 'no-store')
  readSkillAnalysis(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseSkillAnalysis.read(request.user, id);
  }

  @Get('intakes/:id/skill-results')
  @Roles('USER', 'PM')
  @Header('Cache-Control', 'no-store')
  readSkillResults(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseSkillResults.read(request.user, id);
  }

  @Post('intakes/:id/grade')
  @HttpCode(200)
  @Roles('USER', 'PM')
  gradeAssessment(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseGrading.grade(request.user, id);
  }

  @Get('intakes/:id/grade')
  @Header('Cache-Control', 'no-store')
  readAssessmentGrade(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseGrading.read(request.user, id);
  }

  @Post('intakes/:id/recommendations')
  @HttpCode(200)
  @Roles('USER', 'PM')
  generateRecommendations(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseRecommendations.generate(request.user, id);
  }

  @Get('intakes/:id/recommendations')
  @Roles('USER', 'PM')
  @Header('Cache-Control', 'no-store')
  readRecommendations(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.expertiseRecommendations.read(request.user, id);
  }

  @Get('intakes/:id/latest-result')
  @Roles('USER', 'PM')
  @Header('Cache-Control', 'no-store')
  latestResult(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.assessment.latestGradedResult(request.user, id);
  }

  @Get('retakes')
  @Roles('USER', 'PM')
  retakes(@Req() request: Partial<AuthenticatedRequest>) {
    if (!request.user) throw new UnauthorizedException();
    return this.assessment.retakes(request.user);
  }

  @Put('intakes/:id/retake-intake')
  submitRetakeIntake(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.assessment.submitRetakeIntake(request.user, id, body);
  }

  @Post('intakes/:id/retake')
  @HttpCode(200)
  requestRetake(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.assessment.requestRetake(request.user, id);
  }

  @Patch('retakes/:id')
  @Roles('PM')
  decideRetake(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.assessment.decideRetake(request.user, id, body);
  }

  @Get('intakes/:id/submitted-answers')
  @Roles('USER', 'PM')
  @Header('Cache-Control', 'no-store')
  readSubmittedAnswers(
    @Req() request: Partial<AuthenticatedRequest>,
    @Param('id') id: string,
  ) {
    if (!request.user) throw new UnauthorizedException();
    return this.assessment.readSubmittedAnswers(request.user, id);
  }
}
