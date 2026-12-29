// Streaming reader for (gzipped) tar archives, as Gramps writes .gpkg files:
// ustar, GNU long names and PAX headers (UTF-8 names). Each file is handed to
// `onFile` as one buffer; a Gramps package holds photos of a few MB at most.

import { createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream";
import { createGunzip, createGzip } from "node:zlib";

export interface TarEntry {
  name: string;
  size: number;
  data: Buffer;
}

function str(b: Buffer, start: number, len: number): string {
  const s = b.subarray(start, start + len);
  const z = s.indexOf(0);
  return s.subarray(0, z < 0 ? s.length : z).toString("utf8");
}

function octal(b: Buffer, start: number, len: number): number {
  if (b[start]! & 0x80) {
    // base-256 (GNU) for very large sizes
    let n = 0;
    for (let i = start + 1; i < start + len; i++) n = n * 256 + b[i]!;
    return n;
  }
  const s = str(b, start, len).trim();
  return s ? parseInt(s, 8) : 0;
}

function paxRecords(data: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < data.length) {
    const sp = data.indexOf(0x20, i);
    if (sp < 0) break;
    const len = parseInt(data.subarray(i, sp).toString(), 10);
    if (!len) break;
    const rec = data.subarray(sp + 1, i + len - 1).toString("utf8"); // without trailing \n
    const eq = rec.indexOf("=");
    if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1);
    i += len;
  }
  return out;
}

/** Read a .tar or .tar.gz file, calling onFile for every regular file. */
export async function readTar(file: string, onFile: (e: TarEntry) => void | Promise<void>, onRead?: (bytes: number) => void): Promise<void> {
  const head = await new Promise<Buffer>((resolve, reject) => {
    const s = createReadStream(file, { start: 0, end: 1 });
    const parts: Buffer[] = [];
    s.on("data", (d) => parts.push(d as Buffer)).on("close", () => resolve(Buffer.concat(parts))).on("error", reject);
  });
  const raw = createReadStream(file, { highWaterMark: 1 << 20 });
  // pipeline, not pipe: an error on the one side ends the other too
  const stream = head[0] === 0x1f && head[1] === 0x8b ? pipeline(raw, createGunzip({ chunkSize: 1 << 20 }), () => {}) : raw;
  try { await readEntries(stream, onFile, () => onRead?.(raw.bytesRead)); } finally {
    // reading stops at the end mark, before the end of the file. Windows can't replace a file that is still open
    raw.destroy();
    if (!raw.closed) await new Promise<void>((r) => raw.once("close", () => r()).on("error", () => {})); // stopping early is no error here
  }
}

async function readEntries(stream: AsyncIterable<Buffer>, onFile: (e: TarEntry) => void | Promise<void>, onRead: () => void): Promise<void> {
  let buf: Buffer = Buffer.alloc(0);
  let longName: string | undefined;
  let pax: Record<string, string> = {};
  // current entry being collected
  let want = 0; // bytes of data still to read (incl. padding)
  let entry: { name: string; size: number; type: string; parts: Buffer[]; got: number } | undefined;
  let zeroBlocks = 0;

  const finishEntry = async () => {
    const e = entry!;
    entry = undefined;
    const data = Buffer.concat(e.parts).subarray(0, e.size);
    if (e.type === "L") longName = data.toString("utf8").replace(/\0+$/, "");
    else if (e.type === "x") pax = paxRecords(data);
    else if (e.type === "0" || e.type === "\0" || e.type === "" || e.type === "7") {
      await onFile({ name: e.name, size: e.size, data });
    }
  };

  for await (const chunk of stream) {
    onRead();
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    let off = 0;
    while (true) {
      if (entry) {
        const take = Math.min(want, buf.length - off);
        if (take <= 0) break;
        const room = entry.size - entry.got;
        if (room > 0) entry.parts.push(buf.subarray(off, off + Math.min(take, room)));
        entry.got += take;
        want -= take;
        off += take;
        if (want === 0) await finishEntry();
        continue;
      }
      if (buf.length - off < 512) break;
      const h = buf.subarray(off, off + 512);
      off += 512;
      if (h.every((x) => x === 0)) { if (++zeroBlocks >= 2) return; continue; }
      zeroBlocks = 0;
      const type = String.fromCharCode(h[156]!);
      const size = octal(h, 124, 12);
      const prefix = str(h, 257, 6).startsWith("ustar") ? str(h, 345, 155) : "";
      let name = (prefix ? `${prefix}/` : "") + str(h, 0, 100);
      if (pax.path) name = pax.path;
      if (longName && type !== "L" && type !== "x") name = longName;
      const realSize = pax.size && type !== "x" && type !== "L" ? Number(pax.size) : size;
      if (type !== "L" && type !== "x" && type !== "g") { longName = undefined; pax = {}; }
      entry = { name, size: realSize, type, parts: [], got: 0 };
      want = Math.ceil(realSize / 512) * 512;
      if (want === 0) await finishEntry();
    }
    buf = off < buf.length ? Buffer.from(buf.subarray(off)) : Buffer.alloc(0);
  }
  if (entry) throw new Error(`Archive ends inside ${entry.name}`);
}

