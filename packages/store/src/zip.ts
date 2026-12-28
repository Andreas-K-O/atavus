// Minimal zip writer and reader (no dependencies): what the GEDCOM 7 zip
// (.gdz) and the Atavus archive need. UTF-8 names, deflate or stored, ZIP64 for
// archives over 4 GB or 65,535 files. Files are written one at a time, so an
// archive of thousands of photos never has to fit in memory.

import { closeSync, createReadStream, createWriteStream, openSync, readSync, writeSync, fstatSync } from "node:fs";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32, createInflateRaw, deflateRawSync, inflateRawSync } from "node:zlib";

const MAX32 = 0xffffffff;
const MAX16 = 0xffff;

/** Already-compressed files gain nothing from deflate. */
const STORED = /\.(jpe?g|png|gif|webp|heic|avif|mp4|mov|m4v|mp3|m4a|zip|gz|gdz|gpkg|pdf|docx|xlsx)$/i;

interface CentralEntry { name: Buffer; crc: number; csize: number; size: number; method: number; offset: number; time: number; date: number }

function dosTime(d: Date) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export class ZipWriter {
  /** Without a file it is kept in memory: bytes(). */
  private fd?: number;
  private kept: Buffer[] = [];
  private pos = 0;
  private entries: CentralEntry[] = [];
  private names = new Set<string>();

  constructor(readonly file?: string) {
    if (file !== undefined) this.fd = openSync(file, "w");
  }

  private write(b: Buffer) {
    if (this.fd === undefined) { this.kept.push(b); this.pos += b.length; return; }
    let off = 0;
    while (off < b.length) off += writeSync(this.fd, b, off, b.length - off);
    this.pos += b.length;
  }

  /** Add one file. Names use "/" and must be unique. */
  add(name: string, data: Buffer | string, opts: { compress?: boolean; mtime?: Date } = {}) {
    if (this.names.has(name)) throw new Error(`Twice in the archive: ${name}`);
    this.names.add(name);
    const body = typeof data === "string" ? Buffer.from(data, "utf8") : data;
    const compress = opts.compress ?? !STORED.test(name);
    let out = compress ? deflateRawSync(body, { level: 6 }) : body;
    let method = compress ? 8 : 0;
    if (compress && out.length >= body.length) { out = body; method = 0; }
    const crc = crc32(body);
    const nameBuf = Buffer.from(name, "utf8");
    const { time, date } = dosTime(opts.mtime ?? new Date());
    const offset = this.pos;
    const big = body.length >= MAX32 || out.length >= MAX32;
    const extra = big ? Buffer.alloc(20) : Buffer.alloc(0);
    if (big) { extra.writeUInt16LE(1, 0); extra.writeUInt16LE(16, 2); extra.writeBigUInt64LE(BigInt(body.length), 4); extra.writeBigUInt64LE(BigInt(out.length), 12); }
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(big ? 45 : 20, 4);
    h.writeUInt16LE(0x0800, 6); // UTF-8 names
    h.writeUInt16LE(method, 8);
    h.writeUInt16LE(time, 10);
    h.writeUInt16LE(date, 12);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(big ? MAX32 : out.length, 18);
    h.writeUInt32LE(big ? MAX32 : body.length, 22);
    h.writeUInt16LE(nameBuf.length, 26);
    h.writeUInt16LE(extra.length, 28);
    this.write(h); this.write(nameBuf); this.write(extra); this.write(out);
    this.entries.push({ name: nameBuf, crc, csize: out.length, size: body.length, method, offset, time, date });
  }

  /** Write the central directory and close the file. Returns the archive size. */
  close(): number {
    const cdStart = this.pos;
    for (const e of this.entries) {
      const z64: Buffer[] = [];
      if (e.size >= MAX32) z64.push(u64(e.size));
      if (e.csize >= MAX32) z64.push(u64(e.csize));
      if (e.offset >= MAX32) z64.push(u64(e.offset));
      const extra = z64.length ? Buffer.concat([u16(1), u16(z64.length * 8), ...z64]) : Buffer.alloc(0);
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(0x0300 | (z64.length ? 45 : 20), 4); // made by: unix
      h.writeUInt16LE(z64.length ? 45 : 20, 6);
      h.writeUInt16LE(0x0800, 8);
      h.writeUInt16LE(e.method, 10);
      h.writeUInt16LE(e.time, 12);
      h.writeUInt16LE(e.date, 14);
      h.writeUInt32LE(e.crc, 16);
      h.writeUInt32LE(Math.min(e.csize, MAX32), 20);
      h.writeUInt32LE(Math.min(e.size, MAX32), 24);
      h.writeUInt16LE(e.name.length, 28);
      h.writeUInt16LE(extra.length, 30);
      h.writeUInt32LE((0o100644 << 16) >>> 0, 38); // a regular file, rw-r--r--
      h.writeUInt32LE(Math.min(e.offset, MAX32), 42);
      this.write(h); this.write(e.name); this.write(extra);
    }
    const cdSize = this.pos - cdStart;
    const n = this.entries.length;
    if (n >= MAX16 || cdStart >= MAX32 || cdSize >= MAX32) {
      const z64At = this.pos;
      const r = Buffer.alloc(56);
      r.writeUInt32LE(0x06064b50, 0);
      r.writeBigUInt64LE(44n, 4);
      r.writeUInt16LE(45, 12); r.writeUInt16LE(45, 14);
      r.writeBigUInt64LE(BigInt(n), 24); r.writeBigUInt64LE(BigInt(n), 32);
      r.writeBigUInt64LE(BigInt(cdSize), 40); r.writeBigUInt64LE(BigInt(cdStart), 48);
      const l = Buffer.alloc(20);
      l.writeUInt32LE(0x07064b50, 0); l.writeBigUInt64LE(BigInt(z64At), 8); l.writeUInt32LE(1, 16);
      this.write(r); this.write(l);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Math.min(n, MAX16), 8);
    end.writeUInt16LE(Math.min(n, MAX16), 10);
    end.writeUInt32LE(Math.min(cdSize, MAX32), 12);
    end.writeUInt32LE(Math.min(cdStart, MAX32), 16);
    this.write(end);
    if (this.fd !== undefined) closeSync(this.fd);
    return this.pos;
  }

  /** The closed archive, when it has no file. */
  bytes(): Buffer { return Buffer.concat(this.kept); }

  /** Give up: close the file without finishing it. */
  abort() { try { if (this.fd !== undefined) closeSync(this.fd); } catch { /* already closed */ } }
}

