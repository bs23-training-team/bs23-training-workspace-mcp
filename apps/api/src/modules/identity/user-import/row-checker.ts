import {
    AUTO_FILLED_FIELDS,
    CENTRAL_RND_TEXT_FIELDS,
    type AutoFilledField,
    type CentralRndDetailsInput,
    type UserImportError,
    type UserImportField,
    type UserImportTeam,
    type UserImportValues,
    type UserImportWarning,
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
 * `decision: 'skip'` (the save only) is a new row the PM chose not to add: it is not checked and not saved.
 */
export type ImportRowInput = {
    rowNumber: number;
    fromFile: boolean;
    decision?: 'add' | 'skip';
    teamNames?: Text;
    teamIds?: readonly string[] | null;
} & Partial<Record<TextField, Text>>;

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
    /** The fields an earlier upload filled with a default (the user is "Incomplete"). */
    autoFilledFields: readonly string[];
    /** The teams the user is in now. */
    teams: UserImportTeam[];
};

/** What the rows are checked against. The service reads it from the database. */
export type ImportContext = {
    workspaceId: string;
    /** Today in Asia/Dhaka, YYYY-MM-DD. */
    today: string;
    /** The user type of the file, or null. An empty User Type cell of a NEW row means this type (Trainee without it). */
    userType: UserResource | null;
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
    /** The new list, written only when a filled cell takes a field off it. */
    autoFilledFields?: AutoFilledField[];
};

/** What to write for a row that has no blocking problem and is not skipped. */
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
          /** The fields that got a default (stored in `User.autoFilledFields`). */
          autoFilledFields: AutoFilledField[];
      }
    | { kind: 'update'; userId: string; data: UpdateData; teams: UserImportTeam[]; details: CentralRndDetailsInput };

export type CheckedRow = {
    rowNumber: number;
    action: 'create' | 'update' | 'skip';
    values: UserImportValues;
    current?: UserImportValues;
    errors: UserImportError[];
    warnings: UserImportWarning[];
    /** For a new row: the fields that get a default. */
    autoFilled: AutoFilledField[];
    /** null when the row has a blocking problem or is skipped. */
    plan: RowPlan | null;
};

const NAME_MAX = 120;
const EMAIL_MAX = 254;
const POSITION_NAME_MAX = 100;

/**
 * The position name stored with the default position OTHER. The database requires a name for Other (`chk_user_custom_position`) and the
 * migration of this change is additive only, so the default carries this placeholder; `User.autoFilledFields` is what says the position
 * is a default (the user is "Incomplete"), and Edit user or a later upload replaces it. See ADR-0018.
 */
export const DEFAULT_POSITION_NAME = 'Not set';

const DATE_HELP = 'use a date like 14/12/2026';
const USED_ID = 'This ID is already used.';

const text = (value: Text): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const iso = (date: Date | null): string | null => (date ? date.toISOString().slice(0, 10) : null);
const toDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const messageOf = (error: unknown): string => (error instanceof BadRequestException ? error.message : 'This value is not valid.');
/** A value from the file inside a message, cut short so a long cell cannot make a huge answer. */
const shown = (raw: string): string => (raw.length > 40 ? `${raw.slice(0, 37)}...` : raw);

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
        autoFilledFields: user.autoFilledFields as AutoFilledField[],
    };
}

/** Who a row is about, and whether the row is saved at all. */
type Identity = {
    userId: string | null;
    existing: ExistingUser | undefined;
    /** The user when the ID is an ACTIVE or archived user of the PM's workspace. */
    mine: ExistingUser | undefined;
    /** Why the row is skipped by the rules (null: it is saved, or the PM chose to skip it). */
    skipReason: string | null;
    /** The PM chose to skip this row. */
    chosenSkip: boolean;
};

