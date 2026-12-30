import { BadRequestException } from '@nestjs/common';
import {
    CENTRAL_RND_LIMITS,
    CENTRAL_RND_TEXT_FIELDS,
    type CentralRndDetails,
    type CentralRndDetailsInput,
    type CentralRndDetailsResponse,
    type CentralRndTextField,
} from '@bs23/contracts';

import { orgToday } from './account.js';
import { parseDateOnly } from './provisioning.js';

// The names of the PM's file; the web shows these messages as they are, next to fields with the same names.
const LABEL: Record<CentralRndTextField | 'nonBilledSince', string> = {
    expertise: 'Expertise',
    billType: 'Bill Type',
    sbu: 'SBU',
    plannedStatus: 'Planned Status',
    experience: 'Yrs of Experience',
    notes: 'Note',
    nonBilledSince: 'Non-Billed Date',
};

/**
 * The Central R&D details of a request, checked the same way for Add user, Edit user and Change billing.
 *
 * A key that is not in `raw` (undefined) stays out of the result, so the caller leaves that column alone.
 * null, an empty string or a string of spaces clears the value (null). Any other text is kept exactly as written, trimmed at both ends.
 * There are no fixed lists: the only rules are "text", the length limits of the contracts and, for `nonBilledSince`, a real YYYY-MM-DD day.
 */
export function readCentralRndDetails(raw: Partial<Record<keyof CentralRndDetails, unknown>>): CentralRndDetailsInput {
    const result: CentralRndDetailsInput = {};

    for (const field of CENTRAL_RND_TEXT_FIELDS) {
        const value = raw[field];
        if (value === undefined) continue;
        if (value === null) {
            result[field] = null;
            continue;
        }
        if (typeof value !== 'string') throw new BadRequestException(`${LABEL[field]} must be text.`);
        const text = value.trim();
        if (text.length > CENTRAL_RND_LIMITS[field]) {
            throw new BadRequestException(`${LABEL[field]} must be at most ${CENTRAL_RND_LIMITS[field]} characters.`);
        }
        result[field] = text || null;
    }

    const since = raw.nonBilledSince;
    if (since !== undefined) {
        if (since === null) {
            result.nonBilledSince = null;
        } else if (typeof since !== 'string') {
            throw new BadRequestException(`${LABEL.nonBilledSince} must be a date written as YYYY-MM-DD.`);
        } else {
            const day = since.trim();
            if (day && !parseDateOnly(day)) {
                throw new BadRequestException(`${LABEL.nonBilledSince} must be a real date written as YYYY-MM-DD.`);
            }
            result.nonBilledSince = day || null;
        }
    }

    return result;
}

/** The columns to write for a checked request: only the keys that were sent. `nonBilledSince` becomes a date (00:00 UTC). */
export function centralRndColumns(details: CentralRndDetailsInput): Record<string, string | Date | null> {
    const { nonBilledSince, ...text } = details;
    return {
        ...text,
        ...(nonBilledSince !== undefined && { nonBilledSince: nonBilledSince === null ? null : (parseDateOnly(nonBilledSince) as Date) }),
    };
}

const DAY_MS = 86_400_000;

/**
 * Duration (Days): the whole number of days from the non-billed date to today in Asia/Dhaka (`orgToday`). It is never stored.
 * Today gives 0. No date gives null, and so does a date in the future: that is not a duration yet.
 */
export function durationDaysOf(nonBilledSince: Date | null, now: Date): number | null {
    if (!nonBilledSince) return null;
    const days = Math.round((orgToday(now).getTime() - nonBilledSince.getTime()) / DAY_MS);
    return days >= 0 ? days : null;
}

/**
 * The seven stored values of a row and the calculated Duration (Days), as the API sends them (the date as YYYY-MM-DD). `now` is the
 * moment of the request; a list passes the same `now` for every row.
 */
export function centralRndOf(
    row: {
        expertise: string | null;
        billType: string | null;
        nonBilledSince: Date | null;
        sbu: string | null;
        plannedStatus: string | null;
        experience: string | null;
        notes: string | null;
    },
    now: Date,
): CentralRndDetailsResponse {
    return {
        expertise: row.expertise,
        billType: row.billType,
        nonBilledSince: row.nonBilledSince ? row.nonBilledSince.toISOString().slice(0, 10) : null,
        sbu: row.sbu,
        plannedStatus: row.plannedStatus,
        durationDays: durationDaysOf(row.nonBilledSince, now),
        experience: row.experience,
        notes: row.notes,
    };
}

/** The Prisma `select` for those seven columns (Duration (Days) is calculated from `nonBilledSince`, so it is not a column). */
export const CENTRAL_RND_SELECT = {
    expertise: true,
    billType: true,
    nonBilledSince: true,
    sbu: true,
    plannedStatus: true,
    experience: true,
    notes: true,
} as const;
