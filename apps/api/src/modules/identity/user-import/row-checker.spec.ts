import { checkImportRows, type ExistingUser, type ImportContext, type ImportRowInput } from './row-checker.js';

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
        teams: [TEAM_ALPHA],
        ...over,
    };
}

function context(over: Omit<Partial<ImportContext>, 'users'> & { users?: ExistingUser[] } = {}): ImportContext {
    const { users = [], ...rest } = over;
    return {
        workspaceId: 'ws-1',
        today: TODAY,
        users: new Map(users.map((u) => [u.userId, u])),
        pmIds: new Set(),
        emailOwners: new Map(users.map((u) => [u.email.toLowerCase(), u.userId])),
        teams: [TEAM_ALPHA, TEAM_BETA],
        ...rest,
    };
}

/** A new Trainee row as a file would give it. */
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

const check = (r: ImportRowInput, c: ImportContext = context()) => checkImportRows([r], c)[0]!;
const messages = (r: ImportRowInput, c?: ImportContext) => check(r, c).errors.map((e) => `${e.field}: ${e.message}`);

describe('a new user', () => {
    it('is read and checked: enums by label, dates in any of the four forms, the ID in upper case', () => {
        const checked = check(row({ userId: ' bs1001 ', position: 'full stack', attendanceMode: 'ONLINE', resource: 'central r&d', departureDate: '30-06-2027' }));
        expect(checked.errors).toEqual([]);
        expect(checked.action).toBe('create');
        expect(checked.values).toMatchObject({ userId: 'BS1001', position: 'FULLSTACK', attendanceMode: 'ONLINE', resource: 'CENTRAL_RND', onboardDate: '2026-12-01', departureDate: '2027-06-30', email: 'test.one@example.com' });
        expect(checked.current).toBeUndefined();
        expect(checked.plan).toMatchObject({ kind: 'create', userId: 'BS1001', position: 'FULLSTACK', resource: 'CENTRAL_RND' });
    });

    it('lower-cases the email and keeps the text of the Central R&D cells as written, trimmed', () => {
        const checked = check(row({ email: ' Test.One@Example.COM ', expertise: ' Node.js ', plannedStatus: 'Next project', nonBilledSince: '1/12/2026', notes: '=1+1' }));
        expect(checked.errors).toEqual([]);
        expect(checked.values).toMatchObject({ email: 'test.one@example.com', expertise: 'Node.js', plannedStatus: 'Next project', nonBilledSince: '2026-12-01', notes: '=1+1', billType: null });
        expect(checked.plan).toMatchObject({ details: { expertise: 'Node.js', plannedStatus: 'Next project', nonBilledSince: '2026-12-01', notes: '=1+1' } });
    });

    it('needs a name, an email, a position, an attendance mode, a type, an onboarding date and a departure date', () => {
        expect(messages({ rowNumber: 3, fromFile: true, userId: 'BS1002' })).toEqual([
            'name: Name is required.',
            'email: Email is required.',
            'position: Position is required.',
            'attendanceMode: Attendance mode is required.',
            'resource: User type is required.',
            'onboardDate: Onboarding date is required.',
            'departureDate: Departure date is required.',
        ]);
    });

    it('needs an Employee ID, and the ID must be BS and four digits', () => {
        expect(messages(row({ userId: '' }))).toEqual(['userId: Employee ID is required.']);
        expect(messages(row({ userId: null }))).toEqual(['userId: Employee ID is required.']);
        expect(messages(row({ userId: 'BS23001' }))).toEqual(['userId: Employee ID must be BS followed by four digits.']);
        expect(messages(row({ userId: 'XX1001' }))).toEqual(['userId: Employee ID must be BS followed by four digits.']);
    });

    it('a Central R&D user may have no departure date; every other type needs one', () => {
        expect(check(row({ resource: 'Central RND', departureDate: '' })).errors).toEqual([]);
        expect(check(row({ resource: 'Central RND', departureDate: undefined })).plan).toMatchObject({ departureDate: null });
        expect(messages(row({ resource: 'SBU', departureDate: '' }))).toEqual(['departureDate: Departure date is required.']);
        expect(messages(row({ resource: 'Industrial Attachment', departureDate: undefined }))).toEqual(['departureDate: Departure date is required.']);
    });

    it('a given departure date must be after the onboarding date and after today', () => {
        expect(messages(row({ departureDate: '01/12/2026' }))).toEqual(['departureDate: Departure date must be after the onboarding date.']);
        expect(messages(row({ departureDate: '2026-11-01' }))).toEqual(['departureDate: Departure date must be after the onboarding date.']);
        expect(messages(row({ onboardDate: '2026-01-01', departureDate: '2026-12-30' }))).toEqual(['departureDate: Departure date must be in the future.']);
        expect(messages(row({ onboardDate: '2026-01-01', departureDate: '2026-12-31' }))).toEqual([]);
        // also for a Central R&D user, who may leave it out but not give a bad one
        expect(messages(row({ resource: 'Central RND', departureDate: '2026-11-01' }))).toEqual(['departureDate: Departure date must be after the onboarding date.']);
    });

    it('an email must be valid and not used by any other account', () => {
        expect(messages(row({ email: 'not-an-email' }))).toEqual(['email: Enter a valid email address.']);
        expect(messages(row({ email: `${'a'.repeat(250)}@example.com` }))).toEqual(['email: Enter a valid email address.']);
        const used = context({ emailOwners: new Map([['test.one@example.com', 'PM001']]) });
        expect(messages(row({ email: 'TEST.one@example.com' }), used)).toEqual(['email: Email is already used by another account.']);
    });

    it('a text that is not a date, or a day that does not exist, is an error on that cell and the text stays', () => {
        const checked = check(row({ onboardDate: '31/02/2026', departureDate: 'soon', nonBilledSince: '12.01.2026' }));
        expect(checked.errors.map((e) => e.field)).toEqual(['onboardDate', 'departureDate', 'nonBilledSince']);
        expect(checked.errors.every((e) => e.message === 'Use a date like 14/12/2026.')).toBe(true);
        expect(checked.values).toMatchObject({ onboardDate: '31/02/2026', departureDate: 'soon', nonBilledSince: '12.01.2026' });
        expect(checked.plan).toBeNull();
    });

    it('a position, attendance mode or type that is not known is an error, and the text stays so the PM sees it', () => {
        const checked = check(row({ position: 'Data Scientist', attendanceMode: 'Hybrid', resource: 'Contractor' }));
        expect(checked.errors.map((e) => `${e.field}: ${e.message}`)).toEqual([
            'position: Choose Frontend, Backend, Full Stack or QA.',
            'attendanceMode: Attendance mode must be Physical or Online.',
            'resource: User type must be Trainee, Central RND, Industrial Attachment or SBU.',
        ]);
        expect(checked.values).toMatchObject({ position: 'Data Scientist', attendanceMode: 'Hybrid', resource: 'Contractor' });
    });

    it('a file cannot name the position OTHER; a saved row can, with a position name', () => {
        expect(messages(row({ position: 'Other' }))).toEqual(['position: Choose Frontend, Backend, Full Stack or QA.']);
        const saved = (over: Partial<ImportRowInput>) => row({ fromFile: false, position: 'OTHER', attendanceMode: 'ONLINE', resource: 'TRAINEE', onboardDate: '2026-12-01', ...over });
        expect(check(saved({ customPosition: 'Data Scientist' })).plan).toMatchObject({ position: 'OTHER', customPosition: 'Data Scientist' });
        expect(messages(saved({}))).toEqual(['customPosition: Enter a position name of up to 100 characters.']);
        expect(messages(saved({ customPosition: 'x'.repeat(101) }))).toEqual(['customPosition: Enter a position name of up to 100 characters.']);
    });

    it('a name over 120 characters is refused', () => {
        expect(messages(row({ name: 'n'.repeat(121) }))).toEqual(['name: Name must be at most 120 characters.']);
        expect(messages(row({ name: 'n'.repeat(120) }))).toEqual([]);
    });

    it('checks the Central R&D details with the same limits and messages as Add user', () => {
        expect(messages(row({ expertise: 'e'.repeat(201), billType: 'b'.repeat(101), sbu: 's'.repeat(101), plannedStatus: 'p'.repeat(101), experience: 'x'.repeat(101), notes: 'n'.repeat(2001) }))).toEqual([
            'expertise: Expertise must be at most 200 characters.',
            'billType: Bill Type must be at most 100 characters.',
            'sbu: SBU must be at most 100 characters.',
            'plannedStatus: Planned Status must be at most 100 characters.',
            'experience: Yrs of Experience must be at most 100 characters.',
            'notes: Note must be at most 2000 characters.',
        ]);
        expect(messages(row({ expertise: 'e'.repeat(200), notes: 'n'.repeat(2000) }))).toEqual([]);
    });
});

