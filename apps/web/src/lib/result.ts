// The shape every feature's api.ts returns: a value or a message for the screen, never a thrown error.

export type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

export const ok = <T,>(data?: T): Result<T> => ({ ok: true, data });

export const fail = (error: string): Result<never> => ({ ok: false, error });
