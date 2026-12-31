import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AssessmentOverview, AssessmentOverviewRow, AssessmentStage } from "@bs23/contracts";
import { TRACKER_STAGES } from "@/features/assessment/tracker-stage";
import { TrackerView, type TrackerFilters } from "@/features/assessment/components/AssessmentTracker";

const filters: TrackerFilters = { stage: "", integrity: "", search: "", page: 1 };
const noop = () => undefined;

function row(patch: Partial<AssessmentOverviewRow>): AssessmentOverviewRow {
  return {
    userId: "BS1", name: "Ann Rahman", versionId: "v1", version: 1, stage: "WAITING_FOR_PM_CONFIG", taskState: null, questionsGeneratedAt: null,
    startedAt: null, submittedAt: null, marksObtained: null, totalMarks: null, integrity: null, durationMin: null, ...patch,
  };
}

const overview = (items: AssessmentOverviewRow[], extra: Partial<AssessmentOverview> = {}): AssessmentOverview =>
  ({ items, page: 1, pageSize: 25, total: items.length, capped: false, ...extra });

const render = (data: Parameters<typeof TrackerView>[0]["data"], f = filters) =>
  renderToStaticMarkup(<TrackerView data={data} filters={f} onFilters={noop} />);

describe("TrackerView", () => {
  it("shows the columns, the trainee, the stage and the score", () => {
    const html = render({ overview: overview([row({
      stage: "GRADED_WAITING_FOR_SUGGESTIONS", marksObtained: 16, totalMarks: 20, integrity: { level: "REVIEW", counts: { AWAY: 3, QUESTION_COPY: 0, ANSWER_PASTE: 1 } },
      questionsGeneratedAt: "2026-02-03T04:05:06Z", startedAt: "2026-02-04T04:05:06Z", submittedAt: "2026-02-04T05:05:06Z",
    })]) });
    for (const head of ["Trainee", "Stage", "Questions set at", "Started at", "Submitted at", "Score", "Integrity"]) expect(html).toContain(`>${head}<`);
    expect(html).toContain("Ann Rahman");
    expect(html).toContain("Graded, waiting for course suggestions");
    expect(html).toContain("16 / 20");
    expect(html).toContain("Needs review");
    expect(html).toContain("Away 3, Paste 1");
    expect(html).not.toMatch(/cheat/i);
    expect(html).toContain('href="/pm/assessment/intakes/v1"');
  });

  it("shows the state of the course suggestion task for a graded trainee", () => {
    const preparing = render({ overview: overview([row({ stage: "GRADED_WAITING_FOR_SUGGESTIONS", taskState: "PREPARING", marksObtained: 16, totalMarks: 20 })]) });
    expect(preparing).toContain("Agent is preparing this");
    const stuck = render({ overview: overview([row({ stage: "GRADED_WAITING_FOR_SUGGESTIONS", taskState: "WAITING_FOR_PM" })]) });
    expect(stuck).toContain("Task failed: retry it on the AI tasks page");
    expect(render({ overview: overview([row({ stage: "COMPLETE" })]) })).not.toContain("Agent is preparing");
  });

  it("shows the badge for every level, and dashes when there is no attempt", () => {
    const zero = { AWAY: 0, QUESTION_COPY: 0, ANSWER_PASTE: 0 };
    const clear = render({ overview: overview([row({ integrity: { level: "CLEAR", counts: zero } })]) });
    expect(clear).toContain("Clear");
    expect(clear).not.toContain("Away ");
    expect(render({ overview: overview([row({ integrity: { level: "HIGH", counts: { ...zero, ANSWER_PASTE: 2 } } })]) })).toContain(">High<");
    expect(render({ overview: overview([row({ integrity: null })]) })).not.toMatch(/>(Clear|Needs review|High)</);
  });

  it("offers the integrity filter and the note under the table", () => {
    const html = render({ overview: overview([row({})]) });
    expect(html).toContain('aria-label="Filter by integrity"');
    expect(html).toContain('value="REVIEW"');
    expect(html).toContain('value="HIGH"');
    expect(html).not.toContain('value="CLEAR"');
    expect(html).toContain("Signals from the browser, not proof. A trainee can use another device.");
    expect(render({ overview: overview([]) })).not.toContain("not proof");
  });

  it("shows dashes for steps that have not happened and no link without a version", () => {
    const html = render({ overview: overview([row({ stage: "NO_ASSESSMENT", versionId: null, version: null })]) });
    expect(html).toContain("No assessment yet");
    expect(html).not.toContain("/pm/assessment/intakes/");
    expect(html).toContain("—");
  });

  it("offers every stage in the filter", () => {
    const html = render({ overview: overview([]) });
    for (const stage of TRACKER_STAGES) expect(html).toContain(`value="${stage.id as AssessmentStage}"`);
  });

  it("shows an empty state, with a hint when a filter is set", () => {
    expect(render({ overview: overview([]) })).toContain("No trainee has been added yet.");
    expect(render({ overview: overview([]) }, { ...filters, search: "zed" })).toContain("Change the filters or the name");
  });

  it("shows the error and the loading state", () => {
    expect(render({ error: "The assessment request failed." })).toContain("The assessment request failed.");
    expect(render({ loading: true })).toContain("Loading tracker");
  });

  it("says when the list is capped", () => {
    expect(render({ overview: overview([row({})], { capped: true }) })).toContain("Search by name");
  });
});
