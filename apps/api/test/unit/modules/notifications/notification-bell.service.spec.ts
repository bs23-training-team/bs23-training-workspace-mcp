import { NotFoundException } from '@nestjs/common';
import { MAX_NOTIFICATIONS_PAGE_SIZE } from '@bs23/contracts';
import { NotificationBellService } from '../../../../src/modules/notifications/notification-bell.service.js';

const PM = { workspaceId: 'ws1', pmId: 'PM001' };
const USER = { workspaceId: 'ws1', userId: 'BS23001' };

const row = (n: number) => ({
  id: `n${n}`,
  category: 'Assessment',
  title: `T${n}`,
  message: `M${n}`,
  link: n % 2 ? `/pm/x/${n}` : null,
  readAt: n === 1 ? new Date('2026-12-01T10:00:00Z') : null,
  createdAt: new Date(`2026-12-0${n}T09:00:00Z`),
});

describe('NotificationBellService', () => {
  const prisma = { notification: { findMany: vi.fn(), findFirst: vi.fn(), count: vi.fn(), updateMany: vi.fn() } };
  const preferences = { switchedOffGroups: vi.fn() };
  const service = new NotificationBellService(prisma as never, preferences as never);

  beforeEach(() => {
    preferences.switchedOffGroups.mockReset().mockResolvedValue([]);
    prisma.notification.findMany.mockReset().mockResolvedValue([row(3), row(2)]);
    prisma.notification.findFirst.mockReset().mockResolvedValue({ id: 'n3' });
    prisma.notification.count.mockReset().mockResolvedValue(4);
    prisma.notification.updateMany.mockReset().mockResolvedValue({ count: 1 });
  });

  describe('list', () => {
    it('a PM reads only the rows with its pmId in its workspace, newest first', async () => {
      await service.list(PM, {});
      const arg = prisma.notification.findMany.mock.calls[0][0];
      expect(arg.where).toEqual({ workspaceId: 'ws1', pmId: 'PM001' });
      expect(arg.where).not.toHaveProperty('userId');
      expect(arg.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    });

    it('a user reads only the rows with its userId in its workspace', async () => {
      await service.list(USER, {});
      const arg = prisma.notification.findMany.mock.calls[0][0];
      expect(arg.where).toEqual({ workspaceId: 'ws1', userId: 'BS23001' });
      expect(arg.where).not.toHaveProperty('pmId');
    });

    it('answers the item fields with ISO dates and a null link or readAt', async () => {
      prisma.notification.findMany.mockResolvedValue([row(1), row(2)]);
      const { items } = await service.list(PM, {});
      expect(items[0]).toEqual({
        id: 'n1',
        category: 'Assessment',
        title: 'T1',
        message: 'M1',
        link: '/pm/x/1',
        readAt: '2026-12-01T10:00:00.000Z',
        createdAt: '2026-12-01T09:00:00.000Z',
      });
      expect(items[1].link).toBeNull();
      expect(items[1].readAt).toBeNull();
    });

    it('uses 20 rows by default, caps at 50 and floors at 1', async () => {
      await service.list(PM, {});
      expect(prisma.notification.findMany.mock.calls[0][0].take).toBe(21);
      await service.list(PM, { limit: 5000 });
      expect(prisma.notification.findMany.mock.calls[1][0].take).toBe(MAX_NOTIFICATIONS_PAGE_SIZE + 1);
      await service.list(PM, { limit: 0 });
      expect(prisma.notification.findMany.mock.calls[2][0].take).toBe(2);
    });

    it('gives a nextCursor (the last returned id) only when there is another page', async () => {
      prisma.notification.findMany.mockResolvedValue([row(3), row(2), row(1)]);
      const full = await service.list(PM, { limit: 2 });
      expect(full.items.map((i) => i.id)).toEqual(['n3', 'n2']);
      expect(full.nextCursor).toBe('n2');

      prisma.notification.findMany.mockResolvedValue([row(2), row(1)]);
      expect((await service.list(PM, { limit: 2 })).nextCursor).toBeNull();
    });

    it('continues after a cursor that is one of the account own rows', async () => {
      await service.list(PM, { cursor: 'n3' });
      expect(prisma.notification.findFirst.mock.calls[0][0].where).toEqual({ workspaceId: 'ws1', pmId: 'PM001', id: 'n3' });
      const arg = prisma.notification.findMany.mock.calls[0][0];
      expect(arg.cursor).toEqual({ id: 'n3' });
      expect(arg.skip).toBe(1);
    });

    it('a cursor that is not an own row gives an empty page and reads nothing', async () => {
      prisma.notification.findFirst.mockResolvedValue(null);
      await expect(service.list(PM, { cursor: 'somebody-elses' })).resolves.toEqual({ items: [], nextCursor: null });
      expect(prisma.notification.findMany).not.toHaveBeenCalled();
    });
  });

  describe('unreadCount', () => {
    it('counts the unread own rows of a PM and of a user', async () => {
      await expect(service.unreadCount(PM)).resolves.toEqual({ count: 4 });
      expect(prisma.notification.count.mock.calls[0][0].where).toEqual({ workspaceId: 'ws1', pmId: 'PM001', readAt: null });
      await service.unreadCount(USER);
      expect(prisma.notification.count.mock.calls[1][0].where).toEqual({ workspaceId: 'ws1', userId: 'BS23001', readAt: null });
    });
  });

  describe('markRead', () => {
    it('sets readAt on an own unread row only', async () => {
      await service.markRead(USER, 'n3');
      const arg = prisma.notification.updateMany.mock.calls[0][0];
      expect(arg.where).toEqual({ workspaceId: 'ws1', userId: 'BS23001', id: 'n3', readAt: null });
      expect(arg.data.readAt).toBeInstanceOf(Date);
      expect(Object.keys(arg.data)).toEqual(['readAt']);
    });

    it('answers "not found" for another account notice and changes nothing', async () => {
      prisma.notification.findFirst.mockResolvedValue(null);
      await expect(service.markRead(PM, 'n9')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.notification.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('markAllRead', () => {
    it('reads every unread own row except a retake request that still waits for a decision', async () => {
      await service.markAllRead(PM);
      const arg = prisma.notification.updateMany.mock.calls[0][0];
      expect(arg.where).toEqual({
        workspaceId: 'ws1',
        pmId: 'PM001',
        readAt: null,
        NOT: { retakeRequest: { is: { status: 'PENDING' } } },
      });
      expect(Object.keys(arg.data)).toEqual(['readAt']);
    });

    it('never touches another account (a user changes only its own rows)', async () => {
      await service.markAllRead(USER);
      const where = prisma.notification.updateMany.mock.calls[0][0].where;
      expect(where.userId).toBe('BS23001');
      expect(where).not.toHaveProperty('pmId');
    });
  });

  describe('a PM that switched a group off', () => {
    beforeEach(() => preferences.switchedOffGroups.mockResolvedValue(['Skill analysis assessment', 'Course request']));

    const hidden = ['Assessment', 'Skill report submitted', 'Assessment result', 'Retake decided', 'Course request'];

    it('does not see the notices of that group in the list', async () => {
      await service.list(PM, {});
      const where = prisma.notification.findMany.mock.calls[0][0].where;
      expect(where.pmId).toBe('PM001');
      expect([...where.category.notIn].sort((x: string, y: string) => x.localeCompare(y))).toEqual([...hidden].sort((x, y) => x.localeCompare(y)));
      expect(preferences.switchedOffGroups).toHaveBeenCalledWith({ workspaceId: 'ws1', pmId: 'PM001' });
    });

    it('does not count them and does not mark them as read', async () => {
      await service.unreadCount(PM);
      expect(prisma.notification.count.mock.calls[0][0].where.category.notIn).toEqual(expect.arrayContaining(['Skill report submitted']));
      await service.markAllRead(PM);
      expect(prisma.notification.updateMany.mock.calls[0][0].where.category.notIn).toEqual(expect.arrayContaining(['Skill report submitted']));
    });

    it('a cursor on a hidden row gives an empty page (the row is not one the PM sees)', async () => {
      await service.list(PM, { cursor: 'n3' });
      expect(prisma.notification.findFirst.mock.calls[0][0].where.category.notIn).toEqual(expect.arrayContaining(['Skill report submitted']));
    });
  });

  describe('a PM with every group on, and a user', () => {
    it('is not filtered by category', async () => {
      await service.list(PM, {});
      expect(prisma.notification.findMany.mock.calls[0][0].where).not.toHaveProperty('category');
    });

    it('a user is never filtered and the preferences are not even read', async () => {
      await service.list(USER, {});
      await service.unreadCount(USER);
      await service.markAllRead(USER);
      expect(preferences.switchedOffGroups).not.toHaveBeenCalled();
      expect(prisma.notification.findMany.mock.calls[0][0].where).not.toHaveProperty('category');
    });
  });
});
