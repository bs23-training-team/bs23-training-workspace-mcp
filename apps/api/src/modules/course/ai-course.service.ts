import { HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { lookup } from 'node:dns/promises';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AGENT_WAIT_MS, isAgentSilent, AiTaskService } from '../ai-tasks/ai-task.service.js';
import type { AiTaskRecord } from '../ai-tasks/ai-task.types.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { CourseAssessmentService } from './course-assessment.service.js';
import { CourseService } from './course.service.js';
import { YoutubeService } from './youtube.service.js';
import { httpsReferences, type CodeExample, type LessonReference } from './course-lesson.js';
import { titleKey } from './course-title.js';
import { isSafeUrl } from './url-address.js';

/** How many generations one PM may start in an hour. Per API instance, in memory. */
const GENERATIONS_PER_PM_PER_HOUR = 3;
/** How long the rate limit window lasts. */
const GENERATION_WINDOW_MS = 60 * 60 * 1000;
/** How many redirects a reference link may follow. */
const MAX_REDIRECTS = 3;
/** How long a reference link may take to answer. */
const REACHABLE_TIMEOUT_MS = 5000;

/** The generations one PM started in the current window: PM id -> timestamps. */
const generationTimestamps = new Map<string, number[]>();

export type DraftState = {
  draftId: string;
  status: 'OUTLINING' | 'WRITING' | 'ASSEMBLING' | 'WRITING_ASSESSMENT' | 'DONE';
  lessonsReady: number;
  lessonsTotal: number;
  /** Set when the draft is DONE. */
  courseId: string | null;
  /** True when an AI task of the draft failed or was cancelled: a PM has to retry it on the AI tasks page. */
  waitingForPm: boolean;
  /** True when the COURSE_ASSESSMENT task failed or was cancelled: the PM retries it on the AI tasks page. */
  assessmentFailed: boolean;
  /** True when a task of the draft has shown no sign of an agent for more than 10 minutes (queued and unclaimed, or claimed and silent): the Claude agent is probably not running. */
  waitingLong: boolean;
};

/** One open draft in the PM's list: GET /courses/drafts. */
export type DraftListItem = {
  draftId: string;
  title: string;
  status: Exclude<DraftState['status'], 'DONE'>;
  createdAt: string;
  lessonsReady: number;
  lessonsTotal: number;
  /** Same meaning as in DraftState, so the first answer of the list is already right. */
  waitingLong: boolean;
};

/** The list shows at most this many open drafts. */
export const DRAFT_LIST_MAX = 20;

/**
 * AI course generation (F8). The writing is done by a Claude agent through the MCP task queue (COURSE_OUTLINE, then one COURSE_LESSON per
 * lesson). This service starts a draft, reports its state, and builds the course once every lesson is written: the YouTube lookups and
 * the lesson storage stay on the server.
 */
