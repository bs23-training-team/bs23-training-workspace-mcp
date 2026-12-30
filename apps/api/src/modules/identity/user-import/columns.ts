import type { UserImportField } from '@bs23/contracts';

/** Letters and digits only, lower case: "Employee ID", "employee id" and "EmployeeID" are the same text. */
export const lettersAndDigits = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The headings of the file for each field, as the PM's file writes them. Compared with `lettersAndDigits`. */
const HEADINGS: Record<Exclude<UserImportField, 'customPosition'>, readonly string[]> = {
    userId: ['Employee ID', 'User ID', 'ID'],
    name: ['Employee Name', 'Name'],
    email: ['Email', 'Email Address'],
    position: ['Position'],
    attendanceMode: ['Attendance Mode', 'Attendance'],
    resource: ['User Type', 'Resource', 'Resource Type'],
    onboardDate: ['Onboarding Date', 'Onboard Date', 'Joining Date'],
    departureDate: ['Departure Date'],
    teams: ['Teams', 'Team'],
    expertise: ['Expertise'],
    billType: ['Bill Type'],
    nonBilledSince: ['Non-Billed Date', 'Non-billed Since'],
    sbu: ['SBU'],
    plannedStatus: ['Planned Status'],
    experience: ['Yrs of Experience', 'Years of Experience', 'Experience'],
    notes: ['Note', 'Notes'],
};

/** Headings the system calculates itself. Their cells are never read. */
const IGNORED_HEADINGS = ['Duration (Days)', 'Duration'];

const FIELD_OF_HEADING = new Map<string, UserImportField>(
    (Object.entries(HEADINGS) as [UserImportField, readonly string[]][]).flatMap(([field, names]) => names.map((name) => [lettersAndDigits(name), field] as const)),
);
const IGNORED = new Set(IGNORED_HEADINGS.map(lettersAndDigits));

/** How a field is named in a message about a column. */
export const FIELD_NAME: Record<UserImportField, string> = {
    userId: 'Employee ID',
    name: 'Name',
    email: 'Email',
    position: 'Position',
    customPosition: 'Position name',
    attendanceMode: 'Attendance mode',
    resource: 'User type',
    onboardDate: 'Onboarding date',
    departureDate: 'Departure date',
    teams: 'Teams',
    expertise: 'Expertise',
    billType: 'Bill Type',
    nonBilledSince: 'Non-Billed Date',
    sbu: 'SBU',
    plannedStatus: 'Planned Status',
    experience: 'Yrs of Experience',
    notes: 'Note',
};

/** What a heading of the file means: a field, a calculated column to leave out, or nothing known. */
export function headingKind(heading: string): { kind: 'field'; field: UserImportField } | { kind: 'ignored' } | { kind: 'unknown' } {
    const key = lettersAndDigits(heading);
    const field = FIELD_OF_HEADING.get(key);
    if (field) return { kind: 'field', field };
    return IGNORED.has(key) ? { kind: 'ignored' } : { kind: 'unknown' };
}
