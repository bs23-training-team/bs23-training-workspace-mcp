"use client";

import { useEffect, useRef, useState } from "react";
import { USER_IMPORT_MAX_BYTES, type UserImportColumns } from "@bs23/contracts";
import { listWorkspaceTeams } from "../api";
import { checkFile, saveRows } from "../user-import-flow";
import {
  canSave,
  closeEffect,
  editCell,
  editTeams,
  fillEmpty,
  isSaving,
  problemCounts,
  problemRows,
  problemsText,
  resultText,
  savingText,
  startStage,
  summaryOf,
  type ImportDraft,
  type ImportResultView,
  type Stage,
  type TextField,
} from "../user-import";
import { AllRows, ProblemTable, ROWS_PER_PAGE, type CellActions, type TeamsState } from "./upload-users-table";
import { Alert, Button, Field, Table, Td } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";
import { CENTRAL_RND_LABEL } from "../central-rnd";

/* ------------------------------- step 1: choose a file ------------------------------- */

/** The headings the file should have. The system matches them by their letters and digits, so capitals and spaces do not matter. */
export const EXPECTED_HEADINGS = `Employee ID, Employee Name, Email, Position, Attendance Mode, User Type, Onboarding Date, Departure Date, Teams, and the Central R&D columns (${[CENTRAL_RND_LABEL.expertise, CENTRAL_RND_LABEL.billType, CENTRAL_RND_LABEL.nonBilledSince, CENTRAL_RND_LABEL.sbu, CENTRAL_RND_LABEL.plannedStatus, CENTRAL_RND_LABEL.experience, CENTRAL_RND_LABEL.notes].join(", ")}). ${CENTRAL_RND_LABEL.durationDays} is calculated by the system, so it is ignored.`;

