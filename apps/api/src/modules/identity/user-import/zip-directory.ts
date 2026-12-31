/**
 * Reads the central directory of a zip (an .xlsx is a zip) and nothing else: how many entries it has and how many bytes they
 * unpack to, as the directory states them. It does not unpack, so a file that would unpack to gigabytes costs a few reads.
 *
 * It is the check before ExcelJS loads a file. ExcelJS (JSZip inside) unpacks every entry into memory, so a 5 MB file that
 * honestly unpacks to 5 GB would take the API process down. The sizes are the ones the file states about itself. A file made to
 * lie (a directory that says 100 bytes for an entry that really unpacks to 512 MB) is not stopped here: JSZip compares the real
 * size of an entry with the stated one only when it has unpacked the entry, and then fails (measured: 512 MB of zeros stated as
 * 100 bytes raised the process memory by about 300 MB before the error). Stopping that needs an inflate with a byte cap per entry.
 *
 * Format notes (APPNOTE.TXT): the end-of-central-directory record (EOCD, "PK\5\6", 22 bytes + a comment of up to 65,535 bytes) is
 * at the end of the file; a zip64 file also has a locator ("PK\6\7", 20 bytes) right before it that points to the zip64 EOCD
 * ("PK\6\6"); every central directory header ("PK\1\2", 46 bytes + name + extra + comment) states the uncompressed size, in the
 * zip64 extra field (id 1) when the 4-byte field is 0xFFFFFFFF.
 */

export type ZipDirectory = { entries: number; unpackedBytes: number };

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
const HEADER_SIGNATURE = 0x02014b50;
const DIGITAL_SIGNATURE = 0x05054b50;
const EOCD_SIZE = 22;
const ZIP64_LOCATOR_SIZE = 20;
const HEADER_SIZE = 46;
const MAX_COMMENT = 0xffff;
const MAX_16 = 0xffff;
const MAX_32 = 0xffffffff;

/** A zip whose directory cannot be read: not a zip, cut off, or inconsistent. Carries no detail on purpose. */
export class ZipDirectoryError extends Error {
    constructor() {
        super('The zip directory cannot be read.');
        this.name = 'ZipDirectoryError';
    }
}

/** A 64-bit number from the buffer as a safe number; a value above 2^53 is far over any limit, so it counts as the largest safe number. */
function readUInt64(buffer: Buffer, offset: number): number {
    const value = buffer.readBigUInt64LE(offset);
    return value > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(value);
}

function findEndRecord(buffer: Buffer): number {
    const last = buffer.length - EOCD_SIZE;
    const first = Math.max(0, last - MAX_COMMENT);
    for (let at = last; at >= first; at--) {
        if (buffer.readUInt32LE(at) !== EOCD_SIGNATURE) continue;
        // The comment length at the end of the record must reach exactly the end of the file; a "PK\5\6" inside a comment does not.
        if (at + EOCD_SIZE + buffer.readUInt16LE(at + 20) === buffer.length) return at;
    }
    throw new ZipDirectoryError();
}

/**
 * The number of entries and their total unpacked size, from the central directory. Throws ZipDirectoryError when the buffer is not
 * a readable zip. A multi-disk zip is refused (an .xlsx is never one).
 */
export function readZipDirectory(buffer: Buffer): ZipDirectory {
    if (buffer.length < EOCD_SIZE) throw new ZipDirectoryError();
    const eocd = findEndRecord(buffer);
    const disk = buffer.readUInt16LE(eocd + 4);
    const directoryDisk = buffer.readUInt16LE(eocd + 6);
    let entries = buffer.readUInt16LE(eocd + 10);
    let directorySize = buffer.readUInt32LE(eocd + 12);
    let directoryStart = buffer.readUInt32LE(eocd + 16);
    if (disk !== 0 || directoryDisk !== 0) throw new ZipDirectoryError();

    if (entries === MAX_16 || directorySize === MAX_32 || directoryStart === MAX_32) {
        const locator = eocd - ZIP64_LOCATOR_SIZE;
        if (locator < 0 || buffer.readUInt32LE(locator) !== ZIP64_LOCATOR_SIGNATURE) throw new ZipDirectoryError();
        const zip64 = readUInt64(buffer, locator + 8);
        if (zip64 + 56 > buffer.length || buffer.readUInt32LE(zip64) !== ZIP64_EOCD_SIGNATURE) throw new ZipDirectoryError();
        entries = readUInt64(buffer, zip64 + 32);
        directorySize = readUInt64(buffer, zip64 + 40);
        directoryStart = readUInt64(buffer, zip64 + 48);
    }
    if (directoryStart + directorySize > eocd) throw new ZipDirectoryError();

    let unpackedBytes = 0;
    let at = directoryStart;
    const end = directoryStart + directorySize;
    // A claim of millions of entries ends at the first header that does not fit: each one needs 46 bytes of the buffer (5 MB at most).
    for (let seen = 0; seen < entries; seen++) {
        if (at + HEADER_SIZE > end || buffer.readUInt32LE(at) !== HEADER_SIGNATURE) throw new ZipDirectoryError();
        let size = buffer.readUInt32LE(at + 24);
        const nameLength = buffer.readUInt16LE(at + 28);
        const extraLength = buffer.readUInt16LE(at + 30);
        const commentLength = buffer.readUInt16LE(at + 32);
        const next = at + HEADER_SIZE + nameLength + extraLength + commentLength;
        if (next > end) throw new ZipDirectoryError();

        if (size === MAX_32) {
            // The real size is the first 8-byte value of the zip64 extra field.
            let extra = at + HEADER_SIZE + nameLength;
            const extraEnd = extra + extraLength;
            let found = false;
            while (extra + 4 <= extraEnd) {
                const id = buffer.readUInt16LE(extra);
                const length = buffer.readUInt16LE(extra + 2);
                if (extra + 4 + length > extraEnd) throw new ZipDirectoryError();
                if (id === 0x0001) {
                    if (length < 8) throw new ZipDirectoryError();
                    size = readUInt64(buffer, extra + 4);
                    found = true;
                    break;
                }
                extra += 4 + length;
            }
            if (!found) throw new ZipDirectoryError();
        }
        unpackedBytes += size;
        at = next;
    }
    // The directory ends with the last header, or with the optional digital signature record that APPNOTE allows there.
    if (at !== end && !(end - at >= 6 && buffer.readUInt32LE(at) === DIGITAL_SIGNATURE)) throw new ZipDirectoryError();
    return { entries, unpackedBytes };
}
