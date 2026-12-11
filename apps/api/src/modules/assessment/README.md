# API module: `assessment`

After building the API, start the deadline worker with
`pnpm --filter api assessment:worker` or perform one sweep with
`pnpm --filter api assessment:worker --once`. Until a worker runs, abandoned
expired attempts remain in progress. The submit endpoint still finalizes them
as `TIME_UP` when called.

The `ExpertiseVersion.intake` JSON is the source of truth for About you answers.
Skill analysis should read it. The scalar fields `experience`, `joiningRole`,
`confidence`, `goals`, and `improvements` are retained for compatibility and
may contain derived values or empty defaults.

The Skill Assessment question set is written by a Claude agent through the MCP
task queue (kind `QUESTION_SET`), not by OpenRouter. Saving the PM configuration
queues one task; the trainee's `POST intakes/:id/question-set` answers `PREPARING`
or `READY`. It allows five requests per minute per authenticated user and
workspace on each API instance.

**Owner:** E03 · **Requirements:** SRS INIT-01–06, AI-01–05, EXAM-01–04 · PRD US07–US12, US18

Expertise survey, initial test and retest, course exams engine, AI evaluation adapter, results, appeals, catalog-only recommendations.

## Suggested layout

```
assessment/
├── assessment.module.ts          # AssessmentModule: already registered in src/app.module.ts
├── assessment.controller.ts      # HTTP routes (thin: validate input, call the service)
├── assessment.service.ts         # business rules (uses PrismaService)
├── dto/                      # request/response classes; shared shapes go to packages/contracts
└── assessment.service.spec.ts    # tests (Vitest)
```

## Rules

- Business rules live here, not in `apps/web` (SRS: NestJS owns authority).
- Check role, workspace and record access on every route.
- Talk to another module only through its exported service or an outbox event, never by writing
  to its tables.
- Imports between our own files end in `.js` (ESM): `import { AssessmentService } from './assessment.service.js';`
- Database models for this module: your section in `apps/api/prisma/schema/` (see its README).
