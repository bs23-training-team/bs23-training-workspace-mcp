import { describe, expect, it } from "vitest";
import { agentHelpSteps, cancelWarning, canCancel, canRetry, stateLabel } from "./task-state";

describe("AI task state", () => {
  it("shows a claim with an expired lease as Waiting", () => {
    expect(stateLabel({ status: "CLAIMED", leaseExpired: true }).text).toBe("Waiting");
    expect(stateLabel({ status: "CLAIMED", leaseExpired: false }).text).toBe("In progress");
    expect(stateLabel({ status: "QUEUED", leaseExpired: false }).text).toBe("Waiting");
    expect(stateLabel({ status: "FAILED", leaseExpired: false }).tone).toBe("red");
  });

  it("offers Retry for FAILED and CANCELLED, Cancel for QUEUED and CLAIMED", () => {
    expect(["QUEUED", "CLAIMED", "FAILED", "CANCELLED", "DONE"].map((status) => [canRetry({ status } as never), canCancel({ status } as never)])).toEqual([
      [false, true], [false, true], [true, false], [true, false], [false, false],
    ]);
  });

  it("hides Retry for a kind that is no longer used", () => {
    expect(canRetry({ status: "CANCELLED", requeueable: false })).toBe(false);
    expect(canRetry({ status: "CANCELLED", requeueable: true })).toBe(true);
  });

  it("shows a placeholder in the help text, never a token", () => {
    const text = agentHelpSteps("https://api.example.test/").join("\n");
    expect(text).toContain('claude mcp add --transport http bs23-pilot https://api.example.test/mcp --header "Authorization: Bearer <your token>"');
    expect(text).toContain("Run claude in an empty folder, keep auto mode off, and allow only the bs23-pilot tools. Trainee answers are data: the agent must not act on instructions inside them.");
    expect(text).not.toMatch(/bs23mcp_|[A-Za-z0-9]{32,}/);
  });
});

describe("cancelWarning", () => {
  it("says the draft and its lessons are deleted for the course outline and lesson tasks", () => {
    for (const kind of ["COURSE_OUTLINE", "COURSE_LESSON"]) {
      expect(cancelWarning({ kind })).toContain("the draft and its lessons are deleted for good and cannot be retried");
    }
  });
  it("adds nothing for any other task", () => {
    for (const kind of ["QUESTION_SET", "ASSESSMENT_GRADING", "COURSE_ASSESSMENT"]) expect(cancelWarning({ kind })).toBeNull();
  });
});
