import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { SprintService } from '../../src/modules/sprint/sprint.service.js';
import { SprintRepository } from '../../src/modules/sprint/sprint.repository.js';
import { CLOCK } from '../../src/modules/sprint/time/clock.port.js';
import { CALENDAR } from '../../src/modules/sprint/ports/calendar.port.js';
import { XP_LEDGER } from '../../src/modules/sprint/ports/xp-ledger.port.js';
import { GROWTH_TRIGGER } from '../../src/modules/sprint/ports/growth-trigger.port.js';

const testDbUrl = process.env['TEST_DATABASE_URL'];
const confirmed = process.env['E2E_CONFIRM_TEST_DB'] === 'yes';

if (testDbUrl) {
  const dbName = new URL(testDbUrl).pathname.replace(/^\//, '');
  if (!/test/i.test(dbName) || !confirmed) {
    throw new Error(
      'Refusing to run: TEST_DATABASE_URL must name a database containing "test" and E2E_CONFIRM_TEST_DB must be "yes".',
    );
  }
}

const suite = testDbUrl ? describe : describe.skip;

suite('SprintService task writes and carry forward (E2E)', () => {
  const run = randomBytes(4).toString('hex');
  const workspaceId = `ws-e2e-${run}`;
  const actorUserId = `user-e2e-${run}`;
  const pmId = `pm-e2e-${run}`;

  const actor = {
    role: 'USER' as const,
    userId: actorUserId,
    workspaceId,
  };

  let service: SprintService;
  let prisma: PrismaService;

  beforeAll(async () => {
    const config = new ConfigService({ DATABASE_URL: testDbUrl });

    const moduleRef = await Test.createTestingModule({
      providers: [
        { provide: ConfigService, useValue: config },
        {
          provide: PrismaService,
          useFactory: () => new PrismaService(config),
        },
        SprintRepository,
        SprintService,
        { provide: CLOCK, useValue: { now: () => new Date('2026-11-25T05:00:00.000Z') } },
        {
          provide: CALENDAR,
          useValue: {
            isWorkingDay: vi.fn().mockResolvedValue(true),
            isSprintDay: vi.fn().mockResolvedValue(true),
            previousWorkingDay: vi.fn().mockResolvedValue('2026-11-24'),
            findDeadlineForDay: vi.fn().mockResolvedValue(new Date('2026-11-25T12:00:00.000Z')),
          },
        },
        { provide: XP_LEDGER, useValue: { awardOnTimeSprint: vi.fn() } },
        { provide: GROWTH_TRIGGER, useValue: { afterSprint: vi.fn() } },
      ],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(SprintService);

    await prisma.workspace.create({
      data: { id: workspaceId, name: `Sprint E2E WS ${run}`, slug: `ws-e2e-${run}` },
    });
    await prisma.pm.create({
      data: {
        pmId,
        workspaceId,
        email: `pm-${run}@test.local`,
        name: 'PM Reviewer',
      },
    });
    await prisma.user.createMany({
      data: [
        {
          userId: actorUserId,
          workspaceId,
          pmId,
          email: `sprint-user-${run}@test.local`,
          name: 'Sprint User',
          resource: 'TRAINEE',
          position: 'FULLSTACK',
          attendanceMode: 'PHYSICAL',
          onboardDate: new Date('2026-01-01T00:00:00.000Z'),
        },
        {
          userId: pmId,
          workspaceId,
          pmId,
          email: `pm-user-${run}@test.local`,
          name: 'PM User',
          resource: 'SBU',
          position: 'FULLSTACK',
          attendanceMode: 'PHYSICAL',
          onboardDate: new Date('2026-01-01T00:00:00.000Z'),
        },
      ],
    });
  }, 30000);

  afterEach(async () => {
    await prisma.sprintTask.deleteMany({ where: { workspaceId } });
  }, 30000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.sprintTask.deleteMany({ where: { workspaceId } });
    await prisma.user.deleteMany({ where: { userId: { in: [actorUserId, pmId] } } });
    await prisma.pm.deleteMany({ where: { pmId } });
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.$disconnect();
  }, 30000);

  it(
    'carries only the open tasks of the previous working day, once, and keeps them editable',
    async () => {
      const created = await service.createTask(actor, {
        title: 'Open task',
        description: 'Not finished yesterday',
        date: '2026-11-24',
        plannedHours: 2,
      });
      const finished = await service.createTask(actor, {
        title: 'Finished task',
        description: 'Finished yesterday',
        date: '2026-11-24',
        plannedHours: 1,
      });
      await service.updateTask(actor, finished.id, { done: true });

      const first = await service.carryForward(actor, '2026-11-25');
      expect(first.carried.map((task) => task.title)).toEqual(['Open task']);
      expect(first.carried[0]).toMatchObject({ date: '2026-11-25', carriedFromId: created.id, done: false });

      const second = await service.carryForward(actor, '2026-11-25');
      expect(second.carried).toEqual([]);
      expect(await prisma.sprintTask.count({ where: { carriedFromId: created.id } })).toBe(1);

      await expect(
        service.updateTask(actor, created.id, { title: 'Open task, renamed' }),
      ).resolves.toMatchObject({ title: 'Open task, renamed' });
    },
    30000,
  );

  it(
    'saves a task and its carried copy with no category and no owner',
    async () => {
      const created = await service.createTask(actor, {
        title: 'Plain task',
        description: 'Done for oneself',
        date: '2026-11-24',
        plannedHours: 2,
      });
      expect(created).not.toHaveProperty('category');
      expect(created).not.toHaveProperty('ownerId');

      await service.carryForward(actor, '2026-11-25');
      const copy = await prisma.sprintTask.findFirstOrThrow({ where: { carriedFromId: created.id } });
      expect(copy).toMatchObject({ title: 'Plain task', date: new Date('2026-11-25T00:00:00.000Z') });
    },
    30000,
  );
});