const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };

export interface ZipEntry { name: string; size: number; csize: number; crc: number; method: number; offset: number }

/** Reads a zip file's directory; files are read one at a time, on demand. */
export class ZipReader {
  private fd: number;
  readonly entries = new Map<string, ZipEntry>();

  constructor(readonly file: string) {
    this.fd = openSync(file, "r");
    try { this.readDirectory(); } catch (e) { closeSync(this.fd); throw e; }
  }

  private read(pos: number, len: number): Buffer {
    const b = Buffer.alloc(len);
    let got = 0;
    while (got < len) {
      const n = readSync(this.fd, b, got, len - got, pos + got);
      if (!n) throw new Error("Zip file ends too early");
      got += n;
    }
    return b;
  }

  private readDirectory() {
    const size = fstatSync(this.fd).size;
    const tail = this.read(Math.max(0, size - 65557), Math.min(size, 65557));
    let at = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { at = i; break; }
    if (at < 0) throw new Error("Not a zip file");
    let n = tail.readUInt16LE(at + 10);
    let cdSize = tail.readUInt32LE(at + 12);
    let cdStart = tail.readUInt32LE(at + 16);
    if (at >= 20 && tail.readUInt32LE(at - 20) === 0x07064b50) {
      const z = this.read(Number(tail.readBigUInt64LE(at - 12)), 56);
      if (z.readUInt32LE(0) === 0x06064b50) {
        n = Number(z.readBigUInt64LE(32)); cdSize = Number(z.readBigUInt64LE(40)); cdStart = Number(z.readBigUInt64LE(48));
      }
    }
    const cd = this.read(cdStart, cdSize);
    let p = 0;
    for (let i = 0; i < n; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error("Zip directory is damaged");
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      const crc = cd.readUInt32LE(p + 16);
      let csize = cd.readUInt32LE(p + 20), size = cd.readUInt32LE(p + 24);
      const nl = cd.readUInt16LE(p + 28), el = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32);
      let offset = cd.readUInt32LE(p + 42);
      const nameBuf = cd.subarray(p + 46, p + 46 + nl);
      const name = (flags & 0x0800 ? nameBuf.toString("utf8") : nameBuf.toString("latin1"));
      let e = p + 46 + nl;
      const eEnd = e + el;
      while (e + 4 <= eEnd) {
        const id = cd.readUInt16LE(e), len = cd.readUInt16LE(e + 2);
        if (id === 1) {
          let q = e + 4;
          if (size === MAX32) { size = Number(cd.readBigUInt64LE(q)); q += 8; }
          if (csize === MAX32) { csize = Number(cd.readBigUInt64LE(q)); q += 8; }
          if (offset === MAX32) { offset = Number(cd.readBigUInt64LE(q)); q += 8; }
        }
        e += 4 + len;
      }
      p = eEnd + cl;
      if (!name.endsWith("/")) this.entries.set(name, { name, size, csize, crc, method, offset });
    }
  }

  /** A file's contents, checked against its CRC. */
  get(name: string): Buffer | undefined {
    const e = this.entries.get(name);
    if (!e) return undefined;
    const h = this.read(e.offset, 30);
    if (h.readUInt32LE(0) !== 0x04034b50) throw new Error(`Zip entry ${name} is damaged`);
    const start = e.offset + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
    const raw = this.read(start, e.csize);
    const data = e.method === 0 ? raw : e.method === 8 ? inflateRawSync(raw) : undefined;
    if (!data) throw new Error(`Zip entry ${name}: compression method ${e.method} is not supported`);
    if (data.length !== e.size || crc32(data) !== e.crc) throw new Error(`Zip entry ${name} is damaged (checksum)`);
    return data;
  }

  /** Write one file out without holding it in memory; checked against its CRC. */
  async extract(name: string, to: string, signal?: AbortSignal): Promise<void> {
    const e = this.entries.get(name);
    if (!e) throw new Error(`Not in the zip file: ${name}`);
    const h = this.read(e.offset, 30);
    if (h.readUInt32LE(0) !== 0x04034b50) throw new Error(`Zip entry ${name} is damaged`);
    if (e.method !== 0 && e.method !== 8) throw new Error(`Zip entry ${name}: compression method ${e.method} is not supported`);
    const start = e.offset + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
    let crc = 0, size = 0;
    const check = new Transform({
      transform(b: Buffer, _enc, done) { crc = crc32(b, crc); size += b.length; if (size > e.size) done(new Error(`Zip entry ${name} is damaged (size)`)); else done(null, b); },
    });
    const from = createReadStream(this.file, { start, end: start + e.csize - 1 }), out = createWriteStream(to);
    if (e.method === 8) await pipeline(from, createInflateRaw(), check, out, { signal }); else await pipeline(from, check, out, { signal });
    if (size !== e.size || crc !== e.crc) throw new Error(`Zip entry ${name} is damaged (checksum)`);
  }

  close() { closeSync(this.fd); }
}
