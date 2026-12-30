import { USER_IMPORT_MAX_BYTES, type UserImportColumns, type UserImportField } from '@bs23/contracts';
import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { Readable } from 'node:stream';

import { FIELD_NAME, headingKind } from './columns.js';
import { readZipDirectory, ZipDirectoryError } from './zip-directory.js';

/** A file as multer hands it over (memory storage). */
export type UploadedImportFile = { originalname?: string; buffer?: Buffer; size?: number } | undefined;

/** One row of the file: its row number and the text of every cell that has one, by field. Blank cells are left out. */
export type ReadRow = { rowNumber: number; cells: Partial<Record<UserImportField, string>> };

export type ReadFile = { columns: UserImportColumns; rows: ReadRow[] };

export const WRONG_FILE = 'Upload an .xlsx or .csv file.';
export const TOO_LARGE = 'The file is larger than 5 MB.';
export const TOO_LARGE_UNPACKED = 'The file is too large when unpacked. Split it into smaller files.';
/** What an .xlsx may unpack to, and how many parts (zip entries) it may have. A real file of users has about ten parts. */
export const USER_IMPORT_MAX_UNPACKED_BYTES = 50 * 1024 * 1024;
export const USER_IMPORT_MAX_ZIP_ENTRIES = 1000;

const ZIP_START = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/**
 * The text of one cell. A number is its text (3.5 stays "3.5"), a date is YYYY-MM-DD, a formula is its result, rich text and a
 * hyperlink are their text, and an error cell is blank.
 */
export function cellText(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number' || typeof value === 'bigint') return String(value);
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
    if (typeof value === 'object') {
        const cell = value as { richText?: { text?: string }[]; text?: unknown; result?: unknown; error?: unknown };
        if (Array.isArray(cell.richText)) return cell.richText.map((part) => part.text ?? '').join('').trim();
        if ('error' in cell) return '';
        if ('result' in cell) return cellText(cell.result);
        if ('text' in cell) return cellText(cell.text);
    }
    return '';
}

/**
 * An .xlsx is a zip, and ExcelJS unpacks all of it into memory. The size the zip's own directory states is read first, without
 * unpacking: over 50 MB unpacked or over 1,000 parts is refused (400) before ExcelJS sees the file. A zip whose directory cannot be
 * read is not an .xlsx either, so it gets the message of a wrong file type.
 */
function refuseUnpackedSize(buffer: Buffer): void {
    try {
        const { entries, unpackedBytes } = readZipDirectory(buffer);
        if (unpackedBytes > USER_IMPORT_MAX_UNPACKED_BYTES || entries > USER_IMPORT_MAX_ZIP_ENTRIES) throw new BadRequestException(TOO_LARGE_UNPACKED);
    } catch (error) {
        if (error instanceof ZipDirectoryError) throw new BadRequestException(WRONG_FILE);
        throw error;
    }
}

/** Which kind of file this is, from the name and the first bytes: an .xlsx is a zip, a .csv is text. Anything else is refused. */
function fileKind(file: NonNullable<UploadedImportFile>): { kind: 'xlsx' | 'csv'; buffer: Buffer } {
    const buffer = file.buffer;
    const name = (file.originalname ?? '').toLowerCase();
    if (!buffer || !Buffer.isBuffer(buffer)) throw new BadRequestException(WRONG_FILE);
    if (buffer.length > USER_IMPORT_MAX_BYTES) throw new PayloadTooLargeException(TOO_LARGE);
    if (buffer.length === 0) throw new BadRequestException('The file is empty.');
    const zip = buffer.subarray(0, 4).equals(ZIP_START);
    if (name.endsWith('.xlsx') && zip) {
        refuseUnpackedSize(buffer);
        return { kind: 'xlsx', buffer };
    }
    // A csv is text: a zip (an .xlsx renamed) or a file with a NUL byte (an old .xls, an image) is not one.
    if (name.endsWith('.csv') && !zip && !buffer.includes(0)) {
        return { kind: 'csv', buffer: buffer.subarray(0, 3).equals(UTF8_BOM) ? buffer.subarray(3) : buffer };
    }
    throw new BadRequestException(WRONG_FILE);
}

async function firstWorksheet(kind: 'xlsx' | 'csv', buffer: Buffer): Promise<ExcelJS.Worksheet | undefined> {
    const workbook = new ExcelJS.Workbook();
    try {
        if (kind === 'xlsx') {
            await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
            return workbook.worksheets[0];
        }
        // `map` keeps every cell of a csv as the text that was written: no number, date or boolean is guessed.
        return await workbook.csv.read(Readable.from(buffer), { map: (value: unknown) => value });
    } catch {
        throw new BadRequestException(WRONG_FILE);
    }
}

/**
 * Reads an uploaded .xlsx or .csv: the first worksheet, with the first non-empty row as the headings. Headings are matched by their
 * letters and digits only. Rows with no text at all are skipped; `rowNumber` is the row of the sheet. Nothing is checked here beyond
 * the file itself (type, size, headings that fill the same field twice, a missing Employee ID column).
 */
export async function readImportFile(file: UploadedImportFile): Promise<ReadFile> {
    if (!file) throw new BadRequestException(WRONG_FILE);
    const { kind, buffer } = fileKind(file);
    const sheet = await firstWorksheet(kind, buffer);
    if (!sheet) throw new BadRequestException('The file is empty.');

    let headings: { column: number; heading: string }[] | null = null;
    const columns: UserImportColumns = { matched: [], unknown: [], ignored: [] };
    const fieldOfColumn = new Map<number, UserImportField>();
    const rows: ReadRow[] = [];

    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (!headings) {
            const found: { column: number; heading: string }[] = [];
            row.eachCell({ includeEmpty: false }, (cell, column) => {
                const heading = cellText(cell.value);
                if (heading) found.push({ column, heading });
            });
            if (found.length === 0) return;
            headings = found;
            const first = new Map<UserImportField, string>();
            for (const { column, heading } of found) {
                const kindOfHeading = headingKind(heading);
                if (kindOfHeading.kind === 'ignored') columns.ignored.push(heading);
                else if (kindOfHeading.kind === 'unknown') columns.unknown.push(heading);
                else {
                    const earlier = first.get(kindOfHeading.field);
                    if (earlier !== undefined) {
                        throw new BadRequestException(`The columns "${earlier}" and "${heading}" both fill ${FIELD_NAME[kindOfHeading.field]}. Keep only one of them.`);
                    }
                    first.set(kindOfHeading.field, heading);
                    fieldOfColumn.set(column, kindOfHeading.field);
                    columns.matched.push({ heading, field: kindOfHeading.field });
                }
            }
            if (!first.has('userId')) throw new BadRequestException('The file needs an Employee ID column.');
            return;
        }

        const cells: Partial<Record<UserImportField, string>> = {};
        let any = false;
        for (const [column, field] of fieldOfColumn) {
            const text = cellText(row.getCell(column).value);
            if (text) {
                cells[field] = text;
                any = true;
            }
        }
        // A row whose only text is under an ignored or unknown heading is still a row of the file, but it has nothing to read.
        if (!any && !headings.some(({ column }) => !fieldOfColumn.has(column) && cellText(row.getCell(column).value))) return;
        rows.push({ rowNumber, cells });
    });

    if (!headings) throw new BadRequestException('The file is empty.');
    return { columns, rows };
}
