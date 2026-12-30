"use client";

import { useEffect, useRef, useState } from "react";
import { USER_IMPORT_MAX_BYTES, type ArchiveReason, type UserImportColumns, type UserResource } from "@bs23/contracts";
import { listWorkspaceTeams } from "../api";
import { checkFile, saveRows } from "../user-import-flow";
import {
  canSave,
  closeEffect,
  editCell,
  editTeams,
  existingRows,
  fillEmpty,
  isSaving,
  newRows,
  problemsText,
  resultText,
  saveLabel,
  savingText,
  setAllDecisions,
  setAllMissing,
  setArchiveNote,
  setArchiveReason,
  setDecision,
  setMissingChoice,
  skipText,
  startStage,
  summaryOf,
  systemSkippedRows,
  USER_TYPE_CHOICES,
  USER_TYPE_HINT,
  userTypeOf,
  type Decision,
  type ImportDraft,
  type ImportResultView,
  type MissingChoice,
  type Stage,
  type TextField,
} from "../user-import";
import { ExistingSection, MissingSection, SkippedSection } from "./upload-users-sections";
import { NewUsersTable, ROWS_PER_PAGE, type CellActions, type TeamsState } from "./upload-users-table";
import { Alert, Button, Field, Select, Table, Td } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";
import { CENTRAL_RND_LABEL } from "../central-rnd";

/** The four sections of step 2 that page their rows. */
export type SectionKey = "created" | "existing" | "missing" | "skipped";
/** The two sections that start closed. */
export type FoldKey = "existing" | "skipped";

const FIRST_PAGES: Record<SectionKey, number> = { created: ROWS_PER_PAGE, existing: ROWS_PER_PAGE, missing: ROWS_PER_PAGE, skipped: ROWS_PER_PAGE };
const CLOSED: Record<FoldKey, boolean> = { existing: false, skipped: false };

/* ------------------------------- step 1: choose the user type and a file ------------------------------- */

/** The headings the file should have. The system matches them by their letters and digits, so capitals and spaces do not matter. */
export const EXPECTED_HEADINGS = `Employee ID, Employee Name, Email, Position, Attendance Mode, User Type, Onboarding Date, Departure Date, Teams, and the Central R&D columns (${[CENTRAL_RND_LABEL.expertise, CENTRAL_RND_LABEL.billType, CENTRAL_RND_LABEL.nonBilledSince, CENTRAL_RND_LABEL.sbu, CENTRAL_RND_LABEL.plannedStatus, CENTRAL_RND_LABEL.experience, CENTRAL_RND_LABEL.notes].join(", ")}). ${CENTRAL_RND_LABEL.durationDays} is calculated by the system, so it is ignored.`;

export function ChooseStep({ error, waitingFor, inputKey, userType, onUserType, onFile }: { error: string; waitingFor?: string; inputKey?: number; userType: UserResource | ""; onUserType: (value: string) => void; onFile: (file: File) => void }) {
  const megabytes = USER_IMPORT_MAX_BYTES / (1024 * 1024);
  const waiting = waitingFor !== undefined;
  return (
    <>
      <p className="text-sm">
        Choose the user type of the file, then an .xlsx or .csv file with one row for each user, up to {megabytes} MB. The first row holds the column headings: {EXPECTED_HEADINGS} An empty User Type cell means the user type you choose here.
      </p>
      {error && <Alert tone="red">{error}</Alert>}
      <div className="space-y-1">
        <Field label="User type of this file" htmlFor="up-type" required>
          <Select id="up-type" required disabled={waiting} aria-describedby="up-type-hint" value={userType} onChange={(e) => onUserType(e.target.value)}>
            <option value="">Choose the user type…</option>
            {USER_TYPE_CHOICES.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </Select>
        </Field>
        <p id="up-type-hint" className="text-xs text-muted">
          {USER_TYPE_HINT}
        </p>
      </div>
      <Field label="File" htmlFor="up-file" hint={userType === "" ? "Choose the user type first." : "Nothing is saved yet. You check every row first."}>
        <input
          key={inputKey}
          id="up-file"
          type="file"
          accept=".xlsx,.csv"
          disabled={waiting || userType === ""}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onFile(file);
          }}
          className="block w-full text-sm file:mr-3 file:h-10 file:cursor-pointer file:rounded-lg file:border file:border-line file:bg-white file:px-4 file:text-sm file:font-medium hover:file:bg-slate-50"
        />
      </Field>
      {waiting && (
        <p role="status" className="text-sm text-muted">
          Reading and checking {waitingFor}… A large file can take a few seconds.
        </p>
      )}
    </>
  );
}

