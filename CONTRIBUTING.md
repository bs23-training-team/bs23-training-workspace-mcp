# Contributing guide

This is the guide for whoever maintains this repository. The repository is owned by **Brain Station 23 (L&D)**. Read it once fully before your first pull request (PR).

New here? Set up your machine first: [docs/setup.md](docs/setup.md).
How the system is built: [docs/architecture.md](docs/architecture.md). Folder guide: [docs/repo-structure.md](docs/repo-structure.md).
Who built the pilot and when: [docs/project-history.md](docs/project-history.md).

> ⚠ **This repository is public.** Anyone on the internet can read every commit.
> Never commit passwords, API keys, tokens, real user data or `.env` files.

---

## 1. Who owns what

- The owner of the repository is **Brain Station 23 (L&D)**. The people who may merge are the repository's maintainers.
- There is no `.github/CODEOWNERS` file for now. **Code owners are to be set again in the new organisation once its team exists.** Until then, a maintainer reviews every PR.
- The team that built the pilot, and which module each member owned, is recorded once in [docs/project-history.md](docs/project-history.md). Documents and code comments refer to modules and areas, not to people.

---

## 2. Where your code goes

| What | Where |
|---|---|
| API module | `apps/api/src/modules/<module>/` |
| Screens of a module | `apps/web/src/features/<feature>/` (the pages in `apps/web/src/app/` stay thin and import from here) |
| A type both the web and the API need | `packages/contracts/src/<module>/` |
| Tests of the API | `apps/api/test/unit/` (unit tests, same path as the file under `src/`), `apps/api/test/e2e/` (tests that need the database), `apps/api/test/support/` (fakes, fixtures, helpers) |
| Tests of the web | `apps/web/test/` (same path as the file under `src/`) |
| Database tables | `apps/api/prisma/schema/schema.prisma` (one section per module) and one migration |
| Docker, CI, scripts, root configuration | `infra/`, `.github/`, `scripts/`, the files in the repository root |

- A module never writes directly to another module's database tables. Use that module's exported service.
- Business rules (permissions, scores, approvals, XP) live **only in the NestJS API**. Next.js only displays and forwards.
- Changing another module's folder is allowed. Say so in the PR and explain why.

---

## 3. Branches

```
main      ← production. Merged from develop at release time.
develop   ← integration. Every PR goes into develop.
  ├── feat/course-request-api
  ├── fix/leave-date-validation
  └── chore/ci-cache
```

- **One branch = one small task.** A branch should live **1–3 days**. Merge it, delete it, start a new one.
- Name format: `<type>/<short-task>`, in lowercase with hyphens.
  - types: `feat` (new feature), `fix` (bug fix), `chore` (setup, config, dependencies), `docs`, `test`, `refactor`
- Never push directly to `main` or `develop`.

### Starting a task

```bash
git checkout develop
git pull
git checkout -b feat/course-request-api
```

### Keeping your branch up to date

```bash
git fetch origin
git rebase origin/develop
# fix conflicts if any, then:
git push --force-with-lease
```

Use `--force-with-lease` (never plain `--force`), and only on **your own** branch.

---

