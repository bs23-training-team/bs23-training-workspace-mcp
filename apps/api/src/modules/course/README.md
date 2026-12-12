# API module: `course`


## Suggested layout

```
course/
├── course.module.ts          # CatalogModule: add it to `imports` in src/app.module.ts
├── course.controller.ts      # HTTP routes (thin: validate input, call the service)
├── course.service.ts         # business rules (uses PrismaService)
├── dto/                      # request/response classes; shared shapes go to packages/contracts
└── course.service.spec.ts    # tests (Vitest)
```



## AI course generation (F8)

`POST /courses/generate` no longer calls OpenRouter. It creates an `AiCourseDraft` and a `COURSE_OUTLINE` task, then a Claude agent works through the MCP task queue:

1. `COURSE_OUTLINE` (`course-outline.handler.ts`): the agent writes the outline. `save` validates it strictly, creates the `AiCourseLessonDraft` rows and one `COURSE_LESSON` task per lesson.
2. `COURSE_LESSON` (`course-lesson.handler.ts`): the agent writes one lesson. `save` validates the headings, the word count (500-800), the code blocks and the references, drops the references that are not https or do not answer, uploads the markdown, and for the last lesson moves the draft to `ASSEMBLING`.
3. `AiTaskHandler.afterCommit` then runs `AiCourseService.assemble` outside the transaction: YouTube lookups, `createCourse` (not approved), draft `DONE`, notice to the PM. `GET /courses/drafts/:id` runs the same assembly for a draft that is still `ASSEMBLING`, so a crash between the two steps heals.

Lesson files go to Supabase. Only with `LESSON_STORAGE=local` are they stored under `apps/api/.local-storage/` (git-ignored; local development, CI and the e2e tests). On start the API logs which storage it uses, refuses to start when neither the flag nor `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set (the message names the variables, never their values), and refuses `LESSON_STORAGE=local` when `NODE_ENV=production`.
