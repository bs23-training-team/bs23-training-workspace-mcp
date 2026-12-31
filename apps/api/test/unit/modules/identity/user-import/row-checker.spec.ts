import { checkImportRows, DEFAULT_POSITION_NAME, type ExistingUser, type ImportContext, type ImportRowInput } from '../../../../../src/modules/identity/user-import/row-checker.js';

const TODAY = '2026-12-30';
const TEAM_ALPHA = { id: 'team-alpha', name: 'Team Alpha' };
const TEAM_BETA = { id: 'team-beta', name: 'Team Beta' };

function existing(over: Partial<ExistingUser> = {}): ExistingUser {
    return {
        userId: 'BS2001',
        workspaceId: 'ws-1',
        archivedAt: null,
        name: 'Test User Two',
        email: 'test.two@example.com',
        position: 'BACKEND',
        customPosition: null,
        attendanceMode: 'ONLINE',
        resource: 'TRAINEE',
        onboardDate: new Date('2026-06-01T00:00:00Z'),
        departureDate: new Date('2027-06-30T00:00:00Z'),
        expertise: 'Node.js',
        billType: 'Billed',
        nonBilledSince: null,
        sbu: 'SBU 1',
        plannedStatus: 'Stays',
        experience: '2 years',
        notes: 'Keep this note',
        autoFilledFields: [],
        teams: [TEAM_ALPHA],
        ...over,
    };
}

function context(over: Omit<Partial<ImportContext>, 'users'> & { users?: ExistingUser[] } = {}): ImportContext {
    const { users = [], ...rest } = over;
    return {
        workspaceId: 'ws-1',
        today: TODAY,
        userType: null,
        users: new Map(users.map((u) => [u.userId, u])),
        pmIds: new Set(),
        emailOwners: new Map(users.map((u) => [u.email.toLowerCase(), u.userId])),
        teams: [TEAM_ALPHA, TEAM_BETA],
        ...rest,
    };
}

/** A new Trainee row as a file would give it, with every cell filled. */
function row(over: Partial<ImportRowInput> = {}): ImportRowInput {
    return {
        rowNumber: 2,
        fromFile: true,
        userId: 'BS1001',
        name: 'Test User One',
        email: 'test.one@example.com',
        position: 'Backend',
        attendanceMode: 'Online',
        resource: 'Trainee',
        onboardDate: '01/12/2026',
        departureDate: '2027-06-30',
        ...over,
    };
}

/** A new row with only what a monthly Central RND file must have. */
const bare = (over: Partial<ImportRowInput> = {}): ImportRowInput => ({ rowNumber: 2, fromFile: true, userId: 'BS1001', name: 'Test User One', email: 'test.one@example.com', ...over });

const check = (r: ImportRowInput, c: ImportContext = context()) => checkImportRows([r], c)[0]!;
const errors = (r: ImportRowInput, c?: ImportContext) => check(r, c).errors.map((e) => `${e.field}: ${e.message}`);
const warnings = (r: ImportRowInput, c?: ImportContext) => check(r, c).warnings.map((w) => `${w.field}: ${w.message}`);
const data = (checked: { plan: unknown }) => (checked.plan as { data: Record<string, unknown> }).data;

