import { Module } from '@nestjs/common';

// Owner: E05. Already registered in src/app.module.ts: do not edit app.module.ts.
//
// IdentityModule exports JwtAuthGuard and RolesGuard, which protect every route here.
// CourseModule exports CourseService, which owns the courses and the lesson markdown.
import { AiTasksModule } from '../ai-tasks/ai-tasks.module.js';
import { CourseModule } from '../course/course.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { AssignmentController } from './assignment/assignment.controller.js';
import { AssignmentService } from './assignment/assignment.service.js';
import { InMemoryAssignmentStore } from './assignment/assignment-store.port.js';
import {
    USER_DIRECTORY_PORT,
    PrismaUserDirectory,
} from './assignment/user-directory.port.js';
import { CourseLessonContentAdapter } from './content/course-lesson-content.adapter.js';
import { LESSON_CONTENT_PORT } from './content/lesson-content.port.js';
import { EVALUATION_PROVIDER, MockEvaluationProvider } from './evaluation/evaluation-provider.port.js';
import { GENERATION_PROVIDER } from './generation/generation-provider.port.js';
import { GenerationPromptService } from './generation/generation-prompt.service.js';
import { LessonQuizController } from './lesson-quiz/lesson-quiz.controller.js';
import { LessonQuizService } from './lesson-quiz/lesson-quiz.service.js';
import { LessonQuizTaskHandler } from './lesson-quiz/lesson-quiz.handler.js';
import { GenerationService } from './generation/generation.service.js';
import { MockGenerationProvider } from './generation/mock-generation.provider.js';
import { OpenRouterGenerationProvider } from './generation/openrouter-generation.provider.js';
import { LearningController } from './learning.controller.js';
import { LearningService } from './learning.service.js';
import { PmLearnerController } from './pm-learner/pm-learner.controller.js';
import { PmLearnerService } from './pm-learner/pm-learner.service.js';
import { ProgressController } from './progress/progress.controller.js';
import { ProgressService } from './progress/progress.service.js';
import { QUIZ_GATEWAY } from './quiz/quiz-gateway.port.js';
import { QuizAdminController } from './quiz/quiz-admin.controller.js';
import { QuizAdminService } from './quiz/quiz-admin.service.js';
import { QuizController } from './quiz/quiz.controller.js';
import { InMemoryQuizGateway } from './quiz/in-memory-quiz.gateway.js';
import { QuizGenerationService } from './quiz/quiz-generation.service.js';
import { QuizPromptService } from './quiz/quiz-prompt.service.js';
import { QuizService } from './quiz/quiz.service.js';
import {
    QUIZ_SET_REQUEST_PORT,
    InMemoryQuizSetRequestPort,
} from './quiz/quiz-set-request.port.js';

/**
 * The learning module.
 *
 * ## The providers that are bound here
 *
 * - {@link GENERATION_PROVIDER} — the AI that writes the assignment and the quiz questions. It is
 *   the OpenRouter provider when `OPENROUTER_API_KEY` is set, and the mock otherwise, so the API
 *   runs without an API key and a local developer sees a generated assignment rather than an error.
 * - {@link EVALUATION_PROVIDER} — the AI that marks an answer against a rubric. It is the mock.
 * - {@link QUIZ_GATEWAY} — E03's quiz interface for the trainee side. It is the in-memory
 *   implementation, because E03 exports no service yet.
 * - {@link QUIZ_SET_REQUEST_PORT} — E03's interface for the PM side: the request to create a
 *   question set from a generated batch. It is the in-memory implementation, because E03 exports
 *   no service yet.
 * - {@link LESSON_CONTENT_PORT} — E04's authorized lesson-content read path. It is
 *   {@link CourseLessonContentAdapter}, which calls E04's `CourseService.getLessonContent`. The
 *   workspace rule and the storage are E04's; E05 asks and hashes what comes back.
 * - {@link USER_DIRECTORY_PORT} — the `User` table, read to learn which PM manages a trainee. It
 *   is the Prisma-backed implementation: the table exists, and E05 reads two columns of it.
 *
 * ## The store
 *
 * The assignment store is the in-memory implementation. **It is not durable**: the assignments,
 * the submissions and the evaluations live in the memory of the API process until E11 approves the
 * models. The port is in `assignment/assignment-store.port.ts`.
 */
@Module({
    imports: [IdentityModule, CourseModule, AiTasksModule],
    controllers: [
        LearningController,
        AssignmentController,
        QuizController,
        QuizAdminController,
        ProgressController,
        PmLearnerController,
        LessonQuizController,
    ],
    providers: [
        LearningService,
        AssignmentService,
        GenerationService,
        GenerationPromptService,
        QuizService,
        QuizAdminService,
        QuizGenerationService,
        QuizPromptService,
        ProgressService,
        PmLearnerService,
        LessonQuizService,
        LessonQuizTaskHandler,
        { provide: 'E05_ASSIGNMENT_STORE', useClass: InMemoryAssignmentStore },
        {
            provide: GENERATION_PROVIDER,
            useFactory: () => {
                const provider = new OpenRouterGenerationProvider();
                return provider.isConfigured ? provider : new MockGenerationProvider();
            },
        },
        { provide: EVALUATION_PROVIDER, useClass: MockEvaluationProvider },
        { provide: QUIZ_GATEWAY, useClass: InMemoryQuizGateway },
        { provide: QUIZ_SET_REQUEST_PORT, useClass: InMemoryQuizSetRequestPort },
        { provide: LESSON_CONTENT_PORT, useClass: CourseLessonContentAdapter },
        { provide: USER_DIRECTORY_PORT, useClass: PrismaUserDirectory },
    ],
    exports: [
        LearningService,
        AssignmentService,
        GenerationService,
        QuizService,
        LessonQuizService,
        QuizAdminService,
        QuizGenerationService,
        ProgressService,
    ],
})
export class LearningModule {}