@Injectable()
export class AiCourseService {
  private readonly logger = new Logger(AiCourseService.name);
  private readonly dev: boolean;

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly aiTasks: AiTaskService,
    private readonly courseService: CourseService,
    private readonly youtube: YoutubeService,
    private readonly notifications: NotificationsService,
    private readonly assessments: CourseAssessmentService,
  ) {
    this.dev = config.get('AI_DEV_SMALL') === 'true';
  }

  /**
   * Starts a course. An existing course with the title is returned at once; a draft of the same title that is still open is returned
   * as it is. Otherwise a draft and its COURSE_OUTLINE task are created in one transaction.
   */
  async start(workspaceId: string, courseTitle: string, pmId: string) {
    const title = courseTitle.trim();

    const existing = await this.courseService.findByTitle(workspaceId, title);
    if (existing) return this.courseService.findOne(workspaceId, existing.id);

    const open = await this.findOpenDraft(workspaceId, title);
    if (open) return { draftId: open.id, status: open.status };

    this.assertWithinRateLimit(pmId);

    try {
      const draft = await this.prisma.$transaction(async (tx) => {
        const created = await tx.aiCourseDraft.create({
          data: {
            workspaceId,
            requestedByPmId: pmId,
            title,
            moduleCount: this.dev ? 2 : 5,
            lessonsPerModule: this.dev ? 2 : 4,
          },
        });
        await this.aiTasks.enqueue(workspaceId, 'COURSE_OUTLINE', created.id, tx, pmId);
        return created;
      });
      return { draftId: draft.id, status: draft.status };
    } catch (error) {
      // Two requests with the same title raced: the unique index let one through.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await this.findOpenDraft(workspaceId, title);
        if (raced) return { draftId: raced.id, status: raced.status };
      }
      throw error;
    }
  }

  private findOpenDraft(workspaceId: string, title: string) {
    return this.prisma.aiCourseDraft.findFirst({
      where: { workspaceId, title: { equals: title, mode: 'insensitive' }, status: { not: 'DONE' } },
    });
  }

  /** The state of a draft of the PM's workspace. A draft that is ASSEMBLING with no course yet is built first, so a crash heals. */
  async getDraft(workspaceId: string, draftId: string): Promise<DraftState> {
    let draft = await this.prisma.aiCourseDraft.findFirst({ where: { id: draftId, workspaceId } });
    if (!draft) throw new NotFoundException('Draft not found.');

    if (draft.status === 'ASSEMBLING') {
      await this.assemble(workspaceId, draft.id);
      draft = await this.prisma.aiCourseDraft.findFirstOrThrow({ where: { id: draftId, workspaceId } });
    }

    const lessons = await this.prisma.aiCourseLessonDraft.findMany({
      where: { draftId, workspaceId },
      select: { id: true, status: true },
    });
    const targets = [draft.id, ...lessons.map((l) => l.id)];
    const stuck = await this.prisma.aiTask.count({
      where: {
        workspaceId,
        kind: { in: ['COURSE_OUTLINE', 'COURSE_LESSON'] },
        targetId: { in: targets },
        status: { in: ['FAILED', 'CANCELLED'] },
      },
    });
    const assessmentTasks =
      draft.status === 'WRITING_ASSESSMENT'
        ? await this.prisma.aiTask.findMany({
            where: { workspaceId, kind: 'COURSE_ASSESSMENT', targetId: draft.courseId },
            select: { status: true },
          })
        : [];
    const assessmentFailed =
      assessmentTasks.some((t) => t.status === 'FAILED' || t.status === 'CANCELLED') &&
      !assessmentTasks.some((t) => t.status === 'QUEUED' || t.status === 'CLAIMED');

    const waitingLong = draft.status !== 'DONE' && (await this.draftIdsWithSilentAgent(workspaceId, [draft])).has(draft.id);

    return {
      draftId: draft.id,
      status: draft.status,
      lessonsReady: lessons.filter((l) => l.status === 'READY').length,
      lessonsTotal: draft.moduleCount * draft.lessonsPerModule,
      courseId: draft.status === 'DONE' ? draft.courseId : null,
      waitingForPm: draft.status !== 'DONE' && (stuck > 0 || assessmentFailed),
      assessmentFailed,
      waitingLong,
    };
  }

  /**
   * Which of these drafts have a task (outline, lesson or final assessment) with no sign of an agent for AGENT_WAIT_MS (see `isAgentSilent`).
   * One lesson query and one task query for all the drafts.
   */
  private async draftIdsWithSilentAgent(workspaceId: string, drafts: { id: string; courseId: string | null }[]): Promise<Set<string>> {
    if (drafts.length === 0) return new Set();
    const lessons = await this.prisma.aiCourseLessonDraft.findMany({
      where: { workspaceId, draftId: { in: drafts.map((d) => d.id) } },
      select: { id: true, draftId: true },
    });
    const draftOfTarget = new Map<string, string>();
    for (const draft of drafts) {
      draftOfTarget.set(draft.id, draft.id);
      if (draft.courseId) draftOfTarget.set(draft.courseId, draft.id);
    }
    for (const lesson of lessons) draftOfTarget.set(lesson.id, lesson.draftId);
    const tasks = await this.prisma.aiTask.findMany({
      where: {
        workspaceId,
        kind: { in: ['COURSE_OUTLINE', 'COURSE_LESSON', 'COURSE_ASSESSMENT'] },
        targetId: { in: [...draftOfTarget.keys()] },
        status: { in: ['QUEUED', 'CLAIMED'] },
        updatedAt: { lt: new Date(Date.now() - AGENT_WAIT_MS) },
      },
      select: { targetId: true, status: true, updatedAt: true },
    });
    const silent = new Set<string>();
    for (const task of tasks) {
      const draftId = draftOfTarget.get(task.targetId);
      if (draftId && isAgentSilent(task)) silent.add(draftId);
    }
    return silent;
  }

  /**
   * The open drafts (status not DONE) of the PM's workspace, newest first, at most 20. Reads only: unlike `getDraft` it never
   * builds an ASSEMBLING draft and never calls YouTube, so the page can ask for it as often as it likes.
   */
  async listOpenDrafts(workspaceId: string): Promise<DraftListItem[]> {
    const drafts = await this.prisma.aiCourseDraft.findMany({
      where: { workspaceId, status: { not: 'DONE' } },
      orderBy: { createdAt: 'desc' },
      take: DRAFT_LIST_MAX,
      select: { id: true, title: true, status: true, createdAt: true, moduleCount: true, lessonsPerModule: true, courseId: true },
    });
    if (drafts.length === 0) return [];
    const ready = await this.prisma.aiCourseLessonDraft.groupBy({
      by: ['draftId'],
      where: { workspaceId, draftId: { in: drafts.map((d) => d.id) }, status: 'READY' },
      _count: { _all: true },
    });
    const readyByDraft = new Map(ready.map((row) => [row.draftId, row._count._all]));
    const silent = await this.draftIdsWithSilentAgent(workspaceId, drafts);
    return drafts.map((draft) => ({
      draftId: draft.id,
      title: draft.title,
      status: draft.status as DraftListItem['status'],
      createdAt: draft.createdAt.toISOString(),
      lessonsReady: readyByDraft.get(draft.id) ?? 0,
      lessonsTotal: draft.moduleCount * draft.lessonsPerModule,
      waitingLong: silent.has(draft.id),
    }));
  }

  /**
   * The open drafts (status not DONE) whose title has one of these keys (see `titleKey`), by key, with the lessons written out of the
   * total. Reads only, never builds a draft. The newest draft wins a key.
   */
  async openDraftsByKeys(workspaceId: string, keys: string[]) {
    const wanted = new Set(keys);
    const drafts = await this.prisma.aiCourseDraft.findMany({
      where: { workspaceId, status: { not: 'DONE' } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, title: true, status: true, moduleCount: true, lessonsPerModule: true },
    });
    const found = new Map<string, { draftId: string; status: DraftListItem['status']; lessonsReady: number; lessonsTotal: number }>();
    const chosen = drafts.filter((draft) => {
      const key = titleKey(draft.title);
      if (!wanted.has(key) || found.has(key)) return false;
      found.set(key, { draftId: draft.id, status: draft.status as DraftListItem['status'], lessonsReady: 0, lessonsTotal: draft.moduleCount * draft.lessonsPerModule });
      return true;
    });
    if (chosen.length === 0) return found;
    const ready = await this.prisma.aiCourseLessonDraft.groupBy({
      by: ['draftId'],
      where: { workspaceId, draftId: { in: chosen.map((draft) => draft.id) }, status: 'READY' },
      _count: { _all: true },
    });
    const readyByDraft = new Map(ready.map((row) => [row.draftId, row._count._all]));
    for (const entry of found.values()) entry.lessonsReady = readyByDraft.get(entry.draftId) ?? 0;
    return found;
  }

  /** Runs after the last lesson is saved (never throws: the agent's save already succeeded). */
  async afterLessonSaved(task: AiTaskRecord): Promise<void> {
    const lesson = await this.prisma.aiCourseLessonDraft.findFirst({
      where: { id: task.targetId, workspaceId: task.workspaceId },
      select: { draftId: true },
    });
    if (lesson) await this.assemble(task.workspaceId, lesson.draftId);
  }

  /**
   * Builds the course of an ASSEMBLING draft: the YouTube lookups, the course with its saved lessons, then the draft is DONE and the PM
   * is told. Safe to call twice: the course is looked up by its id, the DONE update is conditional and the notice goes out once.
   * Errors are logged and leave the draft ASSEMBLING, so the next GET of the draft tries again.
   */
  async assemble(workspaceId: string, draftId: string): Promise<void> {
    try {
      const draft = await this.prisma.aiCourseDraft.findFirst({
        where: { id: draftId, workspaceId, status: 'ASSEMBLING' },
        include: { lessons: { orderBy: [{ moduleIndex: 'asc' }, { lessonIndex: 'asc' }] } },
      });
      if (!draft) return;

      const built = await this.prisma.course.findFirst({ where: { id: draft.courseId, workspaceId }, select: { id: true } });
      if (!built) {
        const outline = draft.outline as unknown as { description: string; targetSkills: string[]; modules: { title: string; description: string }[] };
        const modules = [];
        for (const [m, mod] of outline.modules.entries()) {
          const videos = await this.moduleVideos(mod.title, draft.title);
          modules.push({
            title: mod.title,
            description: mod.description,
            order: m + 1,
            videos,
            lessons: draft.lessons
              .filter((l) => l.moduleIndex === m)
              .map((l) => ({
                id: l.id,
                title: l.title,
                order: l.lessonIndex + 1,
                filePath: l.filePath ?? undefined,
                codeExamples: (l.codeExamples ?? []) as unknown as CodeExample[],
                references: (l.references ?? []) as unknown as LessonReference[],
              })),
          });
        }
        const base = draft.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '');
        try {
          await this.courseService.createCourse(workspaceId, {
            courseId: draft.courseId,
            title: draft.title,
            slug: `${base}-${Date.now().toString().slice(-4)}`,
            description: outline.description,
            targetSkills: outline.targetSkills,
            modules,
          });
        } catch (error) {
          // A second assembler may have built it first: that is fine, anything else is not.
          const now = await this.prisma.course.findFirst({ where: { id: draft.courseId, workspaceId }, select: { id: true } });
          if (!now) throw error;
        }
      }

      // The course is built, but it is complete only with its final assessment: the draft waits for the agent to write it, and the PM
      // is told "ready to review" when the set is saved (finishDraft). A course that already has its set is ready at once.
      await this.prisma.$transaction(async (tx) => {
        const built = await tx.course.findFirst({ where: { id: draft.courseId, workspaceId }, select: { finalAssessmentDurationMin: true } });
        const hasSet = built?.finalAssessmentDurationMin != null;
        const { count } = await tx.aiCourseDraft.updateMany({
          where: { id: draft.id, workspaceId, status: 'ASSEMBLING' },
          data: { status: hasSet ? 'DONE' : 'WRITING_ASSESSMENT' },
        });
        if (count === 0) return;
        if (hasSet) await this.notifyReady(tx, draft);
        else await this.assessments.requestQuestions(tx, workspaceId, draft.courseId);
      });
    } catch (error) {
      this.logger.error(`Assembling the course draft failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async notifyReady(tx: Prisma.TransactionClient, draft: { workspaceId: string; requestedByPmId: string; title: string; courseId: string }) {
    await this.notifications.notifyPm(tx, {
      workspaceId: draft.workspaceId,
      pmId: draft.requestedByPmId,
      category: 'Course request',
      title: 'Course ready',
      message: `The course ${draft.title} is ready to review.`,
      link: `/pm/courses/${draft.courseId}`,
    });
  }

  /**
   * Runs in the transaction that saves the course's final assessment: the draft that waited for it becomes DONE and the PM is told
   * "ready to review". Conditional on WRITING_ASSESSMENT, so a second call, or a course that has no draft, does nothing.
   */
  async finishDraft(tx: Prisma.TransactionClient, workspaceId: string, courseId: string): Promise<void> {
    const draft = await tx.aiCourseDraft.findFirst({ where: { workspaceId, courseId, status: 'WRITING_ASSESSMENT' } });
    if (!draft) return;
    const { count } = await tx.aiCourseDraft.updateMany({ where: { id: draft.id, workspaceId, status: 'WRITING_ASSESSMENT' }, data: { status: 'DONE' } });
    if (count > 0) await this.notifyReady(tx, draft);
  }

  /** The best videos of a module, as before: the module search first, then the course search to fill up to four. */
  private async moduleVideos(moduleTitle: string, courseTitle: string): Promise<string[]> {
    let picks = await this.youtube.findBestVideos(`${moduleTitle} ${courseTitle} tutorial`, 4);
    if (picks.length < 4) {
      const more = await this.youtube.findBestVideos(`${courseTitle} tutorial`, 4);
      const have = new Set(picks.map((p) => p.videoId));
      picks = [...picks, ...more.filter((m) => !have.has(m.videoId))].slice(0, 4);
    }
    return picks.map((v) => v.videoUrl);
  }

  /** Keeps the https references that answer. The checks run in parallel; the ones that fail are dropped, not rejected. */
  async keepReachable(references: LessonReference[]): Promise<LessonReference[]> {
    const candidates = httpsReferences(references);
    const checked = await Promise.all(candidates.map(async (ref) => ((await this.isReachable(ref.url)) ? ref : null)));
    return checked.filter((ref): ref is LessonReference => ref !== null);
  }

  /**
   * Checks that a reference link really exists.
   *
   * The link comes from the agent, so it is untrusted: only https, no credentials, and a host that does not resolve to a private
   * address. Every redirect target is checked again.
   */
  async isReachable(url: string): Promise<boolean> {
    let current = url;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const safe = await isSafeUrl(current, resolveAddresses);
      if (!safe) return false;

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), REACHABLE_TIMEOUT_MS);
      try {
        const res = await fetch(current, { method: 'HEAD', signal: ctrl.signal, redirect: 'manual' });

        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location');
          if (!location) return false;
          current = new URL(location, current).toString();
          continue;
        }

        // 403 and 429 mean the site blocks the request, but the page exists.
        return res.ok || res.status === 403 || res.status === 405 || res.status === 429;
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
      }
    }

    return false;
  }

  /** Refuses a PM that started too many generations in the current window. */
  private assertWithinRateLimit(pmId: string): void {
    const now = Date.now();
    const windowStart = now - GENERATION_WINDOW_MS;
    const stamps = (generationTimestamps.get(pmId) ?? []).filter((at) => at > windowStart);

    if (stamps.length >= GENERATIONS_PER_PM_PER_HOUR) {
      throw new HttpException('Too many courses generated in the last hour. Try again later.', 429);
    }

    stamps.push(now);
    generationTimestamps.set(pmId, stamps);
  }
}

/** Every address a hostname resolves to. */
async function resolveAddresses(hostname: string): Promise<string[]> {
  const result = await lookup(hostname, { all: true });
  return result.map((entry) => entry.address);
}
