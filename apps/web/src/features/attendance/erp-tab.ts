/** The three tabs of the trainee page "ERP" and the `?tab=` value that opens each one (the same words as the tab ids). */
export type ErpTab = "leave" | "erp" | "reconciliation";

/**
 * The tab a `?tab=` value names, or null when there is none or it is not one of ours. Links to the page: the bell notice of a leave
 * decision (`?tab=leave`) and "View Attendance History" on the dashboard (`?tab=erp`).
 */
export function erpTabOf(query: string | null): ErpTab | null {
  return query === "leave" || query === "erp" || query === "reconciliation" ? query : null;
}