/* ------------------------------- step 2: check the rows ------------------------------- */

/** "Columns not used": the headings the system did not understand or calculates itself. */
export function ColumnsNote({ columns }: { columns: UserImportColumns }) {
  if (columns.unknown.length === 0 && columns.ignored.length === 0) return null;
  return (
    <ul className="space-y-0.5 text-xs text-muted">
      {columns.unknown.length > 0 && <li>Columns the system does not know, so they are ignored: {columns.unknown.join(", ")}.</li>}
      {columns.ignored.length > 0 && <li>Columns the system calculates itself, so they are ignored: {columns.ignored.join(", ")}.</li>}
    </ul>
  );
}

/** "120 rows: 18 new users, 40 existing users, 62 skipped by the system. 2 users are not in this file." */
export function SummaryLine({ draft }: { draft: ImportDraft }) {
  const s = summaryOf(draft);
  const rows = (n: number) => `${n} ${n === 1 ? "row" : "rows"}`;
  return (
    <p className="text-sm" data-testid="upload-summary">
      <span className="font-medium">{rows(s.total)}</span>: {s.create} new {s.create === 1 ? "user" : "users"}, {s.update} existing {s.update === 1 ? "user" : "users"}, {s.skip} skipped by the system. {s.missing} {s.missing === 1 ? "user is" : "users are"} not in this file.
    </p>
  );
}

/** What the PM does with the handlers of step 2. */
export interface CheckActions extends CellActions {
  onToggle: (section: FoldKey) => void;
  onMore: (section: SectionKey) => void;
  onFill: (field: TextField, value: string, customPosition: string) => void;
  onDecision: (rowNumber: number, decision: Decision) => void;
  onAllDecisions: (decision: Decision) => void;
  onChoice: (userId: string, choice: MissingChoice) => void;
  onAllChoices: (choice: MissingChoice) => void;
  onReason: (reason: ArchiveReason) => void;
  onNote: (note: string) => void;
}

export function CheckStep({ draft, notice, saving, teams, shown, open, onToggle, onMore, onCell, onTeams, onFill, onDecision, onAllDecisions, onChoice, onAllChoices, onReason, onNote }: { draft: ImportDraft; notice: string; saving: boolean; teams: TeamsState; shown: Record<SectionKey, number>; open: Record<FoldKey, boolean> } & CheckActions) {
  const created = newRows(draft);
  return (
    <>
      {notice && <Alert tone="red">{notice}</Alert>}
      <SummaryLine draft={draft} />
      <ColumnsNote columns={draft.columns} />
      {draft.rows.length === 0 ? (
        <Alert tone="amber">The file has no rows under the headings. Choose another file.</Alert>
      ) : (
        // a disabled fieldset disables every box and button inside it while the rows are saved
        <fieldset disabled={saving} className="min-w-0 space-y-6">
          <legend className="sr-only">Check the rows</legend>
          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="up-new-heading" className="text-sm font-semibold">
                New users ({created.length})
              </h3>
              {created.length > 0 && (
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" aria-label="Add all new users" onClick={() => onAllDecisions("add")}>
                    Add all
                  </Button>
                  <Button size="sm" variant="secondary" aria-label="Skip all new users" onClick={() => onAllDecisions("skip")}>
                    Skip all
                  </Button>
                </div>
              )}
            </div>
            {created.length === 0 ? (
              <p className="text-sm text-muted">The file has no new user.</p>
            ) : (
              <>
                <p className="text-xs text-muted">
                  Add or skip each new user. A red cell is a problem that stops the user from being added: fix it, or skip the user. A yellow cell is not a problem: the system fills it with the value it says, and you may fill it yourself.
                </p>
                <NewUsersTable draft={draft} teams={teams} shown={shown.created} onMore={() => onMore("created")} onCell={onCell} onTeams={onTeams} onFill={onFill} onDecision={onDecision} />
              </>
            )}
          </section>
          <ExistingSection rows={existingRows(draft)} open={open.existing} onToggle={() => onToggle("existing")} shown={shown.existing} onMore={() => onMore("existing")} />
          <MissingSection draft={draft} shown={shown.missing} onMore={() => onMore("missing")} onChoice={onChoice} onAllChoices={onAllChoices} onReason={onReason} onNote={onNote} />
          <SkippedSection rows={systemSkippedRows(draft)} open={open.skipped} onToggle={() => onToggle("skipped")} shown={shown.skipped} onMore={() => onMore("skipped")} />
        </fieldset>
      )}
      <p role="status" className="text-sm font-medium" data-testid="upload-problems-left">
        {saving ? savingText(draft.rows.length) : draft.rows.length === 0 ? "" : problemsText(draft)}
      </p>
    </>
  );
}

