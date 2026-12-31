import { describe, expect, it } from "vitest";
import type { SuggestedCourse } from "@bs23/contracts";
import { SUGGESTED_EMPTY, assignBody, assignedMessage, canDismiss, defaultSelection, dismissQuestion, markAssigned, mergeKept, selectedCount, statusLabel, toggleSelection } from "@/features/course-roadmap/suggested-courses";

const item = (key: string, assigned: boolean[]): SuggestedCourse => ({
  key, title: key, skill: "S", priority: "LOW", state: "READY", canAssign: true, courseId: `c-${key}`,
  trainees: assigned.map((a, i) => ({ userId: `${key}-${i}`, name: `N${i}`, assigned: a })),
});

describe("suggested course helpers", () => {
  it("says what the empty board means", () => {
    expect(SUGGESTED_EMPTY).toBe("No suggested courses yet. They appear after trainees submit their assessment.");
  });

  it("labels the states", () => {
    expect(statusLabel({ state: "READY", canAssign: true })).toBe("Ready");
    expect(statusLabel({ state: "READY", canAssign: false })).toBe("In catalog");
    expect(statusLabel({ state: "PROPOSAL", canAssign: false })).toBe("Proposal");
  });

  it("selects the trainees who are not assigned, and never lets an assigned one in", () => {
    const row = item("a", [false, true, false]);
    expect(defaultSelection(row)).toEqual(["a-0", "a-2"]);
    expect(toggleSelection(row, ["a-0", "a-2"], "a-0")).toEqual(["a-2"]);
    expect(toggleSelection(row, ["a-2"], "a-0")).toEqual(["a-2", "a-0"]);
    expect(toggleSelection(row, ["a-2"], "a-1")).toEqual(["a-2"]);
    expect(selectedCount(row, ["a-0", "a-1", "a-2"])).toBe(2);
  });

  it("sends the due date only when it is filled in", () => {
    expect(assignBody("c1", ["U1"], "")).toEqual({ courseId: "c1", userIds: ["U1"] });
    expect(assignBody("c1", ["U1"], "2099-01-31")).toEqual({ courseId: "c1", userIds: ["U1"], dueDate: "2099-01-31" });
  });

  it("words the inline result", () => {
    expect(assignedMessage({ assigned: 1, skipped: 0 })).toBe("Assigned to 1 trainee.");
    expect(assignedMessage({ assigned: 2, skipped: 1 })).toBe("Assigned to 2 trainees, 1 already had it.");
  });

  it("marks a row Assigned when every trainee has the course", () => {
    expect(markAssigned(item("a", [false, true]), ["a-0"]).state).toBe("ASSIGNED");
    expect(markAssigned(item("a", [false, false]), ["a-0"]).state).toBe("READY");
  });

  it("keeps a row the API no longer lists, as Assigned", () => {
    const previous = [item("a", [false]), item("b", [false])];
    const merged = mergeKept([item("b", [false])], { a: ["a-0"] }, previous);
    expect(merged.map((row) => [row.key, row.state])).toEqual([["b", "READY"], ["a", "ASSIGNED"]]);
  });
});

describe("dismiss", () => {
  it("is offered for a proposal and a ready course only", () => {
    const base = item("react", [false]);
    expect(canDismiss({ ...base, state: "PROPOSAL" })).toBe(true);
    expect(canDismiss(base)).toBe(true);
    expect(canDismiss({ ...base, state: "WRITING" })).toBe(false);
    expect(canDismiss({ ...base, state: "ASSIGNED" })).toBe(false);
  });
  it("the confirm names the course and the number of trainees, and says nothing is deleted", () => {
    expect(dismissQuestion(item("react", [false]))).toContain('"react"');
    expect(dismissQuestion(item("react", [false]))).toContain("1 trainee.");
    expect(dismissQuestion(item("react", [false, false]))).toContain("2 trainees");
    expect(dismissQuestion(item("react", [false]))).toContain("not deleted");
  });
});