// ---------------------------------------------------------------- writing

/** Writes a gzipped tar (ustar, with PAX headers for long or non-ASCII names), as Gramps reads .gpkg files. */
export class TarGzWriter {
  private gz = createGzip({ level: 1 }); // photos are already compressed: more effort buys little
  private out: import("node:fs").WriteStream;
  private done: Promise<void>;

  constructor(readonly file: string) {
    this.out = createWriteStream(file);
    this.gz.pipe(this.out);
    this.done = new Promise((res, rej) => { this.out.on("error", rej); this.gz.on("error", rej); this.out.on("close", () => res()); });
    this.done.catch(() => {}); // it is told by add() and close(). Without this, an error before then would stop the whole program
  }

  private async push(b: Buffer) {
    if (!this.gz.write(b)) await Promise.race([new Promise<void>((r) => this.gz.once("drain", () => r())), this.done]);
  }

  private header(name: string, size: number, type: string, mtime: number): Buffer {
    const h = Buffer.alloc(512);
    h.write(name.slice(0, 99), 0, "ascii");
    h.write("0000644\0", 100, "ascii");
    h.write("0000000\0", 108, "ascii");
    h.write("0000000\0", 116, "ascii");
    h.write(`${size.toString(8).padStart(11, "0")}\0`, 124, "ascii");
    h.write(`${mtime.toString(8).padStart(11, "0")}\0`, 136, "ascii");
    h.write("        ", 148, "ascii");
    h.write(type, 156, "ascii");
    h.write("ustar\0" + "00", 257, "ascii");
    let sum = 0;
    for (const x of h) sum += x;
    h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
    return h;
  }

  async add(name: string, data: Buffer | string, mtime = new Date()) {
    const body = typeof data === "string" ? Buffer.from(data, "utf8") : data;
    const t = Math.floor(mtime.getTime() / 1000);
    if (!/^[\x20-\x7e]*$/.test(name) || name.length > 99 || body.length > 0o77777777777) {
      // PAX extended header: "<len> path=<name>\n", where len counts the whole record
      const recs = [`path=${name}`, ...(body.length > 0o77777777777 ? [`size=${body.length}`] : [])].map((kv) => {
        let len = Buffer.byteLength(kv) + 3;
        while (String(len).length + Buffer.byteLength(kv) + 2 !== len) len = String(len).length + Buffer.byteLength(kv) + 2;
        return `${len} ${kv}\n`;
      }).join("");
      const pax = Buffer.from(recs, "utf8");
      await this.push(this.header("PaxHeader", pax.length, "x", t));
      await this.push(pad(pax));
    }
    const ascii = name.replace(/[^\x20-\x7e]/g, "_");
    await this.push(this.header(ascii.length > 99 ? ascii.slice(-99) : ascii, Math.min(body.length, 0o77777777777), "0", t));
    await this.push(pad(body));
  }

  /** Finish the archive (two empty blocks) and close the file. */
  async close(): Promise<void> {
    await this.push(Buffer.alloc(1024));
    this.gz.end();
    await this.done;
  }
}

const pad = (b: Buffer) => (b.length % 512 ? Buffer.concat([b, Buffer.alloc(512 - (b.length % 512))]) : b);
