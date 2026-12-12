import { describe, expect, it } from "vitest";
import { COURSE_POLL_MS, draftNotice, draftStage, isDraftStart } from "./generate-progress";

describe("draftNotice", () => {
  it("shows the lessons ready and the poll interval", () => {
    expect(draftNotice({ lessonsReady: 3, lessonsTotal: 20, waitingForPm: false })).toBe(
      "The course is being written by the AI agent: 3 of 20 lessons ready. This page checks every 15 seconds.",
    );
    expect(COURSE_POLL_MS).toBe(15_000);
  });

  it("tells the PM to retry a failed or cancelled task", () => {
    expect(draftNotice({ lessonsReady: 3, lessonsTotal: 20, waitingForPm: true })).toBe(
      "An AI task failed or was cancelled. Retry it on the AI tasks page.",
    );
  });
});

describe("draft stages", () => {
  it("says the final assessment is being written once the lessons are built", () => {
    expect(draftNotice({ status: "WRITING_ASSESSMENT", lessonsReady: 4, lessonsTotal: 4, waitingForPm: false })).toContain("writing the final assessment");
    expect(draftStage("WRITING")).toBe("Writing lessons");
    expect(draftStage("WRITING_ASSESSMENT")).toBe("Writing the final assessment");
  });

  it("says the course is being built while it is assembled", () => {
    expect(draftStage("ASSEMBLING")).toBe("Building the course");
    expect(draftNotice({ status: "ASSEMBLING", lessonsReady: 4, lessonsTotal: 4, waitingForPm: false })).toContain("being built");
    expect(draftStage("WRITING")).toBe("Writing lessons");
  });

  it("tells the PM to retry a failed final assessment", () => {
    expect(draftNotice({ status: "WRITING_ASSESSMENT", lessonsReady: 4, lessonsTotal: 4, waitingForPm: true, assessmentFailed: true })).toBe(
      "The final assessment failed. Retry it on the AI tasks page.",
    );
  });
});

describe("isDraftStart", () => {
  it("tells a draft from an existing course", () => {
    expect(isDraftStart({ draftId: "d1", status: "OUTLINING" })).toBe(true);
    expect(isDraftStart({ id: "c1", title: "React" })).toBe(false);
    expect(isDraftStart(null)).toBe(false);
  });
});
