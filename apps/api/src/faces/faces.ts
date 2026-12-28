// Finding faces in the photos of a tree: when someone asks for it, or by itself
// for whatever is new. What is found is kept beside the tree (faces.json), by
// file; it can always be found again, so it is not in the tree or its backups.
// It is shown as suggestions (model/faces.ts). Only when the settings say so are
// the sure portraits used at once, as one change that can be undone.

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { did, EditError, faceCrop, faceRows, isPicture, largerRows, photoTagFacts, ROOMS, SURE, tagRows, turnedPath, type FaceRows, type FacesIn, type Id, type LargerRow, type Region, type Room, type TagFact, type TagRow } from "@atavus/model";
import type { TreeState } from "../tree-state";
import { working } from "../working";
import { NEW_TAGS } from "./new-tags";
import { Sizes } from "./sizes";

export interface FaceOptions { /** Look at new photos without being asked. */ auto: boolean; /** And use the portraits that are sure. */ use: boolean; room: Room }
export interface FaceStatus {
  options: FaceOptions; pictures: number; looked: number; /** Files that can't be read. */ unread: number; faces: number;
  run: { done: number; total: number } | null; error?: string;
  counts: { portraits: number; shown: number; several: number; turned: number; /** Places MyHeritage wrote down; and those of them to look at first. */ tags: number; doubtful: number; larger: number };
}
export type PhotoRows = FaceRows & { tags: TagRow[]; larger: LargerRow[] };

export interface PhotoFaces { looked: boolean; turn?: number; faces: { box: [number, number, number, number]; sure: boolean; region: Region }[] }

/** Threads when someone waits for it, and when it goes by itself. */
const THREADS = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2))), QUIET = 1;
/** Kept for the next photo this long. */
const IDLE = 20_000;
/** Goes up when the finding itself gets better: then everything is looked at again. */
const FINDER = 1;

export class Faces {
  private known = new Map<string, FacesIn | null>();
  private run?: { done: number; total: number; stopped: boolean; promise: Promise<void> };
  private error?: string;
  private closed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private free: Worker[] = [];
  private all = new Set<Worker>();
  private idle?: ReturnType<typeof setTimeout>;
  private rowsNow?: { key: string; rows: PhotoRows };
  private factsNow?: { version: number; facts: TagFact[] };
  private readonly sizes: Sizes;
  private found = 0;

  constructor(private readonly state: TreeState) {
    this.sizes = new Sizes(state.store.mediaDir);
    try {
      const f = JSON.parse(readFileSync(this.file, "utf8")) as { finder: number; files: Record<string, FacesIn | null> };
      if (f.finder === FINDER) this.known = new Map(Object.entries(f.files));
    } catch { /* nothing yet */ }
    state.onChanged = () => this.soon(1500);
    this.soon(3000);
    if (state.getSetting(NEW_TAGS) === "new") void this.bringTags().then(() => { if (!this.closed) state.setSetting(NEW_TAGS, null); }, () => undefined);
  }
  private get file() { return join(this.state.dir, "faces.json"); }
  private save() {
    try { writeFileSync(`${this.file}.tmp`, JSON.stringify({ finder: FINDER, files: Object.fromEntries(this.known) })); renameSync(`${this.file}.tmp`, this.file); } catch { /* it is found again */ }
  }

  options(): FaceOptions {
    const o = this.state.getSetting<Partial<FaceOptions>>("faces");
    return { auto: o?.auto === true, use: o?.use === true, room: o?.room && Object.hasOwn(ROOMS, o.room) ? o.room : "normal" };
  }
  setOptions(o: Partial<FaceOptions>) {
    for (const k of ["auto", "use"] as const) if (o[k] !== undefined && typeof o[k] !== "boolean") throw new EditError("Bad settings");
    if (o.room !== undefined && !Object.hasOwn(ROOMS, o.room)) throw new EditError("Bad settings");
    const { auto, use, room } = { ...this.options(), ...o };
    this.state.setSetting("faces", { auto, use, room });
    if (auto) this.soon(0);
  }

