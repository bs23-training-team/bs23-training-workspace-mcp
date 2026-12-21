import { homeFor, type SessionState, type SessionUser } from "./api";

/**
 * Where the forced-password-change page sends the person, or null to stay and show the form (or keep waiting).
 * Pure on purpose: the page used to decide this twice (in an effect and in the submit handler), the handler used a stale
 * account and sent the person back to /change-password, so the page stayed on "Redirecting…". The decision is made here, once,
 * from the CURRENT session, and the page only follows it.
 */
export function changePasswordRedirect(session: SessionState, user: Pick<SessionUser, "role" | "mustChangePassword"> | null): string | null {
  if (session === "checking" || session === "unavailable") return null; // the server has not answered: nobody is signed out
  if (session === "signed-out" || !user) return "/login";
  if (!user.mustChangePassword) return homeFor(user);
  return null; // signed in and still on the temporary password: stay and show the form
}
