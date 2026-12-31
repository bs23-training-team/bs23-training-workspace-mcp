import ExcelJS from 'exceljs';

import { makeZip } from '../../../../support/make-zip.js';
import { readZipDirectory, ZipDirectoryError } from '../../../../../src/modules/identity/user-import/zip-directory.js';

const MB = 1024 * 1024;

async function realXlsx(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Users');
    sheet.addRow(['Employee ID', 'Employee Name']);
    sheet.addRow(['BS1001', 'Test User One']);
    return Buffer.from(await workbook.xlsx.writeBuffer());
}

describe('readZipDirectory', () => {
    it('reads the entry count and the unpacked size of a real .xlsx', async () => {
        const buffer = await realXlsx();
        const { entries, unpackedBytes } = readZipDirectory(buffer);
        expect(entries).toBeGreaterThanOrEqual(5);
        expect(entries).toBeLessThan(30);
        expect(unpackedBytes).toBeGreaterThan(buffer.length / 2);
        expect(unpackedBytes).toBeLessThan(MB);
    });

    it('adds up the sizes the directory states, not the size of the data it holds', () => {
        const zip = makeZip([
            { name: 'a.xml', data: Buffer.from('abc'), declaredSize: 40 * MB },
            { name: 'b.xml', data: Buffer.from('de'), declaredSize: 11 * MB },
        ]);
        expect(readZipDirectory(zip)).toEqual({ entries: 2, unpackedBytes: 51 * MB });
    });

    it('counts the entries of a zip with 1,000 parts and with 1,001', () => {
        const parts = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `part-${i}.xml`, data: Buffer.from('x') }));
        expect(readZipDirectory(makeZip(parts(1000))).entries).toBe(1000);
        expect(readZipDirectory(makeZip(parts(1001))).entries).toBe(1001);
    });

    it('reads a zip with no entries', () => {
        expect(readZipDirectory(makeZip([]))).toEqual({ entries: 0, unpackedBytes: 0 });
    });

    it('reads the size from the zip64 extra field when the 4-byte field is 0xFFFFFFFF', () => {
        const zip = makeZip([{ name: 'big.xml', data: Buffer.from('x'), declaredSize: 6 * 1024 * MB, zip64: true }, { name: 'small.xml', data: Buffer.from('y') }]);
        expect(readZipDirectory(zip)).toEqual({ entries: 2, unpackedBytes: 6 * 1024 * MB + 1 });
    });

    it('reads a zip64 end record (the count and the directory are in the zip64 record)', () => {
        const zip = makeZip([{ name: 'a.xml', data: Buffer.from('abc') }, { name: 'b.xml', data: Buffer.from('de'), declaredSize: 7 }], { zip64EndRecord: true });
        expect(readZipDirectory(zip)).toEqual({ entries: 2, unpackedBytes: 10 });
    });

    it('finds the end record behind a comment, also when the comment itself holds the end-record signature', () => {
        const comment = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(30, 0x61)]);
        const zip = makeZip([{ name: 'a.xml', data: Buffer.from('abc') }], { comment });
        expect(readZipDirectory(zip)).toEqual({ entries: 1, unpackedBytes: 3 });
    });

    describe('is refused as a zip that cannot be read', () => {
        const good = () => makeZip([{ name: 'a.xml', data: Buffer.from('abc') }, { name: 'b.xml', data: Buffer.from('de') }]);
        const refused = (buffer: Buffer) => expect(() => readZipDirectory(buffer)).toThrow(ZipDirectoryError);

        it('text, an empty buffer and a buffer shorter than an end record', () => {
            refused(Buffer.from('PK\x03\x04 this is not a zip at all, only text that starts like one'));
            refused(Buffer.alloc(0));
            refused(Buffer.alloc(21));
        });

        it('a zip cut off before its end record', () => {
            const zip = good();
            refused(zip.subarray(0, zip.length - 30));
            refused(zip.subarray(0, 40));
        });

        it('a directory that starts or ends outside the file', () => {
            const zip = good();
            const start = Buffer.from(zip);
            start.writeUInt32LE(zip.length, zip.length - 22 + 16);
            refused(start);
            const size = Buffer.from(zip);
            size.writeUInt32LE(0x7fffff00, zip.length - 22 + 12);
            refused(size);
        });

        it('a count that is larger than the headers that follow', () => {
            const zip = good();
            zip.writeUInt16LE(500, zip.length - 22 + 10);
            refused(zip);
        });

        it('a count that is smaller than the headers that follow', () => {
            const zip = good();
            zip.writeUInt16LE(1, zip.length - 22 + 10);
            refused(zip);
        });

        it('a header with a wrong signature, and a name or extra field that runs past the directory', () => {
            const zip = good();
            const central = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
            const signature = Buffer.from(zip);
            signature.writeUInt32LE(0xdeadbeef, central);
            refused(signature);
            const name = Buffer.from(zip);
            name.writeUInt16LE(60000, central + 28);
            refused(name);
            const extra = Buffer.from(zip);
            extra.writeUInt16LE(60000, central + 30);
            refused(extra);
        });

        it('a zip64 size marker with no zip64 extra field, and a zip64 extra field that is cut short', () => {
            const marker = makeZip([{ name: 'a.xml', data: Buffer.from('x') }]);
            const central = marker.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
            marker.writeUInt32LE(0xffffffff, central + 24);
            refused(marker);
            const short = makeZip([{ name: 'a.xml', data: Buffer.from('x'), declaredSize: 5, zip64: true }]);
            const header = short.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
            short.writeUInt16LE(4, header + 30 + 0); // the extra field is claimed to be 4 bytes: its own header only
            refused(short);
        });

        it('a zip64 end marker with no zip64 end record', () => {
            const zip = good();
            zip.writeUInt16LE(0xffff, zip.length - 22 + 10);
            refused(zip);
        });

        it('a multi-disk zip', () => {
            const zip = good();
            zip.writeUInt16LE(1, zip.length - 22 + 4);
            refused(zip);
        });
    });
});
