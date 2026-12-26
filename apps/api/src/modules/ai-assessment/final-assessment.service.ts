import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  FINAL_ASSESSMENT_MAX_EVENTS,
  type AiAssessmentPeriod,
  type FinalAssessmentPeriod,
  type AiAssessmentQuestion,
  type AiAssessmentReport,
  type AiAssessmentSetup,
  type AssignFinalAssessmentRequest,
  type AssignFromDraftRequest,
  type FinalAssessmentEventSummary,
  type FinalAssessmentSavedAnswer,
  type FinalAssessmentStatus,
  type FinalAssessmentSubmitReason,
  type ConfirmFinalGradesRequest,
  type PmFinalAssessmentDetail,
  type PmFinalAssessmentItem,
  type ProgressCheckReportState,
  type RecordFinalAssessmentEventRequest,
  type UserFinalAssessmentItem,
  type UserFinalAssessmentResult,
  type UserFinalAssessmentView,
} from '@bs23/contracts';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RewardService } from '../growth-core/index.js';
import { RateLimitStore } from '../identity/rate-limit.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AiTaskService } from '../ai-tasks/ai-task.service.js';
import { buildReport, writtenItems } from './ai-assessment-report.js';
import { applyReview, validateReview } from './course-final-review.js';
import { keepFromDraft } from './draft-questions.js';
import { userScoreOf } from './final-assessment-user-view.js';
import { loadProgressCheck } from './progress-report-input.js';
import { validateEvent, validateSavedAnswers } from './ai-assessment.validation.js';

/** The row as read from the database, with the JSON columns still untyped. */
const WITH_NAMES = { user: { select: { name: true } }, course: { select: { title: true } }, confirmedBy: { select: { name: true } } } as const;
type Row = Prisma.FinalAssessmentGetPayload<{ include: typeof WITH_NAMES }>;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const deadlineOf = (row: { startedAt: Date | null; durationMin: number }) =>
  row.startedAt ? row.startedAt.getTime() + row.durationMin * 60_000 : null;
const questionsOf = (row: Row) => row.questions as unknown as AiAssessmentQuestion[];
const answersOf = (row: Row) => row.answers as unknown as FinalAssessmentSavedAnswer[];
const reportOf = (row: Row) => (row.report ?? null) as unknown as AiAssessmentReport | null;

const EVENTS_PER_USER_PER_MINUTE = 900;
const EVENT_WINDOW_MS = 60_000;

/**
 * Progress Check, the whole life of one assessment (PM assigns, the user takes it, the PM reads the report).
 *
 * - The PM sends the questions the AI suggested and the PM kept. They are saved with the right options and the expected points;
 *   the user is never sent those.
 * - The user gets a bell notice. The time starts when the user presses Start (`startedAt`), not when it is assigned.
 * - While it is in progress the page saves answers and sends what it saw (left the page, copied a question, pasted into an
 *   answer: the same three rules as the Skill Assessment). After the deadline nothing more is accepted.
 * - Submit, or the first write request (save, event, submit) after the deadline, hands the answers in and tells every PM of the workspace.
 *   A report with written questions is written by a Claude agent through the MCP task queue (PROGRESS_REPORT); one with multiple
 *   choice only is built at once. Reading (GET) never changes anything: it only shows that the time is over, and the
 *   PM can close an overdue assessment with a POST. If the AI task fails or is cancelled, the answers stay saved and the PM retries it.
 * - Identity only from the token: the user reads only their own, the workspace is always the caller's. A PM works with the
 *   users of their workspace and the assessments of those users.
 */
@Injectable()
export class FinalAssessmentService {
  /**
   * Proctoring events one user may send in a minute. The page sends at most a few per second in the worst normal use
   * (a tab switch sends two, a copy or a paste one), so this is three times that; it only stops a flood of requests.
   * Per API instance, in memory. The page ignores a refused event, so a trainee never sees an error from it.
   */
  private readonly eventRequests = new RateLimitStore();
  private readonly logger = new Logger(FinalAssessmentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly aiTasks: AiTaskService,
    private readonly rewards: RewardService,
  ) {}

  // ---------------------------------------------------------------------------------------------- the PM

