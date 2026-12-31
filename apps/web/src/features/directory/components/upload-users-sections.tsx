"use client";

import type { ReactNode } from "react";
import { ARCHIVE_NOTE_MAX, ARCHIVE_REASONS, type ArchiveReason } from "@bs23/contracts";
import { ARCHIVE_REASON_LABEL } from "../archive-reasons";
import { dmy, FIELD_LABEL, planOf, skipReasonOf, warningList, type DraftMissing, type DraftRow, type ImportDraft, type MissingChoice } from "../user-import";
import { ShowMore } from "./upload-users-table";
import { Alert, Badge, Button, Field, Select, Table, Td, Textarea } from "@/components/ui/ui";
import { RESOURCE_LABEL } from "@/lib/utils";

/* ------------------------------- a collapsible heading ------------------------------- */

/** The heading of a section that starts closed (Existing users, Skipped by the system): a button, with the count in the text. */
export function CollapsibleHeading({ id, title, count, open, onToggle, extra }: { id: string; title: string; count: number; open: boolean; onToggle: () => void; extra?: ReactNode }) {
  return (
    <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className="inline-flex items-center gap-1.5 rounded-md py-1 hover:text-brand-700">
        <span aria-hidden>{open ? "▾" : "▸"}</span>
        {title} ({count})
      </button>
      {extra}
    </h3>
  );
}

const nameOf = (row: DraftRow) => row.values.name || row.current?.name || "";

/* ------------------------------- b: existing users ------------------------------- */

