/**
 * LearningService.getContentProgress (one SQL query, used by the PM dashboard) must give exactly the same
 * percentage as `progress.contentPct` of LearningService.getRoadmap, for every learner and every assigned course.
 *
 * NOT RUN BY DEFAULT. Same rules as the other e2e specs (runs in CI on the throwaway bs23_test database):
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes pnpm --filter api test:e2e learning-content
 * It writes rows only in its own two workspaces and removes them at the end.
 *
 * Cases: no progress, partial, all done, rounding (1/3, 2/3), a course with 0 lessons, a course with no modules,
 * an unapproved course (the roadmap does not filter on approval), an assigned course of another workspace,
 * a progress row of another workspace, a lesson or module of another workspace inside this workspace's course,
 * and a second workspace with its own learner. The schema has no archived / unpublished / deleted flag on
 * Course, CourseModule or LessonContent and no status on LessonProgress (a row means "completed"), so there is
 * nothing more to filter on.
 */
import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { LearningService } from '../src/modules/learning/learning.service.js';

const url = process.env['TEST_DATABASE_URL'];
const confirmed = process.env['E2E_CONFIRM_TEST_DB'] === 'yes';

if (url) {
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!/test/i.test(name) || !confirmed) {
    throw new Error(
      'Refusing to run: TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".',
    );
  }
}

const suite = url ? describe : describe.skip;

