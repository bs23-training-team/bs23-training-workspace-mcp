/**
 * The emailed reset link carries the token in its address (?token=...). Once the page has read it, the token is kept in the
 * page's state and taken out of the address bar and the history entry, so it is not left in the history, in a bookmark, or
 * in a Referer header of a later request.
 */

/** The token to use: a fresh one from the address wins, otherwise the one already held. */
export const rememberResetToken = (held: string, fromAddress: string) => fromAddress || held;

/** The same address without the `token` parameter (path, other parameters and hash are kept). */
export function withoutResetToken(href: string): string {
  const url = new URL(href, "http://placeholder.invalid");
  url.searchParams.delete("token");
  return `${url.pathname}${url.search}${url.hash}`;
}