describe('a new user', () => {
    it('is read and checked: enums by label, dates in any of the four forms, the ID in upper case', () => {
        const checked = check(row({ userId: ' bs1001 ', position: 'full stack', attendanceMode: 'ONLINE', resource: 'central r&d', departureDate: '30-06-2027' }));
        expect(checked.errors).toEqual([]);
        expect(checked.warnings).toEqual([]);
        expect(checked.autoFilled).toEqual([]);
        expect(checked.action).toBe('create');
        expect(checked.values).toMatchObject({ userId: 'BS1001', position: 'FULLSTACK', attendanceMode: 'ONLINE', resource: 'CENTRAL_RND', onboardDate: '2026-12-01', departureDate: '2027-06-30', email: 'test.one@example.com' });
        expect(checked.current).toBeUndefined();
        expect(checked.plan).toMatchObject({ kind: 'create', userId: 'BS1001', position: 'FULLSTACK', customPosition: null, resource: 'CENTRAL_RND', autoFilledFields: [] });
    });

    it('lower-cases the email and keeps the text of the Central R&D cells as written, trimmed', () => {
        const checked = check(row({ email: ' Test.One@Example.COM ', expertise: ' Node.js ', plannedStatus: 'Next project', nonBilledSince: '1/12/2026', notes: '=1+1' }));
        expect(checked.errors).toEqual([]);
        expect(checked.values).toMatchObject({ email: 'test.one@example.com', expertise: 'Node.js', plannedStatus: 'Next project', nonBilledSince: '2026-12-01', notes: '=1+1', billType: null });
        expect(checked.plan).toMatchObject({ details: { expertise: 'Node.js', plannedStatus: 'Next project', nonBilledSince: '2026-12-01', notes: '=1+1' } });
    });

    it('only the Employee ID, the name, the email and the departure date block it: an empty row has these errors and nothing else', () => {
        expect(errors({ rowNumber: 3, fromFile: true, userId: 'BS1002' })).toEqual(['name: Name is required.', 'email: Email is required.', 'departureDate: Departure date is required.']);
    });

    it('the Employee ID must be BS and four digits; a row with no ID is skipped, not an error', () => {
        expect(errors(row({ userId: 'BS23001' }))).toEqual(['userId: Employee ID must be BS followed by four digits.']);
        expect(errors(row({ userId: 'XX1001' }))).toEqual(['userId: Employee ID must be BS followed by four digits.']);
        for (const none of ['', '  ', null, undefined]) {
            const checked = check(row({ userId: none }));
            expect(checked.action).toBe('skip');
            expect(checked.errors).toEqual([]);
            expect(checked.plan).toBeNull();
            expect(checked.warnings).toEqual([{ field: 'userId', message: 'Employee ID is missing. This row is skipped.' }]);
        }
    });

    it('with no position, attendance mode, type or onboarding date it gets the defaults and the three fields are marked', () => {
        const checked = check(bare({ departureDate: '2027-06-30' }));
        expect(checked.errors).toEqual([]);
        expect(checked.warnings).toEqual([]); // empty cells are no problem: only the mark says a default was used
        expect(checked.autoFilled).toEqual(['position', 'attendanceMode', 'onboardDate']);
        expect(checked.plan).toEqual({
            kind: 'create',
            userId: 'BS1001',
            name: 'Test User One',
            email: 'test.one@example.com',
            position: 'OTHER',
            customPosition: DEFAULT_POSITION_NAME,
            attendanceMode: 'PHYSICAL',
            resource: 'TRAINEE',
            onboardDate: new Date(`${TODAY}T00:00:00.000Z`),
            departureDate: new Date('2027-06-30T00:00:00.000Z'),
            teams: [],
            details: {},
            autoFilledFields: ['position', 'attendanceMode', 'onboardDate'],
        });
    });

    it('only the empty fields are marked: a filled position is not', () => {
        const checked = check(bare({ position: 'QA', departureDate: '2027-06-30' }));
        expect(checked.autoFilled).toEqual(['attendanceMode', 'onboardDate']);
        expect(checked.plan).toMatchObject({ position: 'QA', customPosition: null, autoFilledFields: ['attendanceMode', 'onboardDate'] });
    });

    it('with a user type, an empty User Type cell means that type; without one it means Trainee; a filled cell wins', () => {
        const central = context({ userType: 'CENTRAL_RND' });
        expect(check(bare(), central).plan).toMatchObject({ resource: 'CENTRAL_RND', departureDate: null });
        expect(check(bare({ departureDate: '2027-06-30' })).plan).toMatchObject({ resource: 'TRAINEE' });
        expect(check(bare({ resource: 'SBU', departureDate: '2027-06-30' }), central).plan).toMatchObject({ resource: 'SBU' });
        // an unknown type is a warning and the default of the file is used
        const unknown = check(bare({ resource: 'Contractor' }), central);
        expect(unknown.plan).toMatchObject({ resource: 'CENTRAL_RND' });
        expect(unknown.warnings.map((w) => w.field)).toEqual(['resource']);
    });

    it('a Central R&D user may have no departure date; every other type needs one', () => {
        expect(check(row({ resource: 'Central RND', departureDate: '' })).errors).toEqual([]);
        expect(check(row({ resource: 'Central RND', departureDate: undefined })).plan).toMatchObject({ departureDate: null });
        expect(errors(row({ resource: 'SBU', departureDate: '' }))).toEqual(['departureDate: Departure date is required.']);
        expect(errors(row({ resource: 'Industrial Attachment', departureDate: undefined }))).toEqual(['departureDate: Departure date is required.']);
        // the type can also come from the file's user type
        expect(errors(bare({ departureDate: undefined }), context({ userType: 'SBU' }))).toEqual(['departureDate: Departure date is required.']);
    });

    it('a given departure date must be after the onboarding date (the default one too) and after today', () => {
        expect(errors(row({ departureDate: '01/12/2026' }))).toEqual(['departureDate: Departure date must be after the onboarding date.']);
        expect(errors(row({ departureDate: '2026-11-01' }))).toEqual(['departureDate: Departure date must be after the onboarding date.']);
        expect(errors(row({ onboardDate: '2026-01-01', departureDate: '2026-12-30' }))).toEqual(['departureDate: Departure date must be in the future.']);
        expect(errors(row({ onboardDate: '2026-01-01', departureDate: '2026-12-31' }))).toEqual([]);
        // the onboarding date is empty, so it is today
        expect(errors(bare({ departureDate: '2026-12-30' }))).toEqual(['departureDate: Departure date must be after the onboarding date.']);
        expect(errors(bare({ departureDate: '2026-12-31' }))).toEqual([]);
        // also for a Central R&D user, who may leave it out but not give a bad one
        expect(errors(row({ resource: 'Central RND', departureDate: '2026-11-01' }))).toEqual(['departureDate: Departure date must be after the onboarding date.']);
    });

    it('an unreadable departure date is a warning, and blocks only a user who needs one', () => {
        const trainee = check(row({ departureDate: 'soon' }));
        expect(trainee.warnings.map((w) => w.field)).toEqual(['departureDate']);
        expect(trainee.errors).toEqual([{ field: 'departureDate', message: 'Departure date is required.' }]);
        const central = check(row({ resource: 'Central RND', departureDate: 'soon' }));
        expect(central.errors).toEqual([]);
        expect(central.warnings.map((w) => w.field)).toEqual(['departureDate']);
        expect(central.plan).toMatchObject({ departureDate: null });
    });

    it('an email must be present, valid, once in the file and not used by any other account', () => {
        expect(errors(row({ email: 'not-an-email' }))).toEqual(['email: Enter a valid email address.']);
        expect(errors(row({ email: `${'a'.repeat(250)}@example.com` }))).toEqual(['email: Enter a valid email address.']);
        const used = context({ emailOwners: new Map([['test.one@example.com', 'PM001']]) });
        expect(errors(row({ email: 'TEST.one@example.com' }), used)).toEqual(['email: Email is already used by another account.']);
    });

    it('a name over 120 characters blocks the row', () => {
        expect(errors(row({ name: 'n'.repeat(121) }))).toEqual(['name: Name must be at most 120 characters.']);
        expect(errors(row({ name: 'n'.repeat(120) }))).toEqual([]);
    });

    it('a text that is not a date, or a day that does not exist, is a warning and the cell is treated as empty', () => {
        const checked = check(row({ onboardDate: '31/02/2026', nonBilledSince: '12.01.2026', resource: 'Central RND', departureDate: '' }));
        expect(checked.errors).toEqual([]);
        expect(checked.warnings.map((w) => w.field)).toEqual(['nonBilledSince', 'onboardDate']);
        expect(checked.warnings.find((w) => w.field === 'onboardDate')!.message).toBe('Onboarding date "31/02/2026" was not understood (use a date like 14/12/2026). The upload day was used.');
        // the text stays in `values`, so the PM sees what the file said
        expect(checked.values).toMatchObject({ onboardDate: '31/02/2026', nonBilledSince: '12.01.2026' });
        expect(checked.autoFilled).toEqual(['onboardDate']);
        expect(checked.plan).toMatchObject({ onboardDate: new Date(`${TODAY}T00:00:00.000Z`), details: {} });
    });

    it('a position, attendance mode or type that is not known is a warning, the default is used and the field is marked', () => {
        const checked = check(row({ position: 'Data Scientist', attendanceMode: 'Hybrid', resource: 'Contractor' }));
        expect(checked.errors).toEqual([]);
        expect(checked.warnings.map((w) => `${w.field}: ${w.message}`)).toEqual([
            'position: Position "Data Scientist" was not understood (choose Frontend, Backend, Full Stack or QA). The default position (Other, Not set) was used.',
            'attendanceMode: Attendance mode "Hybrid" was not understood (Physical or Online). The default (Physical) was used.',
            'resource: User type "Contractor" was not understood (Trainee, Central RND, Industrial Attachment or SBU). The default (TRAINEE) was used.',
        ]);
        expect(checked.values).toMatchObject({ position: 'Data Scientist', attendanceMode: 'Hybrid', resource: 'Contractor' });
        expect(checked.autoFilled).toEqual(['position', 'attendanceMode']);
        expect(checked.plan).toMatchObject({ position: 'OTHER', customPosition: DEFAULT_POSITION_NAME, attendanceMode: 'PHYSICAL', resource: 'TRAINEE' });
    });

    it('a file cannot name the position Other (a warning); a saved row can, with a position name, and then it is not a default', () => {
        expect(warnings(row({ position: 'Other' }))).toEqual(['position: Position "Other" needs a position name, which a file cannot give. The default position (Other, Not set) was used.']);
        const saved = (over: Partial<ImportRowInput>) => row({ fromFile: false, position: 'OTHER', attendanceMode: 'ONLINE', resource: 'TRAINEE', onboardDate: '2026-12-01', ...over });
        const named = check(saved({ customPosition: 'Data Scientist' }));
        expect(named.plan).toMatchObject({ position: 'OTHER', customPosition: 'Data Scientist', autoFilledFields: [] });
        expect(named.warnings).toEqual([]);
        for (const customPosition of [undefined, 'x'.repeat(101)]) {
            const unnamed = check(saved({ customPosition }));
            expect(unnamed.errors).toEqual([]);
            expect(unnamed.warnings.map((w) => w.field)).toEqual(['position']);
            expect(unnamed.plan).toMatchObject({ position: 'OTHER', customPosition: DEFAULT_POSITION_NAME, autoFilledFields: ['position'] });
        }
    });

    it('the Central R&D details that break a limit are warnings, and the value is left out', () => {
        const checked = check(row({ expertise: 'e'.repeat(201), billType: 'b'.repeat(101), sbu: 's'.repeat(101), plannedStatus: 'p'.repeat(101), experience: 'x'.repeat(101), notes: 'n'.repeat(2001) }));
        expect(checked.errors).toEqual([]);
        expect(checked.warnings.map((w) => `${w.field}: ${w.message}`)).toEqual([
            'expertise: Expertise must be at most 200 characters. It was left empty.',
            'billType: Bill Type must be at most 100 characters. It was left empty.',
            'sbu: SBU must be at most 100 characters. It was left empty.',
            'plannedStatus: Planned Status must be at most 100 characters. It was left empty.',
            'experience: Yrs of Experience must be at most 100 characters. It was left empty.',
            'notes: Note must be at most 2000 characters. It was left empty.',
        ]);
        expect(checked.plan).toMatchObject({ details: {} });
        expect(errors(row({ expertise: 'e'.repeat(200), notes: 'n'.repeat(2000) }))).toEqual([]);
    });

    it('a row the PM chose to skip is not checked, not saved, and does not make another row a repeat', () => {
        const bad = row({ rowNumber: 2, userId: 'BS1001', name: '', email: 'broken', decision: 'skip' });
        const copy = row({ rowNumber: 3, userId: 'BS1001' });
        const [skipped, added] = checkImportRows([bad, copy], context());
        expect(skipped).toMatchObject({ action: 'skip', errors: [], warnings: [], plan: null });
        expect(added).toMatchObject({ action: 'create', errors: [] });
        expect(added!.plan).not.toBeNull();
    });
});

