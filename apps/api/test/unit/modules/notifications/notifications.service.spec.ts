import { NOTIFICATION_TYPES } from '@bs23/contracts';
import { NotificationsService } from '../../../../src/modules/notifications/notifications.service.js';

describe('NotificationsService', () => {
  const create = vi.fn();
  const db = { notification: { create } } as never;
  const service = new NotificationsService();

  beforeEach(() => {
    create.mockReset().mockResolvedValue({});
  });

  it('notifyPm writes a row for the PM only (no userId)', async () => {
    await service.notifyPm(db, {
      workspaceId: 'ws1',
      pmId: 'PM001',
      category: 'Assessment',
      title: 'About you submitted',
      message: 'Rafi submitted the form.',
      link: '/pm/assessment/intakes/1',
    });
    expect(create).toHaveBeenCalledWith({
      data: {
        workspaceId: 'ws1',
        pmId: 'PM001',
        category: 'Assessment',
        title: 'About you submitted',
        message: 'Rafi submitted the form.',
        link: '/pm/assessment/intakes/1',
      },
    });
    expect(create.mock.calls[0][0].data).not.toHaveProperty('userId');
  });

  it('notifyAllPms writes one row per PM of that workspace only, and returns how many', async () => {
    const findMany = vi.fn().mockResolvedValue([{ pmId: 'PM001' }, { pmId: 'PM002' }]);
    const many = { notification: { create }, pm: { findMany } } as never;
    const sent = await service.notifyAllPms(many, {
      workspaceId: 'ws1',
      category: 'Assessment',
      title: 'About you submitted',
      message: 'Rafi submitted the form.',
      link: '/pm/assessment/intakes/1',
    });
    expect(sent).toBe(2);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: 'ws1' } }));
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls.map((c) => c[0].data.pmId)).toEqual(['PM001', 'PM002']);
    for (const c of create.mock.calls) {
      expect(c[0].data.workspaceId).toBe('ws1');
      expect(c[0].data).not.toHaveProperty('userId');
    }
  });

  it('notifyAllPms writes nothing when the workspace has no PM', async () => {
    const many = { notification: { create }, pm: { findMany: vi.fn().mockResolvedValue([]) } } as never;
    const sent = await service.notifyAllPms(many, { workspaceId: 'ws1', category: 'Assessment', title: 't', message: 'm', link: '/x' });
    expect(sent).toBe(0);
    expect(create).not.toHaveBeenCalled();
  });

  it('notifyUser writes a row for the user only (no pmId)', async () => {
    await service.notifyUser(db, {
      workspaceId: 'ws1',
      userId: 'BS23001',
      category: 'Leave decided',
      title: 'Leave approved',
      message: 'Your leave on 5-6 Dec was approved.',
      link: '/trainee/attendance',
    });
    expect(create.mock.calls[0][0].data).toEqual({
      workspaceId: 'ws1',
      userId: 'BS23001',
      category: 'Leave decided',
      title: 'Leave approved',
      message: 'Your leave on 5-6 Dec was approved.',
      link: '/trainee/attendance',
    });
    expect(create.mock.calls[0][0].data).not.toHaveProperty('pmId');
  });

  it('a notice about a retake request keeps its id (so the bell does not also work the same decision out), and other notices have none', async () => {
    await service.notifyUser(db, {
      workspaceId: 'ws1',
      userId: 'BS23001',
      category: 'Retake decided',
      title: 'Retake decided',
      message: 'Your PM declined your assessment retake request.',
      link: '/trainee/skill-analysis',
      retakeRequestId: 'R1',
    });
    expect(create.mock.calls[0][0].data).toMatchObject({ category: 'Retake decided', userId: 'BS23001', retakeRequestId: 'R1' });

    await service.notifyUser(db, { workspaceId: 'ws1', userId: 'BS23001', category: 'Leave decided', title: 't', message: 'm' });
    expect(create.mock.calls[1][0].data).not.toHaveProperty('retakeRequestId');
  });

  it('a notice without a link is saved with link null', async () => {
    await service.notifyUser(db, { workspaceId: 'ws1', userId: 'BS23001', category: 'Level up', title: 'Level up', message: 'Builder' });
    expect(create.mock.calls[0][0].data.link).toBeNull();
  });

  it('a type for both audiences works for a PM and for a user', async () => {
    await service.notifyPm(db, { workspaceId: 'ws1', pmId: 'PM001', category: 'Account security', title: 't', message: 'm' });
    await service.notifyUser(db, { workspaceId: 'ws1', userId: 'BS23001', category: 'Account security', title: 't', message: 'm' });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('lets a database error through, so the caller transaction rolls back', async () => {
    const failure = new Error('db down');
    create.mockImplementation(async () => {
      throw failure;
    });
    let caught: unknown;
    try {
      await service.notifyUser(db, { workspaceId: 'ws1', userId: 'BS23001', category: 'Level up', title: 't', message: 'm' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBe(failure);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('refuses a user-only type for a PM and saves nothing', async () => {
    await expect(
      service.notifyPm(db, { workspaceId: 'ws1', pmId: 'PM001', category: 'Level up', title: 't', message: 'm' }),
    ).rejects.toThrow(/Level up.*users/);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a PM-only type for a user and saves nothing', async () => {
    await expect(
      service.notifyUser(db, { workspaceId: 'ws1', userId: 'BS23001', category: 'Suspicious kudos', title: 't', message: 'm' }),
    ).rejects.toThrow(/Suspicious kudos.*PMs/);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a name that is not in the list and saves nothing', async () => {
    await expect(
      service.notifyUser(db, { workspaceId: 'ws1', userId: 'BS23001', category: 'Some new thing' as never, title: 't', message: 'm' }),
    ).rejects.toThrow(/Unknown notification type/);
    expect(create).not.toHaveBeenCalled();
  });

  it('every type of the list can be sent to the audience it names', async () => {
    for (const type of NOTIFICATION_TYPES) {
      if (type.audience !== 'USER') {
        await service.notifyPm(db, { workspaceId: 'ws1', pmId: 'PM001', category: type.category, title: 't', message: 'm' });
      }
      if (type.audience !== 'PM') {
        await service.notifyUser(db, { workspaceId: 'ws1', userId: 'BS23001', category: type.category, title: 't', message: 'm' });
      }
    }
    expect(create).toHaveBeenCalledTimes(NOTIFICATION_TYPES.reduce((n, t) => n + (t.audience === 'BOTH' ? 2 : 1), 0));
  });

  it('the list is sound: every category is unique and has a group', () => {
    const names = NOTIFICATION_TYPES.map((t) => t.category);
    expect(new Set(names).size).toBe(names.length);
    for (const type of NOTIFICATION_TYPES) expect(type.group.length).toBeGreaterThan(0);
  });
});
