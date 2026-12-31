"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AttendanceMode, Position, UpdateUserRequest, UserProfileResponse, UserResource } from "@bs23/contracts";
import { listWorkspaceTeams, updateUser, type ApiTeam } from "../api";
import { CentralRndSection } from "./central-rnd-fields";
import { DEFAULT_FIELD_NOTE, isAutoFilled } from "../incomplete";
import { CENTRAL_RND_FILTER, centralRndFormOf, centralRndPart, departureNote, type CentralRndForm } from "../central-rnd";
import { Button, Checkbox, Field, Input, Select } from "@/components/ui/ui";
import { Dialog } from "@/components/ui/dialog";
import { POSITION_LABEL, MODE_LABEL, RESOURCE_LABEL, addDays, cn } from "@/lib/utils";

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

/** The amber outline of a field an upload filled with a default. */
const AMBER_OUTLINE = "border-amber-400 ring-2 ring-amber-200";

/** The line under a field an upload filled with a default. Text as well as amber, and linked to its field. */
function DefaultNote({ id }: { id: string }) {
  return (
    <p id={id} className="text-xs font-medium text-amber-800">
      {DEFAULT_FIELD_NOTE}
    </p>
  );
}

/**
 * Edit user (FR-DIR-04) against the directory API (PUT /directory/users/:userId). The User ID never changes. The API
 * checks every rule; the form only shows what came back. An archived user needs a new departure date after today:
 * saving moves the user back to All Users.
 */
