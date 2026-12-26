# API module: `learning`

**Owner:** E05 · **Requirements:** SRS LEARN-01–03 · PRD US16–US18

Learning Roadmap: entitled courses, lessons, per-trainee topic state, progress. Mounts E03 exams. No route sets a topic state; `LearningService.completeLesson` sets it to `MASTERED` (with one `TOPIC_MASTERED` completion event) in the same transaction as the lesson that completes the last lesson of a module, in any order. After that commit it reports the module to growth-core's exported `RewardService`, which adds the module XP at once, once per learner and module; a failure there is logged and never fails the lesson. A PM reversing that XP leaves the topic mastered.

The learner routes read one assigned course at a time: `GET /learning/roadmap/:courseId` and its topic and lesson routes. There is no route that returns every course at once; `LearningService.getRoadmap` stays for the trainee dashboard, the user summary and the PM learner roadmap (`GET /learning/users/:userId/roadmap`).

## Suggested layout

```
learning/
├── learning.module.ts          # LearningModule: already registered in src/app.module.ts
├── learning.controller.ts      # HTTP routes (thin: validate input, call the service)
├── learning.service.ts         # business rules (uses PrismaService)
├── dto/                      # request/response classes; shared shapes go to packages/contracts
└── learning.service.spec.ts    # tests (Vitest)
```

## Rules

- Business rules live here, not in `apps/web` (SRS: NestJS owns authority).
- Check role, workspace and record access on every route.
- Talk to another module only through its exported service or an outbox event, never by writing
  to its tables.
- Imports between our own files end in `.js` (ESM): `import { LearningService } from './learning.service.js';`
- Database models for this module: your section in `apps/api/prisma/schema/` (see its README).
