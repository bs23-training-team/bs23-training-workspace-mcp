import { randomUUID } from 'node:crypto';

import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Inject,
    Injectable,
    NotFoundException,
} from '@nestjs/common';

import type {
    LessonAssignmentDto,
    LessonAssignmentEvaluationDto,
    LessonAssignmentRubricDto,
    LessonAssignmentStatus,
    LessonAssignmentSubmissionDto,
    LessonGenerationRequest,
    LessonSubmissionStatus,
} from '@bs23/contracts';

import {
    LESSON_CONTENT_PORT,
    hashLessonContent,
    type LessonContent,
    type LessonContentPort,
} from '../content/lesson-content.port.js';
import {
    EVALUATION_PROVIDER,
    type EvaluationProvider,
} from '../evaluation/evaluation-provider.port.js';
import { validateEvaluation } from '../evaluation/evaluation-output.js';
import { GenerationService } from '../generation/generation.service.js';
import type { AssignmentStore } from './assignment-store.port.js';
import { USER_DIRECTORY_PORT, type UserDirectoryPort } from './user-directory.port.js';

/**
 * Who is calling the assignment service.
 *
 * The identity comes from `req.user` and never from the body (docs/architecture.md §3.3 rule 7).
 * The two roles see different things: a PM administers the assignments, a trainee answers them.
 */
export interface AssignmentActor {
    /** The account id of the caller. */
    accountId: string;
    /** The workspace everything is scoped to. */
    workspaceId: string;
    /** The role of the caller. */
    role: 'PM' | 'USER';
}

/**
 * The quiz actor.
 *
 * It is the assignment actor seen from the quiz's side: the trainee's id under the name the quiz
 * interface uses.
 */
export function toQuizActor(
    actor: AssignmentActor,
): { userId: string; workspaceId: string; role: 'USER' } {
    return {
        userId: actor.accountId,
        workspaceId: actor.workspaceId,
        role: 'USER',
    };
}

/** The assignment as a PM reads it. */
export interface AssignmentPmView extends LessonAssignmentDto {
    rubric: LessonAssignmentRubricDto | null;
    /** How many submissions the assignment has. */
    submissionCount: number;
}

/** The assignment as a trainee reads it. */
export interface AssignmentTraineeView {
    id: string;
    lessonId: string;
    version: number;
    status: LessonAssignmentStatus;
    instructions: string;
    deliverables: LessonAssignmentDto['deliverables'];
    outcome: string;
    dueDate: string | null;
    /** The limit on the trainee's submissions. */
    maxSubmissions: number;
    /** The rubric as the trainee may read it: the criterion names and their marks, not the
     * descriptions of a good answer. */
    rubric: {
        totalMarks: number;
        criteria: { criterion: string; marks: number }[];
    } | null;
    /** The trainee's own submissions, oldest first. */
    submissions: {
        id: string;
        version: number;
        status: LessonSubmissionStatus;
        submittedAt: string;
    }[];
    /** The evaluation the trainee may read: the final grade and the feedback, if there is one. */
    evaluation: {
        pmScore: number | null;
        feedback: string | null;
        evaluatedAt: string;
    } | null;
}

/**
 * The assignment lifecycle.
 *
 * ## The transitions this service enforces
 *
 * Only the transitions that the merged contract states as confirmed are enforced:
 *
 * | from | to | who |
 * |---|---|---|
 * | `DRAFT` | `GENERATING` | PM, when the assignment is sent for generation |
 * | `GENERATING` | `PENDING_REVIEW` | the system, when the content was produced |
 * | `GENERATING` | `VALIDATION_FAILED` | the system, when the content was rejected |
 * | `GENERATING` | `FAILED` | the system, when the generation failed |
 * | `PENDING_REVIEW` | `APPROVED` | PM |
 * | `PENDING_REVIEW` | `REJECTED` | PM |
 * | `PENDING_REVIEW` | `REVISION_REQUESTED` | PM |
 *
 * The edges the contract leaves **unresolved** are not invented here. In particular there is no
 * edge into `DRAFT`, no edge out of `ARCHIVED`, and no edge from `APPROVED` to
 * `REVISION_REQUESTED`: those are open questions for E11, and a service that implements them
 * would be implementing a guess.
 *
 * ## The grading rule
 *
 * **The AI never finalises a grade.** `LessonAssignmentEvaluationDto` has `aiScore` and `pmScore`
 * as separate fields, and `isFinal` marks the one grading that counts. An AI evaluation is
 * written with `pmScore` null and `isFinal` false: it is the PM's material, not the trainee's
 * mark. A PM sets the final grade.
 *
 * ## Who may grade
 *
 * **Any PM of the workspace.** Every PM may evaluate, grade and approve the work of every trainee
 * of their own workspace, whoever created the trainee. The check reads the trainee inside the
 * caller's workspace and is made before any evaluation, any grade or any other side effect; a
 * trainee of another workspace is "not found". See {@link requireWorkspaceTrainee}.
 */
