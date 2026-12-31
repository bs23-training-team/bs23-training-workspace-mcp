import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import {
  COURSE_POLL_MS,
  isDraftGone,
  addRunningDraft,
  draftNotice,
  draftStage,
  isDraftStart,
  isTitleRunning,
  mergeRunningDrafts,
  removeRunningDraft,
  runningFromList,
  updateRunningProgress,
  type CourseDraftState,
  type RunningDraft,
} from "@/features/course-roadmap/generate-progress";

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

describe("a draft that waits for its outline", () => {
  it("says it waits for the agent to write the outline and shows no lesson count", () => {
    const notice = draftNotice({ status: "OUTLINING", lessonsReady: 0, lessonsTotal: 20, waitingForPm: false });
    expect(notice).toBe("Waiting for the agent to write the outline. This page checks every 15 seconds.");
    expect(notice).not.toMatch(/\d{1,9} of \d{1,9}/);
    expect(draftStage("OUTLINING")).toBe("Writing the outline");
  });

  it("still shows the lesson count once the lessons are being written", () => {
    expect(draftNotice({ status: "WRITING", lessonsReady: 0, lessonsTotal: 20, waitingForPm: false })).toContain("0 of 20 lessons ready");
  });

  it("a failed task is still reported first", () => {
    expect(draftNotice({ status: "OUTLINING", lessonsReady: 0, lessonsTotal: 20, waitingForPm: true })).toContain("failed or was cancelled");
  });

  it("takes waitingLong from the list, so the first card is already right", () => {
    const [first, second] = runningFromList([
      { draftId: "d1", title: "Docker", status: "OUTLINING", createdAt: "2026-12-01T10:00:00.000Z", lessonsReady: 0, lessonsTotal: 4, waitingLong: true },
      { draftId: "d2", title: "Git", status: "OUTLINING", createdAt: "2026-12-01T10:00:00.000Z", lessonsReady: 0, lessonsTotal: 4 },
    ]);
    expect(first?.progress?.waitingLong).toBe(true);
    expect(second?.progress).not.toHaveProperty("waitingLong");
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

const draft = (id: string, title: string): RunningDraft => ({ draftId: id, title, progress: null });
const state = (id: string, lessonsReady: number): CourseDraftState => ({
  draftId: id, status: "WRITING", lessonsReady, lessonsTotal: 4, courseId: null, waitingForPm: false, assessmentFailed: false,
});

describe("running drafts", () => {
  it("adds a new draft in front, so the newest card is first", () => {
    const list = addRunningDraft([draft("d1", "Docker")], draft("d2", "React"));
    expect(list.map((d) => d.draftId)).toEqual(["d2", "d1"]);
  });

  it("keeps one card when the same draft is added twice (the API answers the same id for the same title)", () => {
    const first = [{ ...draft("d1", "Docker"), progress: state("d1", 2) }];
    expect(addRunningDraft(first, draft("d1", "docker"))).toBe(first);
  });

  it("stores progress for one draft only, and ignores an unknown id", () => {
    const list = [draft("d1", "Docker"), draft("d2", "React")];
    const next = updateRunningProgress(list, "d2", state("d2", 3));
    expect(next[0]).toBe(list[0]);
    expect(next[1]?.progress?.lessonsReady).toBe(3);
    expect(updateRunningProgress(list, "nope", state("nope", 1))).toEqual(list);
  });

  it("removes a draft when it is DONE and leaves the others", () => {
    const list = [draft("d1", "Docker"), draft("d2", "React")];
    expect(removeRunningDraft(list, "d1").map((d) => d.draftId)).toEqual(["d2"]);
    expect(removeRunningDraft(removeRunningDraft(list, "d1"), "d2")).toEqual([]);
  });

  it("knows a title is running whatever its letter case or spaces", () => {
    const list = [draft("d1", "Docker Basics")];
    expect(isTitleRunning(list, " docker basics ")).toBe(true);
    expect(isTitleRunning(list, "React")).toBe(false);
  });

  it("builds the cards from the list the API sent, with the lessons ready", () => {
    const [first] = runningFromList([
      { draftId: "d1", title: "Docker", status: "WRITING", createdAt: "2026-12-01T10:00:00.000Z", lessonsReady: 2, lessonsTotal: 20 },
    ]);
    expect(first).toMatchObject({ draftId: "d1", title: "Docker", progress: { status: "WRITING", lessonsReady: 2, lessonsTotal: 20, courseId: null } });
  });

  it("merges the server list without losing a card the page follows or doubling it", () => {
    const current = [{ ...draft("d2", "React"), progress: state("d2", 3) }];
    const merged = mergeRunningDrafts(current, runningFromList([
      { draftId: "d2", title: "React", status: "WRITING", createdAt: "2026-12-02T10:00:00.000Z", lessonsReady: 1, lessonsTotal: 4 },
      { draftId: "d1", title: "Docker", status: "OUTLINING", createdAt: "2026-12-01T10:00:00.000Z", lessonsReady: 0, lessonsTotal: 4 },
    ]));
    expect(merged.map((d) => d.draftId)).toEqual(["d2", "d1"]);
    expect(merged[0]?.progress?.lessonsReady).toBe(3);
  });
});

describe("a card whose draft was cancelled", () => {
  it("is gone when GET drafts/:id answers 404, and only then", () => {
    expect(isDraftGone(new ApiError("Draft not found.", 404))).toBe(true);
    expect(isDraftGone(new ApiError("Server error", 500))).toBe(false);
    expect(isDraftGone(new ApiError("Cannot reach the server.", 0))).toBe(false);
    expect(isDraftGone(new Error("boom"))).toBe(false);
  });

  it("is taken out of the list and the other cards stay", () => {
    const list = [{ draftId: "a", title: "A", progress: null }, { draftId: "b", title: "B", progress: null }];
    expect(removeRunningDraft(list, "a")).toEqual([list[1]]);
  });
});
