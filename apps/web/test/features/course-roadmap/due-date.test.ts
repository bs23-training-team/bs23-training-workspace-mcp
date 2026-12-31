import { describe, expect, it } from "vitest";
import { dueLabel, dueText, isFinished } from "@/features/course-roadmap/due-date";

const TODAY = "2026-12-21";

describe("dueLabel", () => {
  it("shows nothing without a date, and never Overdue", () => {
    expect(dueLabel(null, "LOCKED", TODAY)).toBeNull();
    expect(dueLabel(undefined, undefined, TODAY)).toBeNull();
    expect(dueLabel("", "READY", TODAY)).toBeNull();
  });
  it("shows nothing for a malformed date", () => {
    for (const bad of ["22/12/2026", "2026-13-01", "2026-02-30", "soon", "2026-12-2"]) expect(dueLabel(bad, "READY", TODAY)).toBeNull();
  });
  it("a future date is Due, not overdue", () => {
    expect(dueLabel("2026-12-22", "LOCKED", TODAY)).toEqual({ text: "Due 22 Dec 2026", overdue: false });
  });
  it("today is not overdue", () => {
    expect(dueLabel(TODAY, "IN_PROGRESS", TODAY)).toEqual({ text: "Due 21 Dec 2026", overdue: false });
  });
  it("a past date with an unfinished course is Overdue, in every state that is not finished", () => {
    for (const state of ["LOCKED", "PREPARING", "READY", "IN_PROGRESS", undefined] as const) {
      expect(dueLabel("2026-12-20", state, TODAY)).toEqual({ text: "Overdue · was due 20 Dec 2026", overdue: true });
    }
  });
  it("a past date with a SUBMITTED or REPORTED final assessment is just Due", () => {
    expect(dueLabel("2026-12-20", "SUBMITTED", TODAY)).toEqual({ text: "Due 20 Dec 2026", overdue: false });
    expect(dueLabel("2026-12-20", "REPORTED", TODAY)).toEqual({ text: "Due 20 Dec 2026", overdue: false });
  });
  it("finished means SUBMITTED or REPORTED only", () => {
    expect(isFinished("SUBMITTED")).toBe(true);
    expect(isFinished("REPORTED")).toBe(true);
    expect(isFinished("IN_PROGRESS")).toBe(false);
    expect(isFinished(undefined)).toBe(false);
  });
});

describe("dueText", () => {
  it("is the plain Due line, or null", () => {
    expect(dueText("2026-12-22")).toBe("Due 22 Dec 2026");
    expect(dueText(null)).toBeNull();
    expect(dueText("2026-02-30")).toBeNull();
  });
});