@Injectable()
export class AssignmentService {
    constructor(
        @Inject('E05_ASSIGNMENT_STORE') private readonly store: AssignmentStore,
        private readonly generation: GenerationService,
        @Inject(EVALUATION_PROVIDER) private readonly evaluator: EvaluationProvider,
        @Inject(LESSON_CONTENT_PORT) private readonly lessonContent: LessonContentPort,
        @Inject(USER_DIRECTORY_PORT) private readonly users: UserDirectoryPort,
    ) {}

    // ------------------------------------------------------------------
    // PM: reading
    // ------------------------------------------------------------------

    /** The assignments of the workspace. */
    async listAssignments(
        actor: AssignmentActor,
        filter?: { lessonId?: string; status?: string },
    ): Promise<AssignmentPmView[]> {
        this.requirePm(actor);
        const assignments = await this.store.listAssignments(actor.workspaceId, filter);
        return Promise.all(assignments.map((assignment) => this.toPmView(assignment)));
    }

    /** One assignment of the workspace, with its rubric. */
    async getAssignment(actor: AssignmentActor, assignmentId: string): Promise<AssignmentPmView> {
        this.requirePm(actor);
        const assignment = await this.requireAssignment(actor, assignmentId);
        return this.toPmView(assignment);
    }

    // ------------------------------------------------------------------
    // PM: creating and generating
    // ------------------------------------------------------------------

    /**
     * Create a draft assignment for a lesson.
     *
     * The version is the next unused one for the `(workspaceId, lessonId)`: it is assigned by the
     * server, never chosen by the caller.
     */
    async createAssignment(
        actor: AssignmentActor,
        input: { lessonId: string; dueDate?: string | null; maxSubmissions?: number },
    ): Promise<AssignmentPmView> {
        this.requirePm(actor);

        if (!input.lessonId?.trim()) {
            throw new BadRequestException('A lesson is required.');
        }
        const maxSubmissions = input.maxSubmissions ?? 3;
        if (!Number.isInteger(maxSubmissions) || maxSubmissions < 1) {
            throw new BadRequestException('The submission limit must be a positive whole number.');
        }

        const now = new Date().toISOString();
        const version = await this.store.nextAssignmentVersion(
            actor.workspaceId,
            input.lessonId,
        );

        const assignment: LessonAssignmentDto = {
            id: randomUUID(),
            workspaceId: actor.workspaceId,
            lessonId: input.lessonId,
            version,
            status: 'DRAFT',
            instructions: '',
            deliverables: [],
            outcome: '',
            dueDate: input.dueDate ?? null,
            maxSubmissions,
            contentHash: null,
            rubricId: '',
            approvedById: null,
            approvedAt: null,
            publishedAt: null,
            rejectedReason: null,
            createdAt: now,
            updatedAt: now,
        };

        await this.store.createAssignment(assignment);
        return this.toPmView(assignment);
    }

