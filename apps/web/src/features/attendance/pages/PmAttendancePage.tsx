"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { createManualAttendance, decideLeaveRequest, errorText, getWorkspaceTrainees, getMeetingRecords, listLeave, listReconciliations, resolveReconciliationRequest } from "../api";
import { useLoad } from "../hooks";
import type { ManagedTrainee } from "../types";
import { ErpAttendance, dmy } from "../components/erp-attendance-table";
import { MeetingRecordsTable } from "../components/meeting-records-table";
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Input, Loading, PageHeader, Select, StatusBadge, Table, Tabs, Td, Textarea } from "@/components/ui/ui";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { addDays, formatDate, formatDateTime, todayISO } from "@/lib/utils";

type PickKey = "trainee" | "central" | "industrial" | "sbu";
const PICKERS: { key: PickKey; id: string; label: string; all: string; resource: ManagedTrainee["resource"] }[] = [
  { key: "trainee", id: "aw", label: "Trainee", all: "All users", resource: "TRAINEE" },
  { key: "central", id: "awc", label: "Central RND", all: "All Central RND", resource: "CENTRAL_RND" },
  { key: "industrial", id: "awi", label: "Industrial attachment", all: "All industrial attachment", resource: "INDUSTRIAL_ATTACHMENT" },
  { key: "sbu", id: "aws", label: "SBU", all: "All SBU", resource: "SBU" },
];

/** PM page "Attendance": ERP attendance and reconciliation, DS meeting notes, and leave requests. Data comes from the API. */
export default function AttendancePage() {
  return (
    <Suspense fallback={<Loading />}>
      <PmAttendance />
    </Suspense>
  );
}