describe('teams', () => {
    it('names are matched by letters and digits to the active teams of the workspace', () => {
        const checked = check(row({ teamNames: 'team alpha, TEAM-BETA' }));
        expect(checked.errors).toEqual([]);
        expect(checked.values.teams).toEqual([TEAM_ALPHA, TEAM_BETA]);
        expect(checked.plan).toMatchObject({ teams: [TEAM_ALPHA, TEAM_BETA] });
    });

    it('a name that is not a team is a warning naming it, and the known teams stay', () => {
        const checked = check(row({ teamNames: 'Team Alpha, Team Zulu , ,Team Yankee' }));
        expect(checked.errors).toEqual([]);
        expect(checked.warnings.map((w) => w.message)).toEqual(['Team "Team Zulu" was not found. It was skipped.', 'Team "Team Yankee" was not found. It was skipped.']);
        expect(checked.values.teams).toEqual([TEAM_ALPHA]);
        expect(checked.plan).toMatchObject({ teams: [TEAM_ALPHA] });
    });

    it('a name that matches two teams is a warning', () => {
        const c = context({ teams: [TEAM_ALPHA, { id: 'team-alpha-2', name: 'Team-Alpha' }] });
        expect(warnings(row({ teamNames: 'Team Alpha' }), c)).toEqual(['teams: Team "Team Alpha" matches more than one team. It was skipped.']);
        expect(errors(row({ teamNames: 'Team Alpha' }), c)).toEqual([]);
    });

    it('teams are optional, and a team listed twice is joined once', () => {
        expect(check(row()).values.teams).toEqual([]);
        expect(check(row({ teamNames: 'Team Alpha, team alpha' })).values.teams).toEqual([TEAM_ALPHA]);
    });

    it('a saved row names its teams by id; an id that is not an active team of the workspace is a warning', () => {
        const saved = check(row({ fromFile: false, teamIds: ['team-alpha', 'team-alpha', ' team-beta '] }));
        expect(saved.errors).toEqual([]);
        expect(saved.values.teams).toEqual([TEAM_ALPHA, TEAM_BETA]);
        expect(warnings(row({ fromFile: false, teamIds: ['team-of-another-workspace'] }))).toEqual(['teams: A team was not found. It was skipped.']);
    });
});

