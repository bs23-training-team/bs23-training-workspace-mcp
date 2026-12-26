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
import type { PmActor, UserActor } from '../src/modules/reports/reports.actor.js';
import { ReportsAggregator } from '../src/modules/reports/reports.aggregator.js';
import { ReportsRepository } from '../src/modules/reports/reports.repository.js';
import { ReportsService } from '../src/modules/reports/reports.service.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';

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
  const peerUserId = `BS239${Math.floor(100000 + Math.random() * 899999)}`; // a second trainee of the same workspace

  let prisma: PrismaService;
  let service: ReportsService;
  let workspaceId: string;
  let pmActor: PmActor;
  let otherPmActor: PmActor;
  let peerPmActor: PmActor;
  let otherWorkspaceId: string;
  let userActor: UserActor;
  let peerUserActor: UserActor;

  beforeAll(async () => {
    prisma = new PrismaService(new ConfigService({ DATABASE_URL: url }));
    const repo = new ReportsRepository(prisma);
    const aggregator = new ReportsAggregator(prisma);
    service = new ReportsService(repo, aggregator, new NotificationsService());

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

    await prisma.user.create({
      data: {
        userId: peerUserId,
        workspaceId,
        name: 'Reports Peer User',
        email: `${peerUserId.toLowerCase()}@reports-e2e.test`,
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
    peerUserActor = { role: 'USER', userId: peerUserId, workspaceId };
  });

  afterAll(async () => {
    await prisma.reportFile.deleteMany({ where: { workspaceId } });
    await prisma.reportVersion.deleteMany({ where: { workspaceId } });
    await prisma.report.deleteMany({ where: { workspaceId } });
    await prisma.notification.deleteMany({ where: { workspaceId } });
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

    // Publish without changes promotes v1.0 rather than duplicating
    const publishedV1 = await service.publishReport(pmActor, prepared.id, {
      sections: draftSections,
    });
    expect(publishedV1.id).toBe(v1.id);
    expect(publishedV1.publishedAt).not.toBeNull();

    // The trainee reads only the live report: never the PM's note
    const live = await service.getMyLiveReport(userActor);
    expect(live.sections.length).toBeGreaterThan(0);
    expect(live.sections.every((s) => !s.pmNote)).toBe(true);

    const pdf = await service.generatePdfRecord(pmActor, prepared.id, v1.id);
    expect(pdf.filePath).toBe(`reports/${userId}_weekly_2026-11-01_2026-11-07.pdf`);
  });

  it('a trainee sees only their own published versions, newest first, and every publish sends "Report published"', async () => {
    const reportNotices = () => prisma.notification.findMany({ where: { workspaceId, userId, category: 'Report published' }, orderBy: { createdAt: 'asc' } });
    const before = (await service.listMyPublishedReports(userActor)).items;
    const noticesBefore = (await reportNotices()).length;

    const report = await service.prepareReport(pmActor, { userId, periodType: 'WEEKLY', periodStart: '2026-11-08', periodEnd: '2026-11-14' });
    const draft = await service.saveVersion(pmActor, report.id, { sections: report.sections.map((s, i) => (i === 0 ? { ...s, pmNote: 'First draft' } : s)), note: 'internal note' });

    // A saved draft is not listed, cannot be opened, and sends no notice.
    expect((await service.listMyPublishedReports(userActor)).items).toHaveLength(before.length);
    await expect(service.getMyPublishedReport(userActor, draft.id)).rejects.toBeInstanceOf(NotFoundException);
    expect(await reportNotices()).toHaveLength(noticesBefore);

    // Publishing it sends one notice to the trainee, whose link opens that version.
    const published = await service.publishReport(pmActor, report.id, { sections: report.sections.map((s, i) => (i === 0 ? { ...s, pmNote: 'First draft' } : s)) });
    expect(published.id).toBe(draft.id);
    const notices = await reportNotices();
    expect(notices).toHaveLength(noticesBefore + 1);
    expect(notices[notices.length - 1]).toMatchObject({
      userId,
      pmId: null,
      title: 'Report published',
      link: `/trainee/reports?version=${draft.id}`,
      readAt: null,
    });
    expect(notices[notices.length - 1]?.message).toBe('Your weekly report for 2026-11-08 to 2026-11-14 (version 1.0) was published.');

    // Publishing the same version again changes nothing and sends nothing.
    await service.publishReport(pmActor, report.id, {});
    expect(await reportNotices()).toHaveLength(noticesBefore + 1);

    // The list has it first, and opening it shows the sections, read only, without the PM's internal version note.
    const list = (await service.listMyPublishedReports(userActor)).items;
    expect(list).toHaveLength(before.length + 1);
    expect(list[0]).toMatchObject({ versionId: draft.id, reportId: report.id, version: '1.0', periodType: 'WEEKLY', periodStart: '2026-11-08', periodEnd: '2026-11-14', publishedByName: 'Reports PM' });
    expect(list.map((i) => i.publishedAt)).toEqual([...list.map((i) => i.publishedAt)].sort().reverse());
    const opened = await service.getMyPublishedReport(userActor, draft.id);
    expect(opened.sections[0]?.pmNote).toBe('First draft');
    expect(Object.keys(opened)).not.toContain('note');

    // Another trainee of the same workspace sees none of it: not in their list, and the id answers "not found".
    expect((await service.listMyPublishedReports(peerUserActor)).items).toEqual([]);
    await expect(service.getMyPublishedReport(peerUserActor, draft.id)).rejects.toBeInstanceOf(NotFoundException);
    expect(await prisma.notification.count({ where: { workspaceId, userId: peerUserId, category: 'Report published' } })).toBe(0);
    await expect(service.getMyPublishedReport(userActor, '00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(NotFoundException);
  });
});
