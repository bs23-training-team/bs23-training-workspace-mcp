import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { CourseService } from './course.service.js';
import { CreateCourseDto } from './dto/create-course.dto.js';
import { GenerateCourseDto } from './dto/generate-course.dto.js';
import { AssignCourseDto } from './dto/assign-course.dto.js';
import { AiCourseService } from './ai-course.service.js';
import { CourseAssessmentService } from './course-assessment.service.js';
import { CourseDeletionService } from './course-deletion.service.js';
import { SupabaseStorageService } from './supabase-storage.service.js';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';
import { Roles } from '../identity/decorators/access.decorators.js';
import type { AuthenticatedRequest } from '../identity/types.js';

@UseGuards(JwtAuthGuard, RolesGuard)
@UsePipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }),
)
@Controller('courses')
export class CourseController {
  private readonly logger = new Logger(CourseController.name);

  constructor(
    private readonly courseService: CourseService,
    private readonly aiCourseService: AiCourseService,
    private readonly storageService: SupabaseStorageService,
    private readonly assessments: CourseAssessmentService,
    private readonly deletion: CourseDeletionService,
  ) {}

  /** The whole catalog of the workspace. PM only: a trainee reads the courses assigned to them, one by one. */
  @Roles('PM')
  @Get()
  async findAll(@Req() req: AuthenticatedRequest) {
    return await this.courseService.findAll(req.user.workspaceId);
  }

