import type { ResultStateResponse, SuggestionsReason } from "@bs23/contracts";

/** The page asks again this often while the results are not ready (a Claude agent writes them through the MCP task queue). */
export const RESULTS_POLL_MS = 30_000;

export type ResultsWaiting = "PREPARING" | "WAITING_FOR_PM";

/** What the page says while the results are not ready. The trainee and the PM see the same two states. */
export function resultsNotice(state: ResultsWaiting, manager = false): string {
  if (manager) {
    return state === "WAITING_FOR_PM"
      ? "These results need a PM. Retry the task on the AI tasks page."
      : "These results are being prepared. This page checks every 30 seconds.";
  }
  return state === "WAITING_FOR_PM"
    ? "Your results need your PM."
    : "Your results are being prepared. This page checks every 30 seconds.";
}

/** A not-ready suggestions answer also says why (WAITING_FOR_AGENT or WAITING_FOR_PM). */
type Step<T> = () => Promise<ResultStateResponse<T> & { suggestionsReason?: SuggestionsReason }>;
export type ResultsCheck<G, A, S> = { state: "READY" | ResultsWaiting; grade?: G; analysis?: A; suggestions?: S; suggestionsReason?: SuggestionsReason };

/** Asks grading, then the skill analysis, then the course suggestions. Stops at the first one that is not ready. */
export async function checkResults<G, A, S>(steps: { grade: Step<G>; analysis: Step<A>; suggestions: Step<S> }): Promise<ResultsCheck<G, A, S>> {
  const found: ResultsCheck<G, A, S> = { state: "READY" };
  const grade = await steps.grade();
  if (grade.status !== "READY") return { ...found, state: grade.status };
  found.grade = grade.data;
  const analysis = await steps.analysis();
  if (analysis.status !== "READY") return { ...found, state: analysis.status };
  found.analysis = analysis.data;
  const suggestions = await steps.suggestions();
  if (suggestions.status !== "READY") return { ...found, state: suggestions.status, suggestionsReason: suggestions.suggestionsReason };
  found.suggestions = suggestions.data;
  return found;
}
