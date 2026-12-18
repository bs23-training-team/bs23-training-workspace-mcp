import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AssessmentOverview, AssessmentOverviewRow, AssessmentStage } from "@bs23/contracts";
import { TRACKER_STAGES } from "../tracker-stage";
import { TrackerView, type TrackerFilters } from "./AssessmentTracker";

const filters: TrackerFilters = { stage: "", search: "", page: 1 };
const noop = () => undefined;

function row(patch: Partial<AssessmentOverviewRow>): AssessmentOverviewRow {
  return {
    userId: "BS1", name: "Ann Rahman", versionId: "v1", version: 1, stage: "WAITING_FOR_PM_CONFIG", taskState: null, questionsGeneratedAt: null,
    startedAt: null, submittedAt: null, marksObtained: null, totalMarks: null, level: null, durationMin: null, ...patch,
  };
}

const overview = (items: AssessmentOverviewRow[], extra: Partial<AssessmentOverview> = {}): AssessmentOverview =>
  ({ items, page: 1, pageSize: 25, total: items.length, capped: false, ...extra });

const render = (data: Parameters<typeof TrackerView>[0]["data"], f = filters) =>
  renderToStaticMarkup(<TrackerView data={data} filters={f} onFilters={noop} />);

describe("TrackerView", () => {
  it("shows the columns, the trainee, the stage and the score", () => {
    const html = render({ overview: overview([row({
      stage: "GRADED_WAITING_FOR_SUGGESTIONS", marksObtained: 16, totalMarks: 20, level: "Intermediate",
      questionsGeneratedAt: "2026-02-03T04:05:06Z", startedAt: "2026-02-04T04:05:06Z", submittedAt: "2026-02-04T05:05:06Z",
    })]) });
    for (const head of ["Trainee", "Stage", "Questions set at", "Started at", "Submitted at", "Score", "Level"]) expect(html).toContain(`>${head}<`);
    expect(html).toContain("Ann Rahman");
    expect(html).toContain("Graded, waiting for course suggestions");
    expect(html).toContain("16 / 20");
    expect(html).toContain("Intermediate");
    expect(html).toContain('href="/pm/assessment/intakes/v1"');
  });

  it("shows the state of the course suggestion task for a graded trainee", () => {
    const preparing = render({ overview: overview([row({ stage: "GRADED_WAITING_FOR_SUGGESTIONS", taskState: "PREPARING", marksObtained: 16, totalMarks: 20 })]) });
    expect(preparing).toContain("Agent is preparing this");
    const stuck = render({ overview: overview([row({ stage: "GRADED_WAITING_FOR_SUGGESTIONS", taskState: "WAITING_FOR_PM" })]) });
    expect(stuck).toContain("Task failed: retry it on the AI tasks page");
    expect(render({ overview: overview([row({ stage: "COMPLETE" })]) })).not.toContain("Agent is preparing");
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
    expect(render({ overview: overview([]) }, { ...filters, search: "zed" })).toContain("Change the stage or the name");
  });

  it("shows the error and the loading state", () => {
    expect(render({ error: "The assessment request failed." })).toContain("The assessment request failed.");
    expect(render({ loading: true })).toContain("Loading tracker");
  });

  it("says when the list is capped", () => {
    expect(render({ overview: overview([row({})], { capped: true }) })).toContain("Search by name");
  });
});
