// Place lists: one file per country from GeoNames, downloaded by the user's
// own app when they ask for it. One folder, shared by all trees.

import { did } from "@atavus/model";
import { randomBytes } from "node:crypto";
import { createWriteStream, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { LIST_KB } from "@atavus/geo";
import { ZipReader } from "@atavus/store";

export const SOURCE = "https://download.geonames.org/export/dump/";
/** The towns of the whole world in one list, for countries without a list of their own. */
export const TOWNS = "towns";
const FILE_OF = (code: string) => (code === TOWNS ? "cities500" : code);
export const SIZES = LIST_KB as Record<string, number>;
/** A server that says nothing for this long is given up. */
const PATIENCE = 60_000;

/** Something the user can do something about. */
export class ListError extends Error {}

export interface ListJob { code: string; step: "download" | "unpack"; got: number; total: number; left: number }
/** How the last downloads or update went. */
export interface LastRun { added: string[]; same: string[]; failed: { code: string; error: string }[]; cancelled: boolean }

export class ListFolder {
  private queue: { code: string; newer: boolean }[] = [];
  private job?: ListJob;
  private stop?: AbortController;
  private running?: Promise<void>;
  last: LastRun | null = null;
  /** The trees that may be reading a list; each stops when called. */
  readonly readers = new Set<() => Promise<void>>();

  constructor(readonly dir: string) {}

  async close() { this.cancel(); await this.running; }
  private async letGo() { await Promise.all([...this.readers].map((r) => r())); }

  file(code: string) { return join(this.dir, `${FILE_OF(code)}.txt`); }
  /** The lists that are here, by country. */
  here(): Map<string, { at: Date; stamp: string }> {
    let names: string[];
    try { names = readdirSync(this.dir); } catch { return new Map(); }
    const out = new Map<string, { at: Date; stamp: string }>();
    // the towns first, then by country: Linux gives the files in no order
    for (const n of names.sort((a, b) => +(b === "cities500.txt") - +(a === "cities500.txt") || (a < b ? -1 : 1))) {
      const code = n === "cities500.txt" ? TOWNS : /^([A-Z]{2})\.txt$/.exec(n)?.[1];
      if (!code || !(code in SIZES)) continue;
      const st = statSync(join(this.dir, n));
      if (st.isFile() && st.size) out.set(code, { at: st.mtime, stamp: `${st.size}.${Math.round(st.mtimeMs)}` });
    }
    return out;
  }

  // ---------------------------------------------------------------- where they come from

  private get settings() { return join(this.dir, "source.json"); }
  source(): string {
    try { const s = (JSON.parse(readFileSync(this.settings, "utf8")) as { source?: unknown }).source; if (typeof s === "string") return s; } catch { /* not changed */ }
    return SOURCE;
  }
  setSource(source: string | null) {
    if (source === null || (typeof source === "string" && (!source.trim() || source.trim() === SOURCE))) { rmSync(this.settings, { force: true }); return; }
    let u: URL | undefined;
    try { u = new URL(source.trim()); } catch { /* said below */ }
    if (!u || !/^https?:$/.test(u.protocol) || u.username || u.search || u.hash) throw new ListError(did("Give a web address that starts with https://, such as https://example.org/lists/"));
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.settings, JSON.stringify({ source: u.href.endsWith("/") ? u.href : `${u.href}/` }));
  }

  // ---------------------------------------------------------------- downloading and updating

  download(codes: unknown) {
    if (!Array.isArray(codes) || !codes.length || codes.length > 300 || codes.some((c) => typeof c !== "string" || !Object.hasOwn(SIZES, c))) throw new ListError(did("Choose the countries to download."));
    this.add([...new Set(codes as string[])].map((code) => ({ code, newer: false })));
  }
  /** Fetch the lists that are here again, where there is a newer one. */
  update() {
    const here = [...this.here().keys()];
    if (!here.length) throw new ListError(did("There are no lists to update yet."));
    this.add(here.map((code) => ({ code, newer: true })));
  }
  /** What is being downloaded now. */
  get now() { return this.job ? { ...this.job, left: this.queue.length } : null; }
  cancel() { this.queue = []; if (this.stop && this.last) this.last.cancelled = true; this.stop?.abort(); }

  private add(items: { code: string; newer: boolean }[]) {
    for (const i of items) if (this.job?.code !== i.code && !this.queue.some((q) => q.code === i.code)) this.queue.push(i);
    this.running ??= this.work().finally(() => { this.running = undefined; });
  }

  private async work() {
    const last: LastRun = (this.last = { added: [], same: [], failed: [], cancelled: false });
    const stop = (this.stop = new AbortController());
    try {
      mkdirSync(this.dir, { recursive: true });
      // what an earlier download left behind when the app was closed
      for (const n of readdirSync(this.dir)) if (/^(cities500|[A-Z]{2})\.[0-9a-f]{12}\.(zip|txt)\.part$/.test(n)) rmSync(join(this.dir, n), { force: true });
      for (let next = this.queue.shift(); next; next = this.queue.shift()) {
        this.job = { code: next.code, step: "download", got: 0, total: 0, left: 0 };
        try { (await this.fetch(next.code, next.newer, stop.signal) ? last.added : last.same).push(next.code); } catch (e) {
          if (stop.signal.aborted) break;
          last.failed.push({ code: next.code, error: said(e) });
        }
      }
    } catch (e) { last.failed.push({ code: this.job?.code ?? TOWNS, error: said(e) }); } finally { this.queue = []; this.job = undefined; this.stop = undefined; }
  }

  /** False when the list that is here is the newest. */
  private async fetch(code: string, newer: boolean, signal: AbortSignal): Promise<boolean> {
    const name = FILE_OF(code), had = newer ? this.here().get(code)?.at : undefined, zip = this.part(name, "zip"), job = this.job!;
    // given up when nothing comes for a while, however long the whole takes
    const quiet = new AbortController(), either = AbortSignal.any([signal, quiet.signal]);
    let timer = setTimeout(() => quiet.abort(), PATIENCE);
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(), PATIENCE); };
    try {
      const r = await fetch(`${this.source()}${name}.zip`, { signal: either, headers: had ? { "if-modified-since": had.toUTCString() } : {} });
      const at = new Date(r.headers.get("last-modified") ?? Date.now());
      if (r.status === 304 || (r.ok && had && r.headers.has("last-modified") && Math.floor(at.getTime() / 1000) <= Math.floor(had.getTime() / 1000))) { await r.body?.cancel(); return false; }
      if (!r.ok || !r.body) { await r.body?.cancel(); throw new ListError(r.status === 404 ? did("There is no such list at this address.") : did("The server answered with an error ({status}).", { status: String(r.status) })); }
      job.total = Number(r.headers.get("content-length")) || SIZES[code]! * 1024;
      const seen = new Transform({ transform(b: Buffer, _enc, done) { job.got += b.length; alive(); done(null, b); } });
      await pipeline(Readable.fromWeb(r.body as never), seen, createWriteStream(zip), { signal: either });
      clearTimeout(timer);
      job.step = "unpack";
      await this.unpack(zip, code, at, signal);
      return true;
    } catch (e) {
      if (quiet.signal.aborted && !signal.aborted) throw new ListError(did("The server stopped answering."));
      throw e;
    } finally { clearTimeout(timer); rmSync(zip, { force: true }); }
  }

  private part(name: string, ext: string) { return join(this.dir, `${name}.${randomBytes(6).toString("hex")}.${ext}.part`); }

  /** Take the list out of its zip file, see that it is one, and put it in place of the old one. */
  private async unpack(zip: string, code: string, at: Date, signal?: AbortSignal) {
    const name = FILE_OF(code), txt = this.part(name, "txt");
    try {
      let z: ZipReader;
      try { z = new ZipReader(zip); } catch { throw new ListError(did("This is not a zip file that can be read.")); }
      try { await z.extract(`${name}.txt`, txt, signal); } catch (e) { if (signal?.aborted || (e as NodeJS.ErrnoException).code === "ENOSPC") throw e; throw new ListError(did("The zip file is damaged, or has no list in it.")); } finally { z.close(); }
      await this.place(txt, code, at);
    } finally { rmSync(txt, { force: true }); }
  }
  private async place(txt: string, code: string, at: Date) {
    const f = await open(txt), head = Buffer.alloc(20_000);
    let first: string[];
    try { const { bytesRead } = await f.read(head, 0, head.length, 0); first = head.subarray(0, bytesRead).toString("utf8").split("\n")[0]!.split("\t"); } finally { await f.close(); }
    if (first.length < 15 || !/^\d+$/.test(first[0]!) || (code !== TOWNS && first[8] !== code)) throw new ListError(did("This is not a GeoNames list of places."));
    utimesSync(txt, at, at);
    await this.letGo(); // a list being read can't be replaced on Windows
    renameSync(txt, this.file(code));
  }

  /** A list the user has as a file: XX.zip or XX.txt, as GeoNames calls them. */
  async load(name: string, body: Buffer, date: number): Promise<string> {
    const m = /(?:^|[\\/])(cities500|[A-Za-z]{2})(?: ?\(\d+\))?\.(zip|txt)$/i.exec(name), code = m && (m[1]!.length > 2 ? TOWNS : m[1]!.toUpperCase());
    if (!m || !code || !(code in SIZES)) throw new ListError(did("The file should be called as at GeoNames: two letters for the country, such as US.zip, or cities500.zip."));
    if (this.job?.code === code) throw new ListError(did("This list is being downloaded right now."));
    mkdirSync(this.dir, { recursive: true });
    const at = Number.isFinite(date) && date > 0 && date <= Date.now() ? new Date(date) : new Date(), ext = m[2]!.toLowerCase(), tmp = this.part(FILE_OF(code), ext);
    try {
      writeFileSync(tmp, body);
      if (ext === "zip") await this.unpack(tmp, code, at); else await this.place(tmp, code, at);
    } finally { rmSync(tmp, { force: true }); }
    return code;
  }

  async remove(code: string) {
    if (!this.here().has(code)) throw new ListError(did("This list is not here."));
    if (this.job?.code === code) throw new ListError(did("This list is being updated right now."));
    await this.letGo();
    rmSync(this.file(code), { force: true });
  }
}

/** What went wrong, in words for the user. */
export function said(e: unknown): string {
  if (e instanceof ListError) return e.message;
  const err = e as NodeJS.ErrnoException & { cause?: NodeJS.ErrnoException }, code = err?.code ?? err?.cause?.code;
  if (code === "ENOSPC") return did("The disk is full.");
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return did("The folder for place lists can't be written to.");
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return did("The server was not found. Is this computer online?");
  if (err?.message === "fetch failed" || err?.message === "terminated" || code === "ECONNRESET") return did("The connection failed. Try again in a while.");
  return err?.message ?? String(e);
}
