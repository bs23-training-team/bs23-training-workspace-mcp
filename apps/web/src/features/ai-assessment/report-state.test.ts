import { describe, expect, it } from "vitest";
import { reportStateNotice, reportStateShort } from "./report-state";

describe("report state", () => {
  it("tells the PM the AI agent is writing the report, with a link to AI tasks", () => {
    expect(reportStateNotice("WRITING")).toEqual({ tone: "blue", text: "The report is being written by the AI agent.", link: true });
  });
  it("tells the PM to retry when the task failed or was cancelled", () => {
    expect(reportStateNotice("WAITING_FOR_PM").text).toBe("The AI task failed or was cancelled. Retry it on the AI tasks page.");
  });
  it("has a short text for the list", () => {
    expect([reportStateShort("WRITING"), reportStateShort("WAITING_FOR_PM"), reportStateShort("NONE")]).toEqual(["Being written", "Needs a retry", "Report not ready"]);
  });
});
