"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Position, AttendanceMode, Resource } from "@/lib/types";
import type { TraineeInput } from "../api";
import { createTrainee, listWorkspaceTeams, type AccountCredentials, type ApiTeam } from "../api";
import { CredentialsDialog } from "./credentials-dialog";
import { CentralRndSection } from "./central-rnd-fields";
import { CENTRAL_RND_FILTER, centralRndPart, departureNote, departureProblem, EMPTY_CENTRAL_RND_FORM, type CentralRndForm } from "../central-rnd";
import { Button, Checkbox, Field, Input, Select } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";
import { POSITION_LABEL, MODE_LABEL, RESOURCE_LABEL, addDays, addMonths, isEmail, todayISO } from "@/lib/utils";

/** A titled group of fields: two columns, aligned rows, one note under the group. */
function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="space-y-3 border-t border-line pt-5 first:border-t-0 first:pt-0">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">{children}</div>
      {note && <p className="text-xs text-muted">{note}</p>}
    </section>
  );
}

/** The first thing wrong with the form, or `null`. The departure date is optional only for a Central R&D user. */
export function newUserProblem(f: TraineeInput): string | null {
  if (!f.traineeId.trim() || !f.name.trim() || !f.email.trim() || !f.onboardDate) return "Fill in every required field.";
  if (!/^BS[0-9]{4}$/i.test(f.traineeId.trim())) return "User ID must be BS followed by four digits.";
  if (!isEmail(f.email.trim())) return "Enter a valid email address.";
  if (!f.tempPassword || f.tempPassword.length < 8) return "Temporary password must be at least 8 characters.";
  return departureProblem(f.resource, f.onboardDate, f.periodEnd);
}

