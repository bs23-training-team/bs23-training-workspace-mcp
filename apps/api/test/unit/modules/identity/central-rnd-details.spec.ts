import { BadRequestException } from '@nestjs/common';

import { centralRndColumns, centralRndOf, durationDaysOf, readCentralRndDetails } from '../../../../src/modules/identity/central-rnd-details.js';

describe('readCentralRndDetails', () => {
    it('returns nothing for a request that names no detail (every column stays as it is)', () => {
        expect(readCentralRndDetails({})).toEqual({});
        expect(readCentralRndDetails({ expertise: undefined, nonBilledSince: undefined })).toEqual({});
    });

    it('keeps text exactly as written, trimmed at both ends, and keeps the text in between untouched', () => {
        expect(readCentralRndDetails({ expertise: '  Node.js,   SQL \n', notes: '\tA\n\nB  ' })).toEqual({ expertise: 'Node.js,   SQL', notes: 'A\n\nB' });
    });

    it('turns null, an empty text and spaces into null (cleared)', () => {
        expect(readCentralRndDetails({ expertise: null, billType: '', sbu: '   ', plannedStatus: '\n', nonBilledSince: null })).toEqual({
            expertise: null,
            billType: null,
            sbu: null,
            plannedStatus: null,
            nonBilledSince: null,
        });
        expect(readCentralRndDetails({ nonBilledSince: '  ' })).toEqual({ nonBilledSince: null });
    });

    it('does not turn a number, a boolean, a list or an object into text', () => {
        for (const field of ['expertise', 'billType', 'sbu', 'plannedStatus', 'experience', 'notes'] as const) {
            for (const value of [0, 1, true, false, ['a'], { a: 1 }]) {
                expect(() => readCentralRndDetails({ [field]: value })).toThrow(BadRequestException);
            }
        }
        for (const value of [20261201, true, ['2026-12-01'], { d: 1 }]) {
            expect(() => readCentralRndDetails({ nonBilledSince: value })).toThrow('Non-Billed Date must be a date written as YYYY-MM-DD.');
        }
    });

    it('allows exactly the limit and refuses one more character', () => {
        const limits = { expertise: 200, billType: 100, sbu: 100, plannedStatus: 100, experience: 100, notes: 2000 } as const;
        for (const [field, max] of Object.entries(limits)) {
            expect(readCentralRndDetails({ [field]: 'é'.repeat(max) })).toEqual({ [field]: 'é'.repeat(max) });
            expect(() => readCentralRndDetails({ [field]: 'é'.repeat(max + 1) })).toThrow(`at most ${max} characters`);
        }
    });

    it('accepts a real day and refuses a date that does not exist or is written another way', () => {
        expect(readCentralRndDetails({ nonBilledSince: ' 2028-02-29 ' })).toEqual({ nonBilledSince: '2028-02-29' });
        for (const bad of ['2027-02-29', '2026-04-31', '2026-00-10', '2026-12-32', '26-12-01', '2026/12/01', '2026-12-01T00:00:00Z', '1 Dec 2026']) {
            expect(() => readCentralRndDetails({ nonBilledSince: bad })).toThrow('Non-Billed Date must be a real date written as YYYY-MM-DD.');
        }
    });

    it('does not trust the case, the order or extra keys of a request: only the seven fields are read', () => {
        expect(readCentralRndDetails({ BillType: 'x', userId: 'BS1', resource: 'SBU' } as never)).toEqual({});
    });

    it('never reads Duration (Days) or the old duration text: they are not part of a request', () => {
        expect(readCentralRndDetails({ duration: '6 months', durationDays: 40, plannedStatus: 'Next project' } as never)).toEqual({ plannedStatus: 'Next project' });
    });

    it('names the fields as the PM\'s file does in its messages', () => {
        const long = (n: number) => 'x'.repeat(n + 1);
        expect(() => readCentralRndDetails({ billType: long(100) })).toThrow('Bill Type must be at most 100 characters.');
        expect(() => readCentralRndDetails({ plannedStatus: long(100) })).toThrow('Planned Status must be at most 100 characters.');
        expect(() => readCentralRndDetails({ experience: long(100) })).toThrow('Yrs of Experience must be at most 100 characters.');
        expect(() => readCentralRndDetails({ notes: long(2000) })).toThrow('Note must be at most 2000 characters.');
        expect(() => readCentralRndDetails({ plannedStatus: 5 as never })).toThrow('Planned Status must be text.');
    });
});