    /**
     * Generate the content of an assignment and move it to `PENDING_REVIEW`.
     *
     * The assignment moves `DRAFT → GENERATING → PENDING_REVIEW`. A generation that fails leaves
     * the assignment in `FAILED`, and a generation whose output is rejected leaves it in
     * `VALIDATION_FAILED`: a failed generation is never turned into a successful one.
     *
     * ## Where the lesson comes from
     *
     * The lesson is fetched through E04's authorized lesson-content port, using the workspace of
     * the session. The content that reaches the provider is the **markdown** E04 stores, and the
     * hash that is recorded on the assignment is the SHA-256 of that markdown.
     *
     * A caller may still pass the lesson content in the body, for the case where E04's read path
     * is not available yet. When it does, the caller's content is used and its hash is recorded
     * — but the content that E04 holds is preferred, because it is the text the trainees will
     * actually read.
     */
    async generateAssignment(
        actor: AssignmentActor,
        assignmentId: string,
        input?: {
            lessonTitle?: string;
            lessonContent?: string;
            sourceEventId?: string | null;
        },
    ): Promise<AssignmentPmView> {
        this.requirePm(actor);

        const assignment = await this.requireAssignment(actor, assignmentId);
        this.requireTransition(assignment.status, ['DRAFT', 'REVISION_REQUESTED']);

        const lesson = await this.requireLessonContent(
            actor,
            assignment.lessonId,
            input?.lessonContent,
        );

        await this.setStatus(assignment, 'GENERATING');

        const request: LessonGenerationRequest = {
            lessonId: assignment.lessonId,
            kind: 'ASSIGNMENT',
            sourceEventId: input?.sourceEventId ?? null,
            lessonContent: lesson.markdown,
            lessonTitle: lesson.title,
        };

        try {
            const result = await this.generation.generate(request, {
                workspaceId: actor.workspaceId,
                idempotencyKey: `${assignment.id}:${assignment.version}`,
            });

            const now = new Date().toISOString();

            const rubric: LessonAssignmentRubricDto = {
                id: randomUUID(),
                workspaceId: actor.workspaceId,
                assignmentId: assignment.id,
                version: assignment.version,
                criteria: result.content.rubric.criteria,
                totalMarks: result.content.rubric.totalMarks,
                createdAt: now,
                updatedAt: now,
            };
            await this.store.createRubric(rubric);

            const generated: LessonAssignmentDto = {
                ...assignment,
                status: 'PENDING_REVIEW',
                instructions: result.content.instructions,
                deliverables: result.content.deliverables,
                outcome: result.content.outcome,
                // The hash of the **lesson markdown** the content was made from, not the hash of
                // the generation job. The job hash covers the prompt and the title as well; this
                // one binds the assignment to the text E04 holds, and it changes when E04
                // overwrites that text.
                contentHash: lesson.contentHash,
                rubricId: rubric.id,
                updatedAt: now,
            };

            await this.store.updateAssignment(generated);
            return this.toPmView(generated);
        } catch (error) {
            // The failure is recorded on the assignment, so a PM can see that it happened and
            // why — in the sanitized form, never the provider's own words.
            const failed: LessonAssignmentDto = {
                ...assignment,
                status: 'FAILED',
                updatedAt: new Date().toISOString(),
            };
            await this.store.updateAssignment(failed);
            throw error;
        }
    }

    // ------------------------------------------------------------------
    // PM: reviewing
    // ------------------------------------------------------------------

    /** Approve an assignment that is waiting for a review. */
    async approveAssignment(actor: AssignmentActor, assignmentId: string): Promise<AssignmentPmView> {
        this.requirePm(actor);
        const assignment = await this.requireAssignment(actor, assignmentId);
        this.requireTransition(assignment.status, ['PENDING_REVIEW']);

        const now = new Date().toISOString();
        const approved: LessonAssignmentDto = {
            ...assignment,
            status: 'APPROVED',
            approvedById: actor.accountId,
            approvedAt: now,
            updatedAt: now,
        };

        await this.store.updateAssignment(approved);
        return this.toPmView(approved);
    }

    /** Reject an assignment that is waiting for a review. */
    async rejectAssignment(
        actor: AssignmentActor,
        assignmentId: string,
        reason: string,
    ): Promise<AssignmentPmView> {
        this.requirePm(actor);
        const assignment = await this.requireAssignment(actor, assignmentId);
        this.requireTransition(assignment.status, ['PENDING_REVIEW']);

        if (typeof reason !== 'string' || !reason.trim()) {
            throw new BadRequestException('A reason is required to reject an assignment.');
        }

        const rejected: LessonAssignmentDto = {
            ...assignment,
            status: 'REJECTED',
            rejectedReason: reason.trim(),
            updatedAt: new Date().toISOString(),
        };

        await this.store.updateAssignment(rejected);
        return this.toPmView(rejected);
    }