describe('the Employee ID', () => {
    it('an ID that belongs to an active user of the workspace is an update, with the stored values next to the file', () => {
        const stored = existing({ autoFilledFields: ['position'] });
        const checked = check({ rowNumber: 5, fromFile: true, userId: 'bs2001' }, context({ users: [stored] }));
        expect(checked.action).toBe('update');
        expect(checked.errors).toEqual([]);
        expect(checked.autoFilled).toEqual([]);
        expect(checked.current).toMatchObject({ userId: 'BS2001', name: 'Test User Two', email: 'test.two@example.com', position: 'BACKEND', resource: 'TRAINEE', onboardDate: '2026-06-01', departureDate: '2027-06-30', expertise: 'Node.js', plannedStatus: 'Stays', teams: [TEAM_ALPHA], autoFilledFields: ['position'] });
        expect(checked.values).toMatchObject({ userId: 'BS2001', name: null, email: null });
    });

    it('an archived user is skipped with the reason as a warning: activate them first', () => {
        const archived = existing({ archivedAt: new Date('2026-10-01') });
        const checked = check({ rowNumber: 5, fromFile: true, userId: 'BS2001', name: 'New Name' }, context({ users: [archived] }));
        expect(checked.errors).toEqual([]);
        expect(checked.warnings).toEqual([{ field: 'userId', message: 'This user is archived. Activate them first. This row is skipped.' }]);
        expect(checked.action).toBe('skip');
        expect(checked.plan).toBeNull();
    });

    it('the ID of a PM and the ID of a user of another workspace give the same answer: skipped, with nothing about the other account', () => {
        const other = existing({ userId: 'BS3001', workspaceId: 'ws-other' });
        const c = context({ users: [other], pmIds: new Set(['BS0099']) });
        const forPm = check(row({ userId: 'BS0099' }), c);
        const forOther = check(row({ userId: 'BS3001' }), c);
        expect(forPm.warnings).toEqual([{ field: 'userId', message: 'This ID is already used. This row is skipped.' }]);
        expect(forOther.warnings).toEqual(forPm.warnings);
        expect(forPm).toMatchObject({ action: 'skip', errors: [], plan: null });
        expect(forOther).toMatchObject({ action: 'skip', errors: [], plan: null });
        expect(forOther.current).toBeUndefined();
        // nothing of the other workspace's user is in the answer
        expect(JSON.stringify(forOther)).not.toContain('Test User Two');
    });

    it('the same ID twice in the file is an error on every copy, in any case', () => {
        const rows = [row({ rowNumber: 2, userId: 'BS1001' }), row({ rowNumber: 3, userId: 'bs1001', email: 'test.three@example.com' }), row({ rowNumber: 4, userId: 'BS1002', email: 'test.four@example.com' })];
        const checked = checkImportRows(rows, context());
        expect(checked.map((r) => r.errors.map((e) => e.message))).toEqual([['This Employee ID is used more than once in the file.'], ['This Employee ID is used more than once in the file.'], []]);
    });

    it('the same ID twice for an existing user is an error on both rows too', () => {
        const rows: ImportRowInput[] = [
            { rowNumber: 2, fromFile: true, userId: 'BS2001', name: 'Renamed User' },
            { rowNumber: 3, fromFile: true, userId: 'BS2001', notes: 'A note' },
        ];
        const checked = checkImportRows(rows, context({ users: [existing()] }));
        expect(checked.map((r) => r.errors.length)).toEqual([1, 1]);
        expect(checked.every((r) => r.plan === null)).toBe(true);
    });

    it('the same email twice in the file is an error on every new row that has it', () => {
        const rows = [row({ rowNumber: 2, userId: 'BS1001' }), row({ rowNumber: 3, userId: 'BS1002', email: 'TEST.ONE@example.com' }), row({ rowNumber: 4, userId: 'BS1003', email: 'test.three@example.com' })];
        const checked = checkImportRows(rows, context());
        expect(checked.map((r) => r.errors.map((e) => `${e.field}: ${e.message}`))).toEqual([['email: This email is used more than once in the file.'], ['email: This email is used more than once in the file.'], []]);
    });

    it('every row gets its own answer, in the order of the file, with its row number', () => {
        const checked = checkImportRows([row({ rowNumber: 7 }), row({ rowNumber: 9, userId: 'BS1002', email: 'test.two@example.org' })], context());
        expect(checked.map((r) => r.rowNumber)).toEqual([7, 9]);
    });
});

