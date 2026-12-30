"use client";

import { useState, type ReactNode } from "react";
import type { UserImportTeam } from "@bs23/contracts";
import type { ApiTeam } from "../api";
import {
  CELL_KIND,
  choicesOf,
  defaultOf,
  fillableColumns,
  FIELD_LABEL,
  hasIssue,
  isAdded,
  isDefaulted,
  isIsoDay,
  isRed,
  isUsable,
  isWarned,
  isYellow,
  newRows,
  newUserColumns,
  shownValue,
  type CellKey,
  type ColumnField,
  type Decision,
  type DraftRow,
  type ImportDraft,
  type TextField,
} from "../user-import";
import { Button, Checkbox, Input, Select, Table, Td } from "@/components/ui/ui";
import { cn } from "@/lib/utils";

/** The teams of the workspace the Teams cells choose from. */
export type TeamsState = { status: "loading" } | { status: "ready"; list: Pick<ApiTeam, "id" | "name">[] } | { status: "error"; error: string };

/** How many rows a section shows at first and each time "Show more" is pressed. A table of thousands of boxes would make every key slow. */
export const ROWS_PER_PAGE = 50;

const ID_OF = (row: DraftRow, key: CellKey) => `up-${row.rowNumber}-${key}`;

/* ------------------------------- show more ------------------------------- */

/** "Showing 50 of 120 new users. Show 50 more": every section pages the same way. */
export function ShowMore({ shown, total, noun, onMore }: { shown: number; total: number; noun: string; onMore: () => void }) {
  if (total <= shown) return null;
  return (
    <p className="mt-2 text-sm text-muted">
      Showing {shown} of {total} {noun}.{" "}
      <button type="button" className="font-medium text-brand-700 underline" onClick={onMore}>
        Show {Math.min(ROWS_PER_PAGE, total - shown)} more
      </button>
    </p>
  );
}

/* ------------------------------- one cell ------------------------------- */

/** The error of a cell, under it. It is text as well as red, so the meaning never rests on colour alone. */
function CellProblem({ id, message }: { id: string; message: string }) {
  return (
    <p id={id} className="mt-1 text-xs font-medium text-red-700">
      <span className="sr-only">Problem: </span>
      {message}
    </p>
  );
}

/** The warning of a cell, or what it will get, under it. Text as well as yellow. */
function CellNote({ id, warning, willBe }: { id: string; warning?: string; willBe?: string }) {
  return (
    <p id={id} className="mt-1 text-xs text-amber-900">
      <span className="sr-only">Warning: </span>
      {warning}
      {willBe && <span className={cn("block font-medium", warning && "mt-0.5")}>Will be: {willBe}</span>}
    </p>
  );
}

/** What the API read from the file, shown next to a box that could not take it (a date or a choice it did not understand). */
function InTheFile({ text }: { text: string }) {
  return (
    <p className="mt-1 text-xs text-muted">
      In the file: <span className="break-all font-medium text-ink">{text}</span>
    </p>
  );
}

const SHOWN_EMPTY = <span className="text-muted">Not set</span>;

/** The text of a cell that is not being fixed. */
function readOnlyOf(row: DraftRow, field: ColumnField): ReactNode {
  if (field === "teams") return row.values.teams.length ? row.values.teams.map((team) => team.name).join(", ") : SHOWN_EMPTY;
  return row.values[field] ? shownValue(row.values, field) : SHOWN_EMPTY;
}

export interface CellActions {
  onCell: (rowNumber: number, key: TextField | "customPosition", value: string) => void;
  onTeams: (rowNumber: number, teams: UserImportTeam[]) => void;
}

/**
 * A cell of the table of new users. A row set to Skip is grey text. A row set to Add has a box where the API found something (a problem:
 * red, a warning or a default: yellow), otherwise it shows the value as text.
 */