  private pictures() { return [...this.state.tree.media.values()].filter(isPicture); }
  private waiting() { return this.pictures().map((m) => m.path).filter((p) => !this.known.has(p)); }

  /** Read what the rows need from the files. */
  private async facts(): Promise<TagFact[]> {
    const { tree, version } = this.state;
    if (this.factsNow?.version !== version) this.factsNow = { version, facts: photoTagFacts(tree, this.sizes.bytes) };
    const { facts } = this.factsNow, ids = new Set(facts.map((f) => f.mediaId));
    for (const p of tree.persons.values()) for (const r of p.mediaRefs) if (r.cut === "from") ids.add(r.mediaId);
    await this.sizes.read([...ids].flatMap((id) => { const m = tree.media.get(id); return isPicture(m) ? [turnedPath(m.path, 0).first] : []; }));
    return facts;
  }
  /** What MyHeritage wrote down about who is where, taken into the tree as one change; the doubtful ones are left to be looked at. */
  async bringTags() {
    const facts = await this.facts();
    if (this.closed) return;
    const tags = tagRows(this.state.tree, facts, this.sizes.pixels, (p) => this.known.get(p) ?? undefined, this.state.marks("noFace")).filter((r) => !r.doubt);
    if (tags.length) this.state.edit({ cmd: "media.tags", tags: tags.map(({ mediaId, personId, mark, cut }) => ({ mediaId, personId, mark, ...(cut && { cut }) })) });
  }

  async rows(): Promise<PhotoRows> {
    const facts = await this.facts();
    const { room } = this.options(), no = this.state.marks("noFace"), key = `${this.state.version} ${this.found} ${room} ${Object.keys(no).length}`;
    if (this.rowsNow?.key !== key) this.rowsNow = { key, rows: this.make(facts, room, no) };
    return this.rowsNow.rows;
  }
  private make(facts: TagFact[], room: Room, no: Record<string, string>): PhotoRows {
    const t = this.state.tree, known = (p: string) => this.known.get(p) ?? undefined, faces = faceRows(t, this.state.index, known, room, no);
    const larger = largerRows(t, this.sizes.pixels, known, room, no), better = new Set(larger.map((r) => r.personId));
    // first the larger photo; cropping the small one would only make it tighter
    return { ...faces, portraits: faces.portraits.filter((p) => !p.shown || !better.has(p.personId)), larger, tags: tagRows(t, facts, this.sizes.pixels, known, no) };
  }
  async status(): Promise<FaceStatus> {
    const all = this.pictures(), looked = all.filter((m) => this.known.has(m.path)), r = await this.rows();
    return {
      options: this.options(), pictures: all.length, looked: looked.length, unread: looked.filter((m) => !this.known.get(m.path)).length,
      faces: looked.reduce((n, m) => n + (this.known.get(m.path)?.faces.filter((f) => f[4] >= SURE).length ?? 0), 0),
      run: this.run ? { done: this.run.done, total: this.run.total } : null, ...(this.error && { error: this.error }),
      counts: { portraits: r.portraits.length, shown: r.portraits.filter((p) => p.shown).length, several: r.several.length, turned: r.turned.length, tags: r.tags.filter((x) => !x.doubt).length, doubtful: r.tags.filter((x) => x.doubt).length, larger: r.larger.length },
    };
  }

  /** The faces in one photo, looking for them now when `look` says so. */
  async of(id: Id, look: boolean): Promise<PhotoFaces | undefined> {
    const m = this.state.tree.media.get(id);
    if (!isPicture(m)) return undefined;
    if (look && !this.known.get(m.path)) { this.known.set(m.path, await this.ask(m.path)); this.found++; this.save(); }
    const k = this.known.get(m.path), { room } = this.options();
    return { looked: this.known.has(m.path), ...(k?.turn && { turn: k.turn }), faces: (k?.faces ?? []).map((f) => ({ box: [f[0], f[1], f[2], f[3]], sure: f[4] >= SURE, region: faceCrop(f, k!, room) })) };
  }

