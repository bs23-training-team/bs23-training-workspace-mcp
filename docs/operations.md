# Operations: database restore

For the maintainers, who run the hosted pilot. The hosted database (Neon, project `bs23-mcp-pilot`, branch `production`) has held real staff data since December 2026, so a bad migration or a lost database is a real loss. This page is the procedure to prevent that and to prove a restore works. Why the plan is so small: [ADR-0006](adr/0006-hosting-on-free-plans.md) (free plan: 6 hours of history and one snapshot) and [ADR-0007](adr/0007-database-change-rules.md) (one migration per PR, a snapshot before merge).

**Status of the restore test: not done yet.** The last restore test was never run. Until it is, treat a restore as unproven. The first test is a pending entry criterion in [PRD section 12](prd.md).

## Before each migration

1. Open the Neon console for the project and take a **snapshot** of the `production` branch. The free plan keeps **one** snapshot, so **delete the old one first**, then take the new one.
2. Give it a name that says which pull request it is for (for example `before-pr-80`).
3. Only then merge the migration pull request. The Render build applies the migration when it deploys.

For a very small change you may rely on the 6-hour history instead of a snapshot (ADR-0007). A migration that changes or drops data always gets a snapshot.

## Test a restore (never on production)

A restore is tested by restoring the snapshot into a **new branch**, never into `production`. Nothing here changes the production branch or the running app.

1. In the Neon console, restore the snapshot into a **new branch** with a clear name (for example `restore-test-YYYY-MM-DD`).
2. Run the row-count query below on the `production` branch and on the new branch (the Neon SQL editor, or `psql` with that branch's connection string typed at the prompt; never write a connection string in a file, a chat or a pull request).
3. Compare the two answers table by table. For a snapshot taken moments ago the numbers must be equal. For an older snapshot, expect differences that match what changed since (new users, new notifications). A missing table, or a difference you cannot explain, means the test failed.
4. **Delete the test branch** when you are done, so no copy of the data is left lying around.
5. Write the date, the snapshot name and the result in the section below.

The query only counts rows. It returns six numbers and no personal data, so its answer can be written in this page.

```sql
SELECT 'User' AS t, count(*) FROM "User"
UNION ALL SELECT 'Pm', count(*) FROM "Pm"
UNION ALL SELECT 'Team', count(*) FROM "Team"
UNION ALL SELECT 'Membership', count(*) FROM "Membership"
UNION ALL SELECT 'Credential', count(*) FROM "Credential"
UNION ALL SELECT 'Notification', count(*) FROM "Notification";
```

The table names are those of the Prisma models in `apps/api/prisma/schema/schema.prisma` (`User`, `Pm`, `Team`, `Membership`, `Credential`, `Notification`). If a model is renamed or dropped, change the query in the same pull request.

## Restore tests done

| Date | Snapshot | Result |
| --- | --- | --- |
| not done yet | | |

## If production data is really lost

Do not use a restore test as a shortcut: never restore over `production` to "see what happens". A real restore is decided by the maintainers with the Owner. Because the restore has not been tested yet, expect to learn something the first time, and keep the Neon 6-hour history in mind as a second source.
