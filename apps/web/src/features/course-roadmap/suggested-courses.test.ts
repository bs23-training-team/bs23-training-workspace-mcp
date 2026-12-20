import { describe, expect, it } from "vitest";
import type { SuggestedCourse } from "@bs23/contracts";
import { SUGGESTED_EMPTY, assignBody, assignedMessage, defaultSelection, markAssigned, mergeKept, selectedCount, statusLabel, toggleSelection } from "./suggested-courses";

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