/* ------------------------------- step 3: the result ------------------------------- */

export function ResultStep({ result }: { result: ImportResultView }) {
  return (
    <>
      <Alert tone="green">
        <span className="font-medium">{resultText(result)}</span>
      </Alert>
      {result.emailNotSent.length > 0 && (
        <section className="space-y-2">
          <p className="text-sm">These users did not get their account email. Use Reset password for each of them.</p>
          <Table head={["Employee ID", "Name"]}>
            {result.emailNotSent.map((user) => (
              <tr key={user.userId}>
                <Td className="font-mono text-xs">{user.userId}</Td>
                <Td>{user.name}</Td>
              </tr>
            ))}
          </Table>
        </section>
      )}
    </>
  );
}

/* ------------------------------- the dialog ------------------------------- */

/** What the dialog draws for one stage, and nothing else: all the state is in `UploadUsersDialog`. Separate so each stage can be rendered and tested. */
export interface UploadViewProps extends CheckActions {
  stage: Stage;
  teams: TeamsState;
  inputKey: number;
  /** The user type chosen in step 1 ("" until the PM chooses). */
  userType: UserResource | "";
  shown: Record<SectionKey, number>;
  open: Record<FoldKey, boolean>;
  onUserType: (value: string) => void;
  onFile: (file: File) => void;
  onSave: () => void;
  onClose: () => void;
  onChooseAgain: () => void;
}

export function UploadUsersView({ stage, teams, inputKey, userType, shown, open, onUserType, onFile, onSave, onClose, onChooseAgain, ...actions }: UploadViewProps) {
  const saving = isSaving(stage);
  const checking = stage.step === "check" ? stage : null;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Upload users"
      size={stage.step === "check" ? "full" : undefined}
      wide={stage.step !== "check"}
      persistent={saving}
      footer={
        <>
          {checking && (
            <span id="upload-skip-count" className="mr-auto self-center text-xs text-muted" data-testid="upload-skip-count">
              {skipText(checking.draft)}
            </span>
          )}
          {checking && (
            <Button variant="secondary" disabled={saving} onClick={onChooseAgain}>
              Choose another file
            </Button>
          )}
          {stage.step === "failed" && <Button onClick={onChooseAgain}>Choose the file again</Button>}
          {stage.step !== "result" ? (
            <Button variant="secondary" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
          ) : (
            <Button onClick={onClose}>Close</Button>
          )}
          {checking && (
            <Button loading={saving} disabled={saving || !canSave(checking.draft)} onClick={onSave} aria-describedby="upload-save-hint upload-skip-count">
              {saving ? "Saving…" : saveLabel(checking.draft)}
            </Button>
          )}
        </>
      }
    >
      {stage.step === "choose" && <ChooseStep error={stage.error} inputKey={inputKey} userType={userType} onUserType={onUserType} onFile={onFile} />}
      {stage.step === "previewing" && <ChooseStep error="" waitingFor={stage.fileName} inputKey={inputKey} userType={userType} onUserType={onUserType} onFile={() => undefined} />}
      {checking && (
        <>
          <CheckStep draft={checking.draft} notice={checking.notice} saving={checking.saving} teams={teams} shown={shown} open={open} {...actions} />
          <span id="upload-save-hint" className="sr-only">
            {checking.saving ? "" : problemsText(checking.draft)}
          </span>
        </>
      )}
      {stage.step === "failed" && (
        <>
          <Alert tone="red">{stage.message}</Alert>
          <p className="text-sm text-muted">Choose the file again to check it from the start, or close this dialog to see the user list as it is now.</p>
        </>
      )}
      {stage.step === "result" && <ResultStep result={stage} />}
    </Dialog>
  );
}

