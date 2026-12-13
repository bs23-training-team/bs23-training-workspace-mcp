/**
 * The shared loader for the list of people a course can be assigned to.
 *
 * The directory is the same for every course on the page, so it is read ONCE and shared: the
 * first caller starts the request and every other caller waits for the same promise. When the
 * promise resolves, the answer is kept, so a panel opened later gets the list straight away.
 *
 * The loader is a plain function, not a hook: it has no React state, so it can be tested on its
 * own and every hook instance can call it and keep the answer in its OWN state.
 *
 * This file has no imports on purpose: it stays a leaf module, so the test does not need the
 * path aliases of the app.
 */

/** One user of the shared directory. */
export type AssignableUser = {
  userId: string;
  name: string;
};

/** The answer of the last successful read, or null when there is none yet. */
let cachedPeople: AssignableUser[] | null = null;

/** The read that is running right now, shared by every caller. */
let inFlight: Promise<AssignableUser[]> | null = null;

/** The message of the last failure, so a later caller can show it without reading again. */
let cachedError: string | null = null;

/**
 * The people of the directory.
 *
 * The first call starts the read. Every call made while that read runs waits for the SAME
 * promise, so the directory is read once however many callers there are. Every caller gets the
 * list when it arrives.
 *
 * A failure is not remembered: the promise is dropped, so the next call tries again.
 */
export function loadUsers(read: () => Promise<AssignableUser[]>): Promise<AssignableUser[]> {
  if (cachedPeople) return Promise.resolve(cachedPeople);
  if (inFlight) return inFlight;

  const request = read();
  inFlight = request;

  return request.then(
    (people) => {
      // The answer is kept for the panels that open later.
      cachedPeople = people;
      cachedError = null;
      inFlight = null;
      return people;
    },
    (error: unknown) => {
      // The read failed: the promise is dropped so the next call tries again.
      inFlight = null;
      cachedError = error instanceof Error ? error.message : "Could not load the people.";
      throw error;
    },
  );
}

/** The message of the last failure, or null when the last read worked. */
export function lastUsersError(): string | null {
  return cachedError;
}

/** The people of the last successful read, or null when there is none yet. */
export function cachedUsers(): AssignableUser[] | null {
  return cachedPeople;
}

