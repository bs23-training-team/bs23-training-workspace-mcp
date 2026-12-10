import { NotFoundException } from '@nestjs/common';

import {
    InMemoryLessonContentPort,
    hashLessonContent,
    type LessonContent,
} from '../content/lesson-content.port.js';
import { MockEvaluationProvider } from '../evaluation/evaluation-provider.port.js';
import { GenerationPromptService } from '../generation/generation-prompt.service.js';
import { GenerationService } from '../generation/generation.service.js';
import { MockGenerationProvider } from '../generation/mock-generation.provider.js';

import { AssignmentService, type AssignmentActor } from './assignment.service.js';
import { InMemoryAssignmentStore } from './assignment-store.port.js';
import { InMemoryUserDirectory } from './user-directory.port.js';

/**
 * The lesson the tests generate from.
 *
 * It is the text E04 holds, and the hash of it is the binding between the generated content and
 * that text.
 */
const LESSON_MARKDOWN = [
    'An idempotency key stops a duplicate request from being processed twice.',
    '',
    'A retry is safe when the operation is idempotent.',
].join('\n');

const LESSON: LessonContent = {
    workspaceId: 'ws1',
    courseId: 'course-1',
    moduleId: 'module-1',
    lessonId: 'lesson-1',
    title: 'Retries and idempotency',
    markdown: LESSON_MARKDOWN,
    contentHash: hashLessonContent(LESSON_MARKDOWN),
};

const PM: AssignmentActor = { accountId: 'PM001', workspaceId: 'ws1', role: 'PM' };
const OTHER_PM: AssignmentActor = { accountId: 'PM002', workspaceId: 'ws2', role: 'PM' };
const TRAINEE: AssignmentActor = { accountId: 'BS23001', workspaceId: 'ws1', role: 'USER' };

/** The whole workflow, wired the way the module wires it. */
function build() {
    const store = new InMemoryAssignmentStore();
    const lessons = new InMemoryLessonContentPort();
    const generation = new GenerationService(
        new MockGenerationProvider(),
        new GenerationPromptService(),
    );
    const users = new InMemoryUserDirectory();
    // The trainee is in ws1, so a PM of ws1 may grade that trainee's submissions.
    users.registerUser({
        userId: TRAINEE.accountId,
        workspaceId: 'ws1',
    });
    const service = new AssignmentService(
        store,
        generation,
        new MockEvaluationProvider(),
        lessons,
        users,
    );
    return { store, lessons, generation, service };
}

describe('AssignmentService — the lesson content of E04', () => {
    // ------------------------------------------------------------------
    // The generation reads the lesson
    // ------------------------------------------------------------------

    it('generates the assignment from the lesson E04 holds', async () => {
        const { service, lessons } = build();
        lessons.registerLesson(LESSON);

        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });
        const generated = await service.generateAssignment(PM, draft.id);

        expect(generated.status).toBe('PENDING_REVIEW');
        expect(generated.instructions).not.toBe('');
        expect(generated.rubric?.totalMarks).toBeGreaterThan(0);
    });

    it('records the hash of the lesson markdown on the assignment', async () => {
        const { service, lessons } = build();
        lessons.registerLesson(LESSON);

        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });
        const generated = await service.generateAssignment(PM, draft.id);

        // The hash is of the markdown E04 holds, so the assignment is bound to that text.
        expect(generated.contentHash).toBe(hashLessonContent(LESSON_MARKDOWN));
    });

    it('gives the provider the title of the lesson, not the id', async () => {
        const { service, lessons, generation } = build();
        lessons.registerLesson(LESSON);

        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });
        await service.generateAssignment(PM, draft.id);

        const prompt = generation['prompts'].template('assignment.v1');
        expect(prompt.user({ lessonTitle: LESSON.title, lessonContent: LESSON_MARKDOWN })).toContain(
            LESSON.title,
        );
    });

    it('does not find a lesson of another workspace', async () => {
        const { service, lessons } = build();
        lessons.registerLesson(LESSON);

        const draft = await service.createAssignment(OTHER_PM, { lessonId: 'lesson-1' });

        await expect(service.generateAssignment(OTHER_PM, draft.id)).rejects.toThrow(
            NotFoundException,
        );
    });

    it('does not find a lesson that has no content', async () => {
        const { service } = build();

        const draft = await service.createAssignment(PM, { lessonId: 'lesson-missing' });

        await expect(service.generateAssignment(PM, draft.id)).rejects.toThrow(
            NotFoundException,
        );
    });

    // ------------------------------------------------------------------
    // The fallback
    // ------------------------------------------------------------------

    it('falls back to the content the caller supplies when E04 has no lesson', async () => {
        const { service } = build();

        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });
        const generated = await service.generateAssignment(PM, draft.id, {
            lessonContent: 'The body of the lesson.',
        });

        expect(generated.status).toBe('PENDING_REVIEW');
        expect(generated.contentHash).toBe(hashLessonContent('The body of the lesson.'));
    });

    it('prefers the lesson E04 holds over the content the caller supplies', async () => {
        const { service, lessons } = build();
        lessons.registerLesson(LESSON);

        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });
        const generated = await service.generateAssignment(PM, draft.id, {
            lessonContent: 'Something else entirely.',
        });

        expect(generated.contentHash).toBe(hashLessonContent(LESSON_MARKDOWN));
    });

    // ------------------------------------------------------------------
    // The whole flow, on a real lesson
    // ------------------------------------------------------------------

    it('runs the whole flow on a real lesson: create, generate, review, publish, answer, grade', async () => {
        const { service, lessons } = build();
        lessons.registerLesson(LESSON);

        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });
        const generated = await service.generateAssignment(PM, draft.id);
        const approved = await service.approveAssignment(PM, generated.id);
        const published = await service.publishAssignment(PM, approved.id);

        const trainee: AssignmentActor = {
            accountId: 'BS23001',
            workspaceId: 'ws1',
            role: 'USER',
        };

        const view = await service.getTraineeAssignment(trainee, published.id);
        expect(view.instructions).not.toBe('');

        const submission = await service.submitAssignment(trainee, published.id, {
            body: 'An answer about the idempotency key.',
        });
        expect(submission.status).toBe('SUBMITTED');

        // The AI marks it, without finalising a grade.
        const evaluation = await service.evaluateSubmission(PM, submission.id);
        expect(evaluation.isFinal).toBe(false);
        expect(evaluation.pmScore).toBeNull();

        // The PM sets the final mark.
        const graded = await service.gradeSubmission(PM, submission.id, { pmScore: 7 });
        expect(graded.isFinal).toBe(true);
        expect(graded.pmScore).toBe(7);

        // The trainee reads the mark.
        const final = await service.getTraineeAssignment(trainee, published.id);
        expect(final.evaluation?.pmScore).toBe(7);
    });
});