/**
 * "Upload users" on All Users (DIR-18, DIR-19, DIR-20): choose the user type and a file, check the four sections, save. Three steps, one
 * dialog. The API reads the file, checks every row and saves all rows or none; this dialog only shows what came back (ADR-0017,
 * ADR-0018). `onClose` closes it; `onFinished` closes it after a save and asks the page to read the list again (with a message to show,
 * or none).
 */
export function UploadUsersDialog({ onClose, onFinished }: { onClose: () => void; onFinished: (message: string) => void }) {
  const [stage, setStage] = useState<Stage>(startStage);
  const [inputKey, setInputKey] = useState(0);
  const [userType, setUserType] = useState<UserResource | "">("");
  const [teams, setTeams] = useState<TeamsState>({ status: "loading" });
  const [shown, setShown] = useState(FIRST_PAGES);
  const [open, setOpen] = useState(CLOSED);
  // A file the PM chose before choosing another one must not change the screen when its answer comes late.
  const turn = useRef(0);

  // The teams of the workspace for the Teams cells, read once when the dialog opens.
  useEffect(() => {
    let outdated = false;
    void listWorkspaceTeams().then((r) => {
      if (!outdated) setTeams(r.ok ? { status: "ready", list: r.data ?? [] } : { status: "error", error: r.error });
    });
    return () => {
      outdated = true;
    };
  }, []);

  const showStage = (next: Stage) => {
    setShown(FIRST_PAGES);
    setOpen(CLOSED);
    setStage(next);
  };
  const chooseAgain = () => {
    turn.current += 1;
    setInputKey((k) => k + 1);
    showStage(startStage());
  };

  const onFile = async (file: File) => {
    const type = userTypeOf(userType);
    if (!type) return;
    const mine = ++turn.current;
    setStage({ step: "previewing", fileName: file.name });
    const next = await checkFile(file, type);
    if (mine !== turn.current) return;
    if (next.step === "choose") setInputKey((k) => k + 1); // so the same file can be chosen again after it was refused
    showStage(next);
  };

  const onSave = async () => {
    if (stage.step !== "check" || stage.saving || !canSave(stage.draft)) return;
    const draft = stage.draft;
    const mine = ++turn.current;
    setStage({ ...stage, saving: true, notice: "", draft: { ...draft, archiveError: "" } });
    const next = await saveRows(draft);
    if (mine !== turn.current) return;
    showStage(next);
  };

  const change = (edit: (draft: ImportDraft) => ImportDraft) => setStage((s) => (s.step === "check" && !s.saving ? { ...s, draft: edit(s.draft) } : s));

  const close = () => {
    const effect = closeEffect(stage);
    if (effect.reload) onFinished(effect.toast);
    else onClose();
  };

  return (
    <UploadUsersView
      stage={stage}
      teams={teams}
      inputKey={inputKey}
      userType={userType}
      shown={shown}
      open={open}
      onUserType={(value) => setUserType(userTypeOf(value) ?? "")}
      onFile={(f) => void onFile(f)}
      onSave={() => void onSave()}
      onClose={close}
      onChooseAgain={chooseAgain}
      onToggle={(section) => setOpen((o) => ({ ...o, [section]: !o[section] }))}
      onMore={(section) => setShown((n) => ({ ...n, [section]: n[section] + ROWS_PER_PAGE }))}
      onCell={(rowNumber, key, value) => change((d) => editCell(d, rowNumber, key, value))}
      onTeams={(rowNumber, list) => change((d) => editTeams(d, rowNumber, list))}
      onFill={(field, value, customPosition) => change((d) => fillEmpty(d, field, value, customPosition))}
      onDecision={(rowNumber, decision) => change((d) => setDecision(d, rowNumber, decision))}
      onAllDecisions={(decision) => change((d) => setAllDecisions(d, decision))}
      onChoice={(userId, choice) => change((d) => setMissingChoice(d, userId, choice))}
      onAllChoices={(choice) => change((d) => setAllMissing(d, choice))}
      onReason={(reason) => change((d) => setArchiveReason(d, reason))}
      onNote={(note) => change((d) => setArchiveNote(d, note))}
    />
  );
}
