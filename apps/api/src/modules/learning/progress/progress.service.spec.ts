import type {
    LessonAssignmentDto,
    LessonAssignmentEvaluationDto,
    LessonAssignmentSubmissionDto,
} from '@bs23/contracts';

import { AssignmentService, type AssignmentActor } from '../assignment/assignment.service.js';
import { InMemoryAssignmentStore } from '../assignment/assignment-store.port.js';
import { InMemoryUserDirectory } from '../assignment/user-directory.port.js';
import { InMemoryLessonContentPort } from '../content/lesson-content.port.js';
import { MockEvaluationProvider } from '../evaluation/evaluation-provider.port.js';
import { type GenerationProvider } from '../generation/generation-provider.port.js';
import { GenerationPromptService } from '../generation/generation-prompt.service.js';
import { GenerationService } from '../generation/generation.service.js';
import { ProgressService } from './progress.service.js';

const PM: AssignmentActor = { accountId: 'PM001', workspaceId: 'ws1', role: 'PM' };
const TRAINEE: AssignmentActor = { accountId: 'BS23001', workspaceId: 'ws1', role: 'USER' };
const OTHER_TRAINEE: AssignmentActor = {
    accountId: 'BS23002',
    workspaceId: 'ws1',
    role: 'USER',
};

/** A provider that returns a usable assignment. */
class FixedProvider implements GenerationProvider {
    async generate(): Promise<{
        content: {
            instructions: string;
            deliverables: { title: string; description: string }[];
            outcome: string;
            rubric: {
                criteria: { criterion: string; description: string; marks: number; weight: number }[];
                totalMarks: number;
            };
        };
        provider: string;
        model: string;
    }> {
        return {
            content: {
                instructions: 'Write about the lesson.',
                deliverables: [{ title: 'An essay', description: 'An essay about the lesson.' }],
                outcome: 'The trainee understands the lesson.',
                rubric: {
                    criteria: [
                        {
                            criterion: 'Understanding',
                            description: 'Explains the idea in own words.',
                            marks: 5,
                            weight: 1,
                        },
                    ],
                    totalMarks: 5,
                },
            },
            provider: 'fixed',
            model: 'fixed-v1',
        };
    }
}