describe('an update', () => {
    const run = (over: Partial<ImportRowInput>, stored: Partial<ExistingUser> = {}, c?: Omit<Partial<ImportContext>, 'users'>) =>
        check({ rowNumber: 5, fromFile: true, userId: 'BS2001', ...over }, context({ users: [existing(stored)], ...c }));

    it('an empty cell keeps the stored value: nothing is written and nothing is cleared', () => {
        const checked = run({ name: '', email: '  ', expertise: '', notes: undefined, teamNames: '' });
        expect(checked.errors).toEqual([]);
        expect(checked.warnings).toEqual([]);
        expect(checked.plan).toEqual({ kind: 'update', userId: 'BS2001', data: {}, teams: [], details: {} });
    });

    it('a filled cell is written, and only that cell', () => {
        const checked = run({ name: 'Renamed User', position: 'QA', attendanceMode: 'Physical', plannedStatus: 'Moves in March', onboardDate: '02/06/2026' });
        expect(checked.errors).toEqual([]);
        expect(checked.plan).toMatchObject({
            kind: 'update',
            data: { name: 'Renamed User', position: 'QA', customPosition: null, attendanceMode: 'PHYSICAL', onboardDate: new Date('2026-06-02T00:00:00Z') },
            details: { plannedStatus: 'Moves in March' },
        });
        expect(data(checked)).not.toHaveProperty('email');
        expect(data(checked)).not.toHaveProperty('departureDate');
        expect(data(checked)).not.toHaveProperty('autoFilledFields');
    });

    it('the ID is never changed: it is the key of the row', () => {
        const checked = run({ name: 'Renamed User' });
        expect(checked.plan).toMatchObject({ userId: 'BS2001' });
        expect(data(checked)).not.toHaveProperty('userId');
    });

    it('an email that is the same (in any case) is not a change', () => {
        expect(data(run({ email: 'TEST.TWO@example.com' }))).toEqual({});
        const free = run({ email: 'Test.Free@Example.com' });
        expect(free.errors).toEqual([]);
        expect(free.warnings).toEqual([]);
        expect(free.plan).toMatchObject({ data: { email: 'test.free@example.com' } });
    });

    it('an email that is invalid, used by another account or repeated in the file is a warning, and the current email is kept', () => {
        const broken = run({ email: 'broken', name: 'Renamed User' });
        expect(broken.errors).toEqual([]);
        expect(broken.warnings).toEqual([{ field: 'email', message: 'Enter a valid email address. The current email was kept.' }]);
        expect(data(broken)).toEqual({ name: 'Renamed User' });

        const taken = context({ users: [existing(), existing({ userId: 'BS2002', email: 'test.three@example.com' })] });
        const used = check({ rowNumber: 5, fromFile: true, userId: 'BS2001', email: 'test.three@example.com' }, taken);
        expect(used.errors).toEqual([]);
        expect(used.warnings).toEqual([{ field: 'email', message: 'Email is already used by another account. The current email was kept.' }]);
        expect(data(used)).toEqual({});

        const twice = checkImportRows(
            [
                { rowNumber: 2, fromFile: true, userId: 'BS2001', email: 'test.free@example.com' },
                { rowNumber: 3, fromFile: true, userId: 'BS2002', email: 'test.free@example.com' },
            ],
            context({ users: [existing(), existing({ userId: 'BS2002', email: 'test.three@example.com' })] }),
        );
        expect(twice.map((r) => r.warnings.map((w) => w.message))).toEqual([['This email is used more than once in the file. The current email was kept.'], ['This email is used more than once in the file. The current email was kept.']]);
        expect(twice.map((r) => r.errors)).toEqual([[], []]);
    });

    it('a value that would break a departure rule of Edit user is a warning and is not applied, and says which', () => {
        // moving the onboarding date past the stored departure date
        const late = run({ onboardDate: '01/09/2027', name: 'Renamed User' });
        expect(late.errors).toEqual([]);
        expect(late.warnings).toEqual([{ field: 'onboardDate', message: 'The departure date must be after the onboarding date. The onboarding date was not changed.' }]);
        expect(data(late)).toEqual({ name: 'Renamed User' });
        // a changed departure date must be after today
        const passed = run({ departureDate: '2026-12-30' });
        expect(passed.warnings).toEqual([{ field: 'departureDate', message: 'The departure date has already passed. Choose a date after today. The departure date was not changed.' }]);
        expect(data(passed)).toEqual({});
        // a departure date that is not after the onboarding date
        const early = run({ departureDate: '2026-06-01' });
        expect(early.warnings).toEqual([{ field: 'departureDate', message: 'The departure date must be after the onboarding date. The departure date was not changed.' }]);
        // fine values are applied; an unchanged date may already be in the past
        expect(data(run({ departureDate: '2027-09-01' }))).toEqual({ departureDate: new Date('2027-09-01T00:00:00Z') });
        expect(run({ departureDate: '2026-12-01' }, { departureDate: new Date('2026-12-01T00:00:00Z') }).warnings).toEqual([]);
        expect(run({ name: 'Renamed User' }, { departureDate: new Date('2026-12-01T00:00:00Z') }).warnings).toEqual([]);
    });

    it('a user who stops being Central R&D needs a departure date: without one the new type is a warning and is not applied', () => {
        const central = { resource: 'CENTRAL_RND' as const, departureDate: null };
        const blocked = run({ resource: 'Trainee', name: 'Renamed User' }, central);
        expect(blocked.errors).toEqual([]);
        expect(blocked.warnings).toEqual([{ field: 'resource', message: 'Departure date is required when the user is no longer Central RND. The user type was not changed.' }]);
        expect(data(blocked)).toEqual({ name: 'Renamed User' });
        expect(data(run({ resource: 'Trainee', departureDate: '2027-09-01' }, central))).toEqual({ resource: 'TRAINEE', departureDate: new Date('2027-09-01T00:00:00Z') });
        expect(run({ resource: 'Central RND', name: 'Renamed User' }, central).warnings).toEqual([]);
        expect(run({ name: 'Renamed User' }, central).warnings).toEqual([]);
    });

    it("the position OTHER can only be kept as the user's own custom position; otherwise it is a warning", () => {
        const other = { position: 'OTHER' as const, customPosition: 'Data Scientist' };
        const saved = (over: Partial<ImportRowInput>, stored: Partial<ExistingUser> = {}) => run({ fromFile: false, position: 'OTHER', ...over }, stored);
        expect(saved({}).warnings).toEqual([{ field: 'position', message: 'A custom position can only be set when the user is created. The position was not changed.' }]);
        expect(saved({}).errors).toEqual([]);
        expect(saved({ customPosition: 'Data Scientist' }, other).warnings).toEqual([]);
        expect(data(saved({ customPosition: 'Data Scientist' }, other))).not.toHaveProperty('position');
        expect(saved({ customPosition: 'Someone Else' }, other).warnings).toHaveLength(1);
        // a user with a custom position can be moved to a listed one, which clears the custom name
        expect(run({ position: 'Backend' }, other).plan).toMatchObject({ data: { position: 'BACKEND', customPosition: null } });
    });

    it('a value that cannot be read is a warning and is not applied', () => {
        const checked = run({ position: 'Designer', attendanceMode: 'Hybrid', resource: 'Contractor', onboardDate: '31/02/2026', departureDate: 'soon', nonBilledSince: '31/04/2026' });
        expect(checked.errors).toEqual([]);
        expect(checked.warnings.map((w) => w.field).sort()).toEqual(['attendanceMode', 'departureDate', 'nonBilledSince', 'onboardDate', 'position', 'resource']);
        expect(checked.warnings.every((w) => /not changed|left empty/.test(w.message))).toBe(true);
        expect(checked.plan).toEqual({ kind: 'update', userId: 'BS2001', data: {}, teams: [], details: {} });
    });

    it('a name over 120 characters is a warning and the name is kept', () => {
        const checked = run({ name: 'n'.repeat(121) });
        expect(checked.warnings).toEqual([{ field: 'name', message: 'Name must be at most 120 characters. It was not changed.' }]);
        expect(data(checked)).toEqual({});
    });

    it('joins every listed team and never removes one; a team that is not found is a warning', () => {
        const checked = run({ teamNames: 'Team Beta' }, { teams: [TEAM_ALPHA] });
        expect(checked.errors).toEqual([]);
        expect(checked.plan).toMatchObject({ teams: [TEAM_BETA] });
        expect(checked.current?.teams).toEqual([TEAM_ALPHA]);
        expect(warnings({ rowNumber: 5, fromFile: true, userId: 'BS2001', teamNames: 'Nope' }, context({ users: [existing()] }))).toEqual(['teams: Team "Nope" was not found. It was not added.']);
    });

    it('the filled Central R&D cells are written; one that breaks a rule is a warning', () => {
        expect(run({ notes: 'n'.repeat(2001) }).warnings).toEqual([{ field: 'notes', message: 'Note must be at most 2000 characters. It was not changed.' }]);
        expect(run({ nonBilledSince: '31/04/2026' }).warnings.map((w) => w.field)).toEqual(['nonBilledSince']);
        expect(run({ nonBilledSince: '1/12/2026' }).plan).toMatchObject({ details: { nonBilledSince: '2026-12-01' } });
    });
});

