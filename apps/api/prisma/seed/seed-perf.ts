// Deterministic, idempotent seed for the LOCAL performance database `bs23_perf`.
//
//   PERF_PM_PASSWORD=<value> PERF_MEMBER_PASSWORD=<value> \
//   DATABASE_URL=postgresql://<user>:<pass>@localhost:5433/bs23_perf \
//   DIRECT_URL=postgresql://<user>:<pass>@localhost:5433/bs23_perf \
//   pnpm --filter api db:seed:perf
//
// Scale (env, defaults in brackets): PERF_USERS [300], PERF_COURSES [8], PERF_MODULES [4] per course,
// PERF_LESSONS [5] per module, PERF_ASSIGNED [4] courses per user, PERF_SPRINT_DAYS [60].
// PERF_BASE_DATE [2026-12-07] is "today" of the data: every date is counted back from it, so the same
// seed always gives the same rows. Run the API and k6 on that day, or freeze the clock in tests.
//
// Safe to run again: every row has a fixed id and is inserted with skipDuplicates.
// Refuses any database that is not on this machine. Never run it against a shared database.

import 'dotenv/config';
import { createHash, randomBytes, scryptSync } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import type { Position, UserResource } from '../../src/generated/prisma/client.js';

const connectionString = process.env['DIRECT_URL'] ?? process.env['DATABASE_URL'];
if (!connectionString) throw new Error('DATABASE_URL / DIRECT_URL is not set.');
const url = new URL(connectionString);
if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.port !== '5433') {
  throw new Error(`Refusing to seed ${url.hostname}:${url.port}. Only localhost:5433 is allowed.`);
}
if (url.pathname !== '/bs23_perf') {
  throw new Error(`Refusing to seed database "${url.pathname.slice(1)}". Only bs23_perf is allowed.`);
}

const num = (name: string, fallback: number): number => Number(process.env[name] ?? fallback);
const USERS = num('PERF_USERS', 300);
const COURSES = num('PERF_COURSES', 8);
const MODULES = num('PERF_MODULES', 4);
const LESSONS = num('PERF_LESSONS', 5);
const ASSIGNED = Math.min(num('PERF_ASSIGNED', 4), COURSES);
const SPRINT_DAYS = num('PERF_SPRINT_DAYS', 60);
const BASE = process.env['PERF_BASE_DATE'] ?? '2026-12-07';

// The two logins of the perf database. The passwords are NOT in this file: set PERF_PM_PASSWORD and
// PERF_MEMBER_PASSWORD (any local-only value, it exists only in bs23_perf). Missing = the seed stops
// before it touches the database. The values are never printed.
const requiredEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Set PERF_PM_PASSWORD and PERF_MEMBER_PASSWORD for the perf seed.`);
  return value;
};
const PERF_PM_PASSWORD = requiredEnv('PERF_PM_PASSWORD');
const PERF_MEMBER_PASSWORD = requiredEnv('PERF_MEMBER_PASSWORD');
export const PERF_PM = { pmId: 'PERFPM', email: 'perfpm@perf.test' };
export const PERF_MEMBER = { userId: 'PERF0001', email: 'perf0001@perf.test' };

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/** A stable UUID from a label, so the same seed always produces the same ids. */
function id(kind: string, ...parts: Array<number | string>): string {
  const h = createHash('sha1').update([kind, ...parts].join(':')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const day = (offset: number): Date => new Date(new Date(`${BASE}T00:00:00Z`).getTime() + offset * 86_400_000);
const at = (offset: number, hour: number): Date => new Date(day(offset).getTime() + hour * 3_600_000);
const userId = (i: number): string => (i === 1 ? PERF_MEMBER.userId : `PERF${String(i).padStart(4, '0')}`);
const hash = (password: string): string => {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex')}`;
};

const POSITIONS: Position[] = ['FRONTEND', 'BACKEND', 'FULLSTACK', 'QA', 'OTHER'];
const RESOURCES: UserResource[] = ['TRAINEE', 'CENTRAL_RND', 'INDUSTRIAL_ATTACHMENT', 'SBU'];
const SKILLS = ['HTML & CSS', 'JavaScript', 'React', 'Node.js', 'SQL', 'Testing'];

