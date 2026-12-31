# API module: `policy`

**Requirements:** FR-POL-01 (Policy page)

A PM uploads a policy PDF. The API reads its text into ordered sections and saves a **draft**. The PM
previews and corrects the draft, then **publishes** it. Every signed-in user reads the published policy.

> **Extraction is heuristic.** Headings are found by font size, bullets by leading markers, paragraphs by
> line spacing. Tables, multi-column pages, text boxes and images are **not** kept (they come out garbled
> or are dropped). Scanned PDFs have no text and are refused (no OCR). That is why a PM always reviews a
> draft before publishing.

## Routes

No global prefix. Every route needs a signed-in user (`401` otherwise); PM routes return `403` to a user.

| Route | Who | What |
| --- | --- | --- |
| `GET /policy` | PM, user | The ACTIVE policy: `{ id, version, title, publishedAt, content }`. `404` with `code: POLICY_NOT_PUBLISHED` when nothing is published. |
| `POST /policy/drafts` | PM | Multipart, field `file`. Creates a DRAFT. |
| `GET /policy/drafts/:id` | PM | The draft with its sections (to preview and edit). |
| `PATCH /policy/drafts/:id` | PM | `{ title?, content? }`. DRAFT only (`409` otherwise). |
| `POST /policy/drafts/:id/publish` | PM | DRAFT → ACTIVE, the previous ACTIVE → ARCHIVED, in one transaction. |
| `GET /policy/versions` | PM | History, newest first, without content. |
| `POST /policy/versions/:id/activate` | PM | Rollback: an ARCHIVED version → ACTIVE, the current ACTIVE → ARCHIVED, in one transaction. |
| `GET /policy/versions/:id/file` | PM | The original PDF (`application/pdf`, attachment). |

Errors carry `{ message, code }`: `NOT_A_PDF` 415, `FILE_TOO_LARGE`/`413`, `ENCRYPTED`, `CORRUPT`,
`TOO_MANY_PAGES`, `TIMEOUT`, `NO_TEXT_LAYER`, `CONTENT_TOO_LARGE` 422, `PUBLISH_CONFLICT`, `NOT_A_DRAFT`,
`ALREADY_ACTIVE`, `NOT_ARCHIVED` 409.

## Rules

- **One ACTIVE version per workspace**, enforced by the database (partial unique index
  `PolicyVersion_one_active_per_workspace`). Publish and activate archive the old one first, in the same
  transaction; if two PMs publish at once, one gets `409 PUBLISH_CONFLICT`.
- Version numbers are per workspace, start at 1, and are never reused.
- History is kept: nothing is deleted, an old version is only ARCHIVED. Activating an old version stamps
  `publishedAt` / `publishedById` with the time and PM of the activation.
- Content is plain text in a versioned JSON shape (`PolicyContent` in `@bs23/contracts`). No HTML is
  stored. The web must render it as text (React elements), never as HTML.
- Every query filters on `req.user.workspaceId`. Identity comes only from `req.user`.

## Upload safety

- The client's file name and MIME type are never trusted: the first bytes must be `%PDF-`. The name is kept
  only as display text (path and control characters removed). Storage keys are generated (the version id).
- Limits (env, see `apps/api/.env.example`): `POLICY_MAX_FILE_BYTES` (10 MB), `POLICY_MAX_PAGES` (100),
  `POLICY_PARSE_TIMEOUT_MS` (20 s). Multer stops reading at the size limit. A wrong value stops the API at
  startup, naming the variable.
- Encrypted and damaged PDFs are refused. pdfjs runs without XFA, system fonts or network access, and
  pdfjs 6 has no `eval` code path left.
- **Known limit:** pdfjs parses on the server's main thread and does not yield, so the time limit is checked
  between pages. One pathological page can still block the server for a while. If PDFs ever come from
  outside the PM team, move the parser to a worker thread.

## Where the original PDF is stored

`PolicyFile` (its own table, a `bytea` column) behind the `PolicyFileStorage` interface
(`policy-file-storage.ts`). List and detail queries never select the bytes. To move to S3 / R2, write a
class that implements the interface and change the provider in `policy.module.ts`. Keep the limit small:
the Neon free tier has little storage.

## Layout

```
policy/
├── policy.module.ts            # wiring; limits from the environment
├── policy.controller.ts        # HTTP only, every route names its @Roles
├── policy.service.ts           # the rules, transactions, error codes
├── policy.actor.ts             # builds the caller from req.user
├── policy.config.ts            # upload limits
├── policy-content.ts           # validates and cleans the sections JSON
├── pdf-reader.ts               # pdfjs: bytes check, limits, text with size and position
├── sectionize.ts               # the heuristic: lines → headings, paragraphs, lists
├── policy-file-storage.ts      # storage interface + database implementation
└── dto/update-draft.dto.ts

test/unit/modules/policy/*.spec.ts   # unit + HTTP tests (in-memory database)
test/e2e/policy.e2e-spec.ts          # real PostgreSQL: the index, the CHECK, racing publishes
test/support/{make-pdf,policy-fake-prisma}.ts
```
