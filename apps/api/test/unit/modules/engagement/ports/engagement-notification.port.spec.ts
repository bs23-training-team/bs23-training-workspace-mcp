import { vi } from 'vitest';
import { NOTIFICATION_TYPES } from '@bs23/contracts';
import { NotificationsService } from '../../../../../src/modules/notifications/notifications.service.js';
import type { EngagementNoticeCategory, EngagementNotificationPort } from '../../../../../src/modules/engagement/ports/engagement-notification.port.js';

// Engagement sends its two notices through the NotificationsService (see engagement.module.ts). That service throws, and so
// undoes the caller's change, when a category is not in NOTIFICATION_TYPES or is for the other audience. These tests keep the
// names of the port equal to the list, so a rename on either side fails here and not in production.

// Compile-time check: the `NotificationsService` can be used as the engagement port. The file stops compiling if the shapes drift apart.
const asPort: EngagementNotificationPort = new NotificationsService();

const audienceOf = (category: string) => NOTIFICATION_TYPES.find((t) => t.category === category)?.audience;

describe('engagement notification port and the notification types', () => {
  it('the notifications service fits the engagement port', () => {
    expect(asPort).toBeDefined();
  });

  it('"Kudos received" is a registered type, and for a user', () => {
    expect(audienceOf('Kudos received')).toBe('USER');
  });

  it('"Suspicious kudos" is a registered type, and for a PM', () => {
    expect(audienceOf('Suspicious kudos')).toBe('PM');
  });

  it('the notifications service accepts exactly the notices that engagement sends (a user notice and a PM notice), saving one row each', async () => {
    const create = vi.fn().mockResolvedValue({});
    const db = { notification: { create } } as never;
    const service = new NotificationsService();
    const categories: EngagementNoticeCategory[] = ['Kudos received', 'Suspicious kudos'];
    expect(categories).toHaveLength(2);

    await service.notifyUser(db, { workspaceId: 'w', userId: 'U1', category: 'Kudos received', title: 'Kudos received', message: 'Sam sent you kudos: Thanks' });
    await service.notifyPm(db, { workspaceId: 'w', pmId: 'PM001', category: 'Suspicious kudos', title: 'Suspicious kudos', message: 'Mutual kudos were held for review.' });

    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[0]![0].data).toMatchObject({ userId: 'U1', category: 'Kudos received' });
    expect(create.mock.calls[0]![0].data).not.toHaveProperty('pmId');
    expect(create.mock.calls[1]![0].data).toMatchObject({ pmId: 'PM001', category: 'Suspicious kudos' });
    expect(create.mock.calls[1]![0].data).not.toHaveProperty('userId');
  });

  it('the notifications service refuses a notice for the wrong audience, so a mix-up would undo the kudos instead of saving a notice nobody can read', async () => {
    const db = { notification: { create: vi.fn() } } as never;
    const service = new NotificationsService();
    await expect(service.notifyPm(db, { workspaceId: 'w', pmId: 'PM001', category: 'Kudos received', title: 't', message: 'm' })).rejects.toThrow();
    await expect(service.notifyUser(db, { workspaceId: 'w', userId: 'U1', category: 'Suspicious kudos', title: 't', message: 'm' })).rejects.toThrow();
  });
});
