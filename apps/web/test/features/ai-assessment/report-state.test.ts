import { describe, expect, it } from "vitest";
import { canWriteReportAgain, reportStateNotice, reportStateShort } from "@/features/ai-assessment/report-state";

describe("report state", () => {
  it("tells the PM the AI agent is writing the report, with a link to AI tasks", () => {
    expect(reportStateNotice("WRITING")).toEqual({ tone: "blue", text: "The report is being written by the AI agent.", link: true });
  });
  it("tells the PM to retry when the task failed or was cancelled", () => {
    expect(reportStateNotice("WAITING_FOR_PM").text).toBe("The AI task failed or was cancelled. Retry it on the AI tasks page.");
  });
  it("tells the PM to review the drafted grades of a course final", () => {
    expect(reportStateNotice("WAITING_FOR_REVIEW").tone).toBe("blue");
    expect(reportStateShort("WAITING_FOR_REVIEW")).toBe("Waiting for review");
  });
  it("hides Write the report again while the report is being written", () => {
    expect(canWriteReportAgain("WRITING")).toBe(false);
    expect(["WAITING_FOR_PM", "NONE"].every((s) => canWriteReportAgain(s as never))).toBe(true);
  });
  it("has a short text for the list", () => {
    expect([reportStateShort("WRITING"), reportStateShort("WAITING_FOR_PM"), reportStateShort("NONE")]).toEqual(["Being written", "Needs a retry", "Report not ready"]);
  });
});
