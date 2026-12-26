# API module: `notifications`

**Owner:** E01 · **Requirements:** SRS NOTI-01 · PRD US03

Recipient-scoped bell notifications: unread/read, mark-all-read, record links. Every module sends notifications through this module.

## Sending a notice from another module

Import `NotificationsModule` and call `NotificationsService` with the transaction client of the change it reports, so a refused change
leaves no notice and a failed notice rolls the change back:

```ts
await this.notifications.notifyUser(tx, {
  workspaceId,
  userId: 'BS23001',
  category: 'Leave decided', // one of NOTIFICATION_TYPES in packages/contracts
  title: 'Leave decided',
  message: 'Your Personal leave on 2026-12-05 was approved. Note from your PM: Enjoy.',
  link: '/trainee/erp?tab=leave', // optional: the page that opens on click
});
// notifyPm(tx, { workspaceId, pmId, category, title, message, link? }) is the same for a PM.
// notifyAllPms(tx, { workspaceId, category, title, message, link? }) writes one row per PM of the workspace.
```

Notices that have a real event behind them today: leave requested (attendance, to every PM), leave decided (attendance, to the trainee),
retake decided (assessment, to the trainee), plus the ones of the other modules. A retake request is **not** a stored notice: the bell and
the PM Assessment page work it out when they are read. A type that nothing sends does not belong in `NOTIFICATION_TYPES`; old rows that
carry a removed name still load.

- `category` must be a type of `NOTIFICATION_TYPES` and a type for that audience (a PM notice cannot use a user-only type, a user notice
  cannot use a PM-only type). A wrong call throws, so the caller's transaction rolls back.
- The sender writes the title, message and link: only the sender knows the dates, names and results.
- The two methods have the shape of the notification ports of E09 and E10, so a module can provide `NotificationsService` in place of
  its no-op port (`{ provide: NOTIFICATIONS, useExisting: NotificationsService }`).
- The `Notification` table has a row per notice, with `pmId` or `userId`, never both. Reading the bell (list, unread count, mark as read)
  and the PM's check boxes come in the next steps.

## Suggested layout

```
notifications/
├── notifications.module.ts          # NotificationsModule: already registered in src/app.module.ts
├── notifications.controller.ts      # HTTP routes (thin: validate input, call the service)
├── notifications.service.ts         # business rules (uses PrismaService)
├── dto/                      # request/response classes; shared shapes go to packages/contracts
└── notifications.service.spec.ts    # tests (Vitest)
```

## Rules

- Business rules live here, not in `apps/web` (SRS: NestJS owns authority).
- Check role, workspace and record access on every route.
- Talk to another module only through its exported service or an outbox event, never by writing
  to its tables.
- Imports between our own files end in `.js` (ESM): `import { NotificationsService } from './notifications.service.js';`
- Database models for this module: your section in `apps/api/prisma/schema/` (see its README).
