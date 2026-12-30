import {
    CENTRAL_RND_TEXT_FIELDS,
    type CentralRndDetailsInput,
    type UserImportError,
    type UserImportField,
    type UserImportTeam,
    type UserImportValues,
} from '@bs23/contracts';
import { BadRequestException } from '@nestjs/common';

import type { AttendanceMode, Position, UserResource } from '../../../generated/prisma/enums.js';
import { checkDepartureDate } from '../../directory/departure-rules.js';
import { readCentralRndDetails } from '../central-rnd-details.js';
import { isEmailFormat, normalizeEmail } from '../email.js';
import { NEW_ACCOUNT_ID_FORMAT } from '../provisioning.js';
import { lettersAndDigits } from './columns.js';
import { ATTENDANCE, FILE_POSITION, parseImportDate, RESOURCE, SAVE_POSITION, matchEnum } from './values.js';

type Text = string | null | undefined;
type TextField = Exclude<UserImportField, 'teams'>;

/**
 * One row to check. A row read from a file has `teamNames` (the text of the Teams cell); a row the screen sends back has `teamIds`.
 * `fromFile` tells the two apart for one rule: a file may not name the position OTHER (it needs a position name), the screen may.
 */
export type ImportRowInput = { rowNumber: number; fromFile: boolean; teamNames?: Text; teamIds?: readonly string[] | null } & Partial<Record<TextField, Text>>;

/** A user that already exists, as the checker needs to see it (any workspace). */
export type ExistingUser = {
    userId: string;
    workspaceId: string;
    archivedAt: Date | null;
    name: string;
    email: string;
    position: Position;
    customPosition: string | null;
    attendanceMode: AttendanceMode;
    resource: UserResource;
    onboardDate: Date;
    departureDate: Date | null;
    expertise: string | null;
    billType: string | null;
    nonBilledSince: Date | null;
    sbu: string | null;
    plannedStatus: string | null;
    experience: string | null;
    notes: string | null;
    /** The teams the user is in now. */
    teams: UserImportTeam[];
};

/** What the rows are checked against. The service reads it from the database. */
export type ImportContext = {
    workspaceId: string;
    /** Today in Asia/Dhaka, YYYY-MM-DD. */
    today: string;
    /** The existing users whose ID is in the file, of any workspace, by ID. */
    users: ReadonlyMap<string, ExistingUser>;
    /** The IDs in the file that belong to a PM. */
    pmIds: ReadonlySet<string>;
    /** Lower-case email -> the ID of the PM or user who owns it, for the emails in the file. */
    emailOwners: ReadonlyMap<string, string>;
    /** The active teams of the PM's workspace. */
    teams: readonly UserImportTeam[];
};

export type UpdateData = {
    name?: string;
    email?: string;
    position?: Position;
    customPosition?: null;
    attendanceMode?: AttendanceMode;
    resource?: UserResource;
    onboardDate?: Date;
    departureDate?: Date;
};

/** What to write for a row that has no problem. */
export type RowPlan =
    | {
          kind: 'create';
          userId: string;
          name: string;
          email: string;
          position: Position;
          customPosition: string | null;
          attendanceMode: AttendanceMode;
          resource: UserResource;
          onboardDate: Date;
          departureDate: Date | null;
          teams: UserImportTeam[];
          details: CentralRndDetailsInput;
      }
    | { kind: 'update'; userId: string; data: UpdateData; teams: UserImportTeam[]; details: CentralRndDetailsInput };

export type CheckedRow = {
    rowNumber: number;
    action: 'create' | 'update';
    values: UserImportValues;
    current?: UserImportValues;
    errors: UserImportError[];
    /** null when the row has a problem. */
    plan: RowPlan | null;
};

const NAME_MAX = 120;
const EMAIL_MAX = 254;
const POSITION_NAME_MAX = 100;

const DATE_HELP = 'Use a date like 14/12/2026.';
const USED_ID = 'This ID is already used.';