export function EditUserDialog({ profile, onClose, onSaved }: { profile: UserProfileResponse; onClose: () => void; onSaved: (msg: string) => void }) {
  const archived = profile.archivedAt !== null;
  // The fields a user upload filled with a default (the user is "Incomplete"). Saving this form clears the mark.
  const filled = { position: isAutoFilled(profile.autoFilledFields, "position"), attendanceMode: isAutoFilled(profile.autoFilledFields, "attendanceMode"), onboardDate: isAutoFilled(profile.autoFilledFields, "onboardDate") };
  const [name, setName] = useState(profile.name);
  const [email, setEmail] = useState(profile.email);
  const [position, setPosition] = useState<Position>(profile.position);
  const [resource, setResource] = useState<UserResource>(profile.resource);
  const [attendanceMode, setAttendanceMode] = useState<AttendanceMode>(profile.attendanceMode);
  const [onboardDate, setOnboardDate] = useState(profile.onboardDate);
  const [departureDate, setDepartureDate] = useState(profile.departureDate ?? "");
  // The Central R&D details. They are shown and saved only while the Resources choice is Central RND.
  const [crnd, setCrnd] = useState<CentralRndForm>(() => centralRndFormOf(profile));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Every team of the workspace.
  const [myTeams, setMyTeams] = useState<ApiTeam[] | null>(null);
  const [teamIds, setTeamIds] = useState<string[]>(profile.teams.map((t) => t.id));

  // The form is long: bring the error into view, so a failed save is never silent.
  const errorRef = useRef<HTMLParagraphElement>(null);
  const showError = (message: string) => {
    setError(message);
    // "center": the dialog header covers the top edge of the scrolling box.
    requestAnimationFrame(() => errorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }));
  };

  useEffect(() => {
    void listWorkspaceTeams().then((r) => {
      if (r.ok) setMyTeams(r.data!);
      else setError(r.error);
    });
  }, []);

  const periodNote = departureNote(
    resource,
    departureDate,
    archived
      ? "Pick a date after today to extend the period. Saving moves the user back to All Users."
      : !profile.departureDate && !departureDate
        ? "No departure date is set. Pick a date to set one."
        : "The user moves to the Archive on the departure date.",
  );

  const save = async () => {
    setError("");
    const body: UpdateUserRequest = {
      name,
      email,
      position,
      resource,
      attendanceMode,
      onboardDate,
      departureDate: departureDate || null,
      teamIds,
      ...centralRndPart(resource, crnd),
    };
    setSaving(true);
    const r = await updateUser(profile.userId, body);
    setSaving(false);
    if (!r.ok) return showError(r.error);
    onSaved(archived ? "User reactivated and moved back to All Users." : "User updated.");
    onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Edit user"
      wide
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || !myTeams}>
            {saving ? "Saving…" : archived ? "Save and reactivate" : "Save changes"}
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
        <Section title="Account" note="The User ID cannot be changed.">
          <Field label="User ID" htmlFor="eid">
            <Input id="eid" value={profile.userId} disabled readOnly />
          </Field>
          <Field label="User name" htmlFor="en" required>
            <Input id="en" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Email" htmlFor="ee" required>
            <Input id="ee" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </Section>

        <Section title="Role and team">
          <Field label="Position" htmlFor="epos" required>
            <Select id="epos" value={position} className={cn(filled.position && AMBER_OUTLINE)} aria-describedby={filled.position ? "epos-default" : undefined} onChange={(e) => setPosition(e.target.value as Position)}>
              {Object.entries(POSITION_LABEL).filter(([key]) => key !== "OTHER" || profile.position === "OTHER").map(([k, v]) => (
                <option key={k} value={k}>
                  {k === "OTHER" ? profile.customPosition ?? v : v}
                </option>
              ))}
            </Select>
            {filled.position && <DefaultNote id="epos-default" />}
          </Field>
          <Field label="Resources" htmlFor="eres" required>
            <Select id="eres" value={resource} onChange={(e) => setResource(e.target.value as UserResource)}>
              {Object.entries(RESOURCE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <fieldset className="min-w-0">
            <legend className="mb-1.5 text-sm font-medium text-ink">
              Teams <span className="text-red-600" aria-hidden>*</span>
              <span className="sr-only">(required, choose one or more)</span>
            </legend>
            {!myTeams ? (
              <p className="text-sm text-muted">Loading teams…</p>
            ) : myTeams.length === 0 ? (
              <p className="text-sm text-muted">Create a team on All Users → Teams first.</p>
            ) : (
              <div className="flex max-h-32 flex-col gap-1.5 overflow-y-auto rounded-lg border border-line px-3 py-2">
                {myTeams.map((tm) => (
                  <Checkbox
                    key={tm.id}
                    label={tm.name}
                    checked={teamIds.includes(tm.id)}
                    onChange={(on) => setTeamIds(on ? [...teamIds, tm.id] : teamIds.filter((x) => x !== tm.id))}
                  />
                ))}
              </div>
            )}
            <p className="mt-1 text-xs text-muted">
              A user can belong to more than one team.
            </p>
          </fieldset>
          <Field label="Attendance mode" htmlFor="emode" required>
            <Select id="emode" value={attendanceMode} className={cn(filled.attendanceMode && AMBER_OUTLINE)} aria-describedby={filled.attendanceMode ? "emode-default" : undefined} onChange={(e) => setAttendanceMode(e.target.value as AttendanceMode)}>
              {Object.entries(MODE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
            {filled.attendanceMode && <DefaultNote id="emode-default" />}
          </Field>
        </Section>

        <Section title="Training period" note={periodNote}>
          <Field label="Onboarding date" htmlFor="eod" required>
            <Input id="eod" type="date" value={onboardDate} className={cn(filled.onboardDate && AMBER_OUTLINE)} aria-describedby={filled.onboardDate ? "eod-default" : undefined} onChange={(e) => setOnboardDate(e.target.value)} />
            {filled.onboardDate && <DefaultNote id="eod-default" />}
          </Field>
          <Field label="Departure date" htmlFor="eper" required={resource !== CENTRAL_RND_FILTER && (archived || !!profile.departureDate)}>
            <Input id="eper" type="date" min={onboardDate ? addDays(onboardDate, 1) : undefined} value={departureDate} onChange={(e) => setDepartureDate(e.target.value)} />
          </Field>
        </Section>

        <CentralRndSection resource={resource} form={crnd} onChange={(field, value) => setCrnd((current) => ({ ...current, [field]: value }))} idPrefix="edit" />
      </div>
    </Dialog>
  );
}
