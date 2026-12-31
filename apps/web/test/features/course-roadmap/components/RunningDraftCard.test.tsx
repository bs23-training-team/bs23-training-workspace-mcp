import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AGENT_NOT_RUNNING } from "@/features/ai-tasks/task-state";
import type { CourseDraftState } from "@/features/course-roadmap/generate-progress";
import { RunningDraftCard } from "@/features/course-roadmap/components/RunningDraftCard";

const progress = (extra: Partial<CourseDraftState>): CourseDraftState => ({
  draftId: "d1", status: "OUTLINING", lessonsReady: 0, lessonsTotal: 20, courseId: null, waitingForPm: false, assessmentFailed: false, ...extra,
});

const render = (state: CourseDraftState | null) =>
  renderToStaticMarkup(<RunningDraftCard draft={{ draftId: "d1", title: "React", progress: state }} onProgress={() => undefined} onDone={() => undefined} onGone={() => undefined} />);

describe("RunningDraftCard", () => {
  it("a new draft waits for the outline: no '0 of 20 lessons' and no agent hint in the first minutes", () => {
    const html = render(progress({}));
    expect(html).toContain("Writing the outline");
    expect(html).toContain("Waiting for the agent to write the outline");
    expect(html).not.toContain("0 of 20");
    expect(html).not.toContain(AGENT_NOT_RUNNING);
  });

  it("before the first answer the card also says it waits for the outline, never '0 of 0 lessons'", () => {
    const html = render(null);
    expect(html).toContain("Waiting for the agent to write the outline");
    expect(html).not.toContain("0 of 0");
  });

  it("shows the agent hint when waitingLong is true", () => {
    expect(render(progress({ waitingLong: true }))).toContain(AGENT_NOT_RUNNING);
    expect(render(progress({ status: "WRITING", lessonsReady: 3, waitingLong: true }))).toContain(AGENT_NOT_RUNNING);
  });

  it("shows the lesson count while lessons are written", () => {
    expect(render(progress({ status: "WRITING", lessonsReady: 3 }))).toContain("3 of 20 lessons ready");
  });
});
