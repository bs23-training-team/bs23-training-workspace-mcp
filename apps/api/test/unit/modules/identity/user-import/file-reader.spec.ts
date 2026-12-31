import { USER_IMPORT_MAX_BYTES } from '@bs23/contracts';
import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import ExcelJS from 'exceljs';

import { makeZip } from '../../../../support/make-zip.js';
import { cellText, readImportFile, TOO_LARGE, TOO_LARGE_UNPACKED, USER_IMPORT_MAX_UNPACKED_BYTES, USER_IMPORT_MAX_ZIP_ENTRIES, WRONG_FILE } from '../../../../../src/modules/identity/user-import/file-reader.js';

type Cell = ExcelJS.CellValue;

/** An .xlsx made in memory. `sheets` are lists of rows; the first sheet is the one that is read. */
async function xlsx(...sheets: Cell[][][]): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    sheets.forEach((rows, i) => {
        const sheet = workbook.addWorksheet(`Sheet ${i + 1}`);
        rows.forEach((values, r) => values.forEach((value, c) => (value === undefined ? undefined : void (sheet.getCell(r + 1, c + 1).value = value))));
    });
    return Buffer.from(await workbook.xlsx.writeBuffer());
}

const file = (name: string, buffer: Buffer) => ({ originalname: name, buffer, size: buffer.length });
const csv = (text: string, name = 'users.csv') => file(name, Buffer.from(text, 'utf8'));
const refusal = async (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => error);

describe('the cell text', () => {
    it('is the text for text, a number as its text, a date as YYYY-MM-DD and blank for nothing', () => {
        expect(cellText('  Test User One ')).toBe('Test User One');
        expect(cellText(3.5)).toBe('3.5');
        expect(cellText(23001)).toBe('23001');
        expect(cellText(new Date(Date.UTC(2026, 11, 14, 5, 30)))).toBe('2026-12-14');
        expect(cellText(null)).toBe('');
        expect(cellText(undefined)).toBe('');
        expect(cellText(true)).toBe('TRUE');
        expect(cellText({ richText: [{ text: 'Test ' }, { text: 'User' }] })).toBe('Test User');
        expect(cellText({ text: 'test.one@example.com', hyperlink: 'mailto:test.one@example.com' })).toBe('test.one@example.com');
        expect(cellText({ formula: 'A1&B1', result: 'joined' })).toBe('joined');
        expect(cellText({ formula: 'A1/0', result: { error: '#DIV/0!' } })).toBe('');
        expect(cellText({ error: '#N/A' })).toBe('');
    });
});

