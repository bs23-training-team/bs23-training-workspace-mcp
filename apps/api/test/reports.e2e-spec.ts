/**
 * E08 Reports module against a REAL PostgreSQL database (unit tests mock Prisma).
 *
 * NOT RUN BY DEFAULT. Point it at a throw-away TEST database:
 *
 *   TEST_DATABASE_URL="postgresql://.../bs23_test" E2E_CONFIRM_TEST_DB=yes \
 *     pnpm --filter api test:e2e
 */
import { randomBytes } from 'node:crypto';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { MailService } from '../src/modules/reports/mail.service.js';
import type { PmActor, UserActor } from '../src/modules/reports/reports.actor.js';
import { ReportsAggregator } from '../src/modules/reports/reports.aggregator.js';
import { ReportsRepository } from '../src/modules/reports/reports.repository.js';
import { ReportsService } from '../src/modules/reports/reports.service.js';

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

suite('reports against real PostgreSQL', () => {
  const run = randomBytes(3).toString('hex');
  const pmId = `PM9${Math.floor(100000 + Math.random() * 899999)}`;
  const otherPmId = `PM9${Math.floor(100000 + Math.random() * 899999)}`; // a PM of ANOTHER workspace
  const peerPmId = `PM9${Math.floor(100000 + Math.random() * 899999)}`; // a second PM of the SAME workspace
  const userId = `BS239${Math.floor(100000 + Math.random() * 899999)}`;

  let prisma: PrismaService;
  let service: ReportsService;
  let workspaceId: string;
  let pmActor: PmActor;
  let otherPmActor: PmActor;
  let peerPmActor: PmActor;
  let otherWorkspaceId: string;
  let userActor: UserActor;

  beforeAll(async () => {
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: url }));
    const repo = new ReportsRepository(prisma);
    const aggregator = new ReportsAggregator(prisma);
    const mail = new MailService(prisma);
    service = new ReportsService(repo, aggregator, mail);

    workspaceId = (
      await prisma.workspace.create({
        data: { name: `reports e2e ${run}`, slug: `reports-e2e-${run}` },
      })
    ).id;

    otherWorkspaceId = (
      await prisma.workspace.create({
        data: { name: `reports e2e other ${run}`, slug: `reports-e2e-other-${run}` },
      })
    ).id;

    await prisma.pm.createMany({
      data: [
        { pmId, workspaceId, name: 'Reports PM', email: `${pmId.toLowerCase()}@reports-e2e.test` },
        { pmId: peerPmId, workspaceId, name: 'Peer PM', email: `${peerPmId.toLowerCase()}@reports-e2e.test` },
        {
          pmId: otherPmId,
          workspaceId: otherWorkspaceId,
          name: 'Other PM',
          email: `${otherPmId.toLowerCase()}@reports-e2e.test`,
        },
      ],
    });

    await prisma.user.create({
      data: {
        userId,
        workspaceId,
        name: 'Reports User',
        email: `${userId.toLowerCase()}@reports-e2e.test`,
        emailVerified: true,
        resource: 'TRAINEE',
        pmId,
        position: 'BACKEND',
        attendanceMode: 'ONLINE',
        onboardDate: new Date('2026-10-01T00:00:00.000Z'),
      },
    });

    pmActor = { role: 'PM', pmId, workspaceId };
    peerPmActor = { role: 'PM', pmId: peerPmId, workspaceId };
    otherPmActor = { role: 'PM', pmId: otherPmId, workspaceId: otherWorkspaceId };
    userActor = { role: 'USER', userId, workspaceId };
  });

  afterAll(async () => {
    await prisma.mailAttempt.deleteMany({ where: { workspaceId } });
    await prisma.mailDelivery.deleteMany({ where: { workspaceId } });
    await prisma.reportFile.deleteMany({ where: { workspaceId } });
    await prisma.reportVersion.deleteMany({ where: { workspaceId } });
    await prisma.report.deleteMany({ where: { workspaceId } });
    await prisma.user.deleteMany({ where: { workspaceId } });
    await prisma.pm.deleteMany({ where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } } });
    await prisma.workspace.deleteMany({ where: { id: { in: [workspaceId, otherWorkspaceId] } } });
    await prisma.$disconnect();
  });

  it('prepares, versions, publishes, records PDF & mail, and hides drafts from the trainee', async () => {
    await expect(
      service.getPmReport(otherPmActor, {
        userId,
        periodType: 'WEEKLY',
        periodStart: '2026-11-01',
        periodEnd: '2026-11-07',
      }),
    ).rejects.toThrow(ForbiddenException);

    const prepared = await service.prepareReport(pmActor, {
      userId,
      periodType: 'WEEKLY',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-07',
    });

    // A second PM of the same workspace reads the report of a user they did not create; a PM of another workspace cannot.
    const asPeer = await service.getPmReport(peerPmActor, {
      userId,
      periodType: 'WEEKLY',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-07',
    });
    expect(asPeer).toBeDefined();

    const draftSections = prepared.sections.map((s, idx) =>
      idx === 0 ? { ...s, pmNote: 'Draft note 1' } : s,
    );
    const v1 = await service.saveVersion(pmActor, prepared.id, {
      sections: draftSections,
      note: 'Initial draft',
    });
    expect(v1.version).toBe('1.0');
    expect(v1.publishedAt).toBeNull();

    // Drafts must not be visible to the trainee
    expect(await service.listMyPublishedReports(userActor)).toEqual([]);
    await expect(service.getMyPublishedReport(userActor, v1.id)).rejects.toThrow(NotFoundException);

    // Publish without changes promotes v1.0 rather than duplicating
    const publishedV1 = await service.publishReport(pmActor, prepared.id, {
      sections: draftSections,
    });
    expect(publishedV1.id).toBe(v1.id);
    expect(publishedV1.publishedAt).not.toBeNull();

    const myReports = await service.listMyPublishedReports(userActor);
    expect(myReports).toHaveLength(1);
    expect(myReports[0]?.versionId).toBe(v1.id);

    const myDetail = await service.getMyPublishedReport(userActor, v1.id);
    expect(myDetail.sections[0]?.pmNote).toBe('Draft note 1');

    const pdf = await service.generatePdfRecord(pmActor, prepared.id, v1.id);
    expect(pdf.filePath).toBe(`reports/${userId}_weekly_2026-11-01_2026-11-07.pdf`);

    const delivery = await service.emailReport(pmActor, prepared.id, {
      reportVersionId: v1.id,
      recipient: 'hr@bs23.test',
      subject: 'Weekly Report',
      message: 'Please review',
    });
    expect(delivery.status).toBe('QUEUED');
    expect(delivery.attempts).toBe(1);

    const retried = await service.retryReportEmail(pmActor, prepared.id, delivery.id);
    expect(retried.attempts).toBe(2);
    expect(retried.mailAttempts).toHaveLength(2);
  });
});