export function Cell({ row, field, teams, uploadedOn, onCell, onTeams }: { row: DraftRow; field: ColumnField; teams: TeamsState; uploadedOn: string } & CellActions) {
  const kind = CELL_KIND[field];
  if (!isAdded(row) || !hasIssue(row, field)) return <Td className={row.decision === "skip" ? "text-muted" : undefined}>{readOnlyOf(row, field)}</Td>;

  const id = ID_OF(row, field);
  const label = `${FIELD_LABEL[field]}, row ${row.rowNumber}`;
  const message = row.errors[field];
  const red = isRed(row, field);
  const yellow = isYellow(row, field);
  const warning = isWarned(row, field) ? row.warnings[field] : undefined;
  const willBe = isDefaulted(row, field) ? defaultOf(field as "position" | "attendanceMode" | "onboardDate", uploadedOn) : undefined;
  const errorId = `${id}-error`;
  const noteId = `${id}-note`;
  const describedBy = red ? errorId : yellow ? noteId : undefined;
  const asRead = kind === "teams" ? "" : row.asRead[field as TextField];
  const unreadable = Boolean(message || row.warnings[field]) && asRead !== "" && (kind === "date" || kind === "position" || kind === "attendanceMode" || kind === "resource") && !isUsable(row.asRead, field);

  let box: ReactNode;
  if (kind === "teams") {
    const chosen = new Set(row.values.teams.map((team) => team.id));
    box =
      teams.status === "ready" ? (
        <fieldset className="min-w-[10rem]" aria-describedby={describedBy}>
          <legend className="sr-only">{label}</legend>
          <div className="flex max-h-28 flex-col gap-1.5 overflow-y-auto">
            {teams.list.map((team) => (
              <Checkbox
                key={team.id}
                label={team.name}
                checked={chosen.has(team.id)}
                onChange={(on) => onTeams(row.rowNumber, on ? [...row.values.teams, { id: team.id, name: team.name }] : row.values.teams.filter((t) => t.id !== team.id))}
              />
            ))}
            {teams.list.length === 0 && <span className="text-xs text-muted">The workspace has no teams yet.</span>}
          </div>
        </fieldset>
      ) : (
        <p role="status" className="text-xs text-muted">
          {teams.status === "loading" ? "Loading teams…" : teams.error}
        </p>
      );
  } else if (kind === "date") {
    const value = row.values[field as TextField];
    box = <Input id={id} type="date" aria-label={label} aria-describedby={describedBy} invalid={red} className="min-w-[9.5rem]" value={isIsoDay(value) ? value : ""} onChange={(e) => onCell(row.rowNumber, field as TextField, e.target.value)} />;
  } else if (kind === "text") {
    box = <Input id={id} aria-label={label} aria-describedby={describedBy} invalid={red} className="min-w-[9.5rem]" value={row.values[field as TextField]} onChange={(e) => onCell(row.rowNumber, field as TextField, e.target.value)} />;
  } else {
    const value = row.values[field as TextField];
    const choices = choicesOf(kind);
    const other = field === "position" && value === "OTHER";
    const nameRed = isRed(row, "customPosition");
    const nameId = `${id}-name`;
    box = (
      <>
        <Select id={id} aria-label={label} aria-describedby={describedBy} aria-invalid={red || undefined} className={cn("min-w-[9.5rem]", red && "border-red-400", yellow && "border-amber-400")} value={choices.some((c) => c.value === value) ? value : ""} onChange={(e) => onCell(row.rowNumber, field as TextField, e.target.value)}>
          <option value="">Choose…</option>
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </Select>
        {other && (
          <div className="mt-1.5">
            <Input id={nameId} aria-label={`Position name, row ${row.rowNumber}`} aria-describedby={nameRed ? `${nameId}-error` : undefined} invalid={nameRed} placeholder="Position name" maxLength={100} value={row.values.customPosition} onChange={(e) => onCell(row.rowNumber, "customPosition", e.target.value)} />
            {nameRed && row.errors.customPosition && <CellProblem id={`${nameId}-error`} message={row.errors.customPosition} />}
          </div>
        )}
      </>
    );
  }

  return (
    <Td className={cn("min-w-[11rem]", red && "bg-red-50", yellow && "bg-amber-50")}>
      {box}
      {unreadable && <InTheFile text={asRead} />}
      {red && message && <CellProblem id={errorId} message={message} />}
      {yellow && <CellNote id={noteId} warning={warning} willBe={willBe} />}
    </Td>
  );
}

/* ------------------------------- fill all empty ------------------------------- */

