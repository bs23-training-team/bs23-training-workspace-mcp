"use client";

import { useState, type ReactNode } from "react";
import type { UserImportTeam } from "@bs23/contracts";
import type { ApiTeam } from "../api";
import {
  CELL_KIND,
  choicesOf,
  fillableColumns,
  FIELD_LABEL,
  isRed,
  planOf,
  problemColumns,
  problemRows,
  type CellKey,
  type ColumnField,
  type DraftRow,
  type ImportDraft,
  type TextField,
} from "../user-import";
import { Badge, Button, Checkbox, Input, Select, Table, Td } from "@/components/ui/ui";
import { cn } from "@/lib/utils";

/** The teams of the workspace the Teams cells choose from. */
export type TeamsState = { status: "loading" } | { status: "ready"; list: Pick<ApiTeam, "id" | "name">[] } | { status: "error"; error: string };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** How many rows a table shows at first and each time "Show more" is pressed. A table of thousands of boxes would make every key slow. */
export const ROWS_PER_PAGE = 50;

const ID_OF = (row: DraftRow, key: CellKey) => `up-${row.rowNumber}-${key}`;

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
  const value = row.values[field];
  if (!value) return SHOWN_EMPTY;
  return choicesOf(CELL_KIND[field]).find((choice) => choice.value === value)?.label ?? value;
}

export interface CellActions {
  onCell: (rowNumber: number, key: TextField | "customPosition", value: string) => void;
  onTeams: (rowNumber: number, teams: UserImportTeam[]) => void;
}

/** A cell of the table: the box to fix it when the API found a problem in it, otherwise the value as text. */
export function Cell({ row, field, teams, onCell, onTeams }: { row: DraftRow; field: ColumnField; teams: TeamsState } & CellActions) {
  const kind = CELL_KIND[field];
  const fixable = Boolean(row.errors[field]) || (field === "position" && Boolean(row.errors.customPosition));
  if (!fixable) return <Td>{readOnlyOf(row, field)}</Td>;

  const id = ID_OF(row, field);
  const label = `${FIELD_LABEL[field]}, row ${row.rowNumber}`;
  const message = row.errors[field];
  const red = isRed(row, field);
  const errorId = `${id}-error`;
  const describedBy = red ? errorId : undefined;
  const asRead = kind === "teams" ? "" : row.asRead[field as TextField];
  const unreadable = Boolean(message) && asRead !== "" && (kind === "date" || kind === "position" || kind === "attendanceMode" || kind === "resource");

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
    box = <Input id={id} type="date" aria-label={label} aria-describedby={describedBy} invalid={red} className="min-w-[9.5rem]" value={ISO_DAY.test(value) ? value : ""} onChange={(e) => onCell(row.rowNumber, field as TextField, e.target.value)} />;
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
        <Select id={id} aria-label={label} aria-describedby={describedBy} aria-invalid={red || undefined} className={cn("min-w-[9.5rem]", red && "border-red-400")} value={choices.some((c) => c.value === value) ? value : ""} onChange={(e) => onCell(row.rowNumber, field as TextField, e.target.value)}>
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
    <Td className={cn("min-w-[11rem]", red && "bg-red-50")}>
      {box}
      {unreadable && <InTheFile text={asRead} />}
      {red && message && <CellProblem id={errorId} message={message} />}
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

/* ------------------------------- the table of problem rows ------------------------------- */

/** Only the rows with problems and only the columns that have a problem. A cell with a problem is red, says what is wrong and can be fixed. */
export function ProblemTable({ draft, teams, shown, onMore, onFill, ...actions }: { draft: ImportDraft; teams: TeamsState; shown: number; onMore: () => void; onFill: (field: TextField, value: string, customPosition: string) => void } & CellActions) {
  const rows = problemRows(draft);
  // Employee ID and Employee Name are always shown (the first can only be fixed by hand, the second can be filled); then the columns with a problem.
  const columns = ["userId", "name", ...problemColumns(draft).filter((field) => field !== "userId" && field !== "name")] as ColumnField[];
  const fill = new Map(fillableColumns(draft).map((column) => [column.field, column.count]));
  const head: ReactNode[] = [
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
          <tr key={row.rowNumber} className="align-top">
            <Td className="whitespace-nowrap font-medium">
              Row {row.rowNumber}
              {row.errors.row && <CellProblem id={ID_OF(row, "row")} message={row.errors.row} />}
            </Td>
            {columns.map((field) => (
              <Cell key={field} row={row} field={field} teams={teams} {...actions} />
            ))}
          </tr>
        ))}
      </Table>
      {rows.length > visible.length && (
        <p className="mt-2 text-sm text-muted">
          Showing {visible.length} of {rows.length} rows with problems.{" "}
          <button type="button" className="font-medium text-brand-700 underline" onClick={onMore}>
            Show {Math.min(ROWS_PER_PAGE, rows.length - visible.length)} more
          </button>
        </p>
      )}
    </div>
  );
}

/* ------------------------------- all rows ------------------------------- */

/** One row of the "All rows" list: a New or Update badge and what the row will do. */
export function RowPlanItem({ row }: { row: DraftRow }) {
  const plan = planOf(row);
  const name = row.values.name || row.current?.name || "";
  return (
    <li className="space-y-1 px-3 py-2.5 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <Badge tone={row.action === "create" ? "green" : "blue"}>{row.action === "create" ? "New" : "Update"}</Badge>
        <span className="font-medium">Row {row.rowNumber}</span>
        <span className="font-mono text-xs">{row.values.userId || "No Employee ID"}</span>
        {name && <span>{name}</span>}
        {Object.keys(row.errors).length > 0 && <Badge tone="red">Has problems</Badge>}
      </p>
      {row.action === "create" ? (
        <p className="text-xs text-muted">{plan.filled.length ? plan.filled.map((item) => `${item.label}: ${item.value}`).join(" · ") : "No details yet."}</p>
      ) : (
        <>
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
          {plan.keeps.length > 0 && <p className="text-xs text-muted">Keeps current: {plan.keeps.map((field) => FIELD_LABEL[field]).join(", ")}.</p>}
        </>
      )}
    </li>
  );
}

/** Every row, collapsed until the PM opens it. */
export function AllRows({ draft, open, onToggle, shown, onMore }: { draft: ImportDraft; open: boolean; onToggle: () => void; shown: number; onMore: () => void }) {
  const rows = draft.rows;
  return (
    <section>
      <h3 className="text-sm font-semibold">
        <button type="button" aria-expanded={open} aria-controls="up-all-rows" onClick={onToggle} className="inline-flex items-center gap-1.5 rounded-md py-1 hover:text-brand-700">
          <span aria-hidden>{open ? "▾" : "▸"}</span>
          All rows ({rows.length})
        </button>
      </h3>
      {open && (
        <div id="up-all-rows">
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
            {rows.slice(0, shown).map((row) => (
              <RowPlanItem key={row.rowNumber} row={row} />
            ))}
          </ul>
          {rows.length > shown && (
            <p className="mt-2 text-sm text-muted">
              Showing {shown} of {rows.length} rows.{" "}
              <button type="button" className="font-medium text-brand-700 underline" onClick={onMore}>
                Show {Math.min(ROWS_PER_PAGE, rows.length - shown)} more
              </button>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
