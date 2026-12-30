// Owner: E02. The "Incomplete" mark of a user, shared by apps/api and apps/web.
//
// A user upload may fill these three fields of a NEW user with a default when the cell is empty or cannot be read: the position
// (Other), the attendance mode (Physical) and the onboarding date (the upload day). The user then carries the names of those fields
// until a PM saves Edit user, or until a later upload fills one of them with a value.

export const AUTO_FILLED_FIELDS = ['position', 'attendanceMode', 'onboardDate'] as const;
export type AutoFilledField = (typeof AUTO_FILLED_FIELDS)[number];