  /**
   * Gives a reviewed draft to its user. The user, the period, the dates and the setup (except the time) come from the draft of the PM's
   * workspace, never from the request. The PM can only remove questions. The draft is marked USED together with the assignment.
   */
  async assignFromDraft(pm: { pmId: string; workspaceId: string }, request: AssignFromDraftRequest): Promise<PmFinalAssessmentItem> {
    const draft = await this.prisma.aiQuestionDraft.findFirst({ where: { id: request.draftId, workspaceId: pm.workspaceId } });
    if (!draft) throw new NotFoundException('Draft not found.');
    if (draft.status !== 'READY' || draft.questions === null) throw new ConflictException('This question draft is not ready or was already used.');
    if ((request.userId !== undefined && request.userId !== draft.userId) || (request.period !== undefined && request.period !== draft.period)) {
      throw new ConflictException('The user or the period does not match the draft.');
    }
    const kept = keepFromDraft(draft.questions as unknown as AiAssessmentQuestion[], request.questions);
    if (!kept) throw new BadRequestException('The questions must be questions of the draft, in its order, with at least one kept.');
    return this.assign(
      pm,
      {
        userId: draft.userId,
        period: draft.period as AiAssessmentPeriod,
        periodStart: iso(draft.periodStart),
        periodEnd: iso(draft.periodEnd),
        assessmentDate: iso(draft.assessmentDate),
        setup: { ...(draft.setup as unknown as AiAssessmentSetup), durationMin: request.durationMin },
        questions: kept,
      },
      draft.id,
    );
  }

  async assign(pm: { pmId: string; workspaceId: string }, input: AssignFinalAssessmentRequest, draftId?: string): Promise<PmFinalAssessmentItem> {
    const user = await this.prisma.user.findFirst({
      where: { workspaceId: pm.workspaceId, userId: input.userId },
      select: { userId: true, name: true, archivedAt: true },
    });
    if (!user || user.archivedAt !== null) throw new NotFoundException('User not found.');
    const open = await this.prisma.finalAssessment.findFirst({
      // A course final assessment is the course's, not the PM's: it never blocks a weekly or monthly Progress Check.
      where: { workspaceId: pm.workspaceId, userId: user.userId, courseId: null, status: { in: ['ASSIGNED', 'IN_PROGRESS'] } },
      select: { id: true },
    });
    if (open) throw new ConflictException('This user already has a Progress Check that is not finished.');

    const row = await this.prisma.$transaction(async (tx) => {
      // A draft is used once: only a READY draft of this workspace and this user, marked USED together with the assignment.
      if (draftId !== undefined) {
        const used = await tx.aiQuestionDraft.updateMany({
          where: { id: draftId, workspaceId: pm.workspaceId, userId: user.userId, status: 'READY' },
          data: { status: 'USED' },
        });
        if (used.count === 0) throw new ConflictException('This question draft is not ready or was already used.');
      }
      const created = await tx.finalAssessment.create({
        data: {
          workspaceId: pm.workspaceId,
          userId: user.userId,
          createdById: pm.pmId,
          period: input.period,
          periodStart: new Date(`${input.periodStart}T00:00:00.000Z`),
          periodEnd: new Date(`${input.periodEnd}T00:00:00.000Z`),
          assessmentDate: new Date(`${input.assessmentDate}T00:00:00.000Z`),
          durationMin: input.setup.durationMin,
          setup: input.setup as unknown as Prisma.InputJsonValue,
          questions: input.questions as unknown as Prisma.InputJsonValue,
        },
        include: WITH_NAMES,
      });
      await this.notifications.notifyUser(tx, {
        workspaceId: pm.workspaceId,
        userId: user.userId,
        category: 'Progress Check assigned',
        title: 'Progress Check',
        message: `Your PM gave you a ${input.period.toLowerCase()} assessment: ${input.questions.length} questions, ${input.setup.durationMin} minutes. The time starts when you press Start.`,
        link: '/trainee/final-assessment',
      });
      return created;
    });
    return this.pmItem(row, emptySummary(), null, 'NONE');
  }

