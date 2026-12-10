# Leave and reconciliation API

Added inside the attendance module (no AppModule change, no schema change). The JSON shapes are shared in `packages/contracts/src/attendance` and follow the web models (see `web-alignment.md`).

Models used (already in `schema.prisma`): `LeaveRequest`, `LeaveDecision`, `ReconciliationRequest`, `ReconciliationDate`.

All routes need login (`JwtAuthGuard` + `RolesGuard`). Identity comes only from `req.user`. Every query has `workspaceId` and an explicit `select`. Dates are `YYYY-MM-DD` (Dhaka day), timestamps are ISO. Only names are returned (`traineeName`, `reviewerName`, `resolvedByName`), never an e-mail.

## Leave

| Route | Role | Result |
|---|---|---|
| `POST /leave` `{start,end,type,reason}` | USER (a trainee) | 201 `LeaveItem` |
| `GET /leave/mine` | USER (a trainee) | `{items}` newest first |
| `GET /leave?status=PENDING\|APPROVED\|DECLINED` | PM | `{items}` of every user of the workspace, newest first |
| `PATCH /leave/:id/decision` `{approve,note}` | PM | 200 `LeaveItem` |

`LeaveItem`:

```
{ id, traineeUserId, traineeName, start, end, days, type, reason, status,
  review, reviewerId, reviewerName, reviewedAt, createdAt }
```

- `type` is the web label: `"Personal"`, `"Annual"` or `"Other approved"` (stored as `PERSONAL`, `ANNUAL`, `OTHER_APPROVED`).
- `status` is `PENDING`, `APPROVED` or `DECLINED`.
- `days` = calendar days, both ends included.
- `review`, `reviewerId`, `reviewerName`, `reviewedAt` are `null` while `PENDING` (`review` is the PM note).

Rules for `POST /leave`: valid dates; `start` not after `end` ("End date cannot precede start date"); `type` one of the three labels; `reason` 1 to 1000 characters after trimming ("Give a reason for your leave"); no overlap with an own `PENDING` or `APPROVED` request (409). The user is always the caller: a `traineeUserId` or `userId` in the body is ignored.

Rules for the decision: `approve` must be a boolean (`true` approves, `false` declines); `note` is required, 1 to 500 characters ("A note is required for the decision"); only the PM of the trainee; only while `PENDING` (else 409 "already decided"). `LeaveDecision` and the status change run in one transaction. The update filters on `status = PENDING`, so two PMs clicking at once cannot both win.

An approved request counts as Leave in `GET /attendance/erp` (the one day calculation). Pending and declined do not.

## Reconciliation

| Route | Role | Result |
|---|---|---|
| `POST /reconciliation` `{dates,reason}` | USER (a trainee) | 201 `ReconItem` |
| `GET /reconciliation/mine` | USER (a trainee) | `{items}` newest first |
| `GET /reconciliation?status=OPEN\|RESOLVED` | PM | `{items}` of every user of the workspace |
| `PATCH /reconciliation/:id/resolve` | PM | 200 `ReconItem` |

`ReconItem`:

```
{ id, traineeUserId, traineeName, dates, recordRef, reason, status,
  createdAt, resolvedAt, resolvedById, resolvedByName }
```

- `dates`: sorted `YYYY-MM-DD` list. `recordRef`: the same dates as `"dates:YYYY-MM-DD,YYYY-MM-DD"` (the text the web builds with `reconRef`), so the web screens work unchanged.
- `status` is `OPEN` or `RESOLVED`.

Rules for create: at least one date ("Select at least one date"); every date valid; no duplicates; none in the future (Dhaka today); `reason` 1 to 1000 characters ("Give a reason for the correction"); 409 if a date is already in an own `OPEN` request.

Resolve: only the PM of the trainee; only while `OPEN` (else 409); sets `status`, `resolvedById`, `resolvedAt`. **It does not change attendance rows.** A PM can add a PM-entered row with `POST /attendance/manual` only for a day that has no row yet. How a PM corrects a wrong ERP row is still open (to be decided from the PRD, US-74). "Resolved" only means the PM handled the request.

## Limits that were removed

An earlier version had limits that the PRD and the web do not have. They were **removed**, to be confirmed by the project owner (E11 has not confirmed this yet): leave of at most 60 days; leave start not older than 30 days; at most 31 reconciliation dates; reconciliation dates not older than 62 days. The text length of 1000 characters for a reason (500 for a note) stays as input hygiene only; it is not a business rule.

## Notes for the web and for later

- Reconciliation dates are a real list `dates`, plus `recordRef` in the format `dates:YYYY-MM-DD,...`.
- **No notifications** are sent (the notifications module is a stub): not to the PM on a new leave request and not to the trainee on a decision.
- A leave decision is `PATCH /leave/:id/decision {approve, note}`; the PM id comes from the login.
- Overlap check: 409 when a request overlaps an own pending or approved one.
- The weekend is Friday and Saturday (`WEEKEND_DAYS = [5, 6]`); see the module README.

## Judgment calls

- A PM asking for a request of a user of another workspace gets **404**, the same as an unknown id, so ids cannot be probed. A wrong role gets 403 from `@Roles`.
- The schema has no note field on a reconciliation, so resolve takes no body. If a PM note is wanted, the schema needs a column (needs the team).
- The schema has no cancel status for leave, so a trainee cannot withdraw a request.
- The response types are in `packages/contracts/src/attendance` (the DTO files re-export them).

## Tests

`leave-reconciliation.e2e-spec.ts`: happy paths, 400 validation, 401, 403 role, 404 scope (other PM, other workspace), 409 overlap / duplicate / double decision, "approved leave shows as Leave in `/attendance/erp`", and "the removed limits are really gone". `sync/fake-prisma.ts` was extended with the new models and `$transaction` (the fake has no rollback).