/** One existing user: what changes (current → new), what stays, and each warning. */
export function ExistingItem({ row }: { row: DraftRow }) {
  const plan = planOf(row);
  const warnings = warningList(row);
  const problems = Object.values(row.errors);
  const name = nameOf(row);
  return (
    <li className="space-y-1 px-3 py-2.5 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <Badge tone="blue">Existing</Badge>
        <span className="font-medium">Row {row.rowNumber}</span>
        <span className="font-mono text-xs">{row.values.userId}</span>
        {name && <span>{name}</span>}
      </p>
      {plan.changes.length === 0 ? (
        <p className="text-xs text-muted">Nothing changes.</p>
      ) : (
        <ul className="space-y-0.5 text-xs">
          {plan.changes.map((change) => (
            <li key={change.field}>
              <span className="font-medium">{change.label}:</span> {change.from} <span aria-label="becomes">→</span> <span className="font-medium">{change.to}</span>
            </li>
          ))}
        </ul>
      )}
      {plan.keeps.length > 0 && <p className="text-xs text-muted">Empty in the file, so keep current: {plan.keeps.map((field) => FIELD_LABEL[field]).join(", ")}.</p>}
      {problems.length > 0 && (
        <ul className="space-y-0.5 text-xs">
          {problems.map((message) => (
            <li key={message} className="text-red-700">
              <Badge tone="red">Problem</Badge> {message} This cannot be fixed here: correct the file and choose it again.
            </li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className="space-y-0.5 text-xs">
          {warnings.map((warning) => (
            <li key={warning.key} className="text-amber-900">
              <Badge tone="amber">Warning</Badge> {warning.message}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function ExistingSection({ rows, open, onToggle, shown, onMore }: { rows: DraftRow[]; open: boolean; onToggle: () => void; shown: number; onMore: () => void }) {
  const withProblems = rows.filter((row) => Object.keys(row.errors).length > 0).length;
  const withWarnings = rows.filter((row) => Object.keys(row.warnings).length > 0).length;
  return (
    <section>
      <CollapsibleHeading
        id="up-existing"
        title="Existing users"
        count={rows.length}
        open={open}
        onToggle={onToggle}
        extra={
          <>
            {withProblems > 0 && <Badge tone="red">{withProblems} with problems</Badge>}
            {withWarnings > 0 && <Badge tone="amber">{withWarnings} with warnings</Badge>}
          </>
        }
      />
      {open && (
        <div id="up-existing">
          {rows.length === 0 ? (
            <p className="mt-2 text-sm text-muted">No user in the file exists yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
              {rows.slice(0, shown).map((row) => (
                <ExistingItem key={row.rowNumber} row={row} />
              ))}
            </ul>
          )}
          <ShowMore shown={Math.min(shown, rows.length)} total={rows.length} noun="existing users" onMore={onMore} />
        </div>
      )}
    </section>
  );
}

/* ------------------------------- c: not in this file ------------------------------- */

/** The Keep / Archive choice of one user who is not in the file: two radio buttons. */
function MissingChoiceControl({ user, onChoice }: { user: DraftMissing; onChoice: (userId: string, choice: MissingChoice) => void }) {
  const name = `up-missing-${user.userId}`;
  return (
    <fieldset className="flex gap-3">
      <legend className="sr-only">
        {user.userId}, {user.name}: keep or archive
      </legend>
      {(["keep", "archive"] as const).map((choice) => (
        <label key={choice} className="inline-flex cursor-pointer items-center gap-1.5 text-sm">
          <input type="radio" name={name} value={choice} checked={user.choice === choice} onChange={() => onChoice(user.userId, choice)} className="h-4 w-4 accent-brand-600" />
          {choice === "keep" ? "Keep" : "Archive"}
        </label>
      ))}
    </fieldset>
  );
}

/** The reason and the note of the archive, one for all chosen users. Shown only while at least one user is set to Archive. */
export function ArchiveForm({ draft, count, onReason, onNote }: { draft: ImportDraft; count: number; onReason: (reason: ArchiveReason) => void; onNote: (note: string) => void }) {
  const note = draft.archive.note;
  const empty = note.trim() === "";
  return (
    <div className="space-y-3 rounded-lg border border-line bg-slate-50 p-3">
      <p className="text-sm font-medium">
        Archive {count} {count === 1 ? "user" : "users"}
      </p>
      <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
        <Field label="Reason" htmlFor="up-archive-reason" required>
          <Select id="up-archive-reason" value={draft.archive.reason} onChange={(e) => onReason(e.target.value as ArchiveReason)}>
            {ARCHIVE_REASONS.map((reason) => (
              <option key={reason} value={reason}>
                {ARCHIVE_REASON_LABEL[reason]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Note" htmlFor="up-archive-note" required error={empty ? "Write a note: why are these users archived?" : undefined} hint={`The same note is kept for every archived user. Up to ${ARCHIVE_NOTE_MAX} characters.`}>
          <Textarea id="up-archive-note" required maxLength={ARCHIVE_NOTE_MAX} aria-invalid={empty || undefined} value={note} onChange={(e) => onNote(e.target.value)} />
        </Field>
      </div>
    </div>
  );
}

export function MissingSection({
  draft,
  shown,
  onMore,
  onChoice,
  onAllChoices,
  onReason,
  onNote,
}: {
  draft: ImportDraft;
  shown: number;
  onMore: () => void;
  onChoice: (userId: string, choice: MissingChoice) => void;
  onAllChoices: (choice: MissingChoice) => void;
  onReason: (reason: ArchiveReason) => void;
  onNote: (note: string) => void;
}) {
  const missing = draft.missing;
  const archiving = missing.filter((user) => user.choice === "archive").length;
  const visible = missing.slice(0, shown);
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="up-missing-heading" className="text-sm font-semibold">
          Not in this file ({missing.length})
        </h3>
        {missing.length > 0 && (
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" aria-label="Archive all users who are not in this file" onClick={() => onAllChoices("archive")}>
              Archive all
            </Button>
            <Button size="sm" variant="secondary" aria-label="Keep all users who are not in this file" onClick={() => onAllChoices("keep")}>
              Keep all
            </Button>
          </div>
        )}
      </div>
      {draft.archiveError && <Alert tone="red">{draft.archiveError}</Alert>}
      {missing.length === 0 ? (
        <p className="text-sm text-muted">Every active {RESOURCE_LABEL[draft.userType]} user is in this file.</p>
      ) : (
        <>
          <p className="text-xs text-muted">
            Active {RESOURCE_LABEL[draft.userType]} users who are not in the file. Nothing happens to a user you keep. A user you archive can no longer sign in and moves to the Archive.
          </p>
          <Table head={["Keep or archive", "Employee ID", "Name", "Email", "Bill Type", "SBU", "Non-Billed Date"]}>
            {visible.map((user) => (
              <tr key={user.userId} className="align-top">
                <Td>
                  <MissingChoiceControl user={user} onChoice={onChoice} />
                </Td>
                <Td className="font-mono text-xs">{user.userId}</Td>
                <Td>{user.name}</Td>
                <Td>{user.email}</Td>
                <Td>{user.billType ?? <span className="text-muted">Not set</span>}</Td>
                <Td>{user.sbu ?? <span className="text-muted">Not set</span>}</Td>
                <Td>{user.nonBilledSince ? dmy(user.nonBilledSince) : <span className="text-muted">Not set</span>}</Td>
              </tr>
            ))}
          </Table>
          <ShowMore shown={visible.length} total={missing.length} noun="users who are not in this file" onMore={onMore} />
          {archiving > 0 && <ArchiveForm draft={draft} count={archiving} onReason={onReason} onNote={onNote} />}
        </>
      )}
    </section>
  );
}

/* ------------------------------- d: skipped by the system ------------------------------- */

export function SkippedSection({ rows, open, onToggle, shown, onMore }: { rows: DraftRow[]; open: boolean; onToggle: () => void; shown: number; onMore: () => void }) {
  return (
    <section>
      <CollapsibleHeading id="up-skipped" title="Skipped by the system" count={rows.length} open={open} onToggle={onToggle} />
      {open && (
        <div id="up-skipped">
          {rows.length === 0 ? (
            <p className="mt-2 text-sm text-muted">The system skips no row.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
              {rows.slice(0, shown).map((row) => (
                <li key={row.rowNumber} className="space-y-1 px-3 py-2.5 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <Badge tone="gray">Skipped</Badge>
                    <span className="font-medium">Row {row.rowNumber}</span>
                    <span className="font-mono text-xs">{row.values.userId || "No Employee ID"}</span>
                    {row.values.name && <span>{row.values.name}</span>}
                  </p>
                  <p className="text-xs text-muted">{skipReasonOf(row)}</p>
                </li>
              ))}
            </ul>
          )}
          <ShowMore shown={Math.min(shown, rows.length)} total={rows.length} noun="skipped rows" onMore={onMore} />
        </div>
      )}
    </section>
  );
}