  /** The assessments of the PM's workspace, newest first. `courseId` keeps only the final assessments of that course. */
  async list(pm: { pmId: string; workspaceId: string }, courseId?: string): Promise<PmFinalAssessmentItem[]> {
    const rows = await this.prisma.finalAssessment.findMany({
      where: { workspaceId: pm.workspaceId, ...(courseId ? { courseId } : {}) },
      include: WITH_NAMES,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const summaries = await this.summaries(rows.map((r) => r.id));
    const states = await this.reportStates(pm.workspaceId, rows);
    return rows.map((r) => this.pmItem(r, summaries.get(r.id) ?? emptySummary(), reportOf(r), states.get(r.id) ?? 'NONE'));
  }

  async detail(pm: { pmId: string; workspaceId: string }, id: string): Promise<PmFinalAssessmentDetail> {
    const row = await this.pmRow(pm, id);
    const events = await this.prisma.finalAssessmentEvent.findMany({
      where: { assessmentId: row.id },
      orderBy: { occurredAt: 'asc' },
      select: { rule: true, questionId: true, occurredAt: true },
    });
    const report = reportOf(row);
    return {
      ...this.pmItem(row, summarise(events.map((e) => e.rule)), report, (await this.reportStates(pm.workspaceId, [row])).get(row.id) ?? 'NONE'),
      reviewable: row.courseId !== null && report !== null && row.reportConfirmedAt === null,
      confirmedAt: row.reportConfirmedAt?.toISOString() ?? null,
      confirmedByName: row.confirmedBy?.name ?? null,
      assessmentDate: iso(row.assessmentDate),
      submitReason: row.submitReason as FinalAssessmentSubmitReason | null,
      report,
      events: events.map((e) => ({ rule: e.rule, questionId: e.questionId, occurredAt: e.occurredAt.toISOString() })),
    };
  }

  /** "Write the report again": queues the report task (idempotent) when there is no report yet. */
  async regrade(pm: { pmId: string; workspaceId: string }, id: string): Promise<PmFinalAssessmentDetail> {
    const row = await this.pmRow(pm, id);
    if (row.status !== 'SUBMITTED') throw new ConflictException('It is not handed in yet.');
    if (row.report === null) await this.prisma.$transaction((tx) => this.queueOrBuildReport(tx, row.workspaceId, row.id, pm.pmId));
    return this.detail(pm, id);
  }

  /**
   * The PM confirms the grades of a course final: the marks the PM changed are laid over the agent's draft, the server recomputes every
   * per-question result and the overall score, and the row is saved once (only while it is not confirmed). The agent's own draft
   * (`agentReport`) is never changed. The audit record holds counts only. The trainee is told in the same transaction.
   *
   * A verdict of READY_FOR_INDUSTRY (score 70 or more) gives the trainee the course-final XP, added at once after the grades are saved.
   * Any other verdict gives none. A second confirm is refused above, and the XP key is unique per learner and final, so it is paid once.
   * If the award fails it is logged and the confirm still stands.
   */
  async confirm(pm: { pmId: string; workspaceId: string }, id: string, body: unknown): Promise<PmFinalAssessmentDetail> {
    const row = await this.pmRow(pm, id);
    const draft = reportOf(row);
    if (row.courseId === null) throw new ConflictException('Only the final assessment of a course is confirmed by a PM.');
    if (row.reportConfirmedAt !== null) throw new ConflictException('The grades were already confirmed.');
    if (row.status !== 'SUBMITTED' || draft === null) throw new ConflictException('There is no report to confirm yet.');
    const { report, changed } = applyReview(draft, validateReview(body as ConfirmFinalGradesRequest, draft));
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.finalAssessment.updateMany({
        where: { id: row.id, workspaceId: pm.workspaceId, courseId: { not: null }, status: 'SUBMITTED', reportConfirmedAt: null, report: { not: Prisma.DbNull } },
        data: { report: report as unknown as Prisma.InputJsonValue, reportConfirmedAt: new Date(), reportConfirmedById: pm.pmId },
      });
      if (count === 0) throw new ConflictException('The grades were already confirmed.');
      const task = await tx.aiTask.findFirst({
        where: { workspaceId: pm.workspaceId, kind: 'PROGRESS_REPORT', targetId: row.id },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (task) {
        await tx.aiTaskEvent.create({
          data: {
            workspaceId: pm.workspaceId,
            taskId: task.id,
            pmId: pm.pmId,
            action: 'REVIEWED',
            detail: { changed, questions: report.transcript.length } as Prisma.InputJsonValue,
          },
        });
      }
      await this.notifications.notifyUser(tx, {
        workspaceId: pm.workspaceId,
        userId: row.userId,
        category: 'Progress Check result',
        title: 'Final assessment result',
        message: `Your result for the final assessment of ${row.course?.title ?? 'the course'} is ready.`,
        link: '/trainee/final-assessment',
      });
    });
    if (report.verdict === 'READY_FOR_INDUSTRY') await this.awardCourseFinal(pm.workspaceId, row.userId, row.id);
    return this.detail(pm, id);
  }

  /** The course-final XP. It runs after the confirm has been saved and never fails it. */
  private async awardCourseFinal(workspaceId: string, userId: string, finalAssessmentId: string): Promise<void> {
    try {
      await this.rewards.recordFinalAssessment({ workspaceId, userId, finalAssessmentId, mastered: true, occurredAt: new Date() });
    } catch (error) {
      this.logger.error(`Course final XP was not added for final assessment ${finalAssessmentId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Takes back an assessment the user has not started. */
  async cancel(pm: { pmId: string; workspaceId: string }, id: string): Promise<void> {
    const row = await this.pmRow(pm, id);
    if (row.status !== 'ASSIGNED') throw new ConflictException('Only an assessment that was not started can be taken back.');
    await this.prisma.finalAssessment.deleteMany({ where: { id: row.id, status: 'ASSIGNED' } });
  }

  /** The user never handed in and the time is over: close it, so the answers are graded and the report is written. */
  async close(pm: { pmId: string; workspaceId: string }, id: string): Promise<PmFinalAssessmentDetail> {
    const row = await this.pmRow(pm, id);
    if (row.status !== 'IN_PROGRESS') throw new ConflictException('It is not in progress.');
    const deadline = deadlineOf(row);
    if (deadline === null || Date.now() < deadline) throw new ConflictException('The time is not over yet.');
    await this.handIn(row, 'TIME_UP');
    return this.detail(pm, id);
  }

  // ---------------------------------------------------------------------------------------------- the user

  async listMine(user: { userId: string; workspaceId: string }): Promise<UserFinalAssessmentItem[]> {
    // The final assessment of a course is the trainee's only while the course is assigned to them (nothing is deleted on unassign:
    // assigning it again brings the row back). A Progress Check has no course and is always theirs.
    const assignments = await this.prisma.courseAssignment.findMany({
      where: { workspaceId: user.workspaceId, userId: user.userId },
      select: { courseId: true },
    });
    const rows = await this.prisma.finalAssessment.findMany({
      where: {
        workspaceId: user.workspaceId,
        userId: user.userId,
        OR: [{ courseId: null }, { courseId: { in: assignments.map((a) => a.courseId) } }],
      },
      include: WITH_NAMES,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((r) => userItem(r));
  }

  async getMine(user: { userId: string; workspaceId: string }, id: string): Promise<UserFinalAssessmentView> {
    return this.userView(await this.ownRow(user, id));
  }

  /** The time starts here. Pressing Start twice is the same assessment, with the same clock. */
  async start(user: { userId: string; workspaceId: string }, id: string): Promise<UserFinalAssessmentView> {
    const row = await this.ownRow(user, id);
    if (row.status === 'SUBMITTED') throw new ConflictException('This assessment is already handed in.');
    if (row.status === 'ASSIGNED') {
      await this.prisma.finalAssessment.updateMany({
        where: { id: row.id, userId: user.userId, status: 'ASSIGNED' },
        data: { status: 'IN_PROGRESS', startedAt: new Date() },
      });
    }
    return this.userView(await this.ownRow(user, id));
  }

  async saveAnswers(user: { userId: string; workspaceId: string }, id: string, body: unknown): Promise<UserFinalAssessmentView> {
    const row = await this.openRow(user, id);
    const incoming = validateSavedAnswers(body, questionsOf(row));
    // Two saves can overlap (the page saves every few seconds): read, merge and write under a row lock so none is lost.
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "FinalAssessment" WHERE id = ${row.id} FOR UPDATE`;
      const current = await tx.finalAssessment.findUnique({ where: { id: row.id }, select: { answers: true, status: true } });
      if (!current || current.status !== 'IN_PROGRESS') return;
      const byId = new Map((current.answers as unknown as FinalAssessmentSavedAnswer[]).map((a) => [a.questionId, a]));
      for (const a of incoming) byId.set(a.questionId, a);
      await tx.finalAssessment.update({ where: { id: row.id }, data: { answers: [...byId.values()] as unknown as Prisma.InputJsonValue } });
    });
    return this.userView(await this.ownRow(user, id));
  }

  async recordEvent(user: { userId: string; workspaceId: string }, id: string, body: unknown): Promise<void> {
    if (!this.eventRequests.hit(JSON.stringify([user.workspaceId, user.userId]), EVENTS_PER_USER_PER_MINUTE, EVENT_WINDOW_MS).allowed)
      throw new HttpException('Too many events. Try again in a minute.', HttpStatus.TOO_MANY_REQUESTS);
    const row = await this.openRow(user, id);
    const event: RecordFinalAssessmentEventRequest = validateEvent(body);
    if (event.questionId !== undefined && !questionsOf(row).some((q) => q.id === event.questionId)) return;
    const count = await this.prisma.finalAssessmentEvent.count({ where: { assessmentId: row.id } });
    if (count >= FINAL_ASSESSMENT_MAX_EVENTS) return;
    await this.prisma.finalAssessmentEvent.createMany({
      data: [
        {
          workspaceId: row.workspaceId,
          assessmentId: row.id,
          userId: user.userId,
          eventId: event.eventId,
          rule: event.rule,
          questionId: event.questionId ?? null,
        },
      ],
      skipDuplicates: true,
    });
  }

  async submit(user: { userId: string; workspaceId: string }, id: string): Promise<UserFinalAssessmentView> {
    const row = await this.finalizeIfExpired(await this.ownRow(user, id));
    if (row.status === 'ASSIGNED') throw new ConflictException('Press Start first.');
    if (row.status === 'IN_PROGRESS') await this.handIn(row, 'MANUAL');
    return this.userView(await this.ownRow(user, id));
  }

  // ---------------------------------------------------------------------------------------------- the end of the time (write requests only)

  private async finalizeIfExpired(row: Row): Promise<Row> {
    const deadline = deadlineOf(row);
    if (row.status !== 'IN_PROGRESS' || deadline === null || Date.now() < deadline) return row;
    await this.handIn(row, 'TIME_UP');
    return this.reload(row.id);
  }

  /**
   * Locks the answers (only the first caller wins) and, in the same transaction, queues the report task, or builds the report at once
   * when no question is written. Then tells every PM of the workspace (one row each, not only the PM who assigned it).
   */
  private async handIn(row: Row, reason: FinalAssessmentSubmitReason): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.finalAssessment.updateMany({
        where: { id: row.id, status: 'IN_PROGRESS' },
        data: { status: 'SUBMITTED', submittedAt: new Date(), submitReason: reason },
      });
      if (locked.count === 0) return;
      const ready = (await this.queueOrBuildReport(tx, row.workspaceId, row.id)) === 'READY';
      await this.notifications.notifyAllPms(tx, {
        workspaceId: row.workspaceId,
        category: 'Progress Check submitted',
        title: 'Progress Check handed in',
        message: `${row.user.name} handed in the ${row.course ? `final assessment of ${row.course.title}` : `${row.period.toLowerCase()} assessment`}${reason === 'TIME_UP' ? ' (the time was over)' : ''}. ${ready ? (row.course ? 'The grades are ready for your review.' : 'The report is ready.') : 'The report is being written by the AI agent (AI tasks).'}`,
        link: '/pm/final-assessment',
      });
    });
  }

  /**
   * No written question: the report is built here from the saved answers, as before, with an empty model output.
   * Otherwise a PROGRESS_REPORT task is queued (idempotent) for a Claude agent. Runs in the caller's transaction.
   */
  private async queueOrBuildReport(tx: Prisma.TransactionClient, workspaceId: string, id: string, pmId?: string): Promise<'READY' | 'WRITING'> {
    const loaded = await loadProgressCheck(tx, workspaceId, id);
    if (!loaded) throw new NotFoundException('Assessment not found.');
    if (writtenItems(loaded.input).length === 0) {
      const report = buildReport(loaded.input, {}, loaded.awayOutsideQuestions);
      const json = report as unknown as Prisma.InputJsonValue;
      // A course final is still a draft a PM confirms, even when every question is multiple choice.
      await tx.finalAssessment.update({ where: { id }, data: loaded.courseId === null ? { report: json } : { report: json, agentReport: json } });
      return 'READY';
    }
    await this.aiTasks.enqueue(workspaceId, 'PROGRESS_REPORT', id, tx, pmId);
    return 'WRITING';
  }

  // ---------------------------------------------------------------------------------------------- reading

  private async reload(id: string): Promise<Row> {
    return this.prisma.finalAssessment.findUniqueOrThrow({ where: { id }, include: WITH_NAMES });
  }

  /** An assessment of a user of the PM's workspace; another workspace's is "not found". */
  private async pmRow(pm: { pmId: string; workspaceId: string }, id: string): Promise<Row> {
    const row = await this.prisma.finalAssessment.findFirst({
      where: { id, workspaceId: pm.workspaceId },
      include: WITH_NAMES,
    });
    if (!row) throw new NotFoundException('Assessment not found.');
    return row;
  }

  /** The user's own assessment; another user's is "not found". */
  private async ownRow(user: { userId: string; workspaceId: string }, id: string): Promise<Row> {
    const row = await this.prisma.finalAssessment.findFirst({
      where: { id, userId: user.userId, workspaceId: user.workspaceId },
      include: WITH_NAMES,
    });
    if (!row) throw new NotFoundException('Assessment not found.');
    // A course's final assessment is readable only while the course is assigned: the same 404 as a row that does not exist.
    if (row.courseId !== null) {
      const assigned = await this.prisma.courseAssignment.findFirst({
        where: { workspaceId: user.workspaceId, userId: user.userId, courseId: row.courseId },
        select: { id: true },
      });
      if (!assigned) throw new NotFoundException('Assessment not found.');
    }
    return row;
  }

  /** In progress and before the deadline, or a conflict (and an overdue one is handed in first). */
  private async openRow(user: { userId: string; workspaceId: string }, id: string): Promise<Row> {
    const row = await this.finalizeIfExpired(await this.ownRow(user, id));
    if (row.status !== 'IN_PROGRESS') throw new ConflictException('This assessment is not in progress.');
    return row;
  }

  private async summaries(ids: string[]): Promise<Map<string, FinalAssessmentEventSummary>> {
    const grouped = ids.length
      ? await this.prisma.finalAssessmentEvent.groupBy({ by: ['assessmentId', 'rule'], where: { assessmentId: { in: ids } }, _count: { _all: true } })
      : [];
    const out = new Map<string, FinalAssessmentEventSummary>();
    for (const g of grouped) {
      const s = out.get(g.assessmentId) ?? emptySummary();
      if (g.rule === 'AWAY') s.away += g._count._all;
      else if (g.rule === 'QUESTION_COPY') s.questionCopy += g._count._all;
      else s.answerPaste += g._count._all;
      out.set(g.assessmentId, s);
    }
    return out;
  }

  /** READY when written; else WRITING while a task is open, WAITING_FOR_PM when the latest task FAILED or was cancelled. */
  private async reportStates(workspaceId: string, rows: Row[]): Promise<Map<string, ProgressCheckReportState>> {
    const states = new Map<string, ProgressCheckReportState>();
    const pending = rows.filter((r) => r.report === null && r.status === 'SUBMITTED');
    for (const r of rows) {
      if (pending.includes(r)) continue;
      const unconfirmed = r.courseId !== null && r.reportConfirmedAt === null;
      states.set(r.id, r.report === null ? 'NONE' : unconfirmed ? 'WAITING_FOR_REVIEW' : 'READY');
    }
    if (pending.length === 0) return states;
    const tasks = await this.prisma.aiTask.findMany({
      where: { workspaceId, kind: 'PROGRESS_REPORT', targetId: { in: pending.map((r) => r.id) } },
      orderBy: { createdAt: 'desc' },
      select: { targetId: true, status: true },
    });
    for (const r of pending) {
      const mine = tasks.filter((t) => t.targetId === r.id);
      if (mine.some((t) => t.status === 'QUEUED' || t.status === 'CLAIMED')) states.set(r.id, 'WRITING');
      else if (mine[0]?.status === 'FAILED' || mine[0]?.status === 'CANCELLED') states.set(r.id, 'WAITING_FOR_PM');
      else states.set(r.id, 'NONE');
    }
    return states;
  }

  private pmItem(row: Row, eventSummary: FinalAssessmentEventSummary, report: AiAssessmentReport | null, reportState: ProgressCheckReportState): PmFinalAssessmentItem {
    return {
      id: row.id,
      userId: row.userId,
      userName: row.user.name,
      period: row.period as FinalAssessmentPeriod,
      courseId: row.courseId,
      courseTitle: row.course?.title ?? null,
      periodStart: iso(row.periodStart),
      periodEnd: iso(row.periodEnd),
      status: row.status as FinalAssessmentStatus,
      durationMin: row.durationMin,
      questionCount: questionsOf(row).length,
      assignedAt: row.createdAt.toISOString(),
      startedAt: row.startedAt?.toISOString() ?? null,
      submittedAt: row.submittedAt?.toISOString() ?? null,
      score: row.courseId !== null && row.reportConfirmedAt === null ? null : (report?.score ?? null),
      verdict: row.courseId === null ? (report?.verdict ?? null) : null,
      aiUseLikelihood: report?.aiUse.likelihood ?? null,
      reportState,
      eventSummary,
      timeOver: row.status === 'IN_PROGRESS' && (deadlineOf(row) ?? Infinity) <= Date.now(),
    };
  }

  /** What the user may see: never the right option or the expected points, and the questions only while it is in progress. */
  private userView(row: Row): UserFinalAssessmentView {
    const deadline = deadlineOf(row);
    const remainingMs = row.status === 'IN_PROGRESS' && deadline !== null ? Math.max(0, deadline - Date.now()) : null;
    // After the deadline nothing is sent (the page hands it in); only a POST changes the state.
    const inProgress = remainingMs !== null && remainingMs > 0;
    return {
      ...userItem(row),
      result: userResult(row),
      remainingMs,
      questions: inProgress ? questionsOf(row).map((q) => ({ id: q.id, type: q.type, topic: q.topic, text: q.text, options: q.options })) : [],
      answers: inProgress ? answersOf(row) : [],
    };
  }
}