function identityOf(row: ImportRowInput, context: ImportContext): Identity {
    const userId = text(row.userId)?.toUpperCase() ?? null;
    const existing = userId ? context.users.get(userId) : undefined;
    const mine = existing && existing.workspaceId === context.workspaceId ? existing : undefined;
    // The same answer for a PM's ID and for a user of another workspace, so nothing is leaked about either.
    const taken = Boolean(userId && (context.pmIds.has(userId) || (existing && !mine)));
    let skipReason: string | null = null;
    if (!userId) skipReason = 'Employee ID is missing. This row is skipped.';
    else if (taken) skipReason = `${USED_ID} This row is skipped.`;
    else if (mine?.archivedAt) skipReason = 'This user is archived. Activate them first. This row is skipped.';
    return { userId, existing, mine, skipReason, chosenSkip: row.decision === 'skip' };
}

/** How many saved rows of the file use each ID and each email, so a repeat is found on every copy. Skipped rows do not count. */
function countRepeats(rows: readonly ImportRowInput[], identities: readonly Identity[]) {
    const ids = new Map<string, number>();
    const emails = new Map<string, number>();
    rows.forEach((row, i) => {
        const who = identities[i]!;
        if (who.chosenSkip || who.skipReason) return;
        if (who.userId) ids.set(who.userId, (ids.get(who.userId) ?? 0) + 1);
        const email = text(row.email);
        if (email) emails.set(normalizeEmail(email), (emails.get(normalizeEmail(email)) ?? 0) + 1);
    });
    return { ids, emails };
}

/**
 * Checks every row, for the preview and for the save (the same function, so the second check can never be weaker than the first).
 * Nothing is read from or written to a database here: `context` holds what the rows are compared with.
 *
 * A row is an update when its Employee ID belongs to an active user of the PM's workspace, a new user when the ID is unused, and a skip
 * when it cannot be saved (no ID, an archived user, an ID used by a PM or in another workspace) or the PM chose to skip it.
 *
 * Only these problems are ERRORS, and only for a new row: the Employee ID (present, `BS` and four digits, once in the file), the name, the
 * email (present, valid, once in the file, not used by any account) and, for a user who is not Central RND, the departure date. Everything
 * else is a WARNING: the value is treated as empty (a new user gets a default and the field is listed in `autoFilled`), and on an update
 * the value is not applied. A repeated Employee ID is an error on an update row too. A row with an error gets no `plan`.
 */
export function checkImportRows(rows: readonly ImportRowInput[], context: ImportContext): CheckedRow[] {
    const identities = rows.map((row) => identityOf(row, context));
    const repeats = countRepeats(rows, identities);
    const teamsByKey = new Map<string, UserImportTeam[]>();
    for (const team of context.teams) {
        const key = lettersAndDigits(team.name);
        teamsByKey.set(key, [...(teamsByKey.get(key) ?? []), team]);
    }
    const teamsById = new Map(context.teams.map((team) => [team.id, team]));
    return rows.map((row, i) => checkRow(row, identities[i]!, context, repeats, teamsByKey, teamsById));
}

/** A cell of the three kinds of date, read once. */
type DayCell = { raw: string | null; parsed: string | null };