describe('reading an .xlsx', () => {
    it('matches the headings of the PM file to fields and reads each row with its row number', async () => {
        const read = await readImportFile(
            file('users.xlsx', await xlsx([
                ['Employee ID', 'Employee Name', 'Email', 'Position', 'Expertise', 'Bill Type', 'Non-Billed Date', 'SBU', 'Planned Status', 'Duration (Days)', 'Yrs of Experience', 'Note'],
                ['BS1001', 'Test User One', 'test.one@example.com', 'Backend', 'Node.js', 'Billed', '14/12/2026', 'SBU 1', 'Stays', 12, '3.5', 'A note'],
                ['BS1002', 'Test User Two', 'test.two@example.com'],
            ])),
        );
        expect(read.columns.matched.map((m) => [m.heading, m.field])).toEqual([
            ['Employee ID', 'userId'], ['Employee Name', 'name'], ['Email', 'email'], ['Position', 'position'], ['Expertise', 'expertise'], ['Bill Type', 'billType'],
            ['Non-Billed Date', 'nonBilledSince'], ['SBU', 'sbu'], ['Planned Status', 'plannedStatus'], ['Yrs of Experience', 'experience'], ['Note', 'notes'],
        ]);
        expect(read.columns.ignored).toEqual(['Duration (Days)']);
        expect(read.columns.unknown).toEqual([]);
        expect(read.rows).toHaveLength(2);
        expect(read.rows[0]).toEqual({
            rowNumber: 2,
            cells: { userId: 'BS1001', name: 'Test User One', email: 'test.one@example.com', position: 'Backend', expertise: 'Node.js', billType: 'Billed', nonBilledSince: '14/12/2026', sbu: 'SBU 1', plannedStatus: 'Stays', experience: '3.5', notes: 'A note' },
        });
        expect(read.rows[1]).toEqual({ rowNumber: 3, cells: { userId: 'BS1002', name: 'Test User Two', email: 'test.two@example.com' } });
    });

    it('never reads Duration (Days): the system calculates it', async () => {
        const read = await readImportFile(file('users.xlsx', await xlsx([['Employee ID', 'Duration (Days)', 'Duration'], ['BS1001', 99, 88]])));
        expect(read.columns.ignored).toEqual(['Duration (Days)', 'Duration']);
        expect(read.rows[0]!.cells).toEqual({ userId: 'BS1001' });
    });

    it('turns a number cell into its text and a date cell into YYYY-MM-DD', async () => {
        const read = await readImportFile(
            file('users.xlsx', await xlsx([['Employee ID', 'Yrs of Experience', 'Onboarding Date', 'Bill Type'], ['BS1001', 3.5, new Date(Date.UTC(2026, 11, 14)), 7]])),
        );
        expect(read.rows[0]!.cells).toEqual({ userId: 'BS1001', experience: '3.5', onboardDate: '2026-12-14', billType: '7' });
    });

    it('reads a formula as its result, rich text as its text and a hyperlink as its text', async () => {
        const read = await readImportFile(
            file('users.xlsx', await xlsx([
                ['Employee ID', 'Name', 'Email'],
                ['BS1001', { richText: [{ text: 'Test ' }, { text: 'User One' }] }, { text: 'test.one@example.com', hyperlink: 'mailto:test.one@example.com' }],
                ['BS1002', { formula: '"Test "&"User Two"', result: 'Test User Two' }, 'test.two@example.com'],
            ])),
        );
        expect(read.rows.map((r) => r.cells.name)).toEqual(['Test User One', 'Test User Two']);
        expect(read.rows[0]!.cells.email).toBe('test.one@example.com');
    });

    it('takes the first non-empty row as the headings and skips rows with nothing in them', async () => {
        const read = await readImportFile(
            file('users.xlsx', await xlsx([
                [],
                [undefined, ' '],
                ['Employee ID', 'Name'],
                ['BS1001', 'Test User One'],
                [],
                ['', '  '],
                ['BS1002', 'Test User Two'],
            ])),
        );
        expect(read.rows.map((r) => r.rowNumber)).toEqual([4, 7]);
    });

    it('reads only the first worksheet', async () => {
        const read = await readImportFile(file('users.xlsx', await xlsx([['Employee ID'], ['BS1001']], [['Employee ID'], ['BS9999']])));
        expect(read.rows.map((r) => r.cells.userId)).toEqual(['BS1001']);
    });

    it('lists a heading it does not know as unknown and ignores its cells', async () => {
        const read = await readImportFile(file('users.xlsx', await xlsx([['Employee ID', 'Favourite colour', 'Name'], ['BS1001', 'blue', 'Test User One']])));
        expect(read.columns.unknown).toEqual(['Favourite colour']);
        expect(read.rows[0]!.cells).toEqual({ userId: 'BS1001', name: 'Test User One' });
    });

    it('a file with only the headings has no rows', async () => {
        expect((await readImportFile(file('users.xlsx', await xlsx([['Employee ID', 'Name']])))).rows).toEqual([]);
    });

    it('a row whose only text is under an unknown heading is still a row (it will say the Employee ID is missing)', async () => {
        const read = await readImportFile(file('users.xlsx', await xlsx([['Employee ID', 'Favourite colour'], [undefined, 'blue']])));
        expect(read.rows).toEqual([{ rowNumber: 2, cells: {} }]);
    });
});

describe('the headings', () => {
    it.each([
        ['employee id'], ['EmployeeID'], ['User ID'], ['ID'], ['  Employee   ID '], ['EMPLOYEE_ID'],
    ])('"%s" is the Employee ID', async (heading) => {
        const read = await readImportFile(csv(`${heading},Name\nBS1001,Test User One\n`));
        expect(read.columns.matched[0]).toEqual({ heading: heading.trim() === heading ? heading : heading.trim(), field: 'userId' });
        expect(read.rows[0]!.cells.userId).toBe('BS1001');
    });

    it('know every alias of the spec', async () => {
        const headings = [
            'ID', 'Name', 'Email Address', 'Position', 'Attendance', 'Resource Type', 'Joining Date', 'Departure Date', 'Team', 'Expertise',
            'Bill Type', 'Non-billed Since', 'SBU', 'Planned Status', 'Years of Experience', 'Notes',
        ];
        const read = await readImportFile(csv(`${headings.join(',')}\n`));
        expect(read.columns.matched.map((m) => m.field)).toEqual([
            'userId', 'name', 'email', 'position', 'attendanceMode', 'resource', 'onboardDate', 'departureDate', 'teams', 'expertise',
            'billType', 'nonBilledSince', 'sbu', 'plannedStatus', 'experience', 'notes',
        ]);
        expect(read.columns.unknown).toEqual([]);
    });

    it('two headings for the same field are refused, naming both', async () => {
        const error = await refusal(readImportFile(csv('Employee ID,Email,Email Address\nBS1001,a@example.com,b@example.com\n')));
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).message).toBe('The columns "Email" and "Email Address" both fill Email. Keep only one of them.');
    });

    it('a file without an Employee ID column is refused once, not row by row', async () => {
        const error = await refusal(readImportFile(csv('Name,Email\nTest User One,test.one@example.com\n')));
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).message).toBe('The file needs an Employee ID column.');
    });
});