function PmAttendance() {
  const toast = useToast();
  const today = todayISO();
  // `?tab=leave` (the "Leave requested" notice in the bell) opens the leave requests tab. The address is read with useSearchParams,
  // not window.location: after a click in the app the address of the page is not changed yet while the page is first drawn.
  const wantedTab = useSearchParams().get("tab");
  const [tab, setTab] = useState<"erp" | "teams" | "leave">(wantedTab === "leave" ? "leave" : "erp");
  // A notice clicked while this page is already open changes the address only: follow it (set during the render, not in an effect).
  const [seenTab, setSeenTab] = useState(wantedTab);
  if (seenTab !== wantedTab) {
    setSeenTab(wantedTab);
    if (wantedTab === "leave") setTab("leave");
  }
  const [pick, setPick] = useState<Record<PickKey, string>>({ trainee: "", central: "", industrial: "", sbu: "" });
  const choose = (key: PickKey, value: string) => setPick({ trainee: "", central: "", industrial: "", sbu: "", [key]: value });
  const who = pick.trainee || pick.central || pick.industrial || pick.sbu;
  const [from, setFrom] = useState(addDays(today, -30)); // the previous month up to today
  const [to, setTo] = useState(today);
  const [decision, setDecision] = useState<{ id: string; approve: boolean; note: string } | null>(null);
  const [decisionError, setDecisionError] = useState("");
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [ask, setAsk] = useState<{ title: string; message: string; label: string; run: () => void } | null>(null);

  // The users this PM manages, from the API. The ERP and Teams routes read one user at a time (the API refuses the rest).
  const people = useLoad("workspace-trainees", getWorkspaceTrainees);
  const list = people.data ?? [];
  const shownId = who || list[0]?.userId; // ERP and DS notes need one user: the first one until the PM picks another
  const shown = list.find((t) => t.userId === shownId);

  const recon = useLoad("pm-recon", () => listReconciliations());
  const leaves = useLoad("pm-leave", () => listLeave());
  const reconRows = (recon.data ?? []).filter((r) => !who || r.traineeUserId === who);
  const leaveRows = (leaves.data ?? [])
    .filter((l) => !who || l.traineeUserId === who)
    .sort((a, b) => (a.status === "PENDING" ? -1 : 1) - (b.status === "PENDING" ? -1 : 1));
  const pending = (leaves.data ?? []).filter((l) => l.status === "PENDING").length;
  const reviewed = decision ? (leaves.data ?? []).find((x) => x.id === decision.id) : undefined;

  // Teams tab: one user when the PM picked one, otherwise every user the PM manages.
  const meetings = useLoad(
    `${who}|${from}|${to}`,
    tab === "teams" && from <= to ? () => getMeetingRecords({ traineeId: who || undefined, from, to }) : null,
  );
  const [erpVersion, setErpVersion] = useState(0); // bumped after a PM-entered record so the table loads again
  const [manualBusy, setManualBusy] = useState(false);

  const [manual, setManual] = useState<{ traineeUserId: string; date: string; entry: string; exit: string } | null>(null);
  const [manualError, setManualError] = useState("");

  const saveDecision = async () => {
    if (!decision) return;
    if (!decision.note.trim()) return setDecisionError("A note is required for the decision.");
    setDecisionBusy(true);
    setDecisionError("");
    try {
      await decideLeaveRequest(decision.id, decision.approve, decision.note.trim());
      setDecision(null);
      toast("Decision recorded.");
      leaves.reload();
    } catch (e) {
      setDecisionError(errorText(e));
    } finally {
      setDecisionBusy(false);
    }
  };

  const resolve = async (id: string) => {
    try {
      await resolveReconciliationRequest(id);
      toast("Request marked resolved.");
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      recon.reload();
    }
  };

  return (
    <div>
      <PageHeader title="Attendance" description="ERP is the official source for office attendance. Absent is worked out, not entered: a working day with no record and no approved leave, once the ERP data is in." />

      {people.error && (
        <div className="mb-4">
          <ErrorState message={people.error} onRetry={people.reload} />
        </div>
      )}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        {PICKERS.map((p) => (
          <Field key={p.key} label={p.label} htmlFor={p.id}>
            <Select id={p.id} value={pick[p.key]} onChange={(e) => choose(p.key, e.target.value)} className="w-56" disabled={people.loading}>
              <option value="">{p.all}</option>
              {list
                .filter((t) => t.resource === p.resource)
                .map((t) => (
                  <option key={t.userId} value={t.userId}>
                    {t.name} ({t.userId})
                  </option>
                ))}
            </Select>
          </Field>
        ))}
        {tab === "teams" && (
          <>
            <Field label="From" htmlFor="af">
              <Input id="af" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
            </Field>
            <Field label="To" htmlFor="at">
              <Input id="at" type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} className="w-40" />
            </Field>
          </>
        )}
      </div>
      <Tabs
        label="Attendance sections"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "erp", label: "ERP attendance" },
          { id: "teams", label: "Teams meetings" },
          { id: "leave", label: `Leave requests${pending ? ` (${pending})` : ""}` },
        ]}
      />

      {tab === "erp" && (
        <div className="space-y-6">
          <Card
            title="ERP attendance"
            description={shown ? `Fetched from the Brain Station 23 ERP API. Showing ${shown.name} (${shown.userId}); pick another user above.` : "Fetched from the Brain Station 23 ERP API."}
            action={
              <Button size="sm" variant="secondary" disabled={!shownId} onClick={() => { setManualError(""); setManual({ traineeUserId: shownId ?? "", date: addDays(today, -1), entry: "09:00", exit: "18:00" }); }}>
                <Plus className="h-4 w-4" /> Add PM-entered record
              </Button>
            }
          >
            {people.loading && <Loading label="Loading users…" />}
            {!people.loading && !people.error && !shownId && <EmptyState title="There are no users in this workspace yet." />}
            {shownId && <ErpAttendance key={`${shownId}|${erpVersion}`} traineeId={shownId} />}
          </Card>
          <Card title="Reconciliation requests" description="Source records are never edited; corrections are reconciled with a reason.">
            {recon.loading && <Loading label="Loading reconciliation requests…" />}
            {recon.error && <ErrorState message={recon.error} onRetry={recon.reload} />}
            {recon.data &&
              (reconRows.length === 0 ? (
                <p className="text-sm text-muted">No reconciliation requests.</p>
              ) : (
                <Table head={["User", "Dates", "What is wrong", "Requested", "Status", ""]}>
                  {reconRows.map((r) => (
                    <tr key={r.id}>
                      <Td className="font-medium">{r.traineeName}</Td>
                      <Td className="max-w-xs whitespace-normal">
                        {r.dates.map((d) => (
                          <Badge key={d} className="mr-1">
                            {dmy(d)}
                          </Badge>
                        ))}
                      </Td>
                      <Td className="max-w-xs whitespace-normal">{r.reason}</Td>
                      <Td>{formatDateTime(r.createdAt)}</Td>
                      <Td>
                        <StatusBadge status={r.status === "OPEN" ? "Pending" : "Resolved"} />
                      </Td>
                      <Td>
                        {r.status === "OPEN" && (
                          <Button size="sm" variant="secondary" onClick={() => setAsk({ title: "Mark as resolved?", message: `Mark ${r.traineeName}'s reconciliation request as resolved? Fix or add the attendance record first. This cannot be undone.`, label: "Mark resolved", run: () => void resolve(r.id) })}>
                            Mark resolved
                          </Button>
                        )}
                      </Td>
                    </tr>
                  ))}
                </Table>
              ))}
          </Card>
        </div>
      )}

      {tab === "teams" && (
        <div className="space-y-6">
          <Card title="DS meeting and DS file notes" description={`Read from the Blockers column of the DS sheet (there is no Teams API yet). ${who && shown ? `Showing ${shown.name} (${shown.userId}).` : "Showing all users of the workspace."} Previous month up to today by default.`}>
            {from > to ? (
              <Alert tone="red">End date cannot precede start date</Alert>
            ) : (
              <>
                {meetings.loading && <Loading label="Loading DS notes…" />}
                {meetings.error && <ErrorState message={meetings.error} onRetry={meetings.reload} />}
                {meetings.data && <MeetingRecordsTable rows={meetings.data.items} showName />}
              </>
            )}
          </Card>
        </div>
      )}

      {tab === "leave" && (
        <Card>
          {leaves.loading && <Loading label="Loading leave requests…" />}
          {leaves.error && <ErrorState message={leaves.error} onRetry={leaves.reload} />}
          {leaves.data &&
            (leaveRows.length === 0 ? (
              <EmptyState title="No leave requests" />
            ) : (
              <Table head={["User", "Leave period", "Type / reason", "Status", "Decision"]}>
                {leaveRows.map((l) => (
                  <tr key={l.id}>
                    <Td>
                      <span className="font-medium">{l.traineeName}</span>
                      <span className="block text-xs text-muted">{l.traineeUserId}</span>
                    </Td>
                    <Td>
                      {formatDate(l.start)} – {formatDate(l.end)}
                    </Td>
                    <Td className="max-w-md whitespace-normal">
                      <span className="font-medium">{l.type} leave</span>
                      <span className="block text-muted">{l.reason}</span>
                    </Td>
                    <Td>
                      <StatusBadge status={l.status === "PENDING" ? "Pending" : l.status === "APPROVED" ? "Approved" : "Declined"} />
                    </Td>
                    <Td className="max-w-xs whitespace-normal">
                      {l.status === "PENDING" ? (
                        <Button size="sm" onClick={() => { setDecisionError(""); setDecision({ id: l.id, approve: true, note: "" }); }}>
                          Review
                        </Button>
                      ) : (
                        <span className="text-xs text-muted">{l.review ? `${l.review} — ${l.reviewerName ?? ""}, ${formatDateTime(l.reviewedAt ?? undefined)}` : "—"}</span>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            ))}
        </Card>
      )}

      <Dialog
        open={!!decision}
        onClose={() => setDecision(null)}
        title="Review leave request"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDecision(null)}>
              Cancel
            </Button>
            <Button loading={decisionBusy} onClick={saveDecision}>
              Save decision
            </Button>
          </>
        }
      >
        {decision && (
          <>
            {reviewed && (
              <div>
                <p className="text-sm text-muted">
                  {reviewed.traineeName} · {formatDate(reviewed.start)} – {formatDate(reviewed.end)}
                </p>
                <p className="mt-2 text-sm">{reviewed.reason}</p>
              </div>
            )}
            <Field label="Decision" htmlFor="dd">
              <Select id="dd" value={decision.approve ? "APPROVED" : "DECLINED"} onChange={(e) => setDecision({ ...decision, approve: e.target.value === "APPROVED" })}>
                <option value="APPROVED">Approved</option>
                <option value="DECLINED">Declined</option>
              </Select>
            </Field>
            <Field label="Review note" htmlFor="dn" required error={decisionError}>
              <Textarea id="dn" value={decision.note} onChange={(e) => setDecision({ ...decision, note: e.target.value })} />
            </Field>
          </>
        )}
      </Dialog>

      <Dialog
        open={!!manual}
        onClose={() => setManual(null)}
        title="Add PM-entered attendance"
        footer={
          <>
            <Button variant="secondary" onClick={() => setManual(null)}>
              Cancel
            </Button>
            <Button
              disabled={manualBusy}
              onClick={async () => {
                setManualBusy(true);
                setManualError("");
                try {
                  await createManualAttendance({ traineeUserId: manual!.traineeUserId, date: manual!.date, entry: manual!.entry, exit: manual!.exit || undefined });
                  setManual(null);
                  setErpVersion((v) => v + 1);
                  toast('Record added and marked "PM-entered".');
                } catch (e) {
                  setManualError(errorText(e));
                } finally {
                  setManualBusy(false);
                }
              }}
            >
              {manualBusy ? "Saving…" : "Save record"}
            </Button>
          </>
        }
      >
        {manual && (
          <>
            <Alert tone="amber">Allowed while ERP is not connected. The record is saved to the server and labelled “PM-entered”. The ERP sync never changes it.</Alert>
            {manualError && (
              <p role="alert" className="text-sm text-red-600">
                {manualError}
              </p>
            )}
            <Field label="User" htmlFor="mtr">
              <Select id="mtr" value={manual.traineeUserId} onChange={(e) => setManual({ ...manual, traineeUserId: e.target.value })}>
                {list.map((t) => (
                  <option key={t.userId} value={t.userId}>
                    {t.name} ({t.userId})
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Date" htmlFor="mdt">
                <Input id="mdt" type="date" max={today} value={manual.date} onChange={(e) => setManual({ ...manual, date: e.target.value })} />
              </Field>
              <Field label="Entry" htmlFor="men">
                <Input id="men" type="time" value={manual.entry} onChange={(e) => setManual({ ...manual, entry: e.target.value })} />
              </Field>
              <Field label="Exit" htmlFor="mex" hint="Leave empty if unknown">
                <Input id="mex" type="time" value={manual.exit} onChange={(e) => setManual({ ...manual, exit: e.target.value })} />
              </Field>
            </div>
          </>
        )}
      </Dialog>
      <ConfirmDialog open={!!ask} title={ask?.title ?? ""} message={ask?.message} confirmLabel={ask?.label ?? "Confirm"} onConfirm={() => ask?.run()} onClose={() => setAsk(null)} />
    </div>
  );
}