function checkRow(
    row: ImportRowInput,
    who: Identity,
    context: ImportContext,
    repeats: ReturnType<typeof countRepeats>,
    teamsByKey: ReadonlyMap<string, UserImportTeam[]>,
    teamsById: ReadonlyMap<string, UserImportTeam>,
): CheckedRow {
    const errors: UserImportError[] = [];
    const warnings: UserImportWarning[] = [];
    const fail = (field: UserImportError['field'], message: string) => void errors.push({ field, message });
    const warn = (field: UserImportWarning['field'], message: string) => void warnings.push({ field, message });

    const { userId, mine } = who;
    const skipped = who.chosenSkip || who.skipReason !== null;
    const create = !skipped && !mine;

    // ---- Read every cell. A problem is reported below, once the kind of row (new, update or skip) is known.
    const name = text(row.name);
    const emailText = text(row.email);
    const email = emailText ? normalizeEmail(emailText) : null;
    const emailValid = Boolean(email && isEmailFormat(email) && email.length <= EMAIL_MAX);

    const positionText = text(row.position);
    let position = positionText ? matchEnum(positionText, row.fromFile ? FILE_POSITION : SAVE_POSITION) : null;
    // A file cannot name the position Other (there is no cell for the position name), so it is a reading problem of its own.
    const otherFromFile = Boolean(positionText && !position && row.fromFile && matchEnum(positionText, SAVE_POSITION) === 'OTHER');
    const customPosition = text(row.customPosition);
    // For a new user, Other needs a position name or the default is used; for an update the rule is the one of Edit user (see checkUpdate).
    const otherWithoutName = create && position === 'OTHER' && (!customPosition || customPosition.length > POSITION_NAME_MAX);
    if (otherWithoutName) position = null;

    const attendanceText = text(row.attendanceMode);
    const attendanceMode = attendanceText ? matchEnum(attendanceText, ATTENDANCE) : null;
    const resourceText = text(row.resource);
    const resource = resourceText ? matchEnum(resourceText, RESOURCE) : null;

    const day = (field: 'onboardDate' | 'departureDate' | 'nonBilledSince'): DayCell => {
        const raw = text(row[field]);
        return { raw, parsed: raw ? parseImportDate(raw) : null };
    };
    const onboard = day('onboardDate');
    const departure = day('departureDate');
    const since = day('nonBilledSince');

    const details: CentralRndDetailsInput = {};
    const detailValues: Record<string, string | null> = {};
    const detailProblems: { field: UserImportField; message: string }[] = [];
    for (const field of CENTRAL_RND_TEXT_FIELDS) {
        const value = text(row[field]);
        detailValues[field] = value;
        if (value === null) continue;
        try {
            details[field] = readCentralRndDetails({ [field]: value })[field];
        } catch (error) {
            detailProblems.push({ field, message: messageOf(error) });
        }
    }
    if (since.parsed) details.nonBilledSince = since.parsed;

    // ---- Teams: names from a file, ids from the screen. A team that is not found is a warning.
    const teams: UserImportTeam[] = [];
    const teamProblems: string[] = [];
    if (Array.isArray(row.teamIds)) {
        for (const id of new Set(row.teamIds.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim()))) {
            const team = teamsById.get(id);
            if (team) teams.push(team);
            else teamProblems.push('A team was not found.');
        }
    }
    for (const part of (text(row.teamNames) ?? '').split(',')) {
        const wanted = part.trim();
        if (!wanted) continue;
        const found = teamsByKey.get(lettersAndDigits(wanted));
        if (!found?.length) teamProblems.push(`Team "${shown(wanted)}" was not found.`);
        else if (found.length > 1) teamProblems.push(`Team "${shown(wanted)}" matches more than one team.`);
        else if (!teams.some((t) => t.id === found[0]!.id)) teams.push(found[0]!);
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
    const result = (action: CheckedRow['action'], autoFilled: AutoFilledField[], plan: RowPlan | null): CheckedRow => ({
        rowNumber: row.rowNumber,
        action,
        values,
        ...(mine ? { current: currentValues(mine) } : {}),
        errors,
        warnings,
        autoFilled,
        plan: errors.length ? null : plan,
    });

    // ---- A row that is never saved: no ID, an archived user, an ID used elsewhere, or a row the PM chose to skip (not checked at all).
    if (skipped) {
        if (!who.chosenSkip && who.skipReason) warn('userId', who.skipReason);
        return result('skip', [], null);
    }

    // The effect of a value that could not be read, said in each warning.
    const left = create ? 'It was left empty.' : 'It was not changed.';
    const positionNote = (effect: string) => {
        if (!positionText || position) return;
        if (otherFromFile) warn('position', `Position "Other" needs a position name, which a file cannot give. ${effect}`);
        else if (otherWithoutName) warn('position', `Position Other needs a position name of up to ${POSITION_NAME_MAX} characters. ${effect}`);
        else warn('position', `Position "${shown(positionText)}" was not understood (choose Frontend, Backend, Full Stack or QA). ${effect}`);
    };

    if (userId && repeats.ids.get(userId)! > 1) fail('userId', 'This Employee ID is used more than once in the file.');
    for (const problem of detailProblems) warn(problem.field, `${problem.message} ${left}`);
    for (const problem of teamProblems) warn('teams', `${problem} ${create ? 'It was skipped.' : 'It was not added.'}`);
    if (since.raw && !since.parsed) warn('nonBilledSince', `Non-Billed Date "${shown(since.raw)}" was not understood (${DATE_HELP}). ${left}`);

    return create ? checkNew() : checkUpdate(mine!);

    // ------------------------------------------------------------------------------------------------------------------ a new user
    function checkNew(): CheckedRow {
        // Employee ID, name and email block the row.
        if (!NEW_ACCOUNT_ID_FORMAT.test(userId!)) fail('userId', 'Employee ID must be BS followed by four digits.');
        if (!name) fail('name', 'Name is required.');
        else if (name.length > NAME_MAX) fail('name', `Name must be at most ${NAME_MAX} characters.`);
        if (!email) fail('email', 'Email is required.');
        else if (!emailValid) fail('email', 'Enter a valid email address.');
        else if (repeats.emails.get(email)! > 1) fail('email', 'This email is used more than once in the file.');
        else if (context.emailOwners.has(email)) fail('email', 'Email is already used by another account.');

        // Everything else that is empty or unreadable gets a default, and the field is listed so the user shows as "Incomplete".
        const autoFilled: AutoFilledField[] = [];
        positionNote(`The default position (Other, ${DEFAULT_POSITION_NAME}) was used.`);
        if (!position) autoFilled.push('position');
        if (attendanceText && !attendanceMode) warn('attendanceMode', `Attendance mode "${shown(attendanceText)}" was not understood (Physical or Online). The default (Physical) was used.`);
        if (!attendanceMode) autoFilled.push('attendanceMode');
        if (onboard.raw && !onboard.parsed) warn('onboardDate', `Onboarding date "${shown(onboard.raw)}" was not understood (${DATE_HELP}). The upload day was used.`);
        if (!onboard.parsed) autoFilled.push('onboardDate');
        if (resourceText && !resource) {
            const fallback = context.userType ?? 'TRAINEE';
            warn('resource', `User type "${shown(resourceText)}" was not understood (Trainee, Central RND, Industrial Attachment or SBU). The default (${fallback}) was used.`);
        }
        if (departure.raw && !departure.parsed) warn('departureDate', `Departure date "${shown(departure.raw)}" was not understood (${DATE_HELP}). ${left}`);

        // A user who is not Central RND needs a departure date, after the onboarding date and in the future.
        const finalResource = resource ?? context.userType ?? 'TRAINEE';
        const finalOnboard = onboard.parsed ?? context.today;
        if (!departure.parsed) {
            if (finalResource !== 'CENTRAL_RND') fail('departureDate', 'Departure date is required.');
        } else if (departure.parsed <= finalOnboard) {
            fail('departureDate', 'Departure date must be after the onboarding date.');
        } else if (departure.parsed <= context.today) {
            fail('departureDate', 'Departure date must be in the future.');
        }

        const plan: RowPlan | null =
            errors.length > 0 || !name || !email
                ? null
                : {
                      kind: 'create',
                      userId: userId!,
                      name,
                      email,
                      position: position ?? 'OTHER',
                      customPosition: position ? (position === 'OTHER' ? customPosition : null) : DEFAULT_POSITION_NAME,
                      attendanceMode: attendanceMode ?? 'PHYSICAL',
                      resource: finalResource,
                      onboardDate: toDate(finalOnboard),
                      departureDate: departure.parsed ? toDate(departure.parsed) : null,
                      teams,
                      details,
                      autoFilledFields: autoFilled,
                  };
        return result('create', autoFilled, plan);
    }

    // ------------------------------------------------------------------------------------------------------------------ an existing user
    function checkUpdate(user: ExistingUser): CheckedRow {
        // A blank cell keeps the stored value. Only a filled cell is checked and written; a filled cell that breaks a rule is a warning
        // and is not applied. The email and the departure rules are those of Edit user.
        let useName = name;
        if (name && name.length > NAME_MAX) {
            warn('name', `Name must be at most ${NAME_MAX} characters. ${left}`);
            useName = null;
        }

        let useEmail: string | null = null;
        if (email && email !== user.email.toLowerCase()) {
            if (!emailValid) warn('email', 'Enter a valid email address. The current email was kept.');
            else if (repeats.emails.get(email)! > 1) warn('email', 'This email is used more than once in the file. The current email was kept.');
            else if (context.emailOwners.has(email) && context.emailOwners.get(email) !== user.userId) warn('email', 'Email is already used by another account. The current email was kept.');
            else useEmail = email;
        }

        // Edit user cannot set the position OTHER: only the position name the user already has is allowed.
        let usePosition: Position | null = position && position !== 'OTHER' ? position : null;
        positionNote(left);
        if (position === 'OTHER') {
            const same = user.position === 'OTHER' && Boolean(user.customPosition) && (!customPosition || customPosition === user.customPosition);
            if (!same) warn('position', 'A custom position can only be set when the user is created. The position was not changed.');
            usePosition = null;
        }
        if (attendanceText && !attendanceMode) warn('attendanceMode', `Attendance mode "${shown(attendanceText)}" was not understood (Physical or Online). ${left}`);
        if (resourceText && !resource) warn('resource', `User type "${shown(resourceText)}" was not understood (Trainee, Central RND, Industrial Attachment or SBU). ${left}`);
        if (onboard.raw && !onboard.parsed) warn('onboardDate', `Onboarding date "${shown(onboard.raw)}" was not understood (${DATE_HELP}). ${left}`);
        if (departure.raw && !departure.parsed) warn('departureDate', `Departure date "${shown(departure.raw)}" was not understood (${DATE_HELP}). ${left}`);

        // The departure rules of Edit user, applied to the values the user will have after this update. A value that breaks one is dropped.
        const storedOnboard = iso(user.onboardDate)!;
        const storedDeparture = iso(user.departureDate);
        let useDeparture = departure.parsed;
        let useOnboard = onboard.parsed;
        if (useDeparture) {
            try {
                checkDepartureDate(useDeparture, useOnboard ?? storedOnboard, context.today, useDeparture !== storedDeparture);
            } catch (error) {
                warn('departureDate', `${messageOf(error)} The departure date was not changed.`);
                useDeparture = null;
            }
        }
        if (useOnboard) {
            const after = useDeparture ?? storedDeparture;
            if (after && after <= useOnboard) {
                warn('onboardDate', 'The departure date must be after the onboarding date. The onboarding date was not changed.');
                useOnboard = null;
            }
        }
        let useResource: UserResource | null = resource;
        if (useResource && user.resource === 'CENTRAL_RND' && useResource !== 'CENTRAL_RND' && !(useDeparture ?? storedDeparture)) {
            warn('resource', 'Departure date is required when the user is no longer Central RND. The user type was not changed.');
            useResource = null;
        }

        const data: UpdateData = {};
        if (useName) data.name = useName;
        if (useEmail) data.email = useEmail;
        if (usePosition) {
            data.position = usePosition;
            data.customPosition = null;
        }
        if (attendanceMode) data.attendanceMode = attendanceMode;
        if (useResource) data.resource = useResource;
        if (useOnboard) data.onboardDate = toDate(useOnboard);
        if (useDeparture) data.departureDate = toDate(useDeparture);

        // A field that now holds a value from the file is no longer a default.
        const filled: AutoFilledField[] = [];
        if (usePosition) filled.push('position');
        if (attendanceMode) filled.push('attendanceMode');
        if (useOnboard) filled.push('onboardDate');
        const remaining = AUTO_FILLED_FIELDS.filter((field) => user.autoFilledFields.includes(field) && !filled.includes(field));
        if (remaining.length !== user.autoFilledFields.length) data.autoFilledFields = remaining;

        return result('update', [], { kind: 'update', userId: user.userId, data, teams, details });
    }
}
