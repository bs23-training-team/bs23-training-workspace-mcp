import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { REPORT_SECTION_NAMES, type ReportSectionData } from '@bs23/contracts';
import type { PmActor, UserActor } from './reports.actor.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ReportsAggregator } from './reports.aggregator.js';
import { ReportsRepository } from './reports.repository.js';
import { ReportsService } from './reports.service.js';

function makeSections(pmNote = ''): ReportSectionData[] {
  return REPORT_SECTION_NAMES.map((name) => ({
    name,
    lines: [{ label: 'Summary', value: 'Data unavailable for this period', source: 'unavailable' }],
    pmNote,
  }));
}

describe('ReportsService', () => {
  const pmActor: PmActor = { role: 'PM', pmId: 'PM001', workspaceId: 'ws-1' };
  const userActor: UserActor = { role: 'USER', userId: 'BS23001', workspaceId: 'ws-1' };

  const repo = {
    findScopedUser: vi.fn(),
    findOwnUser: vi.fn(),
    findReportByPeriod: vi.fn(),
    findScopedReportById: vi.fn(),
    createReport: vi.fn(),
    createVersionAndUpdateReport: vi.fn(),
    markVersionPublished: vi.fn(),
    findVersionForReport: vi.fn(),
    createReportFile: vi.fn(),
    findPublishedVersionsOf: vi.fn(),
    findPublishedVersionOf: vi.fn(),
  };

  const notifications = { notifyUser: vi.fn() };

  const aggregator = {
    buildEvidence: vi.fn(),
  };

  let service: ReportsService;

  beforeEach(async () => {
    vi.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        ReportsService,
        { provide: ReportsRepository, useValue: repo },
        { provide: ReportsAggregator, useValue: aggregator },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();
    service = moduleRef.get(ReportsService);
  });

  it('rejects PM access to a user outside their scope (FR-ROLE-02)', async () => {
    repo.findScopedUser.mockResolvedValue(null);
    await expect(
      service.getPmReport(pmActor, {
        userId: 'BS23999',
        periodType: 'WEEKLY',
        periodStart: '2026-11-02',
        periodEnd: '2026-11-08',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('creates a new draft version v2.0 on save without publishing (US-82)', async () => {
    const sections = makeSections('Good progress');
    repo.findScopedReportById.mockResolvedValue({
      id: 'rep-1',
      userId: 'BS23001',
      periodType: 'WEEKLY',
      periodStart: new Date('2026-11-02'),
      periodEnd: new Date('2026-11-08'),
      sections: makeSections(),
      reportVersions: [{ id: 'v1', version: '1.0', sections: makeSections(), publishedAt: null }],
    });
    repo.createVersionAndUpdateReport.mockResolvedValue({
      id: 'v2',
      version: '2.0',
      note: 'Updated notes',
      sections,
      savedById: 'PM001',
      savedBy: { name: 'Sarah' },
      savedAt: new Date('2026-11-20T10:00:00Z'),
      publishedById: null,
      publishedBy: null,
      publishedAt: null,
    });

    const result = await service.saveVersion(pmActor, 'rep-1', {
      sections,
      note: 'Updated notes',
    });

    expect(result.version).toBe('2.0');
    expect(result.publishedAt).toBeNull();
    expect(repo.createVersionAndUpdateReport).toHaveBeenCalledWith(
      expect.objectContaining({ version: '2.0', publishNow: false }),
    );
  });

  it('publishes latest saved version without creating a duplicate when content is unchanged (US-84)', async () => {
    const sections = makeSections('Final note');
    repo.findScopedReportById.mockResolvedValue({
      id: 'rep-1',
      userId: 'BS23001',
      periodType: 'WEEKLY',
      periodStart: new Date('2026-11-02'),
      periodEnd: new Date('2026-11-08'),
      sections,
      reportVersions: [{ id: 'v1', version: '1.0', sections, publishedAt: null }],
    });
    repo.markVersionPublished.mockResolvedValue({
      id: 'v1',
      version: '1.0',
      note: null,
      sections,
      savedById: 'PM001',
      savedBy: { name: 'Sarah' },
      savedAt: new Date('2026-11-20T09:00:00Z'),
      publishedById: 'PM001',
      publishedBy: { name: 'Sarah' },
      publishedAt: new Date('2026-11-20T10:00:00Z'),
    });

    const result = await service.publishReport(pmActor, 'rep-1', { sections });

    expect(repo.createVersionAndUpdateReport).not.toHaveBeenCalled();
    expect(repo.markVersionPublished).toHaveBeenCalledWith('v1', 'PM001', expect.any(Function));
    expect(result.version).toBe('1.0');
    expect(result.publishedAt).not.toBeNull();
  });

  it('creates and publishes a new version when content changed before publish (FR-RPT-06)', async () => {
    const oldSections = makeSections('Draft 1');
    const newSections = makeSections('Edited before publish');
    repo.findScopedReportById.mockResolvedValue({
      id: 'rep-1',
      userId: 'BS23001',
      periodType: 'WEEKLY',
      periodStart: new Date('2026-11-02'),
      periodEnd: new Date('2026-11-08'),
      sections: oldSections,
      reportVersions: [{ id: 'v1', version: '1.0', sections: oldSections, publishedAt: null }],
    });
    repo.createVersionAndUpdateReport.mockResolvedValue({
      id: 'v2',
      version: '2.0',
      note: null,
      sections: newSections,
      savedById: 'PM001',
      savedBy: { name: 'Sarah' },
      savedAt: new Date('2026-11-20T10:00:00Z'),
      publishedById: 'PM001',
      publishedBy: { name: 'Sarah' },
      publishedAt: new Date('2026-11-20T10:00:00Z'),
    });

    const result = await service.publishReport(pmActor, 'rep-1', { sections: newSections });

    expect(repo.createVersionAndUpdateReport).toHaveBeenCalledWith(
      expect.objectContaining({ version: '2.0', publishNow: true }),
    );
    expect(result.version).toBe('2.0');
    expect(result.publishedAt).not.toBeNull();
  });

  it('generates PDF metadata with the PRD filename format (FR-RPT-05)', async () => {
    repo.findScopedReportById.mockResolvedValue({
      id: 'rep-1',
      userId: 'BS23001',
      periodType: 'MONTHLY',
      periodStart: new Date('2026-11-01'),
      periodEnd: new Date('2026-11-30'),
      reportVersions: [],
    });
    repo.findVersionForReport.mockResolvedValue({ id: 'v1' });
    repo.createReportFile.mockResolvedValue({
      id: 'file-1',
      versionId: 'v1',
      filePath: 'reports/BS23001_monthly_2026-11-01_2026-11-30.pdf',
      generatedById: 'PM001',
      generatedAt: new Date('2026-11-20T10:00:00Z'),
    });

    const file = await service.generatePdfRecord(pmActor, 'rep-1', 'v1');
    expect(file.filePath).toBe('reports/BS23001_monthly_2026-11-01_2026-11-30.pdf');
  });

  describe('the "Report published" notice', () => {
    const report = {
      id: 'rep-1',
      userId: 'BS23001',
      periodType: 'WEEKLY',
      periodStart: new Date('2026-11-02'),
      periodEnd: new Date('2026-11-08'),
    };
    const tx = { notification: {} };

    it('is sent to the trainee, in the publishing transaction, when a saved version is published', async () => {
      const sections = makeSections('Final note');
      repo.findScopedReportById.mockResolvedValue({ ...report, sections, reportVersions: [{ id: 'v1', version: '1.0', sections, publishedAt: null }] });
      repo.markVersionPublished.mockImplementation(async (_id: string, _pm: string, onPublished: (t: unknown, v: unknown) => Promise<void>) => {
        await onPublished(tx, { id: 'v1', version: '1.0' });
        return { id: 'v1', version: '1.0', note: null, sections, savedById: 'PM001', savedBy: { name: 'Sarah' }, savedAt: new Date(), publishedById: 'PM001', publishedBy: { name: 'Sarah' }, publishedAt: new Date() };
      });
      await service.publishReport(pmActor, 'rep-1', { sections });
      expect(notifications.notifyUser).toHaveBeenCalledTimes(1);
      expect(notifications.notifyUser).toHaveBeenCalledWith(tx, {
        workspaceId: 'ws-1',
        userId: 'BS23001',
        category: 'Report published',
        title: 'Report published',
        message: 'Your weekly report for 2026-11-02 to 2026-11-08 (version 1.0) was published.',
        link: '/trainee/reports?version=v1',
      });
    });

    it('is sent for a version created and published at once, with that version in the link', async () => {
      const oldSections = makeSections('Draft');
      const newSections = makeSections('Edited');
      repo.findScopedReportById.mockResolvedValue({ ...report, sections: oldSections, reportVersions: [{ id: 'v1', version: '1.0', sections: oldSections, publishedAt: null }] });
      repo.createVersionAndUpdateReport.mockImplementation(async (params: { onPublished: (t: unknown, v: unknown) => Promise<void> }) => {
        await params.onPublished(tx, { id: 'v2', version: '2.0' });
        return { id: 'v2', version: '2.0', note: null, sections: newSections, savedById: 'PM001', savedBy: { name: 'Sarah' }, savedAt: new Date(), publishedById: 'PM001', publishedBy: { name: 'Sarah' }, publishedAt: new Date() };
      });
      await service.publishReport(pmActor, 'rep-1', { sections: newSections });
      expect(notifications.notifyUser).toHaveBeenCalledWith(tx, expect.objectContaining({ link: '/trainee/reports?version=v2', message: expect.stringContaining('(version 2.0)') }));
    });

    it('is not sent when the version was already published', async () => {
      const sections = makeSections('Final note');
      repo.findScopedReportById.mockResolvedValue({
        ...report,
        sections,
        reportVersions: [{ id: 'v1', version: '1.0', sections, publishedAt: new Date(), savedBy: { name: 'Sarah' }, publishedBy: { name: 'Sarah' }, savedAt: new Date(), savedById: 'PM001', publishedById: 'PM001', note: null }],
      });
      await service.publishReport(pmActor, 'rep-1', { sections });
      expect(repo.markVersionPublished).not.toHaveBeenCalled();
      expect(repo.createVersionAndUpdateReport).not.toHaveBeenCalled();
      expect(notifications.notifyUser).not.toHaveBeenCalled();
    });

    it('is not sent when a version is only saved', async () => {
      const sections = makeSections('x');
      repo.findScopedReportById.mockResolvedValue({ ...report, sections, reportVersions: [] });
      repo.createVersionAndUpdateReport.mockResolvedValue({ id: 'v1', version: '1.0', note: null, sections, savedById: 'PM001', savedBy: { name: 'Sarah' }, savedAt: new Date(), publishedById: null, publishedBy: null, publishedAt: null });
      await service.saveVersion(pmActor, 'rep-1', { sections });
      expect(notifications.notifyUser).not.toHaveBeenCalled();
    });
  });

  describe('the published reports of the signed-in user', () => {
    const row = (id: string, version: string, publishedAt: string) => ({
      id,
      reportId: 'rep-1',
      version,
      sections: makeSections('Well done'),
      publishedAt: new Date(publishedAt),
      publishedBy: { name: 'Sarah' },
      report: { id: 'rep-1', periodType: 'WEEKLY', periodStart: new Date('2026-11-02'), periodEnd: new Date('2026-11-08') },
    });

    it('lists them as the repository gives them (newest first), for the user of the token only', async () => {
      repo.findPublishedVersionsOf.mockResolvedValue([row('v2', '2.0', '2026-11-21T10:00:00Z'), row('v1', '1.0', '2026-11-20T10:00:00Z')]);
      const list = await service.listMyPublishedReports(userActor);
      expect(repo.findPublishedVersionsOf).toHaveBeenCalledWith('ws-1', 'BS23001');
      expect(list.items.map((i) => [i.versionId, i.version, i.periodType, i.periodStart, i.periodEnd, i.publishedAt, i.publishedByName])).toEqual([
        ['v2', '2.0', 'WEEKLY', '2026-11-02', '2026-11-08', '2026-11-21T10:00:00.000Z', 'Sarah'],
        ['v1', '1.0', 'WEEKLY', '2026-11-02', '2026-11-08', '2026-11-20T10:00:00.000Z', 'Sarah'],
      ]);
      expect(JSON.stringify(list)).not.toContain('Well done'); // the list has no sections
    });

    it('lists nothing when no version was published', async () => {
      repo.findPublishedVersionsOf.mockResolvedValue([]);
      expect(await service.listMyPublishedReports(userActor)).toEqual({ items: [] });
    });

    it('opens one published version with its sections and no PM-only fields (the version note, who saved it)', async () => {
      repo.findPublishedVersionOf.mockResolvedValue({ ...row('v2', '2.0', '2026-11-21T10:00:00Z'), note: 'internal note', savedById: 'PM001' });
      const opened = await service.getMyPublishedReport(userActor, 'v2');
      expect(repo.findPublishedVersionOf).toHaveBeenCalledWith('ws-1', 'BS23001', 'v2');
      expect(opened).toMatchObject({ versionId: 'v2', version: '2.0', reportId: 'rep-1' });
      expect(opened.sections).toHaveLength(REPORT_SECTION_NAMES.length);
      expect(Object.keys(opened)).not.toContain('note');
      expect(Object.keys(opened)).not.toContain('savedById');
    });

    it('is not found for a version that is not the user\'s own published one: a draft, another user\'s, another workspace\'s', async () => {
      repo.findPublishedVersionOf.mockResolvedValue(null);
      await expect(service.getMyPublishedReport(userActor, 'someone-elses')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('getMyLiveReport', () => {
    it('shows only the own skill, course and XP sections for the signed-in user, never PM feedback', async () => {
      repo.findOwnUser.mockResolvedValue({ onboardDate: new Date('2026-10-01T00:00:00.000Z'), departureDate: null });
      aggregator.buildEvidence.mockResolvedValue({ sections: makeSections('secret PM note'), visualSummary: {} });

      const report = await service.getMyLiveReport(userActor);

      expect(report.sections.map((s) => s.name)).toEqual(['Skill analysis result', 'Courses result', 'Gamification']);
      expect(report.periodStart).toBe('2026-10-01');
      // identity comes from the actor, never from a request value
      expect(repo.findOwnUser).toHaveBeenCalledWith('ws-1', 'BS23001');
      expect(aggregator.buildEvidence).toHaveBeenCalledWith(expect.objectContaining({ userId: 'BS23001', workspaceId: 'ws-1' }));
    });

    it('is not found for an unknown user', async () => {
      repo.findOwnUser.mockResolvedValue(null);
      await expect(service.getMyLiveReport(userActor)).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