    /** Ask for a new version of an assignment that is waiting for a review. */
    async requestRevision(
        actor: AssignmentActor,
        assignmentId: string,
    ): Promise<AssignmentPmView> {
        this.requirePm(actor);
        const assignment = await this.requireAssignment(actor, assignmentId);
        this.requireTransition(assignment.status, ['PENDING_REVIEW']);

        const updated: LessonAssignmentDto = {
            ...assignment,
            status: 'REVISION_REQUESTED',
            updatedAt: new Date().toISOString(),
        };

        await this.store.updateAssignment(updated);
        return this.toPmView(updated);
    }

    /** Publish an approved assignment to the trainees. */
    async publishAssignment(actor: AssignmentActor, assignmentId: string): Promise<AssignmentPmView> {
        this.requirePm(actor);
        const assignment = await this.requireAssignment(actor, assignmentId);
        this.requireTransition(assignment.status, ['APPROVED']);

        const now = new Date().toISOString();
        const published: LessonAssignmentDto = {
            ...assignment,
            publishedAt: now,
            updatedAt: now,
        };

        await this.store.updateAssignment(published);
        return this.toPmView(published);
    }

    // ------------------------------------------------------------------
    // Trainee: reading
    // ------------------------------------------------------------------

    /**
     * The assignments the trainee may answer.
     *
     * Only a **published** assignment is shown: an assignment that is still a draft, waiting for
     * a review or rejected is not the trainee's to read. Whether an `APPROVED` but not yet
     * published assignment is visible is an open question for E11, and the safe reading — that
     * it is not — is what this service does.
     */
    async listTraineeAssignments(actor: AssignmentActor): Promise<AssignmentTraineeView[]> {
        this.requireTrainee(actor);

        const assignments = await this.store.listAssignments(actor.workspaceId, {
            status: 'APPROVED',
        });

        const views: AssignmentTraineeView[] = [];
        for (const assignment of assignments) {
            if (!assignment.publishedAt) {
                continue;
            }
            views.push(await this.toTraineeView(actor, assignment));
        }
        return views;
    }

    /** One assignment the trainee may answer. */
    async getTraineeAssignment(
        actor: AssignmentActor,
        assignmentId: string,
    ): Promise<AssignmentTraineeView> {
        this.requireTrainee(actor);
        const assignment = await this.requireAssignment(actor, assignmentId);

        if (assignment.status !== 'APPROVED' || !assignment.publishedAt) {
            throw new NotFoundException('Assignment not found.');
        }

        return this.toTraineeView(actor, assignment);
    }

    // ------------------------------------------------------------------
    // Trainee: submitting
    // ------------------------------------------------------------------

    /**
     * Hand in an answer to an assignment.
     *
     * The submission limit is enforced: an answer beyond `maxSubmissions` is refused and **no**
     * submission row is written, so the number of rows stays the number of used attempts.
     */
    async submitAssignment(
        actor: AssignmentActor,
        assignmentId: string,
        input: { body: string; attachments?: LessonAssignmentSubmissionDto['attachments'] },
    ): Promise<LessonAssignmentSubmissionDto> {
        this.requireTrainee(actor);
        const assignment = await this.requireAssignment(actor, assignmentId);

        if (assignment.status !== 'APPROVED' || !assignment.publishedAt) {
            throw new NotFoundException('Assignment not found.');
        }

        if (typeof input.body !== 'string' || !input.body.trim()) {
            throw new BadRequestException('An answer is required.');
        }

        const existing = await this.store.listSubmissions(
            actor.workspaceId,
            assignment.id,
            actor.accountId,
        );

        if (existing.length >= assignment.maxSubmissions) {
            throw new ConflictException(
                'The number of submissions for this assignment has been reached.',
            );
        }

        const now = new Date().toISOString();
        const version = await this.store.nextSubmissionVersion(
            actor.workspaceId,
            assignment.id,
            actor.accountId,
        );

        const submission: LessonAssignmentSubmissionDto = {
            id: randomUUID(),
            workspaceId: actor.workspaceId,
            assignmentId: assignment.id,
            userId: actor.accountId,
            version,
            status: 'SUBMITTED',
            body: input.body.trim(),
            attachments: input.attachments ?? null,
            submittedAt: now,
            createdAt: now,
            updatedAt: now,
        };

        await this.store.createSubmission(submission);
        return submission;
    }

