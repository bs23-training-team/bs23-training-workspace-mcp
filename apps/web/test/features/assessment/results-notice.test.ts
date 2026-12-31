import { describe, expect, it, vi } from "vitest";
import { RESULTS_POLL_MS, checkResults, resultsNotice } from "@/features/assessment/results-notice";

const ready = <T,>(data: T) => async () => ({ status: "READY" as const, data });
const waiting = (status: "PREPARING" | "WAITING_FOR_PM") => async () => ({ status });

describe("resultsNotice", () => {
  it("says the results are being prepared and the page checks every 30 seconds", () => {
    expect(RESULTS_POLL_MS).toBe(30_000);
    expect(resultsNotice("PREPARING")).toBe("Your results are being prepared. This page checks every 30 seconds.");
  });
  it("tells the trainee the PM has been told when the task is waiting for the PM", () => {
    expect(resultsNotice("WAITING_FOR_PM")).toBe("Your results need your PM.");
  });
  it("shows the PM the same two states", () => {
    expect(resultsNotice("PREPARING", true)).toContain("being prepared");
    expect(resultsNotice("WAITING_FOR_PM", true)).toContain("need a PM");
  });
});

describe("checkResults", () => {
  it("collects all three results when everything is ready", async () => {
    expect(await checkResults({ grade: ready(1), analysis: ready("a"), suggestions: ready(["s"]) })).toEqual({
      state: "READY", grade: 1, analysis: "a", suggestions: ["s"],
    });
  });
  it("stops at the first step that is not ready and keeps what it found", async () => {
    const suggestions = vi.fn(waiting("PREPARING"));
    expect(await checkResults({ grade: ready(1), analysis: waiting("WAITING_FOR_PM"), suggestions })).toEqual({ state: "WAITING_FOR_PM", grade: 1 });
    expect(suggestions).not.toHaveBeenCalled();
  });
  it("reports PREPARING while grading is not done", async () => {
    expect(await checkResults({ grade: waiting("PREPARING"), analysis: ready("a"), suggestions: ready([]) })).toEqual({ state: "PREPARING" });
  });
  it("carries the reason when only the course suggestions are not ready", async () => {
    const suggestions = async () => ({ status: "PREPARING" as const, suggestionsReason: "WAITING_FOR_AGENT" as const });
    expect(await checkResults({ grade: ready(1), analysis: ready("a"), suggestions })).toEqual({
      state: "PREPARING", grade: 1, analysis: "a", suggestionsReason: "WAITING_FOR_AGENT",
    });
  });
});