describe('reading a .csv', () => {
    it('strips a UTF-8 BOM, so the first heading still matches', async () => {
        const read = await readImportFile(file('users.csv', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Employee ID,Name\nBS1001,Test User One\n')])));
        expect(read.columns.matched[0]).toEqual({ heading: 'Employee ID', field: 'userId' });
        expect(read.rows).toEqual([{ rowNumber: 2, cells: { userId: 'BS1001', name: 'Test User One' } }]);
    });

    it('keeps every cell as the text that was written: no number, date or boolean is guessed', async () => {
        const read = await readImportFile(csv('Employee ID,Yrs of Experience,Non-Billed Date,Notes,Bill Type\nBS1001,3.50,2026-12-01,TRUE,007\n'));
        expect(read.rows[0]!.cells).toEqual({ userId: 'BS1001', experience: '3.50', nonBilledSince: '2026-12-01', notes: 'TRUE', billType: '007' });
    });

    it('reads quoted cells with commas, quotes and line breaks, and CRLF line ends', async () => {
        const read = await readImportFile(csv('Employee ID,Name,Note\r\nBS1001,"Test, User ""One""","line one\nline two"\r\nBS1002,Test User Two,\r\n'));
        expect(read.rows[0]!.cells).toEqual({ userId: 'BS1001', name: 'Test, User "One"', notes: 'line one\nline two' });
        expect(read.rows[1]!.cells).toEqual({ userId: 'BS1002', name: 'Test User Two' });
    });

    it('skips empty lines and rows of commas', async () => {
        const read = await readImportFile(csv('\nEmployee ID,Name\n\nBS1001,Test User One\n,\n   ,  \nBS1002,Test User Two\n'));
        expect(read.rows.map((r) => r.cells.userId)).toEqual(['BS1001', 'BS1002']);
    });

    it('trims every cell and keeps text that looks like a formula as it is', async () => {
        const read = await readImportFile(csv('Employee ID,Note\n  BS1001  ,=1+1\n'));
        expect(read.rows[0]!.cells).toEqual({ userId: 'BS1001', notes: '=1+1' });
    });
});

describe('a file that is not an .xlsx or .csv', () => {
    const wrong = async (upload: Parameters<typeof readImportFile>[0], expected: string = WRONG_FILE) => {
        const error = await refusal(readImportFile(upload));
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).message).toBe(expected);
    };

    it('is refused by its name', async () => {
        await wrong(file('users.txt', Buffer.from('Employee ID\nBS1001\n')));
        await wrong(file('users.xls', Buffer.from('Employee ID\nBS1001\n')));
        await wrong(file('users', Buffer.from('Employee ID\nBS1001\n')));
        await wrong(file('users.csv.exe', Buffer.from('Employee ID\nBS1001\n')));
        await wrong(file('users.pdf', Buffer.from('%PDF-1.4')));
    });

    it('is refused by its content: a .csv that is a zip, an .xlsx that is text, a binary file called .csv', async () => {
        await wrong(file('users.csv', await xlsx([['Employee ID'], ['BS1001']])));
        await wrong(file('users.xlsx', Buffer.from('Employee ID,Name\nBS1001,Test User One\n')));
        await wrong(file('users.csv', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x00, 0x0d])));
        await wrong(file('users.csv', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0x00]))); // an old .xls
    });

    it('is refused when it looks like a zip but is not a workbook', async () => {
        await wrong(file('users.xlsx', Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('this is not a workbook')])));
    });

    it('is refused when no file was sent', async () => {
        await wrong(undefined);
        await wrong({ originalname: 'users.csv' });
    });

    it('an empty file, or a sheet with no text at all, is refused', async () => {
        await wrong(file('users.csv', Buffer.alloc(0)), 'The file is empty.');
        await wrong(csv('\n\n  \n,,\n'), 'The file is empty.');
        await wrong(file('users.xlsx', await xlsx([[], [' ']])), 'The file is empty.');
    });

    it('is refused when it is larger than 5 MB (413)', async () => {
        const error = await refusal(readImportFile(file('users.csv', Buffer.alloc(USER_IMPORT_MAX_BYTES + 1, 0x61))));
        expect(error).toBeInstanceOf(PayloadTooLargeException);
        expect((error as PayloadTooLargeException).message).toBe(TOO_LARGE);
        expect(TOO_LARGE).toBe('The file is larger than 5 MB.');
    });

    it('a file of exactly 5 MB is not refused for its size', async () => {
        const head = 'Employee ID\n';
        const row = 'BS1001\n';
        const rows = Math.floor((USER_IMPORT_MAX_BYTES - head.length) / row.length);
        const text = head + row.repeat(rows);
        const padding = USER_IMPORT_MAX_BYTES - Buffer.byteLength(text);
        const read = await readImportFile(csv(text + ' '.repeat(padding)));
        expect(read.rows).toHaveLength(rows);
        // 30 s: reading 5 MB of rows takes 2 s alone but over 5 s when the api and web tests run at the same time.
    }, 30_000);
});