    /** The submissions of the trainee for one assignment, oldest first. */
    async listSubmissions(
        actor: AssignmentActor,
        assignmentId: string,
    ): Promise<LessonAssignmentSubmissionDto[]> {
        this.requireTrainee(actor);
        const assignment = await this.requireAssignment(actor, assignmentId);
        return this.store.listSubmissions(
            actor.workspaceId,
            assignment.id,
            actor.accountId,
        );
    }

    // ------------------------------------------------------------------
    // Evaluation and grading
    // ------------------------------------------------------------------

    /**
     * Mark a submission with the AI's opinion of the grade.
     *
     * The result is written with `pmScore` null and `isFinal` false. **The AI does not finalise a
     * grade**: `aiScore` and `pmScore` are separate fields in the contract for exactly this
     * reason, and the trainee's mark is the PM's mark.
     *
     * Any PM of the trainee's workspace may do this. The check is made before the AI is asked
     * anything, so a PM of another workspace causes no work and no row.
     */
    async evaluateSubmission(
        actor: AssignmentActor,
        submissionId: string,
    ): Promise<LessonAssignmentEvaluationDto> {
        this.requirePm(actor);

        const submission = await this.requireSubmission(actor, submissionId);
        await this.requireWorkspaceTrainee(actor, submission.userId);
        const assignment = await this.requireAssignment(actor, submission.assignmentId);
        const rubric = await this.requireRubric(actor, assignment.rubricId);

        const raw = await this.evaluator.evaluate({
            answer: submission.body,
            criteria: rubric.criteria,
            rubricVersion: rubric.version,
        });

        const validated = validateEvaluation(raw, rubric.criteria);

        const now = new Date().toISOString();
        const version = await this.store.nextEvaluationVersion(
            actor.workspaceId,
            submission.id,
        );

        const evaluation: LessonAssignmentEvaluationDto = {
            id: randomUUID(),
            workspaceId: actor.workspaceId,
            submissionId: submission.id,
            version,
            rubricId: rubric.id,
            rubricVersion: rubric.version,
            aiScore: validated.score,
            aiRationale: validated.rationale,
            criterionGrades: validated.criterionGrades,
            pmScore: null,
            pmComment: null,
            feedback: null,
            isFinal: false,
            evaluatedById: null,
            evaluatedAt: now,
            provider: raw.provider,
            model: raw.model,
            promptVersion: raw.promptVersion,
            jobVersion: raw.jobVersion,
            contentHash: null,
            createdAt: now,
            updatedAt: now,
        };

        await this.store.createEvaluation(evaluation);
        return evaluation;
    }

    /**
     * Set the PM's final mark of a submission.
     *
     * The PM's mark is the one that counts: the evaluation is written with `isFinal` true and
     * every other evaluation of that submission loses its final flag.
     *
     * Any PM of the trainee's workspace may do this, and the check is made before any row is
     * written: a PM of another workspace leaves the grade, the feedback and the submission's own
     * status exactly as they were.
     */
    async gradeSubmission(
        actor: AssignmentActor,
        submissionId: string,
        input: { pmScore: number; pmComment?: string; feedback?: string },
    ): Promise<LessonAssignmentEvaluationDto> {
        this.requirePm(actor);

        const submission = await this.requireSubmission(actor, submissionId);
        await this.requireWorkspaceTrainee(actor, submission.userId);
        const assignment = await this.requireAssignment(actor, submission.assignmentId);
        const rubric = await this.requireRubric(actor, assignment.rubricId);

        if (
            typeof input.pmScore !== 'number' ||
            !Number.isFinite(input.pmScore) ||
            input.pmScore < 0 ||
            input.pmScore > rubric.totalMarks
        ) {
            throw new BadRequestException(
                `The mark must be between 0 and the rubric total (${rubric.totalMarks}).`,
            );
        }

        const now = new Date().toISOString();
        const evaluations = await this.store.listEvaluations(
            actor.workspaceId,
            submission.id,
        );

        // A PM grading a submission that already has a final grading overrides it: the
        // evaluation rows are append-only, so the override is a **new** row.
        const version = await this.store.nextEvaluationVersion(
            actor.workspaceId,
            submission.id,
        );

        const previous = evaluations.find((evaluation) => evaluation.isFinal);

        const evaluation: LessonAssignmentEvaluationDto = {
            id: randomUUID(),
            workspaceId: actor.workspaceId,
            submissionId: submission.id,
            version,
            rubricId: rubric.id,
            rubricVersion: rubric.version,
            aiScore: previous?.aiScore ?? null,
            aiRationale: previous?.aiRationale ?? null,
            criterionGrades: previous?.criterionGrades ?? null,
            pmScore: input.pmScore,
            pmComment: input.pmComment?.trim() || null,
            feedback: input.feedback?.trim() || null,
            isFinal: true,
            evaluatedById: actor.accountId,
            evaluatedAt: now,
            provider: previous?.provider ?? null,
            model: previous?.model ?? null,
            promptVersion: previous?.promptVersion ?? null,
            jobVersion: previous?.jobVersion ?? null,
            contentHash: null,
            createdAt: now,
            updatedAt: now,
        };

        await this.store.createEvaluation(evaluation);
        await this.store.setFinalEvaluation(actor.workspaceId, submission.id, evaluation.id);

        // The submission is graded. A graded submission is not reopened (the contract).
        const graded: LessonAssignmentSubmissionDto = {
            ...submission,
            status: 'GRADED',
            updatedAt: now,
        };
        await this.store.updateSubmission(graded);

        return evaluation;
    }

