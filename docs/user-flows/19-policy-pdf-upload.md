# Policy: upload a PDF, edit the draft, publish, read

**User story:** As a PM, I want to upload the training policy as a PDF and publish it as readable sections, so that every trainee can read the current policy in the app and I can go back to an older version.

```mermaid
sequenceDiagram
    actor PM
    participant W as Web /pm/policy (PolicyUpload, DraftEditor)
    participant A as API /policy (Roles PM)
    participant S as PolicyService
    participant D as DB (PolicyVersion) and file storage
    actor T as Trainee
    participant TW as Web /trainee/policy

    PM->>W: Choose a PDF
    W->>A: POST /policy/drafts (multipart, field file, with upload progress)
    Note over W: A 401 renews the cookies (GET /auth/me) and sends the upload again
    alt No file
        A-->>W: 400 MISSING_FILE
    else Larger than the limit
        A-->>W: 413 FILE_TOO_LARGE
    else Not a PDF
        A-->>W: 415 NOT_A_PDF
    else Encrypted, corrupt, too many pages, too much text, or reading takes too long
        A-->>W: 422 ENCRYPTED, CORRUPT, TOO_MANY_PAGES, TOO_MUCH_TEXT or TIMEOUT
    else No text layer (a scan)
        A-->>W: 422 NO_TEXT_LAYER "Scanned PDFs are not supported."
    else OK
        S->>D: Read the text, split it into sections, store the original file, create PolicyVersion status DRAFT
        A-->>W: The draft
    end

    PM->>W: Edit titles and sections
    W->>A: PATCH /policy/drafts/:id
    A-->>W: 400 INVALID_CONTENT (for example "A policy needs at least one section."), or 404 / 409 when the draft is gone or no longer a draft
    PM->>W: Publish
    W->>A: POST /policy/drafts/:id/publish
    alt Draft not found
        A-->>W: 404 DRAFT_NOT_FOUND
    else Not a draft any more
        A-->>W: 409 NOT_A_DRAFT
    else Empty
        A-->>W: 422 EMPTY_POLICY
    else Another version published at the same moment
        A-->>W: 409 PUBLISH_CONFLICT
    else OK
        S->>D: Transaction: the ACTIVE version becomes ARCHIVED, the draft becomes ACTIVE (publishedAt, publishedBy)
    end

    PM->>W: Version history: activate an old version
    W->>A: POST /policy/versions/:id/activate (the current one is archived), GET /policy/versions/:id/file (the original PDF)

    T->>TW: Open the policy
    TW->>A: GET /policy (Roles PM or USER)
    A-->>TW: The active policy, or none published yet
```

## Source

- Web: `apps/web/src/features/policy/pages/PmPolicyPage.tsx`, `PolicyPage.tsx`, `components/policy-upload.tsx`, `draft-editor.tsx`, `version-history.tsx`, `policy-reader.tsx`, `api.ts` (`uploadDraft` uses XMLHttpRequest for progress)
- API routes: `POST /policy/drafts`, `GET` and `PATCH /policy/drafts/:id`, `POST /policy/drafts/:id/publish`, `GET /policy/versions`, `POST /policy/versions/:id/activate`, `GET /policy/versions/:id/file`, `GET /policy` (`policy/policy.controller.ts`)
- Services: `policy.service.ts`, `pdf-reader.ts`, `sectionize.ts`, `policy-file-storage.ts`, `policy.config.ts` (limits)
- DB: `PolicyVersion`