describe('an .xlsx that is large when unpacked', () => {
    const parts = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `part-${i}.xml`, data: Buffer.from('x') }));
    const xlsxFile = (buffer: Buffer) => file('users.xlsx', buffer);

    it('has the limits the answer says: 50 MB unpacked and 1,000 parts', () => {
        expect(USER_IMPORT_MAX_UNPACKED_BYTES).toBe(50 * 1024 * 1024);
        expect(USER_IMPORT_MAX_ZIP_ENTRIES).toBe(1000);
        expect(TOO_LARGE_UNPACKED).toBe('The file is too large when unpacked. Split it into smaller files.');
    });

    it('is refused with 400 when its parts unpack to more than 50 MB, before ExcelJS is given the file', async () => {
        const big = makeZip([{ name: 'sheet1.xml', data: Buffer.from('x'), declaredSize: USER_IMPORT_MAX_UNPACKED_BYTES + 1 }]);
        const error = await refusal(readImportFile(xlsxFile(big)));
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).message).toBe(TOO_LARGE_UNPACKED);
    });

    it('adds the parts up: two parts of 26 MB are refused, and exactly 50 MB in total is not refused for its size', async () => {
        const two = makeZip([
            { name: 'a.xml', data: Buffer.from('x'), declaredSize: 26 * 1024 * 1024 },
            { name: 'b.xml', data: Buffer.from('x'), declaredSize: 26 * 1024 * 1024 },
        ]);
        expect(((await refusal(readImportFile(xlsxFile(two)))) as Error).message).toBe(TOO_LARGE_UNPACKED);
        const exact = makeZip([{ name: 'a.xml', data: Buffer.from('x'), declaredSize: USER_IMPORT_MAX_UNPACKED_BYTES }]);
        // It passes the size check; it is not a real workbook, so ExcelJS refuses it as a wrong file.
        expect(((await refusal(readImportFile(xlsxFile(exact)))) as Error).message).toBe(WRONG_FILE);
    });

    it('is refused with 400 when it has more than 1,000 parts, and 1,000 parts are not refused for their number', async () => {
        expect(((await refusal(readImportFile(xlsxFile(makeZip(parts(1001)))))) as Error).message).toBe(TOO_LARGE_UNPACKED);
        // It passes the check on the number of parts; it is not a real workbook, so the file is read as an empty one.
        expect(((await refusal(readImportFile(xlsxFile(makeZip(parts(1000)))))) as Error).message).toBe('The file is empty.');
    });

    it('a size in the zip64 extra field counts the same', async () => {
        const big = makeZip([{ name: 'sheet1.xml', data: Buffer.from('x'), declaredSize: 8 * 1024 * 1024 * 1024, zip64: true }]);
        expect(((await refusal(readImportFile(xlsxFile(big)))) as Error).message).toBe(TOO_LARGE_UNPACKED);
    });

    it('a corrupt zip gets the message of a wrong file type, not the size message', async () => {
        const real = await xlsx([['Employee ID'], ['BS1001']]);
        const truncated = real.subarray(0, real.length - 40);
        const noEnd = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(200, 0x61)]);
        const brokenDirectory = Buffer.from(real);
        brokenDirectory.writeUInt32LE(real.length, real.length - 22 + 16);
        for (const buffer of [truncated, noEnd, brokenDirectory]) {
            const error = await refusal(readImportFile(xlsxFile(buffer)));
            expect(error).toBeInstanceOf(BadRequestException);
            expect((error as BadRequestException).message).toBe(WRONG_FILE);
        }
    });

    it('a normal .xlsx is still read', async () => {
        const read = await readImportFile(xlsxFile(await xlsx([['Employee ID', 'Employee Name'], ['BS1001', 'Test User One']])));
        expect(read.rows).toEqual([{ rowNumber: 2, cells: { userId: 'BS1001', name: 'Test User One' } }]);
    });

    it('does not look at the zip of a .csv, and the size check does not apply to it', async () => {
        const read = await readImportFile(csv('Employee ID\nBS1001\n'));
        expect(read.rows).toHaveLength(1);
    });
});