describe('ProgressService', () => {
    let store: InMemoryAssignmentStore;
    let assignments: AssignmentService;
    let progress: ProgressService;

    beforeEach(() => {
        store = new InMemoryAssignmentStore();
        const generation = new GenerationService(
            new FixedProvider() as never,
            new GenerationPromptService(),
        );
        // Both trainees are in ws1, so a PM of ws1 may grade their submissions.
        const users = new InMemoryUserDirectory();
        users.registerUser({ userId: 'BS23001', workspaceId: 'ws1' });
        users.registerUser({ userId: 'BS23002', workspaceId: 'ws1' });

        assignments = new AssignmentService(
            store,
            generation,
            new MockEvaluationProvider(),
            new InMemoryLessonContentPort(),
            users,
        );
        progress = new ProgressService(store);
    });

    /**
     * A published assignment the trainee may answer.
     */
    async function publishedAssignment(lessonId = 'lesson-1'): Promise<LessonAssignmentDto> {
        const draft = await assignments.createAssignment(PM, { lessonId });
        const generated = await assignments.generateAssignment(PM, draft.id, {
            lessonTitle: 'Retries',
            lessonContent: 'The body.',
        });
        await assignments.approveAssignment(PM, generated.id);
        return (await assignments.publishAssignment(PM, generated.id)) as LessonAssignmentDto;
    }

    // ------------------------------------------------------------------
    // The totals
    // ------------------------------------------------------------------

    it('reports nothing for a trainee who has no assignments', async () => {
        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);

        expect(result.assignments).toHaveLength(0);
        expect(result.totals).toEqual({ assigned: 0, submitted: 0, graded: 0, gradedPct: 0 });
    });

    it('counts a published assignment as assigned', async () => {
        await publishedAssignment();

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);

        expect(result.totals.assigned).toBe(1);
        expect(result.totals.submitted).toBe(0);
        expect(result.totals.graded).toBe(0);
    });

    it('does not count an assignment that is not published yet', async () => {
        const draft = await assignments.createAssignment(PM, { lessonId: 'lesson-1' });
        const generated = await assignments.generateAssignment(PM, draft.id, {
            lessonTitle: 'Retries',
            lessonContent: 'The body.',
        });
        await assignments.approveAssignment(PM, generated.id);

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);

        // It is approved but not published, so the trainee cannot answer it yet.
        expect(result.totals.assigned).toBe(0);
    });

    it('does not count a draft assignment', async () => {
        await assignments.createAssignment(PM, { lessonId: 'lesson-1' });

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);

        expect(result.totals.assigned).toBe(0);
    });

    it('counts a submitted assignment as submitted but not graded', async () => {
        const assignment = await publishedAssignment();
        await assignments.submitAssignment(TRAINEE, assignment.id, { body: 'My answer.' });

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);

        expect(result.totals).toMatchObject({ assigned: 1, submitted: 1, graded: 0 });
    });

    it('counts a graded assignment as graded', async () => {
        const assignment = await publishedAssignment();
        const submission = await assignments.submitAssignment(TRAINEE, assignment.id, {
            body: 'My answer.',
        });
        await assignments.gradeSubmission(PM, submission.id, { pmScore: 4 });

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);

        expect(result.totals).toMatchObject({ assigned: 1, submitted: 1, graded: 1 });
        expect(result.totals.gradedPct).toBe(100);
    });

    it('reports the share of graded assignments', async () => {
        const first = await publishedAssignment('lesson-1');
        await publishedAssignment('lesson-2');

        const submission = await assignments.submitAssignment(TRAINEE, first.id, {
            body: 'My answer.',
        });
        await assignments.gradeSubmission(PM, submission.id, { pmScore: 4 });

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);

        expect(result.totals.assigned).toBe(2);
        expect(result.totals.graded).toBe(1);
        expect(result.totals.gradedPct).toBe(50);
    });

    // ------------------------------------------------------------------
    // One assignment
    // ------------------------------------------------------------------

    it('reports the grade and the feedback of the trainee', async () => {
        const assignment = await publishedAssignment();
        const submission = await assignments.submitAssignment(TRAINEE, assignment.id, {
            body: 'My answer.',
        });
        await assignments.gradeSubmission(PM, submission.id, {
            pmScore: 4,
            feedback: 'Good work.',
        });

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);
        const view = result.assignments[0];

        expect(view.assignmentId).toBe(assignment.id);
        expect(view.lessonId).toBe('lesson-1');
        expect(view.submitted).toBe(true);
        expect(view.submissionStatus).toBe('GRADED');
        expect(view.grade).toBe(4);
        expect(view.feedback).toBe('Good work.');
        expect(view.gradedAt).not.toBeNull();
    });

    it('does not report a grade before the PM has set one', async () => {
        const assignment = await publishedAssignment();
        const submission = await assignments.submitAssignment(TRAINEE, assignment.id, {
            body: 'My answer.',
        });
        // The AI evaluates it, but the AI does not finalise a grade.
        await assignments.evaluateSubmission(PM, submission.id);

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);
        const view = result.assignments[0];

        expect(view.grade).toBeNull();
        expect(view.feedback).toBeNull();
        expect(view.gradedAt).toBeNull();
        expect(result.totals.graded).toBe(0);
    });

    it('uses the latest submission when the trainee answers twice', async () => {
        const assignment = await publishedAssignment();
        const first = await assignments.submitAssignment(TRAINEE, assignment.id, {
            body: 'First answer.',
        });
        await assignments.gradeSubmission(PM, first.id, { pmScore: 2 });

        await assignments.submitAssignment(TRAINEE, assignment.id, {
            body: 'Second answer.',
        });

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);
        const view = result.assignments[0];

        // The latest submission is the one that counts, so the new answer has no mark yet.
        expect(view.submissionVersion).toBe(2);
        expect(view.submissionStatus).toBe('SUBMITTED');
        expect(view.grade).toBeNull();
    });

    it('counts an assignment once even when the trainee answers twice', async () => {
        const assignment = await publishedAssignment();
        await assignments.submitAssignment(TRAINEE, assignment.id, { body: 'First.' });
        await assignments.submitAssignment(TRAINEE, assignment.id, { body: 'Second.' });

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);

        expect(result.assignments).toHaveLength(1);
        expect(result.totals.assigned).toBe(1);
        expect(result.totals.submitted).toBe(1);
    });

    // ------------------------------------------------------------------
    // The scoping
    // ------------------------------------------------------------------

    it('does not show one trainee the work of another', async () => {
        const assignment = await publishedAssignment();
        await assignments.submitAssignment(OTHER_TRAINEE, assignment.id, { body: 'Not yours.' });

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);

        expect(result.assignments).toHaveLength(1);
        expect(result.assignments[0].submitted).toBe(false);
        expect(result.totals.submitted).toBe(0);
    });

    it('does not show a workspace the work of another workspace', async () => {
        const assignment = await publishedAssignment();
        await assignments.submitAssignment(TRAINEE, assignment.id, { body: 'My answer.' });

        const result = await progress.getAssignmentProgress('ws2', TRAINEE.accountId);

        expect(result.assignments).toHaveLength(0);
        expect(result.totals.assigned).toBe(0);
    });

    // ------------------------------------------------------------------
    // The rule the service does not break
    // ------------------------------------------------------------------

    it('does not count a grade as a mastered topic', async () => {
        const assignment = await publishedAssignment();
        const submission = await assignments.submitAssignment(TRAINEE, assignment.id, {
            body: 'My answer.',
        });
        await assignments.gradeSubmission(PM, submission.id, { pmScore: 5 });

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);

        // There is no `mastered` number here at all: mastery is the roadmap's `LearnerTopicState`,
        // and a grade is not one.
        expect(Object.keys(result.totals)).not.toContain('mastered');
        expect(Object.keys(result.totals)).not.toContain('masteredPct');
    });

    it('does not report a final evaluation of another submission', async () => {
        const assignment = await publishedAssignment();
        const submission = await assignments.submitAssignment(TRAINEE, assignment.id, {
            body: 'My answer.',
        });

        // An evaluation that is not final is the PM's material, not the trainee's mark.
        const evaluations = await store.listEvaluations('ws1', submission.id);
        const nonFinal: LessonAssignmentEvaluationDto = {
            ...(evaluations[0] as LessonAssignmentEvaluationDto),
            isFinal: false,
            pmScore: 5,
        };
        await store.updateEvaluation(nonFinal);

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);

        expect(result.assignments[0].grade).toBeNull();
        expect(result.totals.graded).toBe(0);
    });

    it('does not count a submission of another assignment', async () => {
        const first = await publishedAssignment('lesson-1');
        const second = await publishedAssignment('lesson-2');
        await assignments.submitAssignment(TRAINEE, second.id, { body: 'Only the second.' });

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);
        const firstView = result.assignments.find((view) => view.assignmentId === first.id);
        const secondView = result.assignments.find((view) => view.assignmentId === second.id);

        expect(firstView?.submitted).toBe(false);
        expect(secondView?.submitted).toBe(true);
    });

    it('keeps the two workspaces apart when the same trainee id exists in both', async () => {
        const assignment = await publishedAssignment();
        const submission = await assignments.submitAssignment(TRAINEE, assignment.id, {
            body: 'My answer.',
        });
        await assignments.gradeSubmission(PM, submission.id, { pmScore: 4 });

        const other = await progress.getAssignmentProgress('ws2', TRAINEE.accountId);

        expect(other.assignments).toHaveLength(0);
    });

    it('reports a submission that the PM returned', async () => {
        const assignment = await publishedAssignment();
        const submission = await assignments.submitAssignment(TRAINEE, assignment.id, {
            body: 'My answer.',
        });

        const returned: LessonAssignmentSubmissionDto = {
            ...submission,
            status: 'RETURNED',
        };
        await store.updateSubmission(returned);

        const result = await progress.getAssignmentProgress('ws1', TRAINEE.accountId);

        expect(result.assignments[0].submissionStatus).toBe('RETURNED');
        expect(result.assignments[0].submitted).toBe(true);
        expect(result.totals.graded).toBe(0);
    });
});