async function main(): Promise<void> {
  const workspace = await prisma.workspace.upsert({
    where: { slug: 'perf' },
    update: {},
    create: { id: id('workspace', 1), name: 'Perf Workspace', slug: 'perf' },
  });
  const workspaceId = workspace.id;

  await prisma.pm.upsert({
    where: { pmId: PERF_PM.pmId },
    update: {},
    create: { pmId: PERF_PM.pmId, workspaceId, name: 'Perf PM', email: PERF_PM.email, emailVerified: true },
  });
  await prisma.credential.upsert({
    where: { pmId: PERF_PM.pmId },
    update: {},
    create: { workspaceId, pmId: PERF_PM.pmId, passwordHash: hash(PERF_PM_PASSWORD) },
  });

  await prisma.skill.createMany({
    data: SKILLS.map((name, i) => ({ id: id('skill', i), workspaceId, name })),
    skipDuplicates: true,
  });

  // Users: one password hash each is too slow for 300 users, so the member hash is made once and shared.
  const memberHash = hash(PERF_MEMBER_PASSWORD);
  const ids = Array.from({ length: USERS }, (_, k) => k + 1);
  await prisma.user.createMany({
    data: ids.map((i) => ({
      userId: userId(i),
      workspaceId,
      email: i === 1 ? PERF_MEMBER.email : `perf${String(i).padStart(4, '0')}@perf.test`,
      name: `Perf User ${String(i).padStart(4, '0')}`,
      emailVerified: true,
      resource: RESOURCES[i % RESOURCES.length]!,
      pmId: PERF_PM.pmId,
      position: POSITIONS[i % POSITIONS.length]!,
      customPosition: POSITIONS[i % POSITIONS.length] === 'OTHER' ? 'Designer' : null,
      attendanceMode: i % 2 === 0 ? ('ONLINE' as const) : ('PHYSICAL' as const),
      onboardDate: day(-120),
      departureDate: day(60),
      skillAssessmentMinutes: 60,
      skillAssessmentMarks: 100,
      // every 25th user is archived, so the active/inactive split is visible
      archivedAt: i % 25 === 0 ? at(-1, 0) : null,
    })),
    skipDuplicates: true,
  });
  await prisma.credential.createMany({
    data: ids.map((i) => ({ id: id('cred', i), workspaceId, userId: userId(i), passwordHash: memberHash })),
    skipDuplicates: true,
  });
  await prisma.userSkill.createMany({
    data: ids.flatMap((i) =>
      [i % SKILLS.length, (i + 2) % SKILLS.length].map((s) => ({
        id: id('userskill', i, s),
        workspaceId,
        userId: userId(i),
        skillId: id('skill', s),
      })),
    ),
    skipDuplicates: true,
  });
  await prisma.feedbackVersion.createMany({
    data: ids
      .filter((i) => i % 3 === 0)
      .map((i) => ({
        id: id('feedback', i),
        workspaceId,
        userId: userId(i),
        authorId: PERF_PM.pmId,
        version: 1,
        text: `Feedback for user ${i}: steady progress.`,
      })),
    skipDuplicates: true,
  });

  // Teams: one team of ten users each.
  const teamCount = Math.ceil(USERS / 10);
  await prisma.team.createMany({
    data: Array.from({ length: teamCount }, (_, t) => ({
      id: id('team', t),
      workspaceId,
      name: `Perf Team ${t + 1}`,
      pmId: PERF_PM.pmId,
    })),
    skipDuplicates: true,
  });
  await prisma.membership.createMany({
    data: ids.map((i) => ({
      id: id('member', i),
      workspaceId,
      teamId: id('team', Math.floor((i - 1) / 10)),
      userId: userId(i),
    })),
    skipDuplicates: true,
  });

  // Courses -> modules -> lessons, plus two approved question sets per course.
  const courses = Array.from({ length: COURSES }, (_, c) => c);
  await prisma.course.createMany({
    data: courses.map((c) => ({
      id: id('course', c),
      workspaceId,
      title: `Perf Course ${c + 1}`,
      slug: `perf-course-${c + 1}`,
      track: POSITIONS[c % POSITIONS.length]!,
      description: `Course ${c + 1} of the performance seed.`,
      isApproved: true,
      approvedById: PERF_PM.pmId,
      approvedAt: at(-100, 9),
      createdById: PERF_PM.pmId,
    })),
    skipDuplicates: true,
  });
  const modules = courses.flatMap((c) => Array.from({ length: MODULES }, (_, m) => ({ c, m })));
  await prisma.courseModule.createMany({
    data: modules.map(({ c, m }) => ({
      id: id('module', c, m),
      workspaceId,
      courseId: id('course', c),
      title: `Module ${m + 1}`,
      order: m + 1,
    })),
    skipDuplicates: true,
  });
  const lessons = modules.flatMap(({ c, m }) => Array.from({ length: LESSONS }, (_, l) => ({ c, m, l })));
  await prisma.lessonContent.createMany({
    data: lessons.map(({ c, m, l }) => ({
      id: id('lesson', c, m, l),
      workspaceId,
      moduleId: id('module', c, m),
      title: `Lesson ${m + 1}.${l + 1}`,
      order: l + 1,
      filePath: `perf/c${c}/m${m}/l${l}.md`,
      references: [],
    })),
    skipDuplicates: true,
  });
  const sets = courses.flatMap((c) => [0, 1].map((s) => ({ c, s })));
  await prisma.questionSet.createMany({
    data: sets.map(({ c, s }) => ({
      id: id('qset', c, s),
      workspaceId,
      courseId: id('course', c),
      type: 'COURSE_FINAL' as const,
      title: `Perf Course ${c + 1} Quiz ${s + 1}`,
      durationMin: 30,
      attemptLimit: 3,
      source: 'APPROVED_POOL' as const,
      contentVersion: 'v1',
      approvedById: PERF_PM.pmId,
      approvedAt: at(-90, 9),
    })),
    skipDuplicates: true,
  });

  // Assignments: each user gets ASSIGNED courses; progress and attempts follow a fixed formula.
  const assignments = ids.flatMap((i) =>
    Array.from({ length: ASSIGNED }, (_, k) => ({ i, c: (i + k) % COURSES, k })),
  );
  await prisma.courseAssignment.createMany({
    data: assignments.map(({ i, c, k }) => ({
      id: id('assign', i, c),
      workspaceId,
      courseId: id('course', c),
      userId: userId(i),
      assignedById: PERF_PM.pmId,
      dueDate: day(10 + k * 7 - (i % 5 === 0 ? 30 : 0)),
      assignedAt: at(-60 + k, 9),
    })),
    skipDuplicates: true,
  });
  const totalLessons = MODULES * LESSONS;
  const progress = assignments.flatMap(({ i, c }) => {
    const done = Math.trunc((i * 7 + c * 3) % (totalLessons + 1));
    return Array.from({ length: done }, (_, n) => {
      const m = Math.floor(n / LESSONS);
      const l = n % LESSONS;
      return {
        id: id('progress', i, c, n),
        workspaceId,
        userId: userId(i),
        lessonId: id('lesson', c, m, l),
        completedAt: at(-30 + (n % 20), 10),
      };
    });
  });
  for (let from = 0; from < progress.length; from += 5000) {
    await prisma.lessonProgress.createMany({ data: progress.slice(from, from + 5000), skipDuplicates: true });
  }
  await prisma.attempt.createMany({
    data: assignments
      .filter(({ i, c }) => (i + c) % 3 === 0)
      .map(({ i, c }) => ({
        id: id('attempt', i, c),
        workspaceId,
        userId: userId(i),
        questionSetId: id('qset', c, 0),
        attemptNo: 1,
        objectiveScore: 6 + ((i + c) % 5),
        objectiveTotal: 10,
        finalScore: 60 + ((i * 3 + c) % 40),
        status: 'FINAL' as const,
        submitReason: 'SUBMITTED' as const,
        startedAt: at(-20, 9),
        submittedAt: at(-20, 10),
      })),
    skipDuplicates: true,
  });

  // Submitted skill evaluations (top performers) and a few suggested recommendations.
  await prisma.expertiseVersion.createMany({
    data: ids
      .filter((i) => i % 2 === 0)
      .map((i) => ({
        id: id('expertise', i),
        workspaceId,
        userId: userId(i),
        version: 1,
        joiningRole: 'Backend',
        experience: 'Beginner',
        confidence: 'Confident',
        improvements: [],
        goals: 'Grow.',
        status: 'SUBMITTED' as const,
        submittedAt: at(-80, 11),
        score: 5 + (i % 6),
        total: 10,
      })),
    skipDuplicates: true,
  });
  await prisma.recommendation.createMany({
    data: ids
      .filter((i) => i % 10 === 0)
      .map((i) => ({
        id: id('recommendation', i),
        workspaceId,
        userId: userId(i),
        courseId: id('course', i % COURSES),
        reason: 'React: Needs revision (High priority)',
        priority: 'HIGH' as const,
      })),
    skipDuplicates: true,
  });
  // Sprint: SPRINT_DAYS days of history per user, three tasks a day. Weekends are left out.
  const sprintDays = Array.from({ length: SPRINT_DAYS }, (_, d) => -d).filter((offset) => {
    const dow = day(offset).getUTCDay();
    return dow !== 5 && dow !== 6;
  });
  const submissions = ids.flatMap((i) =>
    sprintDays.filter((offset) => (i + offset) % 11 !== 0).map((offset) => ({ i, offset })),
  );
  for (let from = 0; from < submissions.length; from += 5000) {
    await prisma.sprintSubmission.createMany({
      data: submissions.slice(from, from + 5000).map(({ i, offset }) => ({
        id: id('submission', i, offset),
        workspaceId,
        userId: userId(i),
        date: day(offset),
        submittedAt: at(offset, 16),
        onTime: (i + offset) % 7 !== 0,
      })),
      skipDuplicates: true,
    });
  }
  const tasks = ids.flatMap((i) => sprintDays.flatMap((offset) => [0, 1, 2].map((t) => ({ i, offset, t }))));
  for (let from = 0; from < tasks.length; from += 5000) {
    await prisma.sprintTask.createMany({
      data: tasks.slice(from, from + 5000).map(({ i, offset, t }) => ({
        id: id('task', i, offset, t),
        workspaceId,
        userId: userId(i),
        date: day(offset),
        title: `Task ${t + 1}`,
        description: 'Perf seed task.',
        plannedHours: 2 + t,
        actualHours: 2 + ((i + t) % 3),
        done: (i + offset + t) % 4 !== 0,
      })),
      skipDuplicates: true,
    });
  }

  // Fresh statistics: without them the planner guesses 1 row for joins and picks nested loops.
  await prisma.$executeRawUnsafe('ANALYZE');

  console.log(
    `Perf seed done on bs23_perf: ${USERS} users, ${COURSES} courses, ${assignments.length} assignments, ` +
      `${progress.length} lesson-progress rows, ${submissions.length} submissions, ${tasks.length} tasks. Base date ${BASE}.`,
  );
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