suite('content progress equals the roadmap content percentage (real PostgreSQL)', () => {
  const run = randomBytes(3).toString('hex');
  const pmA = `PM9A${run}`;
  const pmB = `PM9B${run}`;
  const uid = (n: string) => `EQ${run}${n}`;
  let prisma: PrismaService;
  let service: LearningService;
  let wsA: string;
  let wsB: string;
  let learnersA: string[];
  const learnerB = uid('B1');

  const user = (userId: string, workspaceId: string, pmId: string) =>
    prisma.user.create({
      data: {
        userId,
        workspaceId,
        email: `${userId.toLowerCase()}@content-progress.test`,
        name: `Learner ${userId}`,
        resource: 'TRAINEE',
        pmId,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: new Date('2026-01-01T00:00:00Z'),
      },
    });
  const course = (workspaceId: string, slug: string, over: { isApproved?: boolean } = {}) =>
    prisma.course.create({
      data: { workspaceId, title: `${slug}-${run}`, slug: `${slug}-${run}`, description: 'x', ...over },
    });
  const module = (workspaceId: string, courseId: string, order: number) =>
    prisma.courseModule.create({ data: { workspaceId, courseId, title: `M${order}`, order } });
  const lesson = (workspaceId: string, moduleId: string, order: number) =>
    prisma.lessonContent.create({
      data: { workspaceId, moduleId, title: `L${order}`, order, filePath: `x/${order}.md`, references: [] },
    });
  const assign = (workspaceId: string, userId: string, courseId: string, assignedById: string) =>
    prisma.courseAssignment.create({ data: { workspaceId, userId, courseId, assignedById } });
  const done = (workspaceId: string, userId: string, lessonId: string) =>
    prisma.lessonProgress.create({ data: { workspaceId, userId, lessonId, completedAt: new Date('2026-12-01T00:00:00Z') } });

  beforeAll(async () => {
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: url }));
    service = new LearningService(prisma, {
      viewsFor: async (_workspaceId: string, _userId: string, ids: string[]) => new Map(ids.map((id) => [id, { state: 'LOCKED', assessmentId: null, score: null }])),
    } as never, { recordVerifiedModule: async () => ({ created: false, eventId: null }) } as never);
    wsA = (await prisma.workspace.create({ data: { name: `cp A ${run}`, slug: `cp-a-${run}` } })).id;
    wsB = (await prisma.workspace.create({ data: { name: `cp B ${run}`, slug: `cp-b-${run}` } })).id;
    await prisma.pm.create({ data: { pmId: pmA, workspaceId: wsA, name: 'PM A', email: `${pmA.toLowerCase()}@cp.test` } });
    await prisma.pm.create({ data: { pmId: pmB, workspaceId: wsB, name: 'PM B', email: `${pmB.toLowerCase()}@cp.test` } });
    learnersA = ['A1', 'A2', 'A3', 'A4', 'A5'].map(uid);
    for (const id of learnersA) await user(id, wsA, pmA);
    await user(learnerB, wsB, pmB);

    // Workspace A: a course of 3 lessons (m1: l1, l2; m2: l3), an empty module, a course without modules, an unapproved course.
    const cMain = await course(wsA, 'main');
    const m1 = await module(wsA, cMain.id, 1);
    const m2 = await module(wsA, cMain.id, 2);
    const l1 = await lesson(wsA, m1.id, 1);
    const l2 = await lesson(wsA, m1.id, 2);
    const l3 = await lesson(wsA, m2.id, 1);
    const cEmptyModule = await course(wsA, 'emptymodule');
    await module(wsA, cEmptyModule.id, 1);
    const cNoModules = await course(wsA, 'nomodules');
    const cUnapproved = await course(wsA, 'unapproved', { isApproved: false });
    const mu = await module(wsA, cUnapproved.id, 1);
    const lu = await lesson(wsA, mu.id, 1);
    // Overlap with workspace B inside A's main course: a module and a lesson that belong to B.
    const mForeign = await prisma.courseModule.create({ data: { workspaceId: wsB, courseId: cMain.id, title: 'foreign', order: 3 } });
    const lForeignInMain = await prisma.lessonContent.create({
      data: { workspaceId: wsB, moduleId: m1.id, title: 'foreign lesson', order: 9, filePath: 'x/f.md', references: [] },
    });
    const lInForeignModule = await prisma.lessonContent.create({
      data: { workspaceId: wsA, moduleId: mForeign.id, title: 'in foreign module', order: 1, filePath: 'x/g.md', references: [] },
    });

    // Workspace B: its own course, and the course that A's learner is (wrongly) assigned to.
    const cB = await course(wsB, 'bcourse');
    const mB = await module(wsB, cB.id, 1);
    const lB1 = await lesson(wsB, mB.id, 1);
    await lesson(wsB, mB.id, 2); // a second lesson that stays unfinished

    const [a1, a2, a3, a4, a5] = learnersA as [string, string, string, string, string];
    // A1: assigned, no progress at all. A2: 1 of 3. A3: 3 of 3. A4: 2 of 3 plus a foreign-workspace progress row.
    // A5: empty-module course, no-modules course, unapproved course, and a course of workspace B.
    for (const id of [a1, a2, a3, a4]) await assign(wsA, id, cMain.id, pmA);
    await done(wsA, a2, l1.id);
    for (const l of [l1, l2, l3]) await done(wsA, a3, l.id);
    await done(wsA, a4, l1.id);
    await done(wsA, a4, l2.id);
    await done(wsB, a4, l3.id); // progress row written in another workspace: must not count
    await done(wsA, a4, lForeignInMain.id); // a lesson of workspace B: not a lesson of this course for A
    await done(wsA, a4, lInForeignModule.id); // a module of workspace B: not a topic of this course for A
    for (const c of [cEmptyModule, cNoModules, cUnapproved]) await assign(wsA, a5, c.id, pmA);
    await done(wsA, a5, lu.id);
    await assign(wsA, a5, cB.id, pmA); // course of another workspace: the roadmap leaves it out
    // Workspace B learner: 1 of 2 lessons, and the same course also assigned to A's learner A1 above is NOT shared.
    await assign(wsB, learnerB, cB.id, pmB);
    await done(wsB, learnerB, lB1.id);
  }, 60_000);

  afterAll(async () => {
    if (!wsA || !wsB) return await prisma.$disconnect();
    const workspaceIds = [wsA, wsB];
    await prisma.lessonProgress.deleteMany({ where: { OR: [{ workspaceId: { in: workspaceIds } }, { lesson: { workspaceId: { in: workspaceIds } } }] } });
    await prisma.courseAssignment.deleteMany({ where: { workspaceId: { in: workspaceIds } } });
    await prisma.lessonContent.deleteMany({ where: { workspaceId: { in: workspaceIds } } });
    await prisma.courseModule.deleteMany({ where: { workspaceId: { in: workspaceIds } } });
    await prisma.course.deleteMany({ where: { workspaceId: { in: workspaceIds } } });
    await prisma.user.deleteMany({ where: { workspaceId: { in: workspaceIds } } });
    await prisma.pm.deleteMany({ where: { pmId: { in: [pmA, pmB] } } });
    await prisma.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
    await prisma.$disconnect();
  });

  const pairsOf = async (workspaceId: string, userIds: string[]) =>
    (await prisma.courseAssignment.findMany({ where: { workspaceId, userId: { in: userIds } }, select: { userId: true, courseId: true } }));

  it('gives the roadmap content percentage for every learner and every assigned course', async () => {
    for (const [workspaceId, userIds] of [[wsA, learnersA], [wsB, [learnerB]]] as const) {
      const pairs = await pairsOf(workspaceId, [...userIds]);
      const bulk = await service.getContentProgress(workspaceId, pairs);

      for (const userId of userIds) {
        const roadmap = await service.getRoadmap({ role: 'USER', userId, workspaceId });
        const shown = new Map(roadmap.courses.map((c) => [c.id, c.progress.contentPct]));
        for (const { userId: u, courseId } of pairs.filter((p) => p.userId === userId)) {
          if (shown.has(courseId)) expect(bulk.get(`${u}:${courseId}`), `${u}:${courseId}`).toBe(shown.get(courseId));
          else expect(bulk.has(`${u}:${courseId}`), `${u}:${courseId} is not in the roadmap`).toBe(false);
        }
      }
    }
  });

  it('covers the cases it claims to (so a change in the data cannot hide a difference)', async () => {
    const [a1, a2, a3, a4, a5] = learnersA as [string, string, string, string, string];
    const bulk = await service.getContentProgress(wsA, await pairsOf(wsA, learnersA));
    const pct = async (userId: string) =>
      (await service.getRoadmap({ role: 'USER', userId, workspaceId: wsA })).courses.map((c) => c.progress.contentPct);

    expect(await pct(a1)).toEqual([0]); // assigned, nothing done
    expect(await pct(a2)).toEqual([33]); // 1 of 3 rounds down
    expect(await pct(a3)).toEqual([100]);
    expect(await pct(a4)).toEqual([67]); // 2 of 3 rounds up; the foreign rows and lessons do not count
    expect((await pct(a5)).sort((a, b) => a - b)).toEqual([0, 0, 100]); // empty module, no modules, unapproved with 1 of 1 done
    expect([...bulk.keys()].some((k) => k.startsWith(`${a5}:`) && k.endsWith(':nope'))).toBe(false);
    expect(bulk.size).toBe((await pairsOf(wsA, learnersA)).length - 1); // the course of workspace B has no entry
    const b = await service.getContentProgress(wsB, await pairsOf(wsB, [learnerB]));
    expect([...b.values()]).toEqual([50]);
  });
});
