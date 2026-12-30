"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { createLeaveRequest, createReconciliation, errorText, getMyLeave, getMyReconciliations } from "../api";
import { useLoad } from "../hooks";
import { erpTabOf, type ErpTab } from "../erp-tab";
import type { LeaveInput } from "../types";
import { ErpAttendance, dmy } from "../components/erp-attendance-table";
import { DateMultiPicker } from "../components/date-multi-picker";
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Input, Loading, PageHeader, Select, StatusBadge, Table, Tabs, Td, Textarea } from "@/components/ui/ui";
import { useToast } from "@/components/ui/toast";
import { formatDate, formatDateTime, todayISO } from "@/lib/utils";

const blankLeave: LeaveInput = { start: "", end: "", type: "Personal", reason: "" };

/** Trainee page "ERP": leave requests, the own ERP attendance and reconciliation requests. All data comes from the API. */
export default function ERPPage() {
  // useSearchParams needs a Suspense boundary above it (the same rule as the PM page "Attendance").
  return (
    <Suspense fallback={<Loading />}>
      <Erp />
    </Suspense>
  );
}

function Erp() {
  const toast = useToast();
  // `?tab=leave` (the "Leave decided" notice in the bell) and `?tab=erp` (View Attendance History on the dashboard) open that tab. The address is
  // read with useSearchParams, not window.location: after a click in the app the address of the page is not changed yet while the page is first drawn.
  const wantedTab = useSearchParams().get("tab");
  const [tab, setTab] = useState<ErpTab>(erpTabOf(wantedTab) ?? "leave");
  // A notice clicked while this page is already open changes the address only: follow it (set during the render, not in an effect).
  const [seenTab, setSeenTab] = useState(wantedTab);
  if (seenTab !== wantedTab) {
    setSeenTab(wantedTab);
    const next = erpTabOf(wantedTab);
    if (next) setTab(next);
  }
  const [leave, setLeave] = useState<LeaveInput>(blankLeave);
  const [leaveError, setLeaveError] = useState("");
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [dates, setDates] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [reconError, setReconError] = useState("");
  const [reconBusy, setReconBusy] = useState(false);
  const today = todayISO();

  const myLeave = useLoad("my-leave", getMyLeave);
  const myRecon = useLoad("my-recon", getMyReconciliations);

  const submitLeave = async () => {
    // Light checks for fast feedback only. The API decides every rule and its message is shown as it is.
    if (!leave.start || !leave.end) return setLeaveError("Choose a start and end date.");
    if (!leave.reason.trim()) return setLeaveError("Give a reason for your leave.");
    setLeaveBusy(true);
    setLeaveError("");
    try {
      await createLeaveRequest({ ...leave, reason: leave.reason.trim() });
      setLeave(blankLeave);
      toast("Leave request sent to your PM.");
      myLeave.reload();
    } catch (e) {
      setLeaveError(errorText(e));
    } finally {
      setLeaveBusy(false);
    }
  };

  const submitRecon = async () => {
    if (dates.length === 0) return setReconError("Select at least one date on the calendar.");
    if (!reason.trim()) return setReconError("Give a reason for the correction.");
    setReconBusy(true);
    setReconError("");
    try {
      await createReconciliation(dates, reason.trim());
      setDates([]);
      setReason("");
      toast("Reconciliation request sent to your PM. The ERP records stay unchanged.");
      myRecon.reload();
    } catch (e) {
      setReconError(errorText(e));
    } finally {
      setReconBusy(false);
    }
  };

  return (
    <div>
      <PageHeader title="ERP" description="Leave requests, your ERP attendance and reconciliation requests." />
      <Tabs label="ERP sections" value={tab} onChange={setTab} tabs={[{ id: "leave", label: "Leave request" }, { id: "erp", label: "ERP attendance" }, { id: "reconciliation", label: "Reconciliation request" }]} />

      {tab === "erp" && (
        <div className="space-y-4">
          <Alert tone="blue">Attendance is fetched from the Brain Station 23 ERP API. Absent is a working day with no record and no approved leave, once the ERP data for that day is in. A day that is not synced yet is not counted. If something is wrong, send a reconciliation request.</Alert>
          <ErpAttendance />
        </div>
      )}

      {tab === "leave" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card title="Request leave">
            <div className="space-y-3">
              {leaveError && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                  {leaveError}
                </p>
              )}
              <div className="grid grid-cols-2 gap-3">
                <Field label="From" htmlFor="lf" required>
                  <Input id="lf" type="date" value={leave.start} onChange={(e) => setLeave({ ...leave, start: e.target.value })} />
                </Field>
                <Field label="To" htmlFor="lt" required>
                  <Input id="lt" type="date" value={leave.end} onChange={(e) => setLeave({ ...leave, end: e.target.value })} />
                </Field>
              </div>
              <Field label="Type" htmlFor="ltp">
                <Select id="ltp" value={leave.type} onChange={(e) => setLeave({ ...leave, type: e.target.value as LeaveInput["type"] })}>
                  <option>Personal</option>
                  <option>Annual</option>
                  <option>Other approved</option>
                </Select>
              </Field>
              <Field label="Reason" htmlFor="lr" required hint="Visible only to your PM.">
                <Textarea id="lr" value={leave.reason} onChange={(e) => setLeave({ ...leave, reason: e.target.value })} />
              </Field>
              <Button className="w-full" loading={leaveBusy} onClick={submitLeave}>
                Send request
              </Button>
            </div>
          </Card>
          <Card className="lg:col-span-2" title="My leave requests">
            {myLeave.loading && <Loading label="Loading your leave requests…" />}
            {myLeave.error && <ErrorState message={myLeave.error} onRetry={myLeave.reload} />}
            {myLeave.data &&
              (myLeave.data.length === 0 ? (
                <p className="text-sm text-muted">No leave requests yet.</p>
              ) : (
                <Table head={["Dates", "Type", "Reason", "Status", "PM note"]}>
                  {myLeave.data.map((l) => (
                    <tr key={l.id}>
                      <Td>
                        {formatDate(l.start)} → {formatDate(l.end)}
                      </Td>
                      <Td>{l.type}</Td>
                      <Td className="max-w-xs whitespace-normal">{l.reason}</Td>
                      <Td>
                        <StatusBadge status={l.status === "PENDING" ? "Pending" : l.status === "APPROVED" ? "Approved" : "Declined"} />
                      </Td>
                      <Td className="max-w-xs whitespace-normal text-muted">{l.review ?? "—"}</Td>
                    </tr>
                  ))}
                </Table>
              ))}
          </Card>
        </div>
      )}

      {tab === "reconciliation" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card title="Reconciliation request" description="Pick every date where your ERP attendance is wrong and explain the problem.">
            <div className="space-y-4">
              {reconError && (
                <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                  {reconError}
                </p>
              )}
              <DateMultiPicker selected={dates} onChange={setDates} max={today} />
              <div>
                <p className="mb-1 text-sm font-medium">Selected dates ({dates.length})</p>
                {dates.length === 0 ? (
                  <p className="text-xs text-muted">No dates selected yet.</p>
                ) : (
                  <ul className="flex flex-wrap gap-1.5">
                    {dates.map((d) => (
                      <li key={d}>
                        <button type="button" className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-100" aria-label={`Remove ${dmy(d)}`} onClick={() => setDates(dates.filter((x) => x !== d))}>
                          {dmy(d)} <X className="h-3 w-3" aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <Field label="What is wrong?" htmlFor="rcr" required hint="Briefly explain the problem or wrong information.">
                <Textarea id="rcr" value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
              <Button className="w-full" loading={reconBusy} onClick={submitRecon}>
                Submit request
              </Button>
            </div>
          </Card>
          <Card className="lg:col-span-2" title="My reconciliation requests">
            {myRecon.loading && <Loading label="Loading your reconciliation requests…" />}
            {myRecon.error && <ErrorState message={myRecon.error} onRetry={myRecon.reload} />}
            {myRecon.data &&
              (myRecon.data.length === 0 ? (
                <EmptyState title="No reconciliation requests yet." />
              ) : (
                <Table head={["Dates", "What is wrong", "Requested", "Status"]}>
                  {myRecon.data.map((r) => (
                    <tr key={r.id}>
                      <Td className="max-w-xs whitespace-normal">
                        <span className="flex flex-wrap gap-1">
                          {r.dates.map((d) => (
                            <Badge key={d}>{dmy(d)}</Badge>
                          ))}
                        </span>
                      </Td>
                      <Td className="max-w-sm whitespace-normal">{r.reason}</Td>
                      <Td>{formatDateTime(r.createdAt)}</Td>
                      <Td>
                        <StatusBadge status={r.status === "OPEN" ? "Pending" : "Resolved"} />
                      </Td>
                    </tr>
                  ))}
                </Table>
              ))}
          </Card>
        </div>
      )}
    </div>
  );
}
