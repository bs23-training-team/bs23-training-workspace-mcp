"use client";

import Link from "next/link";
import type { UserListItem } from "@bs23/contracts";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { PROGRESS_HEAD, UserProgressCells, type ProgressCellState } from "./user-progress-cells";
import { IncompleteBadge } from "./incomplete-mark";
import { RowActionsMenu, type RowAction } from "./row-actions-menu";
import { CENTRAL_RND_HEAD, CENTRAL_RND_LABEL, NOT_SET, nextSort, shownDays, sortLabel, type SortableColumn, type SortState } from "../central-rnd";
import { Avatar, Table, Td } from "@/components/ui/ui";
import { formatDate, POSITION_LABEL, RESOURCE_LABEL, tenureLabel } from "@/lib/utils";

const BASE_HEAD = ["Users", "Position", "Skills", "Resources", "Onboarded", "Departure date", "Tenure", ...PROGRESS_HEAD, "Latest feedback"];

/** A heading the PM can click: ascending, then descending, then the normal order. */
function SortHeading({ title, column, sort, onSort }: { title: string; column: SortableColumn; sort: SortState; onSort: (next: SortState) => void }) {
  const Icon = sort.sort !== column ? ChevronsUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <button type="button" className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-ink" aria-label={sortLabel(sort, column, title)} onClick={() => onSort(nextSort(sort, column))}>
      {title}
      <Icon className="h-3.5 w-3.5" aria-hidden />
    </button>
  );
}

/** The ten extra headings of the Central R&D view, named as the PM's file names them. Bill Type and SBU are sortable. */
function centralHead(sort: SortState, onSort: (next: SortState) => void) {
  return CENTRAL_RND_HEAD.map((title) => {
    if (title === CENTRAL_RND_LABEL.billType) return <SortHeading key={title} title={title} column="billType" sort={sort} onSort={onSort} />;
    if (title === CENTRAL_RND_LABEL.sbu) return <SortHeading key={title} title={title} column="sbu" sort={sort} onSort={onSort} />;
    return title;
  });
}

/** What a Central R&D cell shows when nobody has filled it in (or, for Duration (Days), when there is no usable non-billed date). */
const empty = <span className="text-muted">{NOT_SET}</span>;

/** A long text stays on two lines; the full text is in the tooltip. */
function Clamped({ text, className }: { text: string | null; className: string }) {
  if (!text) return <Td>{empty}</Td>;
  return (
    <Td className={className}>
      <span className="line-clamp-2 text-xs" title={text}>
        {text}
      </span>
    </Td>
  );
}

/** The ten cells of a row in the Central R&D view, after "Latest feedback". Duration (Days) is calculated by the API, never typed. */
function CentralCells({ u, onAction }: { u: UserListItem; onAction: (action: RowAction, user: UserListItem) => void }) {
  return (
    <>
      <Td>{u.userId}</Td>
      <Clamped text={u.expertise} className="max-w-48" />
      <Td>{u.billType ?? empty}</Td>
      <Td>{u.nonBilledSince ? formatDate(u.nonBilledSince) : empty}</Td>
      <Td>{u.sbu ?? empty}</Td>
      <Td>{u.plannedStatus ?? empty}</Td>
      <Td>{u.durationDays === null ? empty : shownDays(u.durationDays)}</Td>
      <Td>{u.experience ?? empty}</Td>
      <Clamped text={u.notes} className="max-w-60" />
      <Td>
        <RowActionsMenu userId={u.userId} name={u.name} canChange={u.managedByYou} onPick={(action) => onAction(action, u)} />
      </Td>
    </>
  );
}

/**
 * The All Users table. The ten Central R&D columns (Employee ID, Expertise, Bill Type, Non-Billed Date, SBU, Planned Status,
 * Duration (Days), Yrs of Experience, Note, Actions) show only when `central` is true, which is when the Resources filter is Central RND.
 */
export function UsersTable({ rows, central, loading, sort, onSort, progressOf, onAction }: { rows: UserListItem[]; central: boolean; loading: boolean; sort: SortState; onSort: (next: SortState) => void; progressOf: (userId: string) => ProgressCellState; onAction: (action: RowAction, user: UserListItem) => void }) {
  return (
    <Table head={central ? [...BASE_HEAD, ...centralHead(sort, onSort)] : BASE_HEAD}>
      {rows.map((u) => (
        <tr key={u.userId} className={loading ? "opacity-60" : undefined}>
          <Td>
            <Link href={`/pm/trainees/${u.userId}`} className="flex items-center gap-2 font-medium hover:text-brand-700">
              <Avatar name={u.name} src={u.photoPath ?? undefined} size={28} />
              <span>
                {u.name}
                <IncompleteBadge fields={u.autoFilledFields} />
                <span className="block text-xs font-normal text-muted">{u.userId}</span>
              </span>
            </Link>
          </Td>
          <Td>{u.customPosition ?? POSITION_LABEL[u.position]}</Td>
          <Td className="max-w-48">
            <span className="line-clamp-2 text-xs" title={u.skills.join(", ")}>
              {u.skills.length ? u.skills.join(", ") : "None yet"}
            </span>
          </Td>
          <Td>{RESOURCE_LABEL[u.resource]}</Td>
          <Td>{formatDate(u.onboardDate)}</Td>
          <Td>{u.departureDate ? formatDate(u.departureDate) : <span className="text-muted">Not set</span>}</Td>
          <Td>{tenureLabel(u.onboardDate)}</Td>
          <UserProgressCells state={progressOf(u.userId)} />
          <Td className="max-w-52">
            <span className="line-clamp-2 text-xs text-muted">{u.latestFeedback ?? "—"}</span>
          </Td>
          {central && <CentralCells u={u} onAction={onAction} />}
        </tr>
      ))}
    </Table>
  );
}
