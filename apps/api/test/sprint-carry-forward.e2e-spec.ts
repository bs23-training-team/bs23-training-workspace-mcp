import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SprintService } from '../src/modules/sprint/sprint.service.js';
import { SprintRepository } from '../src/modules/sprint/sprint.repository.js';
import { SprintError } from '../src/modules/sprint/errors.js';
import { CLOCK } from '../src/modules/sprint/time/clock.port.js';
import { CALENDAR } from '../src/modules/sprint/ports/calendar.port.js';
import { XP_LEDGER } from '../src/modules/sprint/ports/xp-ledger.port.js';
import { GROWTH_TRIGGER } from '../src/modules/sprint/ports/growth-trigger.port.js';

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

suite('SprintService owner-replied task rules (E2E)', () => {
  const run = randomBytes(4).toString('hex');
  const workspaceId = `ws-e2e-${run}`;
  const actorUserId = `user-e2e-${run}`;
  const ownerId = `owner-e2e-${run}`;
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
    await prisma.taskOwner.create({
      data: {
        id: ownerId,
        workspaceId,
        name: 'Task Owner',
        kind: 'SBU',
        email: `owner-${run}@test.local`,
      },
    });
  }, 30000);

  afterEach(async () => {
    await prisma.sprintTask.deleteMany({ where: { workspaceId } });
  }, 30000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.sprintTask.deleteMany({ where: { workspaceId } });
    await prisma.taskOwner.deleteMany({ where: { id: ownerId } });
    await prisma.user.deleteMany({ where: { userId: { in: [actorUserId, pmId] } } });
    await prisma.pm.deleteMany({ where: { pmId } });
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.$disconnect();
  }, 30000);

  it(
    'skips open tasks with ownerRepliedAt set during carryForward while carrying other open tasks, and rejects updateTask',
    async () => {
      const sourceDate = new Date('2026-11-24T00:00:00.000Z');

      const answeredOpenTask = await prisma.sprintTask.create({
        data: {
          workspaceId,
          userId: actorUserId,
          date: sourceDate,
          title: 'Answered open task',
          description: 'Already replied by owner',
          category: 'SBU',
          plannedHours: 2,
          actualHours: 1,
          blocker: '',
          done: false,
          ownerId,
          verification: 'VERIFIED',
          ownerRequestedAt: new Date('2026-11-24T02:00:00.000Z'),
          ownerRepliedAt: new Date('2026-11-24T04:00:00.000Z'),
          ownerReplyById: pmId,
        },
      });

      const normalOpenTask = await prisma.sprintTask.create({
        data: {
          workspaceId,
          userId: actorUserId,
          date: sourceDate,
          title: 'Normal open task',
          description: 'Should carry forward',
          plannedHours: 3,
          actualHours: 0,
          blocker: '',
          done: false,
        },
      });

      const carriedResult = await service.carryForward(actor, '2026-11-25');
      const carriedTitles = carriedResult.carried.map((t) => t.title);
      expect(carriedTitles).toContain('Normal open task');
      expect(carriedTitles).not.toContain('Answered open task');

      await expect(
        service.updateTask(actor, answeredOpenTask.id, { title: 'Updated title' }),
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR' satisfies SprintError['code'],
      });

      await expect(
        service.updateTask(actor, normalOpenTask.id, { title: 'Updated normal task' }),
      ).resolves.toMatchObject({
        title: 'Updated normal task',
      });
    },
    30000,
  );

  it(
    'saves a task with an owner without asking for verification, and carries it forward the same way',
    async () => {
      const created = await service.createTask(actor, {
        title: 'Task for an owner',
        description: 'Done for the owner',
        date: '2026-11-24',
        plannedHours: 2,
        category: 'SBU',
        ownerId,
      });
      expect(created.ownerId).toBe(ownerId);

      const saved = await prisma.sprintTask.findUniqueOrThrow({ where: { id: created.id } });
      expect(saved.verification).toBeNull();
      expect(saved.ownerRequestedAt).toBeNull();

      const carried = await service.carryForward(actor, '2026-11-25');
      const copy = await prisma.sprintTask.findFirstOrThrow({ where: { carriedFromId: created.id } });
      expect(carried.carried.map((task) => task.title)).toContain('Task for an owner');
      expect(copy.ownerId).toBe(ownerId);
      expect(copy.verification).toBeNull();
      expect(copy.ownerRequestedAt).toBeNull();
    },
    30000,
  );
});