/** Create a user with a temporary password. */
export function TraineeFormDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (msg: string) => void }) {
  const [f, setF] = useState<TraineeInput>(() => ({
    traineeId: "", name: "", email: "", tempPassword: "", position: "FRONTEND",
    attendanceMode: "PHYSICAL", resource: "TRAINEE", onboardDate: todayISO(), periodEnd: addMonths(todayISO(), 3),
    teamIds: [],
  }));
  // The Central R&D details. They are sent only while the Resources choice is Central RND.
  const [crnd, setCrnd] = useState<CentralRndForm>(EMPTY_CENTRAL_RND_FORM);
  const [customPosition, setCustomPosition] = useState("");
  const [positionDraft, setPositionDraft] = useState("");
  const [positionOpen, setPositionOpen] = useState(false);
  const [error, setError] = useState("");
  const [creds, setCreds] = useState<AccountCredentials | null>(null);
  const [saving, setSaving] = useState(false);
  // The form is long: bring the error into view, so a failed "Create account" is never silent.
  const errorRef = useRef<HTMLParagraphElement>(null);
  const showError = (message: string) => {
    setError(message);
    // "center": the dialog header covers the top edge of the scrolling box.
    requestAnimationFrame(() => errorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }));
  };
  const [apiTeams, setApiTeams] = useState<ApiTeam[] | null>(null);
  const [teamError, setTeamError] = useState("");
  useEffect(() => {
    if (!open) return;
    let active = true;
    void listWorkspaceTeams().then((result) => {
      if (!active) return;
      if (result.ok) setApiTeams(result.data!);
      else setTeamError(result.error);
    });
    return () => {
      active = false;
      setTeamError("");
      setApiTeams(null);
    };
  }, [open]);
  const periodNote = departureNote(f.resource, f.periodEnd, "The user moves to the Archive on the departure date.");

  const save = async () => {
    setError("");
    const problem = newUserProblem(f);
    if (problem) return showError(problem);
    if (f.position === "OTHER" && !customPosition) return showError("Enter a position name.");
    setSaving(true);
    const r = await createTrainee({ ...f, customPosition, centralRnd: centralRndPart(f.resource, crnd) });
    setSaving(false);
    if (!r.ok) return showError(r.error);
    setCreds(r.data!);
  };

  const finish = () => {
    onSaved(`User account created for ${creds?.name ?? f.name}.`);
    onClose();
  };

  function openPositionDialog() {
    setPositionDraft(customPosition);
    setPositionOpen(true);
  }

  if (creds) return <CredentialsDialog creds={creds} onClose={finish} />;

  if (open && positionOpen) {
    const title = positionDraft.trim();
    const close = () => setPositionOpen(false);
    return (
      <Dialog key="custom-position" open title={customPosition ? "Edit position" : "Add position"} onClose={close}
        footer={<>
          <Button type="button" variant="secondary" onClick={close}>Cancel</Button>
          <Button type="submit" form="custom-position-form" disabled={!title}>Save position</Button>
        </>}>
        <form id="custom-position-form" onSubmit={(event) => {
          event.preventDefault();
          if (!title) return;
          setCustomPosition(title);
          setF((current) => ({ ...current, position: "OTHER" }));
          close();
        }}>
          <Field label="Position" htmlFor="custom-position" required>
            <Input id="custom-position" required maxLength={100} value={positionDraft}
              onChange={(event) => setPositionDraft(event.target.value)} />
          </Field>
        </form>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add user"
      wide
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Creating…" : "Create account"}
          </Button>
        </>
      }
    >
      {error && (
        <p ref={errorRef} role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="space-y-5">
        <Section title="Account" note="Minimum 8 characters. The user must change it on first login.">
          <Field label="User ID" htmlFor="tid" required>
            <Input id="tid" value={f.traineeId} onChange={(e) => setF({ ...f, traineeId: e.target.value })} placeholder="BS2308" />
          </Field>
          <Field label="User name" htmlFor="tn" required>
            <Input id="tn" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Email" htmlFor="te" required>
            <Input id="te" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          </Field>
          <Field label="Temporary password" htmlFor="tp" required>
            <Input id="tp" type="text" value={f.tempPassword} onChange={(e) => setF({ ...f, tempPassword: e.target.value })} autoComplete="off" />
          </Field>
        </Section>

        <Section title="Role and team">
          <Field label="Position" htmlFor="tpos" required>
            <Select id="tpos" value={f.position === "OTHER" && customPosition ? "CUSTOM_POSITION" : f.position} onChange={(event) => {
              const position = event.target.value;
              if (position === "OTHER") openPositionDialog();
              else setF((current) => ({ ...current, position: position === "CUSTOM_POSITION" ? "OTHER" : position as Position }));
            }}>
              {customPosition && <option value="CUSTOM_POSITION">{customPosition}</option>}
              {Object.entries(POSITION_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
            {f.position === "OTHER" && (
              <Button type="button" variant="ghost" size="sm" onClick={openPositionDialog}>Edit position</Button>
            )}
          </Field>
          <Field label="Resources" htmlFor="tres" required>
            <Select id="tres" value={f.resource} onChange={(e) => setF({ ...f, resource: e.target.value as Resource })}>
              {Object.entries(RESOURCE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <fieldset className="min-w-0">
            <legend className="mb-1.5 text-sm font-medium text-ink">
              Teams <span className="font-normal text-muted">(optional)</span>
            </legend>
            {teamError ? (
              <p role="alert" className="text-sm text-red-600">{teamError}</p>
            ) : !apiTeams ? (
              <p role="status" className="text-sm text-muted">Loading teams…</p>
            ) : apiTeams.length === 0 ? (
              <p className="text-sm text-muted">
                No teams yet. You can add this user to a team later, or <Link href="/pm/users" className="font-medium text-brand-700 hover:underline">create a team</Link> first.
              </p>
            ) : (
              <div className="flex max-h-32 flex-col gap-1.5 overflow-y-auto rounded-lg border border-line px-3 py-2">
                {apiTeams.map((tm) => (
                  <Checkbox
                    key={tm.id}
                    label={tm.name}
                    checked={f.teamIds.includes(tm.id)}
                    onChange={(on) => setF({ ...f, teamIds: on ? [...f.teamIds, tm.id] : f.teamIds.filter((x) => x !== tm.id) })}
                  />
                ))}
              </div>
            )}
            <p className="mt-1 text-xs text-muted">A user can belong to more than one team.</p>
          </fieldset>
          <Field label="Attendance mode" htmlFor="tmode" required>
            <Select id="tmode" value={f.attendanceMode} onChange={(e) => setF({ ...f, attendanceMode: e.target.value as AttendanceMode })}>
              {Object.entries(MODE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
        </Section>

        <Section title="Training period" note={periodNote}>
          <Field label="Onboarding date" htmlFor="tod" required>
            <Input id="tod" type="date" value={f.onboardDate} onChange={(e) => setF({ ...f, onboardDate: e.target.value })} />
          </Field>
          <Field label="Departure date" htmlFor="tper" required={f.resource !== CENTRAL_RND_FILTER}>
            <Input id="tper" type="date" min={f.onboardDate ? addDays(f.onboardDate, 1) : undefined} value={f.periodEnd} onChange={(e) => setF({ ...f, periodEnd: e.target.value })} />
          </Field>
        </Section>

        <CentralRndSection resource={f.resource} form={crnd} onChange={(field, value) => setCrnd((current) => ({ ...current, [field]: value }))} idPrefix="add" />
      </div>
    </Dialog>
  );
}
