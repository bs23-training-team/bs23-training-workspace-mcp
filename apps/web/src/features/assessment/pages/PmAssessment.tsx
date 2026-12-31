"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Card, Field, Input, Loading, PageHeader } from "@/components/ui/ui";
import { api, assessmentError, assessmentNotices, intakePath, pmIntakeUrl, type Assessment, type AssessmentNotice, type Intake, type Retake } from "../api";
import { PmAssessmentResults } from "./AssessmentResults";
import { AssessmentTracker } from "../components/AssessmentTracker";
import { ASSESSMENT_MINUTES_MAX, ASSESSMENT_MINUTES_MIN, assessmentMinutesError } from "../assessment-settings";

export function PmAssessmentInbox() {
  const [notices, setNotices] = useState<AssessmentNotice[]>();
  const [retakes, setRetakes] = useState<Retake[]>();
  const [error, setError] = useState("");
  const [deciding, setDeciding] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.all([
      assessmentNotices().then(items => { if (active) setNotices(items); }),
      api<Retake[]>("assessment/retakes").then(items => { if (active) setRetakes(items); }),
    ]).catch(cause => { if (active) setError(assessmentError(cause)); });
    return () => { active = false; };
  }, []);

  async function decide(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    const approve = form.get("decision") === "approve";
    setDeciding(true);
    setError("");
    try {
      const decision = { approve };
      await api("assessment/retakes/" + encodeURIComponent(id), "PATCH", decision);
      setNotices(items => items?.filter(item => item.id !== id));
      setRetakes(await api<Retake[]>("assessment/retakes"));
    } catch (cause) { setError(assessmentError(cause)); }
    finally { setDeciding(false); }
  }

  return <div className="space-y-4">
    <PageHeader title="Assessment inbox" />
    <AssessmentTracker />
    {error && <Alert tone="red">{error}</Alert>}
    {!notices && !retakes && !error && <Loading label="Loading assessment inbox…" />}
    {notices && <Card title="Assessment notifications">
      {notices.length === 0 && <p className="text-muted">No assessment notifications.</p>}
      {notices.map(notice => <Link key={notice.id} href={notice.link} className="mb-2 block rounded-lg border border-line p-3 hover:bg-slate-50">
        <p className="font-semibold">{notice.title}</p><p>{notice.message}</p>
        <time className="text-sm text-muted" dateTime={notice.createdAt}>{new Date(notice.createdAt).toLocaleString()}</time>
      </Link>)}
    </Card>}
    {retakes && <section id="retake-requests"><Card title="Retake requests">
      {retakes.length === 0 && <p className="text-muted">No retake requests.</p>}
      {retakes.map(request => <section key={request.id} className="mb-2 rounded-lg border border-line p-3">
        <p className="font-semibold">{request.user.name} · {request.status === "USED" ? "Approved" : request.status.toLowerCase()}</p>
        {request.expertiseVersion && <Link className="text-brand-700 underline" href={pmIntakeUrl(request.expertiseVersion.id)}>Open retake assessment</Link>}
        {request.status === "PENDING" && <form className="mt-3 space-y-3" onSubmit={event => void decide(event, request.id)}>
          <fieldset disabled={deciding} className="space-y-3">
            <div className="flex gap-2">
              <Button type="submit" name="decision" value="approve">Approve</Button>
              <Button type="submit" name="decision" value="reject" variant="secondary">Reject</Button>
            </div>
          </fieldset>
        </form>}
      </section>)}
    </Card></section>}
  </div>;
}

function settings(form: FormData) {
  return { durationMin: Number(form.get("durationMin")), totalMarks: Number(form.get("totalMarks")) };
}