const emptySummary = (): FinalAssessmentEventSummary => ({ away: 0, questionCopy: 0, answerPaste: 0 });

function summarise(rules: string[]): FinalAssessmentEventSummary {
  const s = emptySummary();
  for (const r of rules) {
    if (r === 'AWAY') s.away += 1;
    else if (r === 'QUESTION_COPY') s.questionCopy += 1;
    else s.answerPaste += 1;
  }
  return s;
}

/** The confirmed result of a course final. Before a PM confirms it there is nothing: no score, marks, comments or agent draft. */
function userResult(row: Row): UserFinalAssessmentResult | null {
  const report = reportOf(row);
  if (row.courseId === null || row.reportConfirmedAt === null || report === null) return null;
  return {
    score: report.score,
    items: report.transcript.map((t) => ({ questionId: t.questionId, type: t.type, topic: t.topic, question: t.question, score: t.score, comment: t.comment })),
  };
}

function userItem(row: Row): UserFinalAssessmentItem {
  return {
    score: userScoreOf(row),
    id: row.id,
    period: row.period as FinalAssessmentPeriod,
    courseId: row.courseId,
    courseTitle: row.course?.title ?? null,
    periodStart: iso(row.periodStart),
    periodEnd: iso(row.periodEnd),
    status: row.status as FinalAssessmentStatus,
    durationMin: row.durationMin,
    questionCount: questionsOf(row).length,
    assignedAt: row.createdAt.toISOString(),
  };
}