describe('teams', () => {
    it('names are matched by letters and digits to the active teams of the workspace', () => {
        const checked = check(row({ teamNames: 'team alpha, TEAM-BETA' }));
        expect(checked.errors).toEqual([]);
        expect(checked.values.teams).toEqual([TEAM_ALPHA, TEAM_BETA]);
        expect(checked.plan).toMatchObject({ teams: [TEAM_ALPHA, TEAM_BETA] });
    });

    it('a name that is not a team is an error naming it, and the known teams stay', () => {
        const checked = check(row({ teamNames: 'Team Alpha, Team Zulu , ,Team Yankee' }));
        expect(checked.errors.map((e) => e.message)).toEqual(['Team "Team Zulu" was not found.', 'Team "Team Yankee" was not found.']);
        expect(checked.values.teams).toEqual([TEAM_ALPHA]);
    });

    it('a name that matches two teams is an error', () => {
        const c = context({ teams: [TEAM_ALPHA, { id: 'team-alpha-2', name: 'Team-Alpha' }] });
        expect(messages(row({ teamNames: 'Team Alpha' }), c)).toEqual(['teams: Team "Team Alpha" matches more than one team.']);
    });

    it('teams are optional, and a team listed twice is joined once', () => {
        expect(check(row()).values.teams).toEqual([]);
        expect(check(row({ teamNames: 'Team Alpha, team alpha' })).values.teams).toEqual([TEAM_ALPHA]);
    });

    it('a saved row names its teams by id; an id that is not an active team of the workspace is an error', () => {
        const saved = check(row({ fromFile: false, teamIds: ['team-alpha', 'team-alpha', ' team-beta '] }));
        expect(saved.errors).toEqual([]);
        expect(saved.values.teams).toEqual([TEAM_ALPHA, TEAM_BETA]);
        expect(messages(row({ fromFile: false, teamIds: ['team-of-another-workspace'] }))).toEqual(['teams: A team was not found.']);
    });
});