  @Roles('PM')
  @Post()
  async create(
    @Req() req: AuthenticatedRequest,
    @Body() createCourseDto: CreateCourseDto,
  ) {
    const course = await this.courseService.createCourse(req.user.workspaceId, {
      title: createCourseDto.title,
      slug: createCourseDto.slug,
      description: createCourseDto.description,
      targetSkills: createCourseDto.targetSkills,
      createdById: req.user.sub,
      modules: createCourseDto.modules.map((mod) => ({
        title: mod.title,
        description: mod.description,
        order: mod.order,
        videos: mod.videos ?? [],
        lessons: mod.lessons.map((lesson) => ({
          title: lesson.title,
          order: lesson.order,
          codeExamples: lesson.codeExamples,
          references: lesson.references,
        })),
      })),
    });
    // A course made by hand gets its final assessment written now, not when the first learner finishes it.
    // A failure here must not hide the course that was made: the learner paths queue the task later.
    try {
      await this.assessments.requestForNewCourse(req.user.workspaceId, course.id, req.user.sub);
    } catch (error) {
      this.logger.error(`Queuing the final assessment of a new course failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return course;
  }

  /** The state of the course's final assessment, for the PM's course page. Counts only: never a question or an answer. */
  @Roles('PM')
  @Get(':id/final-assessment')
  async finalAssessment(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    const state = await this.assessments.stateForPm(req.user.workspaceId, id);
    if (!state) throw new NotFoundException('Course not found');
    return state;
  }

  @Roles('PM')
  @Post('generate')
  async generateCourse(
    @Req() req: AuthenticatedRequest,
    @Body() body: GenerateCourseDto,
  ) {
    try {
      return await this.aiCourseService.start(req.user.workspaceId, body.title, req.user.sub);
    } catch (e: unknown) {
      this.logger.error(messageOf(e), e instanceof Error ? e.stack : undefined);
      if (isPrismaUniqueError(e)) {
        throw new ConflictException('Course title/slug already exists');
      }
      throw e;
    }
  }

  /** The running (not DONE) AI course drafts of the workspace, newest first, at most 20. Reads only. */
  @Roles('PM')
  @Get('drafts')
  async listDrafts(@Req() req: AuthenticatedRequest) {
    return await this.aiCourseService.listOpenDrafts(req.user.workspaceId);
  }

  /** How far an AI course draft is: its status, the lessons ready out of the total, and the course id once DONE. */
  @Roles('PM')
  @Get('drafts/:id')
  async getDraft(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return await this.aiCourseService.getDraft(req.user.workspaceId, id);
  }

  /** The content of a lesson: the markdown and the references, nothing else. */
  @Get('lessons/:lessonId')
  async getLesson(
    @Req() req: AuthenticatedRequest,
    @Param('lessonId') lessonId: string,
  ) {
    const lesson = await this.courseService.findLesson(
      req.user.workspaceId,
      lessonId,
    );
    // A learner reads a lesson only of a course assigned to them, then only of a module they have unlocked. Every refusal before the
    // unlock check is the same 404 as for an id that does not exist, so the answer does not say which lessons are real. PM views are
    // never locked.
    if (req.user.role === 'USER') {
      try {
        const courseId = await this.courseService.courseIdOfModule(req.user.workspaceId, lesson.moduleId);
        if (!courseId) throw new NotFoundException();
        await this.courseService.assertAssignedTo(req.user.workspaceId, req.user.sub, courseId);
      } catch (error) {
        if (error instanceof NotFoundException) throw new NotFoundException('Lesson not found');
        throw error;
      }
      await this.courseService.assertModuleUnlockedFor(req.user.workspaceId, req.user.sub, lesson.moduleId);
    }
    if (!lesson.filePath)
      throw new NotFoundException('Lesson has no content file');
    const markdown = await this.storageService.downloadLessonMarkdown(
      lesson.filePath,
    );
    if (markdown === null)
      throw new NotFoundException('Lesson has no content file');
    // The workspace and the file path stay on the server.
    const { workspaceId: _workspaceId, filePath: _filePath, ...rest } = lesson;
    return { ...rest, markdown };
  }

  @Get('slug/:slug')
  async findBySlug(
    @Req() req: AuthenticatedRequest,
    @Param('slug') slug: string,
  ) {
    const course = await this.courseService.findBySlug(req.user.workspaceId, slug);
    if (req.user.role === 'USER') await this.courseService.assertAssignedTo(req.user.workspaceId, req.user.sub, course.id);
    return req.user.role === 'USER' ? await this.learnerView(req.user.workspaceId, req.user.sub, course) : course;
  }

  /** The ids of the courses assigned to the signed-in trainee. */
  @Roles('USER')
  @Get('assigned/ids')
  async findMyAssignedCourseIds(@Req() req: AuthenticatedRequest) {
    return await this.courseService.findAssignedCourseIds(
      req.user.workspaceId,
      req.user.sub,
    );
  }

  /** The trainees a course is assigned to. PM only: a trainee never sees the list. */
  @Roles('PM')
  @Get(':id/assignments')
  async listAssignees(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ) {
    return await this.courseService.listAssignees(req.user.workspaceId, id);
  }

  /** Assigns a course to a trainee. The workspace and the PM come from the signed-in PM. */
  @Roles('PM')
  @Post(':id/assignments')
  async assignCourse(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: AssignCourseDto,
  ) {
    return await this.courseService.assignCourse(
      req.user.workspaceId,
      id,
      body.userId,
      req.user.sub,
      body.dueDate,
    );
  }

  /** Removes the assignment of a course to a trainee. */
  @Roles('PM')
  @Delete(':id/assignments/:userId')
  @HttpCode(204)
  async unassignCourse(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ): Promise<void> {
    await this.courseService.unassignCourse(req.user.workspaceId, id, userId);
  }

  /** What deleting the course would remove, in numbers: the delete dialog shows them. PM only. */
  @Roles('PM')
  @Get(':id/delete-impact')
  async deleteImpact(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return await this.deletion.impact(req.user.workspaceId, id);
  }

  /** Deletes the course with its progress, final assessments and AI task history. PM only; 409 while an agent is still building it. */
  @Roles('PM')
  @Delete(':id')
  @HttpCode(204)
  async deleteCourse(@Req() req: AuthenticatedRequest, @Param('id') id: string): Promise<void> {
    await this.deletion.delete(req.user.workspaceId, id);
  }

  /** The roadmap of a course: the course, its modules and their lessons. */
  @Get(':id')
  async findOne(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    // The due date belongs to the assignment, so only the learner's answer has it. A PM's answer never does.
    const assignment =
      req.user.role === 'USER' ? await this.courseService.assertAssignedTo(req.user.workspaceId, req.user.sub, id) : null;
    const course = await this.courseService.findOne(req.user.workspaceId, id);
    return assignment ? { ...(await this.learnerView(req.user.workspaceId, req.user.sub, course)), dueDate: assignment.dueDate } : course;
  }

  /** The course as a learner reads it: the module locks and the state of the final assessment (the controller adds the due date). */
  private async learnerView<T extends { id: string; modules: { id: string }[] }>(workspaceId: string, userId: string, course: T) {
    const locked = await this.courseService.withLocks(workspaceId, userId, course);
    const views = await this.assessments.viewsFor(workspaceId, userId, [course.id]);
    return { ...locked, finalAssessment: views.get(course.id)! };
  }
}

/** True when Prisma reports a unique constraint violation. */
function isPrismaUniqueError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

/** The message of an unknown error, for the log line. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
