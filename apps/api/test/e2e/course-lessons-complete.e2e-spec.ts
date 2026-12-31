/**
 * CourseAssessmentService.lessonsCompleteFor and viewsFor against PostgreSQL: the batched completion must agree with
 * allLessonsComplete for every case, and viewsFor must run the same number of queries for 1 and for 5 courses.
 *
 * NOT RUN BY DEFAULT. TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { CourseAssessmentService } from '../../src/modules/course/course-assessment.service.js';

const url = process.env.TEST_DATABASE_URL;
if (url && (!/test/i.test(new URL(url).pathname) || process.env.E2E_CONFIRM_TEST_DB !== 'yes')) {
  throw new Error('The lesson completion e2e requires a throwaway test database and E2E_CONFIRM_TEST_DB=yes.');
}

describe.skipIf(!url)('lesson completion in one query, against PostgreSQL', () => {
  const run = randomUUID().slice(0, 8).toUpperCase();
  const pmId = `PM-${run}`;
  const userA = `LA-${run}`;
  const userB = `LB-${run}`;
  const queries: string[] = [];
  let prisma: PrismaClient;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let service: CourseAssessmentService;
  let n = 0;

  /** A course with `lessons` lessons in two modules (or none). Returns the course id and its lesson ids. */
  const makeCourse = async (ws: string, lessons: number) => {
    n += 1;
    const course = await prisma.course.create({ data: { workspaceId: ws, title: `C${n}-${run}`, slug: `c${n}-${run}`.toLowerCase(), description: 'x' } });
    const lessonIds: string[] = [];
    if (lessons > 0) {
      const modules = [
        await prisma.courseModule.create({ data: { workspaceId: ws, courseId: course.id, title: 'M1', order: 1 } }),
        await prisma.courseModule.create({ data: { workspaceId: ws, courseId: course.id, title: 'M2', order: 2 } }),
      ];
      for (let i = 0; i < lessons; i += 1) {
        const lesson = await prisma.lessonContent.create({
          data: { workspaceId: ws, moduleId: modules[i % 2]!.id, title: `L${i}`, order: i + 1, filePath: `x/${randomBytes(4).toString('hex')}.md`, references: [] },
        });
        lessonIds.push(lesson.id);
      }
    }
    return { courseId: course.id, lessonIds };
  };
  const complete = (userId: string, lessonIds: string[]) =>
    prisma.lessonProgress.createMany({ data: lessonIds.map((lessonId) => ({ workspaceId, userId, lessonId, completedAt: new Date() })) });
  const both = async (userId: string, courseIds: string[]) => {
    const batched = await service.lessonsCompleteFor(prisma, workspaceId, userId, courseIds);
    const single = new Map<string, boolean>();
    for (const id of courseIds) single.set(id, await service.allLessonsComplete(prisma, workspaceId, userId, id));
    return { batched, single };
  };

  beforeAll(async () => {
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url! }), log: [{ emit: 'event', level: 'query' }] });
    (prisma as unknown as { $on: (e: string, f: (q: { query: string }) => void) => void }).$on('query', (q) => queries.push(q.query));
    workspaceId = (await prisma.workspace.create({ data: { name: 'lessons complete e2e', slug: `lc-${run}` } })).id;
    otherWorkspaceId = (await prisma.workspace.create({ data: { name: 'lessons complete e2e other', slug: `lc-o-${run}` } })).id;
    await prisma.pm.create({ data: { pmId, workspaceId, name: pmId, email: `pm-${run}@example.test`.toLowerCase(), emailVerified: true } });
    for (const userId of [userA, userB]) {
      await prisma.user.create({
        data: {
          userId, workspaceId, pmId, name: userId, email: `${userId}@example.test`.toLowerCase(), emailVerified: true, resource: 'TRAINEE',
          position: 'BACKEND', attendanceMode: 'ONLINE', onboardDate: new Date('2026-01-01'), mustChangePassword: false,
        },
      });
    }
    service = new CourseAssessmentService(prisma as never, {} as never, {} as never);
  }, 30_000);

  afterAll(async () => {
    try {
      for (const ws of [workspaceId, otherWorkspaceId]) {
        await prisma.lessonProgress.deleteMany({ where: { workspaceId: ws } });
        await prisma.lessonContent.deleteMany({ where: { workspaceId: ws } });
        await prisma.courseModule.deleteMany({ where: { workspaceId: ws } });
        await prisma.course.deleteMany({ where: { workspaceId: ws } });
      }
      await prisma.user.deleteMany({ where: { workspaceId } });
      await prisma.pm.deleteMany({ where: { workspaceId } });
      await prisma.workspace.deleteMany({ where: { id: { in: [workspaceId, otherWorkspaceId] } } });
    } finally {
      await prisma?.$disconnect();
    }
  });

  it('agrees with allLessonsComplete: no lessons, no progress, partial, complete, extra rows, other learner, other workspace', async () => {
    const empty = await makeCourse(workspaceId, 0);
    const untouched = await makeCourse(workspaceId, 3);
    const partial = await makeCourse(workspaceId, 4);
    const done = await makeCourse(workspaceId, 4);
    const extra = await makeCourse(workspaceId, 2);
    const foreign = await makeCourse(otherWorkspaceId, 2);
    const unknown = randomUUID();

    await complete(userA, partial.lessonIds.slice(0, 3));
    await complete(userA, done.lessonIds);
    // Extra progress rows: this learner has finished ALL of `extra` and also lessons of other courses; another learner has finished everything of `untouched`.
    await complete(userA, extra.lessonIds);
    await complete(userA, untouched.lessonIds.slice(0, 1));
    await complete(userB, untouched.lessonIds);

    const ids = [empty.courseId, untouched.courseId, partial.courseId, done.courseId, extra.courseId, foreign.courseId, unknown];
    const { batched, single } = await both(userA, ids);

    expect([...batched.entries()]).toEqual([...single.entries()]);
    expect(Object.fromEntries(batched)).toEqual({
      [empty.courseId]: false,
      [untouched.courseId]: false,
      [partial.courseId]: false,
      [done.courseId]: true,
      [extra.courseId]: true,
      [foreign.courseId]: false,
      [unknown]: false,
    });

    const forB = await both(userB, [untouched.courseId, done.courseId]);
    expect([...forB.batched.entries()]).toEqual([...forB.single.entries()]);
    expect(forB.batched.get(untouched.courseId)).toBe(true);
    expect(forB.batched.get(done.courseId)).toBe(false);
  });

  it('answers for an empty list without a query, and for a course asked twice', async () => {
    queries.length = 0;
    expect((await service.lessonsCompleteFor(prisma, workspaceId, userA, [])).size).toBe(0);
    expect(queries).toHaveLength(0);
    const one = await makeCourse(workspaceId, 1);
    expect((await service.lessonsCompleteFor(prisma, workspaceId, userA, [one.courseId, one.courseId])).get(one.courseId)).toBe(false);
  });

  it('viewsFor runs the same number of queries for 1 and for 5 assigned courses (nothing to create)', async () => {
    const courses = [];
    for (let i = 0; i < 5; i += 1) courses.push(await makeCourse(workspaceId, 3)); // none complete: no backfill path
    const count = async (ids: string[]) => {
      queries.length = 0;
      const views = await service.viewsFor(workspaceId, userB, ids);
      expect(views.size).toBe(ids.length);
      for (const id of ids) expect(views.get(id)?.state).toBe('LOCKED');
      return queries.length;
    };
    const one = await count([courses[0]!.courseId]);
    const five = await count(courses.map((c) => c.courseId));
    expect(five).toBe(one);
    expect(one).toBeLessThanOrEqual(2);
  });
});