  // ---------------------------------------------------------------- looking

  private soon(ms: number) {
    if (this.closed || !this.options().auto) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.options().auto) this.start(true); }, ms);
    this.timer.unref();
  }

  /** Look at every photo that has not been looked at. */
  start(byItself = false) {
    if (this.run || this.closed) return;
    const todo = this.waiting(), fresh = new Set<string>();
    if (!todo.length) return;
    const run = { done: 0, total: todo.length, stopped: false, promise: Promise.resolve() };
    this.run = run; this.error = undefined; this.state.looking = true;
    const one = async (tell: (done: number, total: number) => void) => {
      for (let p = todo.shift(); p !== undefined && !run.stopped; p = todo.shift()) {
        const f = await this.ask(p);
        if (run.stopped) return;
        this.known.set(p, f); this.found++; fresh.add(p);
        tell(++run.done, run.total);
        if (run.done % 250 === 0) this.save();
      }
    };
    run.promise = working({ kind: "faces", label: did("Looking for faces in the photos"), tree: this.state.tree.meta.name }, (tell) => Promise.all(Array.from({ length: Math.min(byItself ? QUIET : THREADS, todo.length) }, () => one(tell))))
      .then(() => { if (!run.stopped) return this.useSure(fresh); }, (e) => { if (!run.stopped) { run.stopped = true; this.error = did("Looking for faces stopped: {change}", { change: e instanceof Error ? e.message : String(e) }); } })
      .finally(() => {
        if (fresh.size) this.save();
        this.run = undefined; this.state.looking = false;
        if (!run.stopped) this.soon(1500); // photos that came meanwhile
      });
  }
  /** What has been found stays. */
  async stop() {
    const run = this.run;
    if (!run) return;
    run.stopped = true;
    await Promise.all([...this.all].map((w) => w.terminate()));
    await run.promise;
  }

  /** The portraits among what was just found, when they are to be used without asking. A photo gets this once: an undo is not done over. */
  private async useSure(fresh: Set<string>) {
    const o = this.options();
    if (!o.auto || !o.use) return;
    const crops = (await this.rows()).portraits.filter((p) => fresh.has(this.state.tree.media.get(p.mediaId)?.path ?? "")).map(({ mediaId, personId, region }) => ({ mediaId, personId, region }));
    if (crops.length && !this.closed) this.state.edit({ cmd: "media.crops", crops, auto: true });
  }

  /** One picture, by a thread that is free; null when it can't be read. */
  private ask(path: string): Promise<FacesIn | null> {
    const file = join(this.state.store.mediaDir, path);
    if (this.closed || !existsSync(file)) return Promise.resolve(null);
    const w = this.free.pop() ?? this.thread();
    return new Promise((done, fail) => {
      const off = () => { w.off("message", got); w.off("error", bad); w.off("exit", gone); };
      const got = (f: FacesIn | null) => { off(); this.free.push(w); this.rest(); done(f); };
      const bad = (e: Error) => { off(); fail(e); }, gone = () => { off(); fail(new Error("stopped")); };
      w.on("message", got).on("error", bad).on("exit", gone).postMessage(file);
    });
  }
  private thread() {
    const w = new Worker(new URL("./worker.mjs", import.meta.url));
    this.all.add(w);
    w.once("exit", () => { this.all.delete(w); this.free = this.free.filter((x) => x !== w); }).on("error", () => {});
    return w;
  }
  private rest() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => { for (const w of this.free) void w.terminate(); }, IDLE);
    this.idle.unref();
  }

  async close() {
    this.closed = true;
    clearTimeout(this.timer); clearTimeout(this.idle);
    this.state.onChanged = undefined;
    await this.stop();
    await Promise.all([...this.all].map((w) => w.terminate()));
  }
}
