import { headingKind, lettersAndDigits } from '../../../../../src/modules/identity/user-import/columns.js';
import { ATTENDANCE, FILE_POSITION, matchEnum, parseImportDate, RESOURCE, SAVE_POSITION } from '../../../../../src/modules/identity/user-import/values.js';

describe('parseImportDate', () => {
    it.each([
        ['2026-12-14', '2026-12-14'],
        ['14/12/2026', '2026-12-14'],
        ['4/2/2026', '2026-02-04'],
        ['04/02/2026', '2026-02-04'],
        ['4/12/2026', '2026-12-04'],
        ['14-12-2026', '2026-12-14'],
        [' 14/12/2026 ', '2026-12-14'],
        ['29/02/2028', '2028-02-29'],
    ])('reads %s as %s (the day comes first)', (text, expected) => {
        expect(parseImportDate(text)).toBe(expected);
    });

    it.each(['31/02/2026', '29/02/2027', '2026-02-30', '2026-13-01', '00/01/2026', '14/13/2026', '2026/12/14', '14.12.2026', '4-2-2026', '14/12/26', 'Dec 14, 2026', '2026-12-14T00:00:00Z', '', 'tomorrow'])('refuses %s', (text) => {
        expect(parseImportDate(text)).toBeNull();
    });
});

describe('matching text with an enum', () => {
    it('ignores case, spaces and punctuation, and accepts the value and the label', () => {
        for (const text of ['FULLSTACK', 'Full Stack', 'fullstack', 'Full-Stack Developer', ' full stack ']) expect(matchEnum(text, FILE_POSITION)).toBe('FULLSTACK');
        expect(matchEnum('Frontend Developer', FILE_POSITION)).toBe('FRONTEND');
        expect(matchEnum('qa', FILE_POSITION)).toBe('QA');
        expect(matchEnum('Quality Assurance', FILE_POSITION)).toBe('QA');
        for (const text of ['CENTRAL_RND', 'Central RND', 'Central R&D', 'Central RnD', 'central rnd']) expect(matchEnum(text, RESOURCE)).toBe('CENTRAL_RND');
        expect(matchEnum('Industrial Attachment', RESOURCE)).toBe('INDUSTRIAL_ATTACHMENT');
        expect(matchEnum('sbu', RESOURCE)).toBe('SBU');
        expect(matchEnum('physical', ATTENDANCE)).toBe('PHYSICAL');
        expect(matchEnum('Online', ATTENDANCE)).toBe('ONLINE');
    });

    it('gives null for any other text', () => {
        expect(matchEnum('Data Scientist', FILE_POSITION)).toBeNull();
        expect(matchEnum('', FILE_POSITION)).toBeNull();
        expect(matchEnum('hybrid', ATTENDANCE)).toBeNull();
    });

    it('a file cannot name the position OTHER; a saved row can', () => {
        expect(matchEnum('OTHER', FILE_POSITION)).toBeNull();
        expect(matchEnum('Other', FILE_POSITION)).toBeNull();
        expect(matchEnum('OTHER', SAVE_POSITION)).toBe('OTHER');
    });
});

describe('headings', () => {
    it('are compared by their letters and digits only, upper/lower case ignored', () => {
        expect(lettersAndDigits('Employee ID')).toBe('employeeid');
        expect(lettersAndDigits('EmployeeID')).toBe('employeeid');
        expect(lettersAndDigits(' employee_id ')).toBe('employeeid');
        expect(lettersAndDigits('Non-Billed Date')).toBe('nonbilleddate');
    });

    it('every heading of the PM file maps to its field', () => {
        const field = (heading: string) => (headingKind(heading) as { field?: string }).field;
        expect(field('Employee ID')).toBe('userId');
        expect(field('employee id')).toBe('userId');
        expect(field('EmployeeID')).toBe('userId');
        expect(field('User ID')).toBe('userId');
        expect(field('ID')).toBe('userId');
        expect(field('Employee Name')).toBe('name');
        expect(field('Name')).toBe('name');
        expect(field('Email Address')).toBe('email');
        expect(field('Attendance')).toBe('attendanceMode');
        expect(field('Resource Type')).toBe('resource');
        expect(field('User Type')).toBe('resource');
        expect(field('Joining Date')).toBe('onboardDate');
        expect(field('Departure Date')).toBe('departureDate');
        expect(field('Team')).toBe('teams');
        expect(field('Bill Type')).toBe('billType');
        expect(field('Non-billed Since')).toBe('nonBilledSince');
        expect(field('Non-Billed Date')).toBe('nonBilledSince');
        expect(field('SBU')).toBe('sbu');
        expect(field('Planned Status')).toBe('plannedStatus');
        expect(field('Years of Experience')).toBe('experience');
        expect(field('Yrs of Experience')).toBe('experience');
        expect(field('Note')).toBe('notes');
    });

    it('Duration and Duration (Days) are ignored on purpose; any other heading is unknown', () => {
        expect(headingKind('Duration (Days)')).toEqual({ kind: 'ignored' });
        expect(headingKind('duration')).toEqual({ kind: 'ignored' });
        expect(headingKind('Favourite colour')).toEqual({ kind: 'unknown' });
    });
});
