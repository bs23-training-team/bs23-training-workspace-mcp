import type { AiAssessmentDraftResponse, AiAssessmentQuestion, AssignFromDraftRequest } from "@bs23/contracts";

/** The page asks the API this often while the AI agent writes the questions. */
export const DRAFT_POLL_MS = 15_000;

/** What the PM reads while the draft is not READY. */
export function draftNotice(draft: Pick<Extract<AiAssessmentDraftResponse, { status: "WRITING" }>, "taskState"> | null): { tone: "blue" | "amber"; text: string; link: boolean } {
  return draft?.taskState === "WAITING_FOR_PM"
    ? { tone: "amber", text: "The AI task failed or was cancelled. Retry it on the AI tasks page.", link: true }
    : { tone: "blue", text: "The questions are being written by the AI agent. This page checks every 15 seconds.", link: false };
}

/** The draft id in the address (?draft=), so a reload continues. */
export const readDraftParam = (search: string): string | null => new URLSearchParams(search).get("draft");
export function withDraftParam(url: string, draftId: string | null): string {
  const parsed = new URL(url, "http://local");
  if (draftId) parsed.searchParams.set("draft", draftId);
  else parsed.searchParams.delete("draft");
  return parsed.pathname + (parsed.search || "") + parsed.hash;
}

/**
 * The request that gives a reviewed draft to its user. Only the draft, the questions the PM kept and the time are sent:
 * the server takes the user, the period and the dates from the draft, so a reload (empty form) cannot break it.
 */
export const assignBodyFromDraft = (draftId: string, questions: AiAssessmentQuestion[], durationMin: number): AssignFromDraftRequest => ({
  draftId,
  questions,
  durationMin,
});
