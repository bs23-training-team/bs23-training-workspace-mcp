# API module: `course`

Every course is made by the AI pipeline below (`POST /courses/generate`). There is no route that makes a course by hand: `POST /courses` was removed, and `CourseService.createCourse` is called only by `AiCourseService`.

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

### Cancelling and retrying a course draft task

The course handlers (`COURSE_OUTLINE`, `COURSE_LESSON`) use two optional hooks of `AiTaskHandler`, so `ai-tasks` does not import this module. The logic is in `course-draft-cancel.ts`.

- **Cancel** (`onCancel`, inside the cancel transaction): when the draft is `OUTLINING` or `WRITING` it is really deleted. The other open tasks of the draft are cancelled with an event each, then the `AiCourseLessonDraft` rows and the `AiCourseDraft` are deleted. The request (`title`, `moduleCount`, `lessonsPerModule`) is saved in the detail of the CANCELLED events. From `ASSEMBLING` on a course may exist, so the cancel works as before and nothing is deleted. `AiTask` and `AiTaskEvent` rows are never deleted. The hook takes the same advisory lock as a lesson save, so a cancel and the last lesson save cannot both win.
- **Retry** (`beforeRequeue`, only for a CANCELLED task): a cancelled outline whose draft is gone creates a new draft from the saved request and queues a new outline for it. The REQUEUED event of the old task keeps `newDraftId`, so a second retry returns that outline task instead of making another draft. A cancelled lesson task of a deleted draft is refused: "This draft was discarded. Generate the course again from the Learning Roadmap." A FAILED task, and a task whose draft still exists, are requeued as before.
- **Storage:** the lesson markdown files already uploaded to storage are NOT removed. The storage service has no delete, so they stay in the bucket as orphans.
- The Learning Roadmap drops the card: the list no longer has the draft, and an open card removes itself when `GET /courses/drafts/:id` answers 404.
