import { POSITION_LABEL, RESOURCE_LABEL } from '../account-created-mail.js';
import { ATTENDANCE_MODES, POSITIONS, USER_RESOURCE_VALUES, parseDateOnly } from '../provisioning.js';
import { lettersAndDigits } from './columns.js';

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * A date written as YYYY-MM-DD, DD/MM/YYYY, D/M/YYYY or DD-MM-YYYY, as YYYY-MM-DD. Anything else, and a day that does not exist
 * (31/02/2026), gives null. The day always comes before the month in the three day-first forms.
 */
export function parseImportDate(text: string): string | null {
    const value = text.trim();
    let iso: string | null = null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        iso = value;
    } else {
        const dayFirst = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value) ?? /^(\d{2})-(\d{2})-(\d{4})$/.exec(value);
        if (dayFirst) iso = `${dayFirst[3]}-${pad(Number(dayFirst[2]))}-${pad(Number(dayFirst[1]))}`;
    }
    return iso && parseDateOnly(iso) ? iso : null;
}

/** How the text of a cell is matched with the values of an enum: the value itself, its label, and any other spelling. */
export type EnumMatch<T extends string> = {
    values: readonly T[];
    labels?: Readonly<Record<T, string>>;
    extra?: Readonly<Partial<Record<T, readonly string[]>>>;
};

/** The value whose spelling matches the text (letters and digits only, upper/lower case ignored), or null. */
export function matchEnum<T extends string>(text: string, enumMatch: EnumMatch<T>): T | null {
    const key = lettersAndDigits(text);
    for (const value of enumMatch.values) {
        const spellings = [value, enumMatch.labels?.[value], ...(enumMatch.extra?.[value] ?? [])];
        if (spellings.some((spelling) => spelling !== undefined && lettersAndDigits(spelling) === key)) return value;
    }
    return null;
}

type Position = (typeof POSITIONS)[number];
type Resource = (typeof USER_RESOURCE_VALUES)[number];
type Attendance = (typeof ATTENDANCE_MODES)[number];

/** A file can name four positions. OTHER (with a position name) is only sent by the screen, never read from a file. */
export const FILE_POSITION: EnumMatch<Position> = { values: POSITIONS.filter((p) => p !== 'OTHER'), labels: POSITION_LABEL };

/** A saved row may also say OTHER, with `customPosition`. */
export const SAVE_POSITION: EnumMatch<Position> = { values: POSITIONS, labels: POSITION_LABEL };

export const ATTENDANCE: EnumMatch<Attendance> = { values: ATTENDANCE_MODES };

export const RESOURCE: EnumMatch<Resource> = { values: USER_RESOURCE_VALUES, labels: RESOURCE_LABEL, extra: { CENTRAL_RND: ['Central R&D'] } };
