# Web feature: `course-roadmap`

**Owner:** E04 (Hridrita) · **API:** `courses` routes of [apps/api/src/modules/course](../../../../api/src/modules/course/README.md)

The course screens: the list of courses, a course as a roadmap of modules, a module, and a lesson. The same
components serve the PM (`/pm/courses`) and the user (`/trainee/roadmap`). They take a `basePath` (where links
point) and a `mode` (`"pm"` or `"user"`) that decides which controls show (for example, assigning a course).

## Pages (thin files in `src/app`)

| Route | Who |
| --- | --- |
| `/pm/courses`, `/pm/courses/[courseId]`, `.../modules/[moduleId]`, `.../lessons/[lessonId]` | PM |
| `/trainee/roadmap`, `/trainee/roadmap/[courseId]`, `.../modules/[moduleId]`, `.../lessons/[lessonId]` | user (only courses assigned to them) |

## Main files

```
course-roadmap/
├── api.ts                         # the calls below, through lib/api-client.ts
├── index.ts                       # what pages import
├── components/                    # CourseCard, CourseRoadmapView, ModuleView, LessonView, LessonMarkdown,
│                                  # VideoCard, AssignCourseControl, RoadmapConnector, RoadmapNode, RoadmapPill, RoadmapSpine
├── videos.ts                      # reads YouTube links and builds thumbnails
├── assignees.ts, useAssignableUsers.ts   # who a course can be assigned to
├── useAsyncData.ts, errors.ts     # loading / error handling shared by the views
└── types.ts
```

API routes used (`api.ts`): `GET /courses`, `GET /courses/:id`, `GET /courses/lessons/:lessonId`,
`POST /courses/generate` (the AI writes a course from a title), `GET /courses/drafts` (the courses still being written) and `GET /courses/drafts/:id` (how far one is), `GET|POST /courses/:id/assignments`,
`DELETE /courses/:id/assignments/:userId`, `GET /courses/assigned/ids`.

## Rules

- No business rule here: the API decides who may see or assign a course. The UI only shows or hides controls.
- Lesson text is rendered as markdown by `LessonMarkdown`.

## Environment

None of its own: it calls the API through `lib/api-client.ts`, which sends every request to the web app's own `/api` path (a Next.js rewrite to `API_ORIGIN`, a server-side variable). The API side needs the course
variables listed in `apps/api/.env.example` (`YOUTUBE_API_KEY`, `SUPABASE_*`).

## Known limits

- A generated course depends on the AI and on the YouTube and Supabase keys being set on the API.