describe('centralRndColumns', () => {
    it('writes only the keys that were sent, and turns the day into a date at 00:00 UTC', () => {
        expect(centralRndColumns({ billType: 'Billed' })).toEqual({ billType: 'Billed' });
        expect(centralRndColumns({ nonBilledSince: '2026-12-01', sbu: null })).toEqual({ nonBilledSince: new Date('2026-12-01T00:00:00Z'), sbu: null });
        expect(centralRndColumns({ nonBilledSince: null })).toEqual({ nonBilledSince: null });
        expect(centralRndColumns({})).toEqual({});
    });
});

const NOW = new Date('2026-12-30T10:00:00Z'); // 16:00 on 30 December in Asia/Dhaka

describe('durationDaysOf (Duration (Days), calculated and never stored)', () => {
    const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

    it('is 0 for today, and counts whole days back from the non-billed date', () => {
        expect(durationDaysOf(day('2026-12-30'), NOW)).toBe(0);
        expect(durationDaysOf(day('2026-12-14'), NOW)).toBe(16);
        expect(durationDaysOf(day('2026-12-29'), NOW)).toBe(1);
        expect(durationDaysOf(day('2025-12-30'), NOW)).toBe(365);
        expect(durationDaysOf(day('2024-02-29'), NOW)).toBe(1035);
    });

    it('is null with no non-billed date', () => {
        expect(durationDaysOf(null, NOW)).toBeNull();
    });

    it('is null, not a negative number and not 0, for a date in the future', () => {
        expect(durationDaysOf(day('2026-12-31'), NOW)).toBeNull();
        expect(durationDaysOf(day('2027-06-01'), NOW)).toBeNull();
    });

    it('uses the day in Asia/Dhaka, not the day in UTC', () => {
        // 17:59 UTC on 30 December is 23:59 in Dhaka: still the 30th. One minute later it is the 31st in Dhaka, though UTC still says the 30th.
        expect(durationDaysOf(day('2026-12-30'), new Date('2026-12-30T17:59:00Z'))).toBe(0);
        expect(durationDaysOf(day('2026-12-30'), new Date('2026-12-30T18:00:00Z'))).toBe(1);
        expect(durationDaysOf(day('2026-12-31'), new Date('2026-12-30T17:59:00Z'))).toBeNull();
        expect(durationDaysOf(day('2026-12-31'), new Date('2026-12-30T18:00:00Z'))).toBe(0);
    });
});

describe('centralRndOf', () => {
    const row = { expertise: 'a', billType: 'b', nonBilledSince: new Date('2026-12-14T00:00:00Z'), sbu: 'c', plannedStatus: 'd', experience: 'e', notes: 'f' };

    it('gives the seven values of a row, the date as YYYY-MM-DD, and Duration (Days) from that date to today', () => {
        expect(centralRndOf(row, NOW)).toEqual({
            expertise: 'a',
            billType: 'b',
            nonBilledSince: '2026-12-14',
            sbu: 'c',
            plannedStatus: 'd',
            durationDays: 16,
            experience: 'e',
            notes: 'f',
        });
    });

    it('gives Duration (Days) 0 for today, null with no date and null for a future date', () => {
        expect(centralRndOf({ ...row, nonBilledSince: new Date('2026-12-30T00:00:00Z') }, NOW).durationDays).toBe(0);
        expect(centralRndOf({ ...row, nonBilledSince: null }, NOW)).toMatchObject({ nonBilledSince: null, durationDays: null });
        expect(centralRndOf({ ...row, nonBilledSince: new Date('2027-01-15T00:00:00Z') }, NOW)).toMatchObject({ nonBilledSince: '2027-01-15', durationDays: null });
    });

    it('gives null for what is not set', () => {
        expect(centralRndOf({ expertise: null, billType: null, nonBilledSince: null, sbu: null, plannedStatus: null, experience: null, notes: null }, NOW)).toEqual({
            expertise: null,
            billType: null,
            nonBilledSince: null,
            sbu: null,
            plannedStatus: null,
            durationDays: null,
            experience: null,
            notes: null,
        });
    });

    it('has no duration text key any more', () => {
        expect(centralRndOf(row, NOW)).not.toHaveProperty('duration');
    });
});