/** One value for every empty red cell of a column. It never overwrites a cell that already has a value. */
export function FillControl({ field, count, onFill }: { field: TextField; count: number; onFill: (field: TextField, value: string, customPosition: string) => void }) {
  const [value, setValue] = useState("");
  const [name, setName] = useState("");
  const kind = CELL_KIND[field];
  const label = FIELD_LABEL[field];
  const choices = choicesOf(kind);
  const ready = value.trim() !== "" && (value !== "OTHER" || name.trim() !== "");
  const valueLabel = `Value for the ${count} empty ${label} ${count === 1 ? "cell" : "cells"}`;
  return (
    <div role="group" aria-label={`Fill all empty ${label} cells`} className="mt-2 space-y-1 font-normal normal-case tracking-normal text-ink">
      {kind === "date" ? (
        <Input type="date" aria-label={valueLabel} className="h-8 min-w-[9rem]" value={value} onChange={(e) => setValue(e.target.value)} />
      ) : kind === "text" ? (
        <Input aria-label={valueLabel} className="h-8 min-w-[9rem]" value={value} onChange={(e) => setValue(e.target.value)} />
      ) : (
        <Select aria-label={valueLabel} className="h-8 min-w-[9rem]" value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="">Choose…</option>
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </Select>
      )}
      {field === "position" && value === "OTHER" && <Input aria-label="Position name for the empty cells" placeholder="Position name" className="h-8" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />}
      <Button size="sm" variant="secondary" disabled={!ready} aria-label={`Fill all empty ${label} cells (${count})`} onClick={() => onFill(field, value, name)}>
        Fill all empty ({count})
      </Button>
    </div>
  );
}

/* ------------------------------- Add or Skip ------------------------------- */

/** The Add / Skip choice of one new user: two radio buttons, so the arrow keys move between them. */
export function DecisionControl({ row, onDecision }: { row: DraftRow; onDecision: (rowNumber: number, decision: Decision) => void }) {
  const name = `up-decision-${row.rowNumber}`;
  return (
    <fieldset className="flex gap-3">
      <legend className="sr-only">
        Row {row.rowNumber}, {row.values.userId || "no Employee ID"}: add or skip this user
      </legend>
      {(["add", "skip"] as const).map((decision) => (
        <label key={decision} className="inline-flex cursor-pointer items-center gap-1.5 text-sm">
          <input type="radio" name={name} value={decision} checked={row.decision === decision} onChange={() => onDecision(row.rowNumber, decision)} className="h-4 w-4 accent-brand-600" />
          {decision === "add" ? "Add" : "Skip"}
        </label>
      ))}
    </fieldset>
  );
}

/* ------------------------------- the table of new users ------------------------------- */

/**
 * The new users, one row each, with Add or Skip. A row set to Skip is grey and not checked. In a row set to Add, a red cell says what is
 * wrong and can be fixed; a yellow cell says what the system did with it ("Will be: ...") and can be filled or left.
 */
export function NewUsersTable({ draft, teams, shown, onMore, onFill, onDecision, ...actions }: { draft: ImportDraft; teams: TeamsState; shown: number; onMore: () => void; onFill: (field: TextField, value: string, customPosition: string) => void; onDecision: (rowNumber: number, decision: Decision) => void } & CellActions) {
  const rows = newRows(draft);
  const columns = newUserColumns(draft);
  const fill = new Map(fillableColumns(draft).map((column) => [column.field, column.count]));
  const head: ReactNode[] = [
    "Add or skip",
    "Row",
    ...columns.map((field) => (
      <div key={field}>
        <span>{FIELD_LABEL[field]}</span>
        {fill.has(field as TextField) && <FillControl field={field as TextField} count={fill.get(field as TextField)!} onFill={onFill} />}
      </div>
    )),
  ];
  const visible = rows.slice(0, shown);
  return (
    <div>
      <Table head={head}>
        {visible.map((row) => (
          <tr key={row.rowNumber} className={cn("align-top", row.decision === "skip" && "bg-slate-50 text-muted")} data-skipped={row.decision === "skip" ? "true" : undefined}>
            <Td>
              <DecisionControl row={row} onDecision={onDecision} />
            </Td>
            <Td className="whitespace-nowrap font-medium">
              Row {row.rowNumber}
              {row.decision === "skip" && <span className="block text-xs font-normal">Skipped: not checked, not saved</span>}
              {isAdded(row) && row.errors.row && <CellProblem id={ID_OF(row, "row")} message={row.errors.row} />}
              {isAdded(row) && row.warnings.row && <CellNote id={`${ID_OF(row, "row")}-note`} warning={row.warnings.row} />}
            </Td>
            {columns.map((field) => (
              <Cell key={field} row={row} field={field} teams={teams} uploadedOn={draft.uploadedOn} {...actions} />
            ))}
          </tr>
        ))}
      </Table>
      <ShowMore shown={visible.length} total={rows.length} noun="new users" onMore={onMore} />
    </div>
  );
}
