/** Minimal ZIP read / write (enough for .xlsx files). Server-only: uses node:zlib. */
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Build a ZIP archive from file name → contents. Files are deflated. */
export function writeZip(files: { name: string; data: Buffer | string }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  // DOS date/time of "now" (the value doesn't matter to readers, but must be valid).
  const d = new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();

  for (const f of files) {
    const raw = typeof f.data === 'string' ? Buffer.from(f.data, 'utf8') : f.data;
    const comp = deflateRawSync(raw);
    const name = Buffer.from(f.name, 'utf8');
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, comp);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4); // version made by
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(dosTime, 12);
    cen.writeUInt16LE(dosDate, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(raw.length, 24);
    cen.writeUInt16LE(name.length, 28);
    // extra, comment, disk, internal attrs, external attrs: 0
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += local.length + name.length + comp.length;
  }
  const cenBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cenBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cenBuf, end]);
}

export class ZipError extends Error {}

/** Limits on what an uploaded archive may unpack to: a small file can be made to expand to gigabytes. */
const MAX_ENTRIES = 2000;
const MAX_UNPACKED = 80 * 1024 * 1024;
const TOO_BIG = 'This spreadsheet is too large to open. Split it into smaller files.';
const DAMAGED = 'The .xlsx file is damaged';

/**
 * Open a ZIP archive: returns a reader that unpacks one file at a time (undefined when there is no
 * such file). Supports stored and deflated entries. Everything unpacked counts towards one limit.
 */
export function openZip(buf: Buffer): (name: string) => Buffer | undefined {
  // End of central directory: search backwards (a comment may follow it).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('This is not a valid .xlsx file');
  const count = buf.readUInt16LE(eocd + 10);
  if (count > MAX_ENTRIES) throw new ZipError(TOO_BIG);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map<string, { method: number; compSize: number; localOff: number }>();
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new ZipError(DAMAGED);
    const nameLen = buf.readUInt16LE(p + 28);
    entries.set(buf.toString('utf8', p + 46, p + 46 + nameLen), { method: buf.readUInt16LE(p + 10), compSize: buf.readUInt32LE(p + 20), localOff: buf.readUInt32LE(p + 42) });
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }

  let left = MAX_UNPACKED;
  return (name) => {
    const e = entries.get(name);
    if (!e) return undefined;
    if (e.localOff + 30 > buf.length || buf.readUInt32LE(e.localOff) !== 0x04034b50) throw new ZipError(DAMAGED);
    const start = e.localOff + 30 + buf.readUInt16LE(e.localOff + 26) + buf.readUInt16LE(e.localOff + 28);
    const data = buf.subarray(start, start + e.compSize);
    let out: Buffer;
    if (e.method === 0) out = data;
    else if (e.method === 8) {
      if (left <= 0) throw new ZipError(TOO_BIG);
      try {
        out = inflateRawSync(data, { maxOutputLength: left });
      } catch (err) {
        throw new ZipError((err as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? TOO_BIG : DAMAGED);
      }
    } else throw new ZipError('The .xlsx file uses an unsupported compression method');
    left -= out.length;
    if (left < 0) throw new ZipError(TOO_BIG);
    return out;
  };
}