describe('the incomplete mark of an update', () => {
    const incomplete = { autoFilledFields: ['position', 'attendanceMode', 'onboardDate'], position: 'OTHER' as const, customPosition: DEFAULT_POSITION_NAME };
    const run = (over: Partial<ImportRowInput>, stored: Partial<ExistingUser> = incomplete) => check({ rowNumber: 5, fromFile: true, userId: 'BS2001', ...over }, context({ users: [existing(stored)] }));

    it('a field that is filled with a value is taken off the list, and only that field', () => {
        expect(data(run({ position: 'QA' }))).toMatchObject({ position: 'QA', customPosition: null, autoFilledFields: ['attendanceMode', 'onboardDate'] });
        expect(data(run({ attendanceMode: 'Online' }))).toMatchObject({ attendanceMode: 'ONLINE', autoFilledFields: ['position', 'onboardDate'] });
        expect(data(run({ onboardDate: '2026-11-15' }))).toMatchObject({ autoFilledFields: ['position', 'attendanceMode'] });
        expect(data(run({ position: 'QA', attendanceMode: 'Online', onboardDate: '2026-11-15' }))).toMatchObject({ autoFilledFields: [] });
    });

    it('a value equal to the stored default still counts as filled', () => {
        expect(data(run({ attendanceMode: 'Physical' }, { ...incomplete, attendanceMode: 'PHYSICAL' }))).toMatchObject({ autoFilledFields: ['position', 'onboardDate'] });
    });

    it('a row that fills nothing, or whose value was not applied, leaves the list alone', () => {
        expect(data(run({ name: 'Renamed User' }))).toEqual({ name: 'Renamed User' });
        expect(data(run({ position: 'Designer' }))).toEqual({});
        expect(data(run({ onboardDate: '31/02/2026' }))).toEqual({});
        // a date the departure rule refuses is not applied, so the field stays marked
        expect(data(run({ onboardDate: '01/09/2027' }))).toEqual({});
    });

    it('a user who is not incomplete never gets the key', () => {
        expect(data(run({ position: 'QA' }, {}))).not.toHaveProperty('autoFilledFields');
    });
});