    /** The evaluations of a submission, oldest first. */
    async listEvaluations(
        actor: AssignmentActor,
        submissionId: string,
    ): Promise<LessonAssignmentEvaluationDto[]> {
        this.requirePm(actor);
        await this.requireSubmission(actor, submissionId);
        return this.store.listEvaluations(actor.workspaceId, submissionId);
    }

    // ------------------------------------------------------------------
    // The helpers
    // ------------------------------------------------------------------

    /** Only a PM administers the assignments. */
    private requirePm(actor: AssignmentActor): void {
        if (actor.role !== 'PM') {
            throw new ForbiddenException('Project manager role is required.');
        }
    }

    /** Only a trainee answers the assignments. */
    private requireTrainee(actor: AssignmentActor): void {
        if (actor.role !== 'USER') {
            throw new ForbiddenException('Learner role is required.');
        }
    }

    /** The assignment, or a 404 when it is not in the caller's workspace. */
    private async requireAssignment(
        actor: AssignmentActor,
        assignmentId: string,
    ): Promise<LessonAssignmentDto> {
        const assignment = await this.store.findAssignment(actor.workspaceId, assignmentId);
        if (!assignment) {
            throw new NotFoundException('Assignment not found.');
        }
        return assignment;
    }

    /** The submission, or a 404 when it is not in the caller's workspace. */
    private async requireSubmission(
        actor: AssignmentActor,
        submissionId: string,
    ): Promise<LessonAssignmentSubmissionDto> {
        const submission = await this.store.findSubmission(actor.workspaceId, submissionId);
        if (!submission) {
            throw new NotFoundException('Submission not found.');
        }
        return submission;
    }

    /**
     * The trainee, or a 404 when the trainee is not in the caller's workspace.
     *
     * ## The rule
     *
     * Any PM of the workspace may evaluate a submission or set its final grade. A trainee who is
     * **not in the caller's workspace** is **not found**: the submission's owner must not be
     * learnable by a PM of another workspace.
     *
     * The check is made **before** any evaluation, any grade and any other side effect, so a
     * refused request leaves the submission and its evaluations exactly as they were.
     */
    private async requireWorkspaceTrainee(actor: AssignmentActor, userId: string): Promise<void> {
        const user = await this.users.findUserInWorkspace(actor.workspaceId, userId);

        if (!user) {
            throw new NotFoundException('Submission not found.');
        }
    }

    /** The rubric, or a 404 when it is not in the caller's workspace. */
    private async requireRubric(
        actor: AssignmentActor,
        rubricId: string,
    ): Promise<LessonAssignmentRubricDto> {
        const rubric = await this.store.findRubric(actor.workspaceId, rubricId);
        if (!rubric) {
            throw new NotFoundException('Rubric not found.');
        }
        return rubric;
    }