const text = (value: Text): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const iso = (date: Date | null): string | null => (date ? date.toISOString().slice(0, 10) : null);
const toDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const messageOf = (error: unknown): string => (error instanceof BadRequestException ? error.message : 'This value is not valid.');

/** The values stored for a user, in the shape of a row. */
function currentValues(user: ExistingUser): UserImportValues {
    return {
        userId: user.userId,
        name: user.name,
        email: user.email,
        position: user.position,
        customPosition: user.customPosition,
        attendanceMode: user.attendanceMode,
        resource: user.resource,
        onboardDate: iso(user.onboardDate),
        departureDate: iso(user.departureDate),
        teams: user.teams,
        expertise: user.expertise,
        billType: user.billType,
        nonBilledSince: iso(user.nonBilledSince),
        sbu: user.sbu,
        plannedStatus: user.plannedStatus,
        experience: user.experience,
        notes: user.notes,
    };
}

/** How many rows of the file use each ID and each email, so a repeat is found on every copy. */
function countRepeats(rows: readonly ImportRowInput[]) {
    const ids = new Map<string, number>();
    const emails = new Map<string, number>();
    for (const row of rows) {
        const id = text(row.userId)?.toUpperCase();
        if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
        const email = text(row.email);
        if (email) emails.set(normalizeEmail(email), (emails.get(normalizeEmail(email)) ?? 0) + 1);
    }
    return { ids, emails };
}

/**
 * Checks every row, for the preview and for the save (the same function, so the second check can never be weaker than the first).
 * Nothing is read from or written to a database here: `context` holds what the rows are compared with.
 *
 * A row is an update when its Employee ID belongs to an active user of the PM's workspace, otherwise a new user. On an update a blank
 * cell keeps the stored value; a filled cell must pass the rules of Edit user. A row with a problem gets no `plan`.
 */
export function checkImportRows(rows: readonly ImportRowInput[], context: ImportContext): CheckedRow[] {
    const repeats = countRepeats(rows);
    const teamsByKey = new Map<string, UserImportTeam[]>();
    for (const team of context.teams) {
        const key = lettersAndDigits(team.name);
        teamsByKey.set(key, [...(teamsByKey.get(key) ?? []), team]);
    }
    const teamsById = new Map(context.teams.map((team) => [team.id, team]));
    return rows.map((row) => checkRow(row, context, repeats, teamsByKey, teamsById));
}

