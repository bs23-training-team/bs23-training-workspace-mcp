import { Module } from '@nestjs/common';
import { CourseController } from './course.controller.js';
import { CourseService } from './course.service.js';
import { SupabaseStorageService } from './supabase-storage.service.js';
import { AiCourseService } from './ai-course.service.js';
import { YoutubeService } from './youtube.service.js';
import { IdentityModule } from '../identity/identity.module.js';
import { AiTasksModule } from '../ai-tasks/ai-tasks.module.js';
import { CourseOutlineTaskHandler } from './course-outline.handler.js';
import { CourseLessonTaskHandler } from './course-lesson.handler.js';
import { CourseAssessmentService } from './course-assessment.service.js';
import { CourseDeletionService } from './course-deletion.service.js';
import { CourseAssessmentTaskHandler } from './course-assessment.handler.js';
import { NotificationsModule } from '../notifications/notifications.module.js';

@Module({
  controllers: [CourseController],
  providers: [
    CourseService,
    CourseDeletionService,
    SupabaseStorageService,
    AiCourseService,
    YoutubeService,
    CourseOutlineTaskHandler,
    CourseLessonTaskHandler,
    CourseAssessmentService,
    CourseAssessmentTaskHandler,
  ],
  // IdentityModule exports JwtAuthGuard and RolesGuard. NotificationsModule exports the bell notice sender.
  imports: [IdentityModule, NotificationsModule, AiTasksModule],
  // CourseService is the way in for the other modules: it keeps the database tables
  // and the storage bucket private to course.
  exports: [CourseService, CourseAssessmentService, AiCourseService],
})
export class CourseModule {}