## 4. Commits and the PR title

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat(course): add the course request endpoint
fix(attendance): treat a missing checkout as Unknown, not zero
chore(ci): cache the pnpm store
```

Format: `type(scope): short description in present tense`. The scope is a module or area name in lowercase (`course`, `attendance`, `ci`, `deps`, `docs`) and is optional. Allowed types: `feat`, `fix`, `chore`, `docs`, `test`, `refactor`.

**The PR title must follow the same format.** The workflow `PR title` (`.github/workflows/pr-title.yml`) checks it. If it fails, edit the PR title on GitHub; you do not need a new commit. The title becomes the commit message on `develop`, because PRs are squash merged.

---

## 5. Pull requests

1. Push your branch and open a PR **into `develop`**.
2. Fill in the PR template (`.github/pull_request_template.md`) completely: what changed and why, the module, the related requirements, the type of change, the database and environment questions, how it was tested, and the documents you updated.
3. Keep PRs **small**: aim for under ~400 changed lines. Big PRs get slow, shallow reviews. A move or rename of many files is the exception; say so in the PR.
4. Before opening the PR, run locally:
   ```bash
   pnpm lint
   pnpm test
   pnpm build
   pnpm knip
   pnpm knip --production
   pnpm run licenses
   ```
   `pnpm knip` is the dead code check (an unused file, export, type or dependency fails it; the settings are in `knip.json`). `pnpm knip --production` runs the same check without the tests, so it also fails for code that only a test uses. `pnpm run licenses` is the license check (a production dependency needs a permissive license; write it with `run`, because `pnpm licenses` alone is pnpm's own command).
5. **Every CI job must be green**, and **a red check means no merge**:

   | Check | Workflow | What it protects |
   |---|---|---|
   | `Lint, typecheck, test, migrations, build` | `ci.yml` | The code builds, the tests pass on a real PostgreSQL, the migrations apply to an empty database, the schema and the migrations agree |
   | `Migration guard` | `ci.yml` (PRs only) | The migration history: no merged migration is edited, at most one new migration per PR |
   | `Dead code (knip)` | `ci.yml` | No unused file, export, type or dependency |
   | `License check` | `ci.yml` | Only permissive licenses in production dependencies |
   | `Dependency audit` | `ci.yml` | No high or critical advisory |
   | `Secret scan` | `ci.yml` | No committed secret (gitleaks) |
   | `PR title` | `pr-title.yml` | The title format of section 4 |

   `Label PR` (`pr-labels.yml`) only adds labels from the changed paths; it is a helper. In the branch ruleset of the repository, set the checks above as required status checks.
6. A maintainer reviews every PR and approves it. Review within one working day; if you can't, say so in the PR.
7. **Squash and merge, only after CI is green.** Then delete the branch. **No admin merge and no bypass of the branch rules**, not even for your own PR and not even for a small change.

Never skip, disable or delete tests just to make CI pass.

---

## 6. Database (Prisma) migrations ⚠ most important

There is **one shared schema** and **one shared migration history**. The hosted database holds real staff data, so these rules are strict (see also [ADR-0007](docs/adr/0007-database-change-rules.md)):

1. **One migration per PR.**
2. **Take a Neon snapshot before merging a migration PR.** The steps, and how to test a restore, are in [docs/operations.md](docs/operations.md).
3. **Never edit a migration that is already merged** into `develop`.
4. If `develop` received a new migration while you were working: rebase, **delete your migration folder, generate it again**, and re-test.
5. **Dropping or renaming** a column or table: do it in steps (add the new one, copy the data, remove the old one) so no history is lost. Agree the plan with a maintainer before you write it.
6. Nobody runs a migration against the hosted database from a laptop. The Render build applies the migrations when it deploys.
7. Seed data is for local, test and staging only, never production.

All models live in one file, `apps/api/prisma/schema/schema.prisma`, with one section per module. Edit only the section of your module. The step-by-step guide is in `apps/api/prisma/schema/README.md`. `Pm.pmId` and `User.userId` never change (see `docs/architecture.md` §4.1).

---

## 7. Secrets and environment variables

- Real values go in `apps/api/.env` and `apps/web/.env.local`. These are git-ignored. **Never commit them.**
- Every variable the code reads is listed in [docs/environment.md](docs/environment.md). When you need a **new** variable:
  1. Add it to the matching `.env.example` with a comment and a **fake** value, and to `docs/environment.md`.
  2. Mention it in your PR description.
  3. A maintainer adds the real value to the hosting service (Render or Vercel) when the PR is merged.
- **Never put a secret in a `NEXT_PUBLIC_*` variable.** Those are sent to every browser.
- Never share API keys or passwords in a chat or an email. Use the password manager the maintainers agreed on.
- Never log passwords, tokens, private assessment answers or leave reasons.

If you accidentally commit a secret: **tell a maintainer immediately**. Deleting the file is not enough. The key must be revoked and replaced, because the repository is public.

---

## 8. Shared code and dependencies

- `packages/contracts` (shared types and DTOs) is used by the web and the API. Before changing a shared type, say what you change and why in the PR.
- Add packages with pnpm only: `pnpm --filter api add <package>` or `pnpm --filter web add <package>`.
- Explain in the PR **why** a new package is needed. `pnpm run licenses` and `pnpm audit` must still pass.
- Do not upgrade a major version (Next.js, NestJS, Prisma, Node, and so on) inside a feature PR. An upgrade gets its own PR.
- Always commit the updated `pnpm-lock.yaml`.

---

## 9. Getting help

- Setup problems: [docs/setup.md#troubleshooting](docs/setup.md#troubleshooting), then ask a maintainer.
- Architecture and data model questions: [docs/architecture.md](docs/architecture.md), then a maintainer.
- CI, Docker, deployment and environments: [docs/operations.md](docs/operations.md), [docs/environment.md](docs/environment.md), then a maintainer.

When asking for help, include: what you ran, the full error text, and your branch name.