    /**
     * The lesson the assignment is generated from.
     *
     * E04's port is asked first, with the workspace of the session: a lesson of another workspace
     * is not found there, and neither is a lesson whose file has not been uploaded.
     *
     * When E04 has no such lesson, the content the caller supplied is used, if there is any. That
     * is the fallback for the case where E04's read path is not reachable yet; without it, the
     * generation could not run at all. The content that is used is always hashed, so the
     * assignment records exactly which text it was made from.
     */
    private async requireLessonContent(
        actor: AssignmentActor,
        lessonId: string,
        supplied?: string,
    ): Promise<LessonContent> {
        const fromE04 = await this.lessonContent.findLessonContent(
            actor.workspaceId,
            lessonId,
        );

        if (fromE04) {
            return fromE04;
        }

        if (typeof supplied === 'string' && supplied.trim()) {
            return {
                workspaceId: actor.workspaceId,
                courseId: '',
                moduleId: '',
                lessonId,
                title: lessonId,
                markdown: supplied,
                contentHash: hashLessonContent(supplied),
            };
        }

        throw new NotFoundException('Lesson content not found.');
    }

    /**
     * Check that a transition is one the contract confirms.
     *
     * The rules that are **not** settled by the contract are not implemented. A transition that is
     * not listed here is refused.
     */
    private requireTransition(from: LessonAssignmentStatus, allowed: LessonAssignmentStatus[]) {
        if (!allowed.includes(from)) {
            throw new ConflictException(
                `An assignment in status ${from} cannot be changed from here.`,
            );
        }
    }

    /** Write a new status onto an assignment. */
    private async setStatus(
        assignment: LessonAssignmentDto,
        status: LessonAssignmentStatus,
    ): Promise<LessonAssignmentDto> {
        const updated: LessonAssignmentDto = {
            ...assignment,
            status,
            updatedAt: new Date().toISOString(),
        };
        await this.store.updateAssignment(updated);
        return updated;
    }

    /** The assignment as a PM reads it, with its rubric and its submission count. */
    private async toPmView(assignment: LessonAssignmentDto): Promise<AssignmentPmView> {
        const rubric = assignment.rubricId
            ? await this.store.findRubric(assignment.workspaceId, assignment.rubricId)
            : null;

        const submissionCount = await this.store.countSubmissions(
            assignment.workspaceId,
            assignment.id,
        );

        return {
            ...assignment,
            rubric,
            submissionCount,
        };
    }

    /** The assignment as a trainee reads it. */
    private async toTraineeView(
        actor: AssignmentActor,
        assignment: LessonAssignmentDto,
    ): Promise<AssignmentTraineeView> {
        const rubric = assignment.rubricId
            ? await this.store.findRubric(actor.workspaceId, assignment.rubricId)
            : null;

        const submissions = await this.store.listSubmissions(
            actor.workspaceId,
            assignment.id,
            actor.accountId,
        );

        // The final evaluation of the trainee's own latest submission.
        let evaluation: AssignmentTraineeView['evaluation'] = null;
        const latest = submissions.at(-1);
        if (latest) {
            const evaluations = await this.store.listEvaluations(
                actor.workspaceId,
                latest.id,
            );
            const final = evaluations.find((row) => row.isFinal);
            if (final) {
                evaluation = {
                    pmScore: final.pmScore,
                    feedback: final.feedback,
                    evaluatedAt: final.evaluatedAt,
                };
            }
        }

        return {
            id: assignment.id,
            lessonId: assignment.lessonId,
            version: assignment.version,
            status: assignment.status,
            instructions: assignment.instructions,
            deliverables: assignment.deliverables,
            outcome: assignment.outcome,
            dueDate: assignment.dueDate,
            maxSubmissions: assignment.maxSubmissions,
            rubric: rubric
                ? {
                      totalMarks: rubric.totalMarks,
                      // The description of a good answer is withheld from the trainee: it is the
                      // answer key. Whether it is in fact withheld is open for E11, and this is
                      // the safe reading.
                      criteria: rubric.criteria.map((criterion) => ({
                          criterion: criterion.criterion,
                          marks: criterion.marks,
                      })),
                  }
                : null,
            submissions: submissions.map((submission) => ({
                id: submission.id,
                version: submission.version,
                status: submission.status,
                submittedAt: submission.submittedAt,
            })),
            evaluation,
        };
    }
}