function checkRow(
    row: ImportRowInput,
    context: ImportContext,
    repeats: ReturnType<typeof countRepeats>,
    teamsByKey: ReadonlyMap<string, UserImportTeam[]>,
    teamsById: ReadonlyMap<string, UserImportTeam>,
): CheckedRow {
    const errors: UserImportError[] = [];
    const fail = (field: UserImportError['field'], message: string) => void errors.push({ field, message });

    // ---- Who the row is about.
    const userId = text(row.userId)?.toUpperCase() ?? null;
    const existing = userId ? context.users.get(userId) : undefined;
    const mine = existing && existing.workspaceId === context.workspaceId ? existing : undefined;
    // The same answer for a PM's ID and for a user of another workspace, so nothing is leaked about either.
    const taken = Boolean(userId && (context.pmIds.has(userId) || (existing && !mine)));
    const archived = Boolean(mine?.archivedAt);
    const action: 'create' | 'update' = mine ? 'update' : 'create';
    const fresh = Boolean(userId) && !mine && !taken;

    if (!userId) fail('userId', 'Employee ID is required.');
    else if (repeats.ids.get(userId)! > 1) fail('userId', 'This Employee ID is used more than once in the file.');
    if (taken) fail('userId', USED_ID);
    else if (archived) fail('userId', 'This user is archived. Activate them first.');
    else if (fresh && !NEW_ACCOUNT_ID_FORMAT.test(userId!)) fail('userId', 'Employee ID must be BS followed by four digits.');

    // ---- Read every cell (these problems are the same for a new user and an update).
    const name = text(row.name);
    if (name && name.length > NAME_MAX) fail('name', `Name must be at most ${NAME_MAX} characters.`);

    const emailText = text(row.email);
    const email = emailText ? normalizeEmail(emailText) : null;
    const emailValid = Boolean(email && isEmailFormat(email) && email.length <= EMAIL_MAX);
    if (email && !emailValid) fail('email', 'Enter a valid email address.');
    if (email && repeats.emails.get(email)! > 1) fail('email', 'This email is used more than once in the file.');

    const positionText = text(row.position);
    const position = positionText ? matchEnum(positionText, row.fromFile ? FILE_POSITION : SAVE_POSITION) : null;
    if (positionText && !position) fail('position', row.fromFile ? 'Choose Frontend, Backend, Full Stack or QA.' : 'Choose a valid position.');
    const customPosition = text(row.customPosition);

    const attendanceText = text(row.attendanceMode);
    const attendanceMode = attendanceText ? matchEnum(attendanceText, ATTENDANCE) : null;
    if (attendanceText && !attendanceMode) fail('attendanceMode', 'Attendance mode must be Physical or Online.');

    const resourceText = text(row.resource);
    const resource = resourceText ? matchEnum(resourceText, RESOURCE) : null;
    if (resourceText && !resource) fail('resource', 'User type must be Trainee, Central RND, Industrial Attachment or SBU.');

    const day = (field: 'onboardDate' | 'departureDate' | 'nonBilledSince') => {
        const raw = text(row[field]);
        const parsed = raw ? parseImportDate(raw) : null;
        if (raw && !parsed) fail(field, DATE_HELP);
        return { raw, parsed };
    };
    const onboard = day('onboardDate');
    const departure = day('departureDate');
    const since = day('nonBilledSince');

    const details: CentralRndDetailsInput = {};
    const detailValues: Record<string, string | null> = {};
    for (const field of CENTRAL_RND_TEXT_FIELDS) {
        const value = text(row[field]);
        detailValues[field] = value;
        if (value === null) continue;
        try {
            details[field] = readCentralRndDetails({ [field]: value })[field];
        } catch (error) {
            fail(field, messageOf(error));
        }
    }
    if (since.parsed) details.nonBilledSince = since.parsed;

    // ---- Teams: names from a file, ids from the screen.
    const teams: UserImportTeam[] = [];
    if (Array.isArray(row.teamIds)) {
        for (const id of new Set(row.teamIds.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim()))) {
            const team = teamsById.get(id);
            if (team) teams.push(team);
            else fail('teams', 'A team was not found.');
        }
    }
    for (const part of (text(row.teamNames) ?? '').split(',')) {
        const wanted = part.trim();
        if (!wanted) continue;
        const found = teamsByKey.get(lettersAndDigits(wanted));
        if (!found?.length) fail('teams', `Team "${wanted}" was not found.`);
        else if (found.length > 1) fail('teams', `Team "${wanted}" matches more than one team.`);
        else if (!teams.some((t) => t.id === found[0]!.id)) teams.push(found[0]!);
    }

    // ---- The rules of the kind of row (an existing ID that is archived or used elsewhere needs none of them).
    let plan: RowPlan | null = null;
    if (fresh) plan = checkNew();
    else if (mine && !archived) plan = checkUpdate(mine);

    function checkNew(): RowPlan | null {
        if (!name) fail('name', 'Name is required.');
        if (!email) fail('email', 'Email is required.');
        else if (emailValid && context.emailOwners.has(email)) fail('email', 'Email is already used by another account.');
        if (!positionText) fail('position', 'Position is required.');
        if (position === 'OTHER' && (!customPosition || customPosition.length > POSITION_NAME_MAX)) {
            fail('customPosition', `Enter a position name of up to ${POSITION_NAME_MAX} characters.`);
        }
        if (!attendanceText) fail('attendanceMode', 'Attendance mode is required.');
        if (!resourceText) fail('resource', 'User type is required.');
        if (!onboard.raw) fail('onboardDate', 'Onboarding date is required.');

        // A Central R&D user may have no departure date; every other user needs one, after the onboarding date and in the future.
        if (!departure.raw) {
            if (resource !== 'CENTRAL_RND') fail('departureDate', 'Departure date is required.');
        } else if (departure.parsed) {
            if (onboard.parsed && departure.parsed <= onboard.parsed) fail('departureDate', 'Departure date must be after the onboarding date.');
            else if (departure.parsed <= context.today) fail('departureDate', 'Departure date must be in the future.');
        }

        if (errors.length > 0 || !name || !email || !position || !attendanceMode || !resource || !onboard.parsed) return null;
        return {
            kind: 'create',
            userId: userId!,
            name,
            email,
            position,
            customPosition: position === 'OTHER' ? customPosition : null,
            attendanceMode,
            resource,
            onboardDate: toDate(onboard.parsed),
            departureDate: departure.parsed ? toDate(departure.parsed) : null,
            teams,
            details,
        };
    }

    function checkUpdate(user: ExistingUser): RowPlan | null {
        // A blank cell keeps the stored value. Only a filled cell is checked and written.
        if (email && emailValid && email !== user.email.toLowerCase()) {
            const owner = context.emailOwners.get(email);
            if (owner && owner !== user.userId) fail('email', 'Email is already used by another account.');
        }
        // Edit user cannot set the position OTHER: only the position name the user already has is allowed.
        if (position === 'OTHER' && (user.position !== 'OTHER' || !user.customPosition || (customPosition && customPosition !== user.customPosition))) {
            fail('position', 'A custom position can only be set when the user is created.');
        }

        // The departure rules of Edit user, applied to the values the user will have after this update.
        const afterOnboard = onboard.parsed ?? iso(user.onboardDate)!;
        const afterDeparture = departure.parsed ?? iso(user.departureDate);
        const afterResource = resource ?? user.resource;
        if (!onboard.raw || onboard.parsed) {
            if (!departure.raw || departure.parsed) {
                if (!afterDeparture) {
                    if (user.resource === 'CENTRAL_RND' && afterResource !== 'CENTRAL_RND') {
                        fail('departureDate', 'Departure date is required when the user is no longer Central RND.');
                    }
                } else {
                    try {
                        checkDepartureDate(afterDeparture, afterOnboard, context.today, afterDeparture !== iso(user.departureDate));
                    } catch (error) {
                        fail(departure.raw ? 'departureDate' : 'onboardDate', messageOf(error));
                    }
                }
            }
        }

        if (errors.length > 0) return null;
        const data: UpdateData = {};
        if (name) data.name = name;
        if (email && email !== user.email.toLowerCase()) data.email = email;
        if (position && position !== 'OTHER') {
            data.position = position;
            data.customPosition = null;
        }
        if (attendanceMode) data.attendanceMode = attendanceMode;
        if (resource) data.resource = resource;
        if (onboard.parsed) data.onboardDate = toDate(onboard.parsed);
        if (departure.parsed) data.departureDate = toDate(departure.parsed);
        return { kind: 'update', userId: user.userId, data, teams, details };
    }

    const values: UserImportValues = {
        userId,
        name,
        email: emailText ? (emailValid ? email : emailText) : null,
        position: position ?? positionText,
        customPosition,
        attendanceMode: attendanceMode ?? attendanceText,
        resource: resource ?? resourceText,
        onboardDate: onboard.parsed ?? onboard.raw,
        departureDate: departure.parsed ?? departure.raw,
        teams,
        expertise: detailValues.expertise ?? null,
        billType: detailValues.billType ?? null,
        nonBilledSince: since.parsed ?? since.raw,
        sbu: detailValues.sbu ?? null,
        plannedStatus: detailValues.plannedStatus ?? null,
        experience: detailValues.experience ?? null,
        notes: detailValues.notes ?? null,
    };

    return { rowNumber: row.rowNumber, action, values, ...(mine ? { current: currentValues(mine) } : {}), errors, plan: errors.length ? null : plan };
}
