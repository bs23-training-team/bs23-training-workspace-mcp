import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    NotFoundException,
} from '@nestjs/common';

import { AssignmentService, type AssignmentActor } from './assignment.service.js';
import { InMemoryAssignmentStore } from './assignment-store.port.js';
import { InMemoryUserDirectory } from './user-directory.port.js';
import { InMemoryLessonContentPort } from '../content/lesson-content.port.js';
import { MockEvaluationProvider } from '../evaluation/evaluation-provider.port.js';
import {
    GenerationFailureKind,
    GenerationProviderError,
    type GenerationProvider,
    type GenerationProviderRequest,
    type GenerationProviderResponse,
} from '../generation/generation-provider.port.js';
import { GenerationPromptService } from '../generation/generation-prompt.service.js';
import { GenerationService } from '../generation/generation.service.js';

const PM: AssignmentActor = { accountId: 'PM001', workspaceId: 'ws1', role: 'PM' };
const TRAINEE: AssignmentActor = { accountId: 'BS23001', workspaceId: 'ws1', role: 'USER' };
const OTHER_TRAINEE: AssignmentActor = {
    accountId: 'BS23002',
    workspaceId: 'ws1',
    role: 'USER',
};
const OTHER_WORKSPACE_PM: AssignmentActor = {
    accountId: 'PM002',
    workspaceId: 'ws2',
    role: 'PM',
};
/** A PM of the **same** workspace who does not manage the trainee. */
const OTHER_PM: AssignmentActor = { accountId: 'PM003', workspaceId: 'ws1', role: 'PM' };

const VALID_OUTPUT = {
    instructions: 'Write a note about the retry.',
    deliverables: [{ title: 'Note', description: 'A markdown file.' }],
    outcome: 'The trainee can explain a retry.',
    rubric: {
        criteria: [
            {
                criterion: 'Explains the retry',
                description: 'Names the trigger and the effect.',
                marks: 10,
                weight: 1,
            },
        ],
        totalMarks: 10,
    },
};

class ScriptedProvider implements GenerationProvider {
    readonly requests: GenerationProviderRequest[] = [];

    constructor(private readonly outcome: unknown = VALID_OUTPUT) {}

    async generate(request: GenerationProviderRequest): Promise<GenerationProviderResponse> {
        this.requests.push(request);
        if (this.outcome instanceof Error) {
            throw this.outcome;
        }
        return { content: this.outcome, provider: 'scripted', model: 'scripted-v1' };
    }
}

/**
 * The whole workflow, wired the way the module wires it.
 *
 * The user directory holds two trainees of `ws1`. Any PM of `ws1` (`PM`, `OTHER_PM`) may grade either
 * of them; a PM of `ws2` finds neither.
 */
function build(provider: GenerationProvider = new ScriptedProvider()) {
    const store = new InMemoryAssignmentStore();
    const generation = new GenerationService(provider, new GenerationPromptService());
    const users = new InMemoryUserDirectory();
    users.registerUser({ userId: 'BS23001', workspaceId: 'ws1' });
    users.registerUser({ userId: 'BS23002', workspaceId: 'ws1' });

    const service = new AssignmentService(
        store,
        generation,
        new MockEvaluationProvider(),
        new InMemoryLessonContentPort(),
        users,
    );
    return { store, generation, service, provider, users };
}

/** A published assignment, ready for a trainee to answer. */
async function publishedAssignment(
    service: AssignmentService,
    actor: AssignmentActor = PM,
) {
    const draft = await service.createAssignment(actor, { lessonId: 'lesson-1' });
    const generated = await service.generateAssignment(actor, draft.id, {
        lessonTitle: 'Retries',
        lessonContent: 'The body of the lesson.',
    });
    const approved = await service.approveAssignment(actor, generated.id);
    return service.publishAssignment(actor, approved.id);
}

