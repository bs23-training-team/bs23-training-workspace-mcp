import { BadRequestException } from '@nestjs/common';
import { NotificationPreferenceService, hiddenCategoriesOf } from '../../../../src/modules/notifications/notification-preference.service.js';

const PM = { workspaceId: 'ws1', pmId: 'PM001' };

describe('hiddenCategoriesOf', () => {
  it('is empty when no group is switched off', () => {
    expect(hiddenCategoriesOf([])).toEqual([]);
  });

  it('gives every type of a switched-off group (the assessment group has several)', () => {
    expect(hiddenCategoriesOf(['Skill analysis assessment']).sort()).toEqual(
      ['Assessment', 'Assessment result', 'Retake decided', 'Skill report submitted'].sort(),
    );
  });

  it('a group of one type gives that type', () => {
    expect(hiddenCategoriesOf(['Course request'])).toEqual(['Course request']);
  });

  it('never hides an always-shown type, even when its group is switched off', () => {
    expect(hiddenCategoriesOf(['Account security'])).toEqual([]);
  });

  it('ignores a name that is not a group', () => {
    expect(hiddenCategoriesOf(['Nothing like it'])).toEqual([]);
  });
});

describe('NotificationPreferenceService', () => {
  const prisma = { notificationPreference: { findMany: vi.fn(), upsert: vi.fn() } };
  const service = new NotificationPreferenceService(prisma as never);

  beforeEach(() => {
    prisma.notificationPreference.findMany.mockReset().mockResolvedValue([]);
    prisma.notificationPreference.upsert.mockReset().mockResolvedValue({});
  });

  it('lists the seven check boxes of a PM, all on when nothing is saved', async () => {
    const { items } = await service.list(PM);
    expect(items.map((i) => i.group)).toEqual([
      'Account security',
      'Skill analysis assessment',
      'Course request',
      'Leave requested',
      'Suspicious kudos',
      'Engagement drop',
      'Progress Check',
    ]);
    expect(items.every((i) => i.enabled)).toBe(true);
    expect(items.find((i) => i.group === 'Account security')!.locked).toBe(true);
    expect(items.find((i) => i.group === 'Course request')!.locked).toBe(false);
    expect(prisma.notificationPreference.findMany.mock.calls[0][0].where).toEqual({ workspaceId: 'ws1', pmId: 'PM001' });
  });

  it('shows a saved switch-off, and a locked box stays on whatever is saved', async () => {
    prisma.notificationPreference.findMany.mockResolvedValue([
      { category: 'Skill analysis assessment', enabled: false },
      { category: 'Account security', enabled: false },
    ]);
    const { items } = await service.list(PM);
    expect(items.find((i) => i.group === 'Skill analysis assessment')!.enabled).toBe(false);
    expect(items.find((i) => i.group === 'Account security')!.enabled).toBe(true);
    expect(items.find((i) => i.group === 'Course request')!.enabled).toBe(true);
  });

  it('saves one switch for the PM only, with the group name in category', async () => {
    await service.set(PM, 'Course request', false);
    expect(prisma.notificationPreference.upsert).toHaveBeenCalledWith({
      where: { pmId_category: { pmId: 'PM001', category: 'Course request' } },
      create: { workspaceId: 'ws1', pmId: 'PM001', category: 'Course request', enabled: false },
      update: { enabled: false },
    });
  });

  it('refuses a name that is not one of the check boxes and saves nothing', async () => {
    await expect(service.set(PM, 'Level up', false)).rejects.toBeInstanceOf(BadRequestException); // a user-only type has no box
    await expect(service.set(PM, 'whatever', true)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.notificationPreference.upsert).not.toHaveBeenCalled();
  });

  it('refuses to switch a locked box off, and saves nothing', async () => {
    await expect(service.set(PM, 'Account security', false)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.notificationPreference.upsert).not.toHaveBeenCalled();
  });

  it('answers the list after the change', async () => {
    prisma.notificationPreference.findMany.mockResolvedValue([{ category: 'Course request', enabled: false }]);
    const { items } = await service.set(PM, 'Course request', false);
    expect(items.find((i) => i.group === 'Course request')!.enabled).toBe(false);
  });

  it('gives the groups a PM switched off', async () => {
    prisma.notificationPreference.findMany.mockResolvedValue([{ category: 'Course request' }]);
    await expect(service.switchedOffGroups(PM)).resolves.toEqual(['Course request']);
    expect(prisma.notificationPreference.findMany.mock.calls[0][0].where).toEqual({ workspaceId: 'ws1', pmId: 'PM001', enabled: false });
  });
});