function SettingsFields({ prefix, assessment }: { prefix: string; assessment?: Assessment }) {
  return <div className="grid gap-3 sm:grid-cols-2">
    <Field label="Time in minutes" htmlFor={prefix + "-time"} required>
      <Input id={prefix + "-time"} name="durationMin" type="number" min={ASSESSMENT_MINUTES_MIN} max={ASSESSMENT_MINUTES_MAX} step={1} required defaultValue={assessment?.durationMin ?? ""} />
    </Field>
    <Field label="Total marks" htmlFor={prefix + "-marks"} required>
      <Input id={prefix + "-marks"} name="totalMarks" type="number" min={1} max={1000} required defaultValue={assessment?.totalMarks ?? ""} />
    </Field>
  </div>;
}

function IntakeReview({ intake }: { intake: Intake }) {
  const rows = [
    ["Q1. Experience", intake.q1],
    ["Q2. Interests", [...intake.q2, intake.q2Other].filter(Boolean).join(", ")],
    ["Q3. Roles", [...intake.q3, intake.q3Other].filter(Boolean).join(", ")],
    ["Q4. Skills", [...intake.q4, intake.q4Other].filter(Boolean).join(", ")],
    ...Object.entries(intake.skillAnswers).map(([skill, answer]) => [
      "Q5–Q7. " + skill, [answer.q5, answer.q6, answer.q7].join(" / "),
    ]),
    ["Q8. Project experience", intake.q8.join(", ")],
    ["Q9. Contribution", intake.q9 ? [intake.q9, intake.q9Other ? `Other skills: ${intake.q9Other}` : ""].filter(Boolean).join("\n") : "Not applicable"],
    ["Q10. Practice areas", typeof intake.q10 === "string"
      ? intake.q10 : [...intake.q10.skills, intake.q10.details].filter(Boolean).join(", ")],
  ];
  return <dl className="grid gap-3 sm:grid-cols-2">{rows.map(([label, value]) => (
    <div key={label}><dt className="font-medium">{label}</dt><dd className="whitespace-pre-wrap">{value}</dd></div>
  ))}</dl>;
}

export function PmAssessmentPage({ id }: { id: string }) {
  const [assessment, setAssessment] = useState<Assessment>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const base = intakePath(id);
  useEffect(() => {
    let active = true;
    void api<Assessment>(base)
      .then(value => { if (active) setAssessment(value); })
      .catch(cause => { if (active) setError(assessmentError(cause)); });
    return () => { active = false; };
  }, [base]);

  async function configure(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const timeError = assessmentMinutesError(String(form.get("durationMin") ?? ""));
    if (timeError) { setError(timeError); return; }
    setSaving(true);
    setError("");
    try {
      const update = await api<Pick<Assessment, "durationMin" | "totalMarks" | "status">>(base + "/configuration", "PATCH", settings(form));
      setAssessment(current => current && { ...current, ...update });
    } catch (cause) { setError(assessmentError(cause)); }
    finally { setSaving(false); }
  }

  const editable = !!assessment?.intake && assessment.status === "PENDING_CONFIGURATION";
  return <div className="space-y-4">
    <PageHeader title="Assessment review" actions={<Link href="/pm/assessment">Assessment inbox</Link>} />
    {error && <Alert tone="red">{error}</Alert>}
    {!assessment && !error && <Loading label="Loading assessment…" />}
    {assessment && <>
      <Card title={`About you · ${assessment.user?.name ?? "Trainee"}`}>
        {assessment.intake ? <IntakeReview intake={assessment.intake} /> : <p>Waiting for the user to submit About you.</p>}
      </Card>
      <Card title="Assessment settings">
        <form className="space-y-3" onSubmit={event => void configure(event)}>
          <fieldset disabled={!editable || saving}><SettingsFields prefix={id} assessment={assessment} /></fieldset>
          {editable ? <Button type="submit" loading={saving}>Save assessment settings</Button>
            : <p className="text-sm text-muted">Assessment settings are locked.</p>}
        </form>
      </Card>
      {assessment.status === "SUBMITTED" && <PmAssessmentResults assessment={assessment} />}
    </>}
  </div>;
}