describe('AssignmentService', () => {
    // ------------------------------------------------------------------
    // PM: creating and generating
    // ------------------------------------------------------------------

    it('creates a draft assignment for a lesson', async () => {
        const { service } = build();
        const assignment = await service.createAssignment(PM, { lessonId: 'lesson-1' });

        expect(assignment.status).toBe('DRAFT');
        expect(assignment.lessonId).toBe('lesson-1');
        expect(assignment.version).toBe(1);
        expect(assignment.workspaceId).toBe('ws1');
    });

    it('refuses to create an assignment without a lesson', async () => {
        const { service } = build();
        await expect(
            service.createAssignment(PM, { lessonId: '  ' }),
        ).rejects.toThrow(BadRequestException);
    });

    it('gives the next version to a second assignment of the same lesson', async () => {
        const { service } = build();
        const first = await service.createAssignment(PM, { lessonId: 'lesson-1' });
        const second = await service.createAssignment(PM, { lessonId: 'lesson-1' });

        expect(first.version).toBe(1);
        expect(second.version).toBe(2);
    });

    it('generates an assignment and sends it for review', async () => {
        const { service } = build();
        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });

        const generated = await service.generateAssignment(PM, draft.id, {
            lessonTitle: 'Retries',
            lessonContent: 'The body of the lesson.',
        });

        expect(generated.status).toBe('PENDING_REVIEW');
        expect(generated.instructions).toBe('Write a note about the retry.');
        expect(generated.rubric?.totalMarks).toBe(10);
        expect(generated.rubric?.criteria[0].criterion).toBe('Explains the retry');
        expect(generated.contentHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('leaves the assignment in FAILED when the generation fails', async () => {
        const provider = new ScriptedProvider(
            new GenerationProviderError(
                GenerationFailureKind.PERMANENT,
                'The AI provider rejected the request.',
            ),
        );
        const { service, store } = build(provider);
        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });

        await expect(
            service.generateAssignment(PM, draft.id, {
                lessonTitle: 'Retries',
                lessonContent: 'The body.',
            }),
        ).rejects.toThrow();

        const stored = await store.findAssignment('ws1', draft.id);
        expect(stored?.status).toBe('FAILED');
    });

    it('does not turn an invalid generation into a successful assignment', async () => {
        const provider = new ScriptedProvider({ instructions: 'no rubric' });
        const { service, store } = build(provider);
        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });

        await expect(
            service.generateAssignment(PM, draft.id, {
                lessonTitle: 'Retries',
                lessonContent: 'The body.',
            }),
        ).rejects.toThrow();

        const stored = await store.findAssignment('ws1', draft.id);
        expect(stored?.status).toBe('FAILED');
        expect(stored?.instructions).toBe('');
    });

    it('generates only once for the same assignment version', async () => {
        const { service, provider } = build();
        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });

        await service.generateAssignment(PM, draft.id, {
            lessonTitle: 'Retries',
            lessonContent: 'The body.',
        });
        await expect(
            service.generateAssignment(PM, draft.id, {
                lessonTitle: 'Retries',
                lessonContent: 'The body.',
            }),
        ).rejects.toThrow(ConflictException);

        expect((provider as ScriptedProvider).requests).toHaveLength(1);
    });

    // ------------------------------------------------------------------
    // PM: reviewing
    // ------------------------------------------------------------------

    it('approves, publishes and keeps the history of the versions', async () => {
        const { service } = build();
        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });
        const generated = await service.generateAssignment(PM, draft.id, {
            lessonTitle: 'Retries',
            lessonContent: 'The body.',
        });

        const approved = await service.approveAssignment(PM, generated.id);
        expect(approved.status).toBe('APPROVED');
        expect(approved.approvedById).toBe('PM001');
        expect(approved.approvedAt).not.toBeNull();

        const published = await service.publishAssignment(PM, generated.id);
        expect(published.publishedAt).not.toBeNull();
    });

    it('rejects an assignment with a reason', async () => {
        const { service } = build();
        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });
        const generated = await service.generateAssignment(PM, draft.id, {
            lessonTitle: 'Retries',
            lessonContent: 'The body.',
        });

        const rejected = await service.rejectAssignment(PM, generated.id, 'Too vague.');
        expect(rejected.status).toBe('REJECTED');
        expect(rejected.rejectedReason).toBe('Too vague.');
    });

    it('refuses to reject without a reason', async () => {
        const { service } = build();
        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });
        const generated = await service.generateAssignment(PM, draft.id, {
            lessonTitle: 'Retries',
            lessonContent: 'The body.',
        });

        await expect(
            service.rejectAssignment(PM, generated.id, '   '),
        ).rejects.toThrow(BadRequestException);
    });

    it('refuses a transition the contract does not confirm', async () => {
        const { service } = build();
        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });

        // A draft is not waiting for a review, so it cannot be approved.
        await expect(service.approveAssignment(PM, draft.id)).rejects.toThrow(
            ConflictException,
        );
        // A draft cannot be published either.
        await expect(service.publishAssignment(PM, draft.id)).rejects.toThrow(
            ConflictException,
        );
    });

    it('refuses to approve a rejected assignment', async () => {
        const { service } = build();
        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });
        const generated = await service.generateAssignment(PM, draft.id, {
            lessonTitle: 'Retries',
            lessonContent: 'The body.',
        });
        await service.rejectAssignment(PM, generated.id, 'Too vague.');

        await expect(service.approveAssignment(PM, generated.id)).rejects.toThrow(
            ConflictException,
        );
    });

    // ------------------------------------------------------------------
    // Workspace isolation
    // ------------------------------------------------------------------

    it('does not list the assignments of another workspace', async () => {
        const { service } = build();
        await service.createAssignment(PM, { lessonId: 'lesson-1' });

        const other = await service.listAssignments(OTHER_WORKSPACE_PM);
        expect(other).toHaveLength(0);
    });

    it('does not read an assignment of another workspace', async () => {
        const { service } = build();
        const assignment = await service.createAssignment(PM, { lessonId: 'lesson-1' });

        await expect(
            service.getAssignment(OTHER_WORKSPACE_PM, assignment.id),
        ).rejects.toThrow(NotFoundException);
    });

    it('refuses a trainee the PM routes', async () => {
        const { service } = build();
        await expect(service.listAssignments(TRAINEE)).rejects.toThrow(ForbiddenException);
        await expect(
            service.createAssignment(TRAINEE, { lessonId: 'lesson-1' }),
        ).rejects.toThrow(ForbiddenException);
    });

    it('refuses a PM the trainee routes', async () => {
        const { service } = build();
        await expect(service.listTraineeAssignments(PM)).rejects.toThrow(
            ForbiddenException,
        );
        await expect(
            service.submitAssignment(PM, 'a1', { body: 'answer' }),
        ).rejects.toThrow(ForbiddenException);
    });

    // ------------------------------------------------------------------
    // Trainee: reading
    // ------------------------------------------------------------------

    it('shows a published assignment to the trainee', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);

        const view = await service.getTraineeAssignment(TRAINEE, published.id);

        expect(view.instructions).toBe('Write a note about the retry.');
        expect(view.deliverables).toHaveLength(1);
        expect(view.rubric?.totalMarks).toBe(10);
        expect(view.submissions).toHaveLength(0);
    });

    it('withholds the description of a good answer from the trainee', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);

        const view = await service.getTraineeAssignment(TRAINEE, published.id);

        expect(view.rubric?.criteria[0]).toEqual({
            criterion: 'Explains the retry',
            marks: 10,
        });
        expect(JSON.stringify(view)).not.toContain('Names the trigger and the effect.');
    });

    it('does not show an unpublished assignment to the trainee', async () => {
        const { service } = build();
        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });

        await expect(
            service.getTraineeAssignment(TRAINEE, draft.id),
        ).rejects.toThrow(NotFoundException);
    });

    it('does not show an approved but unpublished assignment to the trainee', async () => {
        const { service } = build();
        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });
        const generated = await service.generateAssignment(PM, draft.id, {
            lessonTitle: 'Retries',
            lessonContent: 'The body.',
        });
        await service.approveAssignment(PM, generated.id);

        await expect(
            service.getTraineeAssignment(TRAINEE, generated.id),
        ).rejects.toThrow(NotFoundException);
        expect(await service.listTraineeAssignments(TRAINEE)).toHaveLength(0);
    });

    // ------------------------------------------------------------------
    // Trainee: submitting
    // ------------------------------------------------------------------

    it('accepts an answer and records the submission', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);

        const submission = await service.submitAssignment(TRAINEE, published.id, {
            body: 'My answer.',
        });

        expect(submission.status).toBe('SUBMITTED');
        expect(submission.userId).toBe('BS23001');
        expect(submission.version).toBe(1);
    });

    it('numbers a resubmission with the next version and keeps the first one', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);

        await service.submitAssignment(TRAINEE, published.id, { body: 'First.' });
        const second = await service.submitAssignment(TRAINEE, published.id, { body: 'Second.' });

        expect(second.version).toBe(2);
        const submissions = await service.listSubmissions(TRAINEE, published.id);
        expect(submissions).toHaveLength(2);
        expect(submissions[0].body).toBe('First.');
    });

    it('refuses an answer beyond the submission limit and writes no row', async () => {
        const { service, store } = build();
        const draft = await service.createAssignment(PM, {
            lessonId: 'lesson-1',
            maxSubmissions: 1,
        });
        const generated = await service.generateAssignment(PM, draft.id, {
            lessonTitle: 'Retries',
            lessonContent: 'The body.',
        });
        await service.approveAssignment(PM, generated.id);
        const published = await service.publishAssignment(PM, generated.id);

        await service.submitAssignment(TRAINEE, published.id, { body: 'First.' });

        await expect(
            service.submitAssignment(TRAINEE, published.id, { body: 'Second.' }),
        ).rejects.toThrow(ConflictException);

        expect(await store.countSubmissions('ws1', published.id)).toBe(1);
    });

    it('refuses an empty answer', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);

        await expect(
            service.submitAssignment(TRAINEE, published.id, { body: '   ' }),
        ).rejects.toThrow(BadRequestException);
    });

    it('does not show one trainee the submissions of another', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);

        await service.submitAssignment(TRAINEE, published.id, { body: 'Mine.' });

        const other = await service.listSubmissions(OTHER_TRAINEE, published.id);
        expect(other).toHaveLength(0);
    });

    it('does not let a trainee answer an unpublished assignment', async () => {
        const { service } = build();
        const draft = await service.createAssignment(PM, { lessonId: 'lesson-1' });

        await expect(
            service.submitAssignment(TRAINEE, draft.id, { body: 'answer' }),
        ).rejects.toThrow(NotFoundException);
    });

    // ------------------------------------------------------------------
    // Evaluation and grading
    // ------------------------------------------------------------------

    it('records the AI mark without finalising a grade', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);
        const submission = await service.submitAssignment(TRAINEE, published.id, {
            body: 'Explains the retry well.',
        });

        const evaluation = await service.evaluateSubmission(PM, submission.id);

        expect(evaluation.aiScore).not.toBeNull();
        expect(evaluation.pmScore).toBeNull();
        expect(evaluation.isFinal).toBe(false);
        expect(evaluation.evaluatedById).toBeNull();
        expect(evaluation.criterionGrades).toHaveLength(1);
    });

    it('sets the PM mark as the final grade', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);
        const submission = await service.submitAssignment(TRAINEE, published.id, {
            body: 'Explains the retry well.',
        });
        await service.evaluateSubmission(PM, submission.id);

        const graded = await service.gradeSubmission(PM, submission.id, {
            pmScore: 8,
            pmComment: 'Good.',
            feedback: 'Well done.',
        });

        expect(graded.pmScore).toBe(8);
        expect(graded.isFinal).toBe(true);
        expect(graded.evaluatedById).toBe('PM001');
        expect(graded.feedback).toBe('Well done.');
    });

    it('gives the trainee the grade and the feedback, and nothing else', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);
        const submission = await service.submitAssignment(TRAINEE, published.id, {
            body: 'Explains the retry well.',
        });
        await service.evaluateSubmission(PM, submission.id);
        await service.gradeSubmission(PM, submission.id, {
            pmScore: 8,
            feedback: 'Well done.',
        });

        const view = await service.getTraineeAssignment(TRAINEE, published.id);

        expect(view.evaluation?.pmScore).toBe(8);
        expect(view.evaluation?.feedback).toBe('Well done.');
        // The AI's own mark and reasoning stay with the PM.
        expect(JSON.stringify(view)).not.toContain('mock-evaluator');
    });

    it('marks the submission as graded', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);
        const submission = await service.submitAssignment(TRAINEE, published.id, {
            body: 'Explains the retry well.',
        });

        await service.gradeSubmission(PM, submission.id, { pmScore: 8 });

        const submissions = await service.listSubmissions(TRAINEE, published.id);
        expect(submissions[0].status).toBe('GRADED');
    });

    it('refuses a mark outside the rubric', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);
        const submission = await service.submitAssignment(TRAINEE, published.id, {
            body: 'Explains the retry well.',
        });

        await expect(
            service.gradeSubmission(PM, submission.id, { pmScore: 99 }),
        ).rejects.toThrow(BadRequestException);
    });

    it('keeps the previous grading when a PM overrides the mark', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);
        const submission = await service.submitAssignment(TRAINEE, published.id, {
            body: 'Explains the retry well.',
        });

        await service.gradeSubmission(PM, submission.id, { pmScore: 8 });
        await service.gradeSubmission(PM, submission.id, { pmScore: 5 });

        const evaluations = await service.listEvaluations(PM, submission.id);
        expect(evaluations).toHaveLength(2);
        expect(evaluations[0].pmScore).toBe(8);
        expect(evaluations[1].pmScore).toBe(5);
        expect(evaluations.filter((row) => row.isFinal)).toHaveLength(1);
    });

    it('refuses a trainee the grading routes', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);
        const submission = await service.submitAssignment(TRAINEE, published.id, {
            body: 'Explains the retry well.',
        });

        await expect(
            service.gradeSubmission(TRAINEE, submission.id, { pmScore: 8 }),
        ).rejects.toThrow(ForbiddenException);
        await expect(
            service.evaluateSubmission(TRAINEE, submission.id),
        ).rejects.toThrow(ForbiddenException);
    });

    it('does not read a submission of another workspace', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);
        const submission = await service.submitAssignment(TRAINEE, published.id, {
            body: 'Explains the retry well.',
        });

        await expect(
            service.evaluateSubmission(OTHER_WORKSPACE_PM, submission.id),
        ).rejects.toThrow(NotFoundException);
    });

    // ------------------------------------------------------------------
    // Any PM of the workspace may grade
    // ------------------------------------------------------------------

    it('lets a PM evaluate and grade a trainee of the workspace', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);
        const submission = await service.submitAssignment(TRAINEE, published.id, {
            body: 'Explains the retry well.',
        });

        const evaluation = await service.evaluateSubmission(PM, submission.id);
        expect(evaluation.isFinal).toBe(false);

        const graded = await service.gradeSubmission(PM, submission.id, { pmScore: 8 });
        expect(graded.pmScore).toBe(8);
        expect(graded.isFinal).toBe(true);
        expect(graded.evaluatedById).toBe('PM001');
    });

    it('lets another PM of the same workspace evaluate, grade and change the grade', async () => {
        const { service, store } = build();
        const published = await publishedAssignment(service);
        const submission = await service.submitAssignment(TRAINEE, published.id, {
            body: 'Explains the retry well.',
        });

        const evaluation = await service.evaluateSubmission(OTHER_PM, submission.id);
        expect(evaluation.isFinal).toBe(false);

        const graded = await service.gradeSubmission(OTHER_PM, submission.id, { pmScore: 6 });
        expect(graded.pmScore).toBe(6);
        expect(graded.evaluatedById).toBe('PM003');

        const changed = await service.gradeSubmission(PM, submission.id, { pmScore: 9 });
        expect(changed.pmScore).toBe(9);
        expect(changed.evaluatedById).toBe('PM001');
        expect((await store.findSubmission('ws1', submission.id))?.status).toBe('GRADED');
    });

    it('lets any PM of the workspace grade the other trainee too', async () => {
        const { service } = build();
        const published = await publishedAssignment(service);
        const submission = await service.submitAssignment(OTHER_TRAINEE, published.id, {
            body: 'Explains the retry well.',
        });

        const graded = await service.gradeSubmission(PM, submission.id, { pmScore: 6 });
        expect(graded.pmScore).toBe(6);
        expect(graded.evaluatedById).toBe('PM001');
    });

    it('does not find a trainee of another workspace', async () => {
        const { service, store } = build();
        const published = await publishedAssignment(service);
        const submission = await service.submitAssignment(TRAINEE, published.id, {
            body: 'Explains the retry well.',
        });

        // The PM of another workspace neither sees nor may grade the submission.
        await expect(
            service.evaluateSubmission(OTHER_WORKSPACE_PM, submission.id),
        ).rejects.toThrow(NotFoundException);
        await expect(
            service.gradeSubmission(OTHER_WORKSPACE_PM, submission.id, { pmScore: 1 }),
        ).rejects.toThrow(NotFoundException);

        // Nothing was written, and the submission is as the trainee left it.
        expect(await store.listEvaluations('ws1', submission.id)).toHaveLength(0);
        expect((await store.findSubmission('ws1', submission.id))?.status).not.toBe('GRADED');
    });
});
