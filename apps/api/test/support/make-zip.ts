/**
 * TEST ONLY. Builds a small zip (stored, no compression) with the sizes the test wants the central directory to state, so the
 * unpacked-size check can be tested without a real 50 MB file. `declaredSize` is what the directory says an entry unpacks to
 * (default: the real length of `data`); with `zip64`, the 4-byte size field is 0xFFFFFFFF and the real value is in the zip64 extra field.
 */
export type ZipEntrySpec = { name: string; data?: Buffer; declaredSize?: number; zip64?: boolean };
export type ZipOptions = { comment?: Buffer; zip64EndRecord?: boolean };

export function makeZip(entries: readonly ZipEntrySpec[], options: ZipOptions = {}): Buffer {
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const data = entry.data ?? Buffer.alloc(0);
    const size = entry.declaredSize ?? data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt32LE(data.length, 20);
    let extra = Buffer.alloc(0);
    if (entry.zip64) {
      header.writeUInt32LE(0xffffffff, 24);
      extra = Buffer.alloc(12);
      extra.writeUInt16LE(0x0001, 0);
      extra.writeUInt16LE(8, 2);
      extra.writeBigUInt64LE(BigInt(size), 4);
    } else {
      header.writeUInt32LE(size, 24);
    }
    header.writeUInt16LE(name.length, 28);
    header.writeUInt16LE(extra.length, 30);
    header.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    directory.push(header, name, extra);
    offset += local.length + name.length + data.length;
  }
  const body = Buffer.concat(locals);
  const central = Buffer.concat(directory);
  const comment = options.comment ?? Buffer.alloc(0);
  const parts: Buffer[] = [body, central];
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(comment.length, 20);
  if (options.zip64EndRecord) {
    const zip64Start = body.length + central.length;
    const record = Buffer.alloc(56);
    record.writeUInt32LE(0x06064b50, 0);
    record.writeBigUInt64LE(44n, 4);
    record.writeBigUInt64LE(BigInt(entries.length), 24);
    record.writeBigUInt64LE(BigInt(entries.length), 32);
    record.writeBigUInt64LE(BigInt(central.length), 40);
    record.writeBigUInt64LE(BigInt(body.length), 48);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(zip64Start), 8);
    locator.writeUInt32LE(1, 16);
    parts.push(record, locator);
    end.writeUInt16LE(0xffff, 8);
    end.writeUInt16LE(0xffff, 10);
    end.writeUInt32LE(0xffffffff, 12);
    end.writeUInt32LE(0xffffffff, 16);
  } else {
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(central.length, 12);
    end.writeUInt32LE(body.length, 16);
  }
  parts.push(end, comment);
  return Buffer.concat(parts);
}