describe('the Employee ID', () => {
    it('an ID that belongs to an active user of the workspace is an update, with the stored values next to the file', () => {
        const stored = existing();
        const checked = check({ rowNumber: 5, fromFile: true, userId: 'bs2001' }, context({ users: [stored] }));
        expect(checked.action).toBe('update');
        expect(checked.errors).toEqual([]);
        expect(checked.current).toMatchObject({ userId: 'BS2001', name: 'Test User Two', email: 'test.two@example.com', position: 'BACKEND', resource: 'TRAINEE', onboardDate: '2026-06-01', departureDate: '2027-06-30', expertise: 'Node.js', plannedStatus: 'Stays', teams: [TEAM_ALPHA] });
        expect(checked.values).toMatchObject({ userId: 'BS2001', name: null, email: null });
    });

    it('an archived user is an error: activate them first', () => {
        const archived = existing({ archivedAt: new Date('2026-10-01') });
        const checked = check({ rowNumber: 5, fromFile: true, userId: 'BS2001', name: 'New Name' }, context({ users: [archived] }));
        expect(checked.errors).toEqual([{ field: 'userId', message: 'This user is archived. Activate them first.' }]);
        expect(checked.action).toBe('update');
        expect(checked.plan).toBeNull();
    });

    it('the ID of a PM and the ID of a user of another workspace give the same answer', () => {
        const other = existing({ userId: 'BS3001', workspaceId: 'ws-other' });
        const c = context({ users: [other], pmIds: new Set(['BS0099']) });
        const forPm = check(row({ userId: 'BS0099' }), c);
        const forOther = check(row({ userId: 'BS3001' }), c);
        expect(forPm.errors).toEqual([{ field: 'userId', message: 'This ID is already used.' }]);
        expect(forOther.errors).toEqual(forPm.errors);
        expect(forOther.action).toBe('create');
        expect(forOther.current).toBeUndefined();
        // nothing of the other workspace's user is in the answer
        expect(JSON.stringify(forOther)).not.toContain('Test User Two');
    });

    it('the same ID twice in the file is an error on every copy, in any case', () => {
        const rows = [row({ rowNumber: 2, userId: 'BS1001' }), row({ rowNumber: 3, userId: 'bs1001', email: 'test.three@example.com' }), row({ rowNumber: 4, userId: 'BS1002', email: 'test.four@example.com' })];
        const checked = checkImportRows(rows, context());
        expect(checked.map((r) => r.errors.map((e) => e.message))).toEqual([['This Employee ID is used more than once in the file.'], ['This Employee ID is used more than once in the file.'], []]);
    });

    it('the same email twice in the file is an error on every copy', () => {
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
        expect((checked.plan as { data: Record<string, unknown> }).data).not.toHaveProperty('email');
        expect((checked.plan as { data: Record<string, unknown> }).data).not.toHaveProperty('departureDate');
    });

    it('the ID is never changed: it is the key of the row', () => {
        const checked = run({ name: 'Renamed User' });
        expect(checked.plan).toMatchObject({ userId: 'BS2001' });
        expect((checked.plan as { data: Record<string, unknown> }).data).not.toHaveProperty('userId');
    });

    it('an email that is the same (in any case) is not a change; a different one must be valid and free', () => {
        expect((run({ email: 'TEST.TWO@example.com' }).plan as { data: Record<string, unknown> }).data).toEqual({});
        expect(messages({ rowNumber: 5, fromFile: true, userId: 'BS2001', email: 'broken' }, context({ users: [existing()] }))).toEqual(['email: Enter a valid email address.']);
        const taken = context({ users: [existing(), existing({ userId: 'BS2002', email: 'test.three@example.com' })] });
        expect(messages({ rowNumber: 5, fromFile: true, userId: 'BS2001', email: 'test.three@example.com' }, taken)).toEqual(['email: Email is already used by another account.']);
        const free = run({ email: 'Test.Free@Example.com' });
        expect(free.errors).toEqual([]);
        expect(free.plan).toMatchObject({ data: { email: 'test.free@example.com' } });
    });

    it('the departure rules of Edit user apply to the values after the update', () => {
        // moving the onboarding date past the stored departure date
        expect(run({ onboardDate: '01/09/2027' }).errors).toEqual([{ field: 'onboardDate', message: 'The departure date must be after the onboarding date.' }]);
        // a changed departure date must be after today; an unchanged one may already be in the past
        expect(run({ departureDate: '2026-12-30' }).errors).toEqual([{ field: 'departureDate', message: 'The departure date has already passed. Choose a date after today.' }]);
        expect(run({ departureDate: '2027-09-01' }).errors).toEqual([]);
        expect(run({ departureDate: '2026-12-01' }, { departureDate: new Date('2026-12-01T00:00:00Z') }).errors).toEqual([]);
        expect(run({ name: 'Renamed User' }, { departureDate: new Date('2026-12-01T00:00:00Z') }).errors).toEqual([]);
        // a departure date that is not after the onboarding date
        expect(run({ departureDate: '2026-06-01' }).errors).toEqual([{ field: 'departureDate', message: 'The departure date must be after the onboarding date.' }]);
    });

    it('a user who stops being Central R&D needs a departure date; a Central R&D user may keep none', () => {
        const central = { resource: 'CENTRAL_RND' as const, departureDate: null };
        expect(run({ resource: 'Trainee' }, central).errors).toEqual([{ field: 'departureDate', message: 'Departure date is required when the user is no longer Central RND.' }]);
        expect(run({ resource: 'Trainee', departureDate: '2027-09-01' }, central).errors).toEqual([]);
        expect(run({ resource: 'Central RND', name: 'Renamed User' }, central).errors).toEqual([]);
        expect(run({ name: 'Renamed User' }, central).errors).toEqual([]);
    });

    it('the position OTHER can only be kept as the user\'s own custom position', () => {
        const other = { position: 'OTHER' as const, customPosition: 'Data Scientist' };
        const saved = (over: Partial<ImportRowInput>, stored: Partial<ExistingUser> = {}) => run({ fromFile: false, position: 'OTHER', ...over }, stored);
        expect(saved({}).errors).toEqual([{ field: 'position', message: 'A custom position can only be set when the user is created.' }]);
        expect(saved({ customPosition: 'Data Scientist' }, other).errors).toEqual([]);
        expect((saved({ customPosition: 'Data Scientist' }, other).plan as { data: Record<string, unknown> }).data).not.toHaveProperty('position');
        expect(saved({ customPosition: 'Someone Else' }, other).errors).toHaveLength(1);
        // a user with a custom position can be moved to a listed one, which clears the custom name
        expect(run({ position: 'Backend' }, other).plan).toMatchObject({ data: { position: 'BACKEND', customPosition: null } });
    });

    it('joins every listed team and never removes one', () => {
        const checked = run({ teamNames: 'Team Beta' }, { teams: [TEAM_ALPHA] });
        expect(checked.errors).toEqual([]);
        expect(checked.plan).toMatchObject({ teams: [TEAM_BETA] });
        expect(checked.current?.teams).toEqual([TEAM_ALPHA]);
        expect(messages({ rowNumber: 5, fromFile: true, userId: 'BS2001', teamNames: 'Nope' }, context({ users: [existing()] }))).toEqual(['teams: Team "Nope" was not found.']);
    });

    it('checks the filled Central R&D cells', () => {
        expect(run({ notes: 'n'.repeat(2001) }).errors).toEqual([{ field: 'notes', message: 'Note must be at most 2000 characters.' }]);
        expect(run({ nonBilledSince: '31/04/2026' }).errors).toEqual([{ field: 'nonBilledSince', message: 'Use a date like 14/12/2026.' }]);
        expect(run({ nonBilledSince: '1/12/2026' }).plan).toMatchObject({ details: { nonBilledSince: '2026-12-01' } });
    });

    it('a row with an error in one cell has no plan, and the other rows are still checked', () => {
        const rows: ImportRowInput[] = [
            { rowNumber: 2, fromFile: true, userId: 'BS2001', name: 'Renamed User' },
            { rowNumber: 3, fromFile: true, userId: 'BS2001', notes: 'n'.repeat(2001) },
        ];
        const checked = checkImportRows(rows, context({ users: [existing()] }));
        expect(checked[0]!.errors).toHaveLength(1); // the ID is in the file twice
        expect(checked.every((r) => r.plan === null)).toBe(true);
    });
});
