// Keys that older versions of the web wrote to localStorage: the tokens (before the cookies) and the browser mock
// store of the demo era. Nothing reads them any more. They hold stale accounts and, in the mock era, password text,
// so they are removed on load. Not listed on purpose: `bs23-api-refreshed-at` (cross-tab refresh) and the
// notification bell's seen ids.
export const LEGACY_STORAGE_KEYS = [
  "bs23-api-tokens",
  "bs23-workspace-db",
  "bs23-users",
  "bs23-auth-pm-accounts",
  "bs23-auth-trainee-credentials",
  "bs23-initial-evaluations",
  "bs23-growth-v1",
  "bs23-tasks",
  "bs23-sprint-weeks",
  "bs23-nodes",
  "bs23-expertise-drafts",
] as const;

export function removeLegacyStorage() {
  try {
    for (const key of LEGACY_STORAGE_KEYS) window.localStorage.removeItem(key);
  } catch {
    /* storage may be blocked: there is nothing to remove then */
  }
}
