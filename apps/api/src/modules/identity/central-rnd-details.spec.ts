import { BadRequestException } from '@nestjs/common';

import { centralRndColumns, centralRndOf, readCentralRndDetails } from './central-rnd-details.js';

describe('readCentralRndDetails', () => {
    it('returns nothing for a request that names no detail (every column stays as it is)', () => {
        expect(readCentralRndDetails({})).toEqual({});
        expect(readCentralRndDetails({ expertise: undefined, nonBilledSince: undefined })).toEqual({});
    });

    it('keeps text exactly as written, trimmed at both ends, and keeps the text in between untouched', () => {
        expect(readCentralRndDetails({ expertise: '  Node.js,   SQL \n', notes: '\tA\n\nB  ' })).toEqual({ expertise: 'Node.js,   SQL', notes: 'A\n\nB' });
    });

    it('turns null, an empty text and spaces into null (cleared)', () => {
        expect(readCentralRndDetails({ expertise: null, billType: '', sbu: '   ', duration: '\n', nonBilledSince: null })).toEqual({
            expertise: null,
            billType: null,
            sbu: null,
            duration: null,
            nonBilledSince: null,
        });
        expect(readCentralRndDetails({ nonBilledSince: '  ' })).toEqual({ nonBilledSince: null });
    });

    it('does not turn a number, a boolean, a list or an object into text', () => {
        for (const field of ['expertise', 'billType', 'sbu', 'duration', 'experience', 'notes'] as const) {
            for (const value of [0, 1, true, false, ['a'], { a: 1 }]) {
                expect(() => readCentralRndDetails({ [field]: value })).toThrow(BadRequestException);
            }
        }
        for (const value of [20261201, true, ['2026-12-01'], { d: 1 }]) {
            expect(() => readCentralRndDetails({ nonBilledSince: value })).toThrow('Non-billed since must be a date written as YYYY-MM-DD.');
        }
    });

    it('allows exactly the limit and refuses one more character', () => {
        const limits = { expertise: 200, billType: 100, sbu: 100, duration: 100, experience: 100, notes: 2000 } as const;
        for (const [field, max] of Object.entries(limits)) {
            expect(readCentralRndDetails({ [field]: 'é'.repeat(max) })).toEqual({ [field]: 'é'.repeat(max) });
            expect(() => readCentralRndDetails({ [field]: 'é'.repeat(max + 1) })).toThrow(`at most ${max} characters`);
        }
    });

    it('accepts a real day and refuses a date that does not exist or is written another way', () => {
        expect(readCentralRndDetails({ nonBilledSince: ' 2028-02-29 ' })).toEqual({ nonBilledSince: '2028-02-29' });
        for (const bad of ['2027-02-29', '2026-04-31', '2026-00-10', '2026-12-32', '26-12-01', '2026/12/01', '2026-12-01T00:00:00Z', '1 Dec 2026']) {
            expect(() => readCentralRndDetails({ nonBilledSince: bad })).toThrow('Non-billed since must be a real date written as YYYY-MM-DD.');
        }
    });

    it('does not trust the case, the order or extra keys of a request: only the seven fields are read', () => {
        expect(readCentralRndDetails({ BillType: 'x', userId: 'BS1', resource: 'SBU' } as never)).toEqual({});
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

describe('centralRndOf', () => {
    it('gives the seven values of a row, the date as YYYY-MM-DD', () => {
        expect(
            centralRndOf({ expertise: 'a', billType: 'b', nonBilledSince: new Date('2026-12-01T00:00:00Z'), sbu: 'c', duration: 'd', experience: 'e', notes: 'f' }),
        ).toEqual({ expertise: 'a', billType: 'b', nonBilledSince: '2026-12-01', sbu: 'c', duration: 'd', experience: 'e', notes: 'f' });
    });

    it('gives null for what is not set', () => {
        expect(centralRndOf({ expertise: null, billType: null, nonBilledSince: null, sbu: null, duration: null, experience: null, notes: null })).toEqual({
            expertise: null,
            billType: null,
            nonBilledSince: null,
            sbu: null,
            duration: null,
            experience: null,
            notes: null,
        });
    });
});
