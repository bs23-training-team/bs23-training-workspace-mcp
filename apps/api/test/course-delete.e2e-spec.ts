/**
 * A PM deletes a course, against REAL PostgreSQL: DELETE /courses/:id and GET /courses/:id/delete-impact.
 * Checks the rows of every table before and after, that XP and badges are kept (attemptId null), that the suggestions
 * of the course are reset, and the refusals (trainee 403, other workspace 404, draft still being built 409).
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { CourseModule } from '../src/modules/course/course.module.js';
import { SupabaseStorageService } from '../src/modules/course/supabase-storage.service.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { configureApp } from '../src/config/configure-app.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('The course delete e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

describe.skipIf(!url)('course delete against PostgreSQL', () => {
  const run = randomUUID();
  const pmId = `PM-${run}`;
  const otherPmId = `PM-OTHER-${run}`;
  const userId = `BS-${run}`;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let prisma: PrismaService;
  let app: INestApplication;
  let pm: string;
  let otherPm: string;
  let trainee: string;
  const deletedFiles: string[][] = [];
  let storageFails = false;
  let versionNo = 0;

  beforeAll(async () => {
    const secret = randomBytes(48).toString('hex');
    const config = new ConfigService({
      DATABASE_URL: url,
      JWT_ACCESS_SECRET: secret,
      JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
      WEB_APP_URL: 'http://localhost:3000',
      MAIL_PROVIDER: 'console',
    });
    prisma = new PrismaService(config);
    workspaceId = (await prisma.workspace.create({ data: { name: 'Delete e2e', slug: `del-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'Delete e2e other', slug: `del-other-${run}` } })).id;
    await prisma.pm.create({ data: { pmId, workspaceId, name: pmId, email: `${pmId}@example.test` } });
    await prisma.pm.create({ data: { pmId: otherPmId, workspaceId: otherWorkspaceId, name: otherPmId, email: `${otherPmId}@example.test` } });
    await prisma.user.create({
      data: {
        userId, workspaceId, pmId, name: userId, email: `${userId}@example.test`, resource: 'TRAINEE', position: 'BACKEND',
        attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
      },
    });
    const jwt = new JwtService();
    const token = async (owner: { userId: string } | { pmId: string }, ws: string) => {
      const session = await prisma.session.create({
        data: { ...owner, workspaceId: ws, tokenHash: randomUUID(), device: 'delete e2e', expiresAt: new Date(Date.now() + 600_000) },
      });
      return jwt.sign({ sub: 'userId' in owner ? owner.userId : owner.pmId, sid: session.id }, { secret });
    };
    [pm, otherPm, trainee] = await Promise.all([token({ pmId }, workspaceId), token({ pmId: otherPmId }, otherWorkspaceId), token({ userId }, workspaceId)]);

    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ ignoreEnvFile: true, isGlobal: true }), PrismaModule, CourseModule],
    }).overrideProvider(ConfigService).useValue(config)
      .overrideProvider(PrismaService).useValue(prisma)
      .overrideProvider(SupabaseStorageService).useValue({
        deleteLessonFiles: async (paths: string[]) => {
          deletedFiles.push(paths);
          return storageFails ? paths : [];
        },
      }).compile();
    app = module.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  }, 30_000);

  afterAll(async () => {
    try {
      for (const id of [workspaceId, otherWorkspaceId]) {
        if (!id) continue;
        await prisma.xpEvent.deleteMany({ where: { workspaceId: id } });
        await prisma.badgeAward.deleteMany({ where: { workspaceId: id } });
        await prisma.badge.deleteMany({ where: { workspaceId: id } });
        await prisma.recommendation.deleteMany({ where: { workspaceId: id } });
        await prisma.expertiseVersion.deleteMany({ where: { workspaceId: id } });
        await prisma.aiTaskEvent.deleteMany({ where: { workspaceId: id } });
        await prisma.aiTask.deleteMany({ where: { workspaceId: id } });
        await prisma.notification.deleteMany({ where: { workspaceId: id } });
        await prisma.aiCourseLessonDraft.deleteMany({ where: { workspaceId: id } });
        await prisma.aiCourseDraft.deleteMany({ where: { workspaceId: id } });
        await prisma.response.deleteMany({ where: { workspaceId: id } });
        await prisma.attempt.deleteMany({ where: { workspaceId: id } });
        await prisma.questionOption.deleteMany({ where: { workspaceId: id } });
        await prisma.question.deleteMany({ where: { workspaceId: id } });
        await prisma.questionSet.deleteMany({ where: { workspaceId: id } });
        await prisma.lessonProgress.deleteMany({ where: { workspaceId: id } });
        await prisma.courseAssignment.deleteMany({ where: { workspaceId: id } });
        await prisma.lessonContent.deleteMany({ where: { workspaceId: id } });
        await prisma.courseModule.deleteMany({ where: { workspaceId: id } });
        await prisma.finalAssessment.deleteMany({ where: { workspaceId: id } });
        await prisma.course.deleteMany({ where: { workspaceId: id } });
        await prisma.session.deleteMany({ where: { workspaceId: id } });
        await prisma.user.deleteMany({ where: { workspaceId: id } });
        await prisma.pm.deleteMany({ where: { workspaceId: id } });
        await prisma.workspace.delete({ where: { id } });
      }
    } finally {
      await app?.close();
      await prisma?.$disconnect();
    }
  });

  const call = (method: 'get' | 'delete', path: string, token: string) =>
    request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);

  /** A course with a row in every table the delete has to empty. */
  async function build(ws: string, owner: string, learner: string | null, title: string, draftStatus: 'DONE' | 'ASSEMBLING' | null = 'DONE') {
    const course = await prisma.course.create({ data: { workspaceId: ws, title, slug: `${title}-${randomUUID()}`.toLowerCase(), description: 'd', isApproved: true } });
    const module = await prisma.courseModule.create({ data: { workspaceId: ws, courseId: course.id, title: 'M1', order: 1 } });
    const lessons = await Promise.all(
      [1, 2].map((order) =>
        prisma.lessonContent.create({
          data: { workspaceId: ws, moduleId: module.id, title: `L${order}`, order, filePath: `${ws}/${course.id}/${randomUUID()}.md`, references: [] },
        }),
      ),
    );
    const ids: Record<string, string[]> = { lessons: lessons.map((l) => l.id) };
    if (learner) {
      await prisma.courseAssignment.create({ data: { workspaceId: ws, courseId: course.id, userId: learner, assignedById: owner } });
      await prisma.lessonProgress.create({ data: { workspaceId: ws, userId: learner, lessonId: lessons[0]!.id, completedAt: new Date() } });
      ids.notification = [
        (await prisma.notification.create({ data: { workspaceId: ws, userId: learner, category: 'COURSE', title: 'New course', message: 'm', link: `/trainee/roadmap/${course.id}` } })).id,
        (await prisma.notification.create({ data: { workspaceId: ws, pmId: owner, category: 'COURSE', title: 'Ready', message: 'm', link: `/pm/courses/${course.id}` } })).id,
      ];
      // Another notice, which names another course, stays.
      await prisma.notification.create({ data: { workspaceId: ws, userId: learner, category: 'COURSE', title: 'Other', message: 'm', link: `/trainee/roadmap/${course.id}-other` } });

      const set = await prisma.questionSet.create({
        data: { workspaceId: ws, courseId: course.id, moduleId: module.id, type: 'SUBTOPIC', title: 'Quiz', durationMin: 10, attemptLimit: 3, contentVersion: 'v1' },
      });
      const question = await prisma.question.create({ data: { workspaceId: ws, questionSetId: set.id, type: 'MCQ', text: 'Q?', order: 1 } });
      await prisma.questionOption.create({ data: { workspaceId: ws, questionId: question.id, order: 1, text: 'A', isCorrect: true } });
      const attempt = await prisma.attempt.create({
        data: {
          workspaceId: ws, userId: learner, questionSetId: set.id, attemptNo: 1, objectiveScore: 1, objectiveTotal: 1, status: 'FINAL', submitReason: 'SUBMITTED',
          startedAt: new Date(), submittedAt: new Date(),
        },
      });
      await prisma.response.create({ data: { workspaceId: ws, attemptId: attempt.id, questionId: question.id } });
      const xp = await prisma.xpEvent.create({
        data: { workspaceId: ws, userId: learner, source: 'VERIFIED_MODULE', amount: 10, key: `k-${randomUUID()}`, evidence: 'e', occurredOn: new Date('2026-12-01'), attemptId: attempt.id },
      });
      const badge = await prisma.badge.create({ data: { workspaceId: ws, name: `B-${randomUUID()}`, icon: 'x', kind: 'SPECIAL', criteria: 'c', createdById: owner } });
      const award = await prisma.badgeAward.create({
        data: { workspaceId: ws, badgeId: badge.id, userId: learner, source: 'MANUAL', evidence: 'e', awardedById: owner, attemptId: attempt.id },
      });
      Object.assign(ids, { set: [set.id], question: [question.id], attempt: [attempt.id], xp: [xp.id], award: [award.id] });

      const final = await prisma.finalAssessment.create({
        data: {
          workspaceId: ws, userId: learner, createdById: owner, period: 'COURSE', courseId: course.id,
          periodStart: new Date('2026-12-01'), periodEnd: new Date('2026-12-07'), assessmentDate: new Date('2026-12-07'), durationMin: 30,
          setup: {}, questions: [], answers: [], status: 'SUBMITTED', startedAt: new Date(), submittedAt: new Date(), submitReason: 'MANUAL',
        },
      });
      ids.final = [final.id];
      const task = (kind: 'COURSE_ASSESSMENT' | 'COURSE_LESSON' | 'PROGRESS_REPORT', targetId: string) =>
        prisma.aiTask.create({ data: { workspaceId: ws, kind, targetId, status: 'DONE' } });
      const tasks = [await task('COURSE_ASSESSMENT', course.id), await task('COURSE_LESSON', lessons[0]!.id), await task('PROGRESS_REPORT', final.id)];
      for (const t of tasks) await prisma.aiTaskEvent.create({ data: { workspaceId: ws, taskId: t.id, action: 'CREATED' } });
      ids.task = tasks.map((t) => t.id);

      const version = await prisma.expertiseVersion.create({
        data: { workspaceId: ws, userId: learner, version: ++versionNo, joiningRole: 'BACKEND', experience: 'Beginner', confidence: 'Not confident', improvements: [], goals: 'e2e' },
      });
      const approved = await prisma.recommendation.create({
        data: {
          workspaceId: ws, userId: learner, expertiseVersionId: version.id, proposedTitle: title, proposedSkill: 'React', reason: 'r', priority: 'HIGH',
          courseId: course.id, status: 'APPROVED', approvedById: owner, approvedAt: new Date(),
        },
      });
      const legacy = await prisma.recommendation.create({ data: { workspaceId: ws, userId: learner, courseId: course.id, reason: 'old', priority: 'LOW' } });
      Object.assign(ids, { approved: [approved.id], legacy: [legacy.id] });
    }
    if (draftStatus) {
      const draft = await prisma.aiCourseDraft.create({
        data: { workspaceId: ws, requestedByPmId: owner, title, courseId: course.id, status: draftStatus, moduleCount: 1, lessonsPerModule: 2 },
      });
      const lessonDraft = await prisma.aiCourseLessonDraft.create({
        data: { workspaceId: ws, draftId: draft.id, moduleIndex: 0, lessonIndex: 0, title: 'L1', status: 'READY', filePath: lessons[0]!.filePath },
      });
      const outline = await prisma.aiTask.create({ data: { workspaceId: ws, kind: 'COURSE_OUTLINE', targetId: draft.id, status: 'DONE' } });
      await prisma.aiTaskEvent.create({ data: { workspaceId: ws, taskId: outline.id, action: 'CREATED' } });
      Object.assign(ids, { draft: [draft.id], lessonDraft: [lessonDraft.id], outlineTask: [outline.id] });
    }
    return { course, module, ids };
  }

  /** How many rows exist for the ids of one fixture, per table. */
  async function rows(ws: string, f: Awaited<ReturnType<typeof build>>) {
    const i = f.ids;
    const inn = (k: string) => ({ in: i[k] ?? [] });
    return {
      course: await prisma.course.count({ where: { id: f.course.id } }),
      modules: await prisma.courseModule.count({ where: { courseId: f.course.id } }),
      lessons: await prisma.lessonContent.count({ where: { moduleId: f.module.id } }),
      assignments: await prisma.courseAssignment.count({ where: { courseId: f.course.id } }),
      progress: await prisma.lessonProgress.count({ where: { lessonId: inn('lessons') } }),
      notifications: await prisma.notification.count({ where: { workspaceId: ws, id: inn('notification') } }),
      questionSets: await prisma.questionSet.count({ where: { id: inn('set') } }),
      questions: await prisma.question.count({ where: { id: inn('question') } }),
      options: await prisma.questionOption.count({ where: { questionId: inn('question') } }),
      attempts: await prisma.attempt.count({ where: { id: inn('attempt') } }),
      responses: await prisma.response.count({ where: { attemptId: inn('attempt') } }),
      xp: await prisma.xpEvent.count({ where: { id: inn('xp') } }),
      awards: await prisma.badgeAward.count({ where: { id: inn('award') } }),
      finals: await prisma.finalAssessment.count({ where: { id: inn('final') } }),
      tasks: await prisma.aiTask.count({ where: { id: { in: [...(i.task ?? []), ...(i.outlineTask ?? [])] } } }),
      taskEvents: await prisma.aiTaskEvent.count({ where: { taskId: { in: [...(i.task ?? []), ...(i.outlineTask ?? [])] } } }),
      drafts: await prisma.aiCourseDraft.count({ where: { id: inn('draft') } }),
      lessonDrafts: await prisma.aiCourseLessonDraft.count({ where: { id: inn('lessonDraft') } }),
      recommendations: await prisma.recommendation.count({ where: { id: { in: [...(i.approved ?? []), ...(i.legacy ?? [])] } } }),
    };
  }

  it('deletes exactly what the course owns, keeps XP and badges, resets the approved suggestion, and leaves another course alone', async () => {
    const target = await build(workspaceId, pmId, userId, 'Doomed');
    const bystander = await build(workspaceId, pmId, userId, 'Bystander');
    const before = await rows(workspaceId, target);
    expect(before).toEqual({
      course: 1, modules: 1, lessons: 2, assignments: 1, progress: 1, notifications: 2, questionSets: 1, questions: 1, options: 1, attempts: 1,
      responses: 1, xp: 1, awards: 1, finals: 1, tasks: 4, taskEvents: 4, drafts: 1, lessonDrafts: 1, recommendations: 2,
    });
    const bystanderBefore = await rows(workspaceId, bystander);

    const impact = await call('get', `/courses/${target.course.id}/delete-impact`, pm).expect(200);
    expect(impact.body).toEqual({ assignees: 1, traineesStarted: 1, finalAssessmentAttempts: 1 });

    const paths = (await prisma.lessonContent.findMany({ where: { moduleId: target.module.id } })).map((l) => l.filePath).sort();
    await call('delete', `/courses/${target.course.id}`, pm).expect(204);

    const after = await rows(workspaceId, target);
    expect(after).toEqual({
      course: 0, modules: 0, lessons: 0, assignments: 0, progress: 0, notifications: 0, questionSets: 0, questions: 0, options: 0, attempts: 0,
      responses: 0, xp: 1, awards: 1, finals: 0, tasks: 0, taskEvents: 0, drafts: 0, lessonDrafts: 0, recommendations: 1,
    });
    expect(await rows(workspaceId, bystander)).toEqual(bystanderBefore);

    expect(await prisma.xpEvent.findUniqueOrThrow({ where: { id: target.ids.xp![0]! } })).toMatchObject({ attemptId: null, amount: 10 });
    expect(await prisma.badgeAward.findUniqueOrThrow({ where: { id: target.ids.award![0]! } })).toMatchObject({ attemptId: null });
    expect(await prisma.recommendation.findUniqueOrThrow({ where: { id: target.ids.approved![0]! } })).toMatchObject({
      courseId: null, status: 'SUGGESTED', approvedById: null, approvedAt: null,
    });
    expect(await prisma.recommendation.findUnique({ where: { id: target.ids.legacy![0]! } })).toBeNull();
    // The notice of another course (a link that only starts the same) is not touched.
    expect(await prisma.notification.count({ where: { workspaceId, link: `/trainee/roadmap/${target.course.id}-other` } })).toBe(1);

    expect([...new Set(deletedFiles.at(-1)!)].sort()).toEqual(paths);
    await call('get', `/courses/${target.course.id}`, pm).expect(404);
  });

  it('a trainee is refused with 403 and the course stays', async () => {
    const f = await build(workspaceId, pmId, userId, 'Kept for trainee', null);
    await call('delete', `/courses/${f.course.id}`, trainee).expect(403);
    await call('get', `/courses/${f.course.id}/delete-impact`, trainee).expect(403);
    expect(await prisma.course.count({ where: { id: f.course.id } })).toBe(1);
  });

  it('a course of another workspace is 404 for both calls and stays', async () => {
    const f = await build(otherWorkspaceId, otherPmId, null, 'Other workspace', null);
    await call('delete', `/courses/${f.course.id}`, pm).expect(404);
    await call('get', `/courses/${f.course.id}/delete-impact`, pm).expect(404);
    expect(await prisma.course.count({ where: { id: f.course.id } })).toBe(1);
    await call('delete', `/courses/${f.course.id}`, otherPm).expect(204);
  });

  it('refuses with 409 while a draft of the course is assembling, and deletes nothing', async () => {
    const f = await build(workspaceId, pmId, userId, 'Still building', 'ASSEMBLING');
    const before = await rows(workspaceId, f);
    const res = await call('delete', `/courses/${f.course.id}`, pm).expect(409);
    expect(String(res.body.message)).toContain('still being built');
    expect(await rows(workspaceId, f)).toEqual(before);
    await prisma.aiCourseDraft.updateMany({ where: { courseId: f.course.id }, data: { status: 'WRITING_ASSESSMENT' } });
    await call('delete', `/courses/${f.course.id}`, pm).expect(409);
    await prisma.aiCourseDraft.updateMany({ where: { courseId: f.course.id }, data: { status: 'DONE' } });
    await call('delete', `/courses/${f.course.id}`, pm).expect(204);
  });

  it('a storage failure does not fail the delete', async () => {
    const f = await build(workspaceId, pmId, null, 'Storage down', null);
    storageFails = true;
    try {
      await call('delete', `/courses/${f.course.id}`, pm).expect(204);
    } finally {
      storageFails = false;
    }
    expect(await prisma.course.count({ where: { id: f.course.id } })).toBe(0);
  });
});