export function ChooseStep({ error, waitingFor, inputKey, onFile }: { error: string; waitingFor?: string; inputKey?: number; onFile: (file: File) => void }) {
  const megabytes = USER_IMPORT_MAX_BYTES / (1024 * 1024);
  return (
    <>
      <p className="text-sm">
        Choose an .xlsx or .csv file with one row for each user, up to {megabytes} MB. The first row holds the column headings: {EXPECTED_HEADINGS}
      </p>
      {error && <Alert tone="red">{error}</Alert>}
      <Field label="File" htmlFor="up-file" hint="Nothing is saved yet. You check every row first.">
        <input
          key={inputKey}
          id="up-file"
          type="file"
          accept=".xlsx,.csv"
          disabled={waitingFor !== undefined}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onFile(file);
          }}
          className="block w-full text-sm file:mr-3 file:h-10 file:cursor-pointer file:rounded-lg file:border file:border-line file:bg-white file:px-4 file:text-sm file:font-medium hover:file:bg-slate-50"
        />
      </Field>
      {waitingFor !== undefined && (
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

/** "12 rows: 8 new users, 4 updates. 3 rows have problems." */
export function SummaryLine({ draft }: { draft: ImportDraft }) {
  const s = summaryOf(draft);
  return (
    <p className="text-sm" data-testid="upload-summary">
      <span className="font-medium">{s.total} {s.total === 1 ? "row" : "rows"}</span>: {s.create} new {s.create === 1 ? "user" : "users"}, {s.update} {s.update === 1 ? "update" : "updates"}, {s.withErrors} {s.withErrors === 1 ? "row" : "rows"} with problems.
    </p>
  );
}

export function CheckStep({
  draft,
  columns,
  notice,
  saving,
  teams,
  problemShown,
  allOpen,
  allShown,
  onToggleAll,
  onMoreProblems,
  onMoreAll,
  onCell,
  onTeams,
  onFill,
}: {
  draft: ImportDraft;
  columns: UserImportColumns;
  notice: string;
  saving: boolean;
  teams: TeamsState;
  problemShown: number;
  allOpen: boolean;
  allShown: number;
  onToggleAll: () => void;
  onMoreProblems: () => void;
  onMoreAll: () => void;
  onFill: (field: TextField, value: string, customPosition: string) => void;
} & CellActions) {
  const rowsWithProblems = problemRows(draft);
  const counts = problemCounts(draft);
  return (
    <>
      {notice && <Alert tone="red">{notice}</Alert>}
      <SummaryLine draft={draft} />
      <ColumnsNote columns={columns} />
      {draft.rows.length === 0 ? (
        <Alert tone="amber">The file has no rows under the headings. Choose another file.</Alert>
      ) : (
        <>
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Rows with problems ({rowsWithProblems.length})</h3>
            {rowsWithProblems.length === 0 ? (
              <p className="text-sm text-muted">No row has a problem. Check the list of all rows below, then save.</p>
            ) : (
              <>
                <p className="text-xs text-muted">Each red cell says what is wrong. Fix it in the box, or fill a whole column at once. The system checks every row again when you save.</p>
                {/* a disabled fieldset disables every box and button inside it while the rows are saved */}
                <fieldset disabled={saving} className="min-w-0">
                  <legend className="sr-only">Rows with problems</legend>
                  <ProblemTable draft={draft} teams={teams} shown={problemShown} onMore={onMoreProblems} onCell={onCell} onTeams={onTeams} onFill={onFill} />
                </fieldset>
              </>
            )}
          </section>
          <AllRows draft={draft} open={allOpen} onToggle={onToggleAll} shown={allShown} onMore={onMoreAll} />
        </>
      )}
      <p role="status" className="text-sm font-medium" data-testid="upload-problems-left">
        {saving ? savingText(draft.rows.length) : draft.rows.length === 0 ? "" : problemsText(counts)}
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
export interface UploadViewProps {
  stage: Stage;
  teams: TeamsState;
  inputKey: number;
  problemShown: number;
  allOpen: boolean;
  allShown: number;
  onFile: (file: File) => void;
  onSave: () => void;
  onClose: () => void;
  onChooseAgain: () => void;
  onToggleAll: () => void;
  onMoreProblems: () => void;
  onMoreAll: () => void;
  onCell: CellActions["onCell"];
  onTeams: CellActions["onTeams"];
  onFill: (field: TextField, value: string, customPosition: string) => void;
}

export function UploadUsersView({ stage, teams, inputKey, problemShown, allOpen, allShown, onFile, onSave, onClose, onChooseAgain, onToggleAll, onMoreProblems, onMoreAll, onCell, onTeams, onFill }: UploadViewProps) {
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
          {stage.step === "check" && (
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
            <Button loading={saving} disabled={saving || !canSave(checking.draft)} onClick={onSave} aria-describedby="upload-save-hint">
              {saving ? "Saving…" : `Save ${checking.draft.rows.length} ${checking.draft.rows.length === 1 ? "row" : "rows"}`}
            </Button>
          )}
        </>
      }
    >
      {stage.step === "choose" && <ChooseStep error={stage.error} inputKey={inputKey} onFile={onFile} />}
      {stage.step === "previewing" && <ChooseStep error="" waitingFor={stage.fileName} inputKey={inputKey} onFile={() => undefined} />}
      {checking && (
        <>
          <CheckStep
            draft={checking.draft}
            columns={checking.draft.columns}
            notice={checking.notice}
            saving={checking.saving}
            teams={teams}
            problemShown={problemShown}
            allOpen={allOpen}
            allShown={allShown}
            onToggleAll={onToggleAll}
            onMoreProblems={onMoreProblems}
            onMoreAll={onMoreAll}
            onCell={onCell}
            onTeams={onTeams}
            onFill={onFill}
          />
          <span id="upload-save-hint" className="sr-only">
            {checking.saving ? "" : problemsText(problemCounts(checking.draft))}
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
 * "Upload users" on All Users (DIR-18, DIR-19): choose a file, check and fix the rows, save. Three steps, one dialog. The API reads the
 * file, checks every row and saves all rows or none; this dialog only shows what came back (ADR-0017). `onClose` closes it; `onFinished`
 * closes it after a save and asks the page to read the list again (with a message to show, or none).
 */
export function UploadUsersDialog({ onClose, onFinished }: { onClose: () => void; onFinished: (message: string) => void }) {
  const [stage, setStage] = useState<Stage>(startStage);
  const [inputKey, setInputKey] = useState(0);
  const [teams, setTeams] = useState<TeamsState>({ status: "loading" });
  const [problemShown, setProblemShown] = useState(ROWS_PER_PAGE);
  const [allOpen, setAllOpen] = useState(false);
  const [allShown, setAllShown] = useState(ROWS_PER_PAGE);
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
    setProblemShown(ROWS_PER_PAGE);
    setAllOpen(false);
    setAllShown(ROWS_PER_PAGE);
    setStage(next);
  };
  const chooseAgain = () => {
    turn.current += 1;
    setInputKey((k) => k + 1);
    showStage(startStage());
  };

  const onFile = async (file: File) => {
    const mine = ++turn.current;
    setStage({ step: "previewing", fileName: file.name });
    const next = await checkFile(file);
    if (mine !== turn.current) return;
    if (next.step === "choose") setInputKey((k) => k + 1); // so the same file can be chosen again after it was refused
    showStage(next);
  };

  const onSave = async () => {
    if (stage.step !== "check" || stage.saving || !canSave(stage.draft)) return;
    const draft = stage.draft;
    const mine = ++turn.current;
    setStage({ ...stage, saving: true, notice: "" });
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
      problemShown={problemShown}
      allOpen={allOpen}
      allShown={allShown}
      onFile={(f) => void onFile(f)}
      onSave={() => void onSave()}
      onClose={close}
      onChooseAgain={chooseAgain}
      onToggleAll={() => setAllOpen((o) => !o)}
      onMoreProblems={() => setProblemShown((n) => n + ROWS_PER_PAGE)}
      onMoreAll={() => setAllShown((n) => n + ROWS_PER_PAGE)}
      onCell={(rowNumber, key, value) => change((d) => editCell(d, rowNumber, key, value))}
      onTeams={(rowNumber, list) => change((d) => editTeams(d, rowNumber, list))}
      onFill={(field, value, customPosition) => change((d) => fillEmpty(d, field, value, customPosition))}
    />
  );
}
