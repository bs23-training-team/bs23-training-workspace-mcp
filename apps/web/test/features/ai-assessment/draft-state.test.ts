import { describe, expect, it } from "vitest";
import { DRAFT_POLL_MS, assignBodyFromDraft, draftNotice, readDraftParam, withDraftParam } from "@/features/ai-assessment/draft-state";

describe("draft state", () => {
  it("polls every 15 seconds and says so", () => {
    expect(DRAFT_POLL_MS).toBe(15_000);
    expect(draftNotice({ taskState: "WRITING" }).text).toBe("The questions are being written by the AI agent. This page checks every 15 seconds.");
    expect(draftNotice(null).text).toContain("being written");
  });
  it("tells the PM to retry a failed or cancelled task", () => {
    expect(draftNotice({ taskState: "WAITING_FOR_PM" })).toMatchObject({ tone: "amber", text: "The AI task failed or was cancelled. Retry it on the AI tasks page.", link: true });
  });
  it("keeps the draft id in the address", () => {
    expect(readDraftParam("?draft=abc")).toBe("abc");
    expect(readDraftParam("")).toBeNull();
    expect(withDraftParam("/pm/final-assessment", "abc")).toBe("/pm/final-assessment?draft=abc");
    expect(withDraftParam("/pm/final-assessment?draft=abc&x=1", null)).toBe("/pm/final-assessment?x=1");
  });

  it("builds the assign request from the draft only: no user, no period, no dates", () => {
    const questions = [{ id: 1, type: "THEORY" as const, topic: "Git", text: "Q", options: [], correctOption: null, expectedPoints: ["p"] }];
    const body = assignBodyFromDraft("D1", questions, 45);
    expect(body).toEqual({ draftId: "D1", questions, durationMin: 45 });
    expect(Object.keys(body).sort((a, b) => a.localeCompare(b))).toEqual(["draftId", "durationMin", "questions"]);
  });
});
