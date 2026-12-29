// The trees the server has: one folder each. A tree is opened when a request
// asks for it and closed when it has not been used for a while, never while
// something is still being done with it. Backups go on for closed trees too.

import { working } from "./working";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { readdir, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { did, packCode, applyOps, buildIndex, emptyTree, exampleTree, runCommand, type NewPersonInput, type Suggestion, type Tree } from "@atavus/model";
import { backup, closeTree, copyBeside, copyTree, isCurrent, listBackups, listFolder, onlyIn, openTree, peekTree, saveTree, readBackupConfig, treeExists, type OnlyIn, type TreePeek } from "@atavus/store";
import { buildApp } from "./app";
import type { Happened } from "./accounts/mail";
import { Backups, copyDue, testDue, worryOf } from "./backups";
import { ListFolder } from "./places/list-folder";
import { TreeState } from "./tree-state";

const MINUTE = 60_000;

export interface TreesOptions {
  /** Folder with a folder for each tree; new ones are made here, and removed ones kept in removed/. */
  folder: string;
  /** One more tree, wherever it is. */
  single?: string;
  /** Folder of the place lists of countries, shared by all trees; "geonames" beside the trees when not given. */
  placesDir?: string;
  /** Trees open at the same time, unless more are in use. */
  most?: number;
  /** Closed when not used for this long. */
  idleMs?: number;
}

export interface TreeRow {
  id: string; name: string; people: number;
  /** When it was last opened. */ openedAt?: string;
  /** When anything in it last changed. */ changedAt?: string;
  /** A sentence when its second copies have stopped working. */ worry?: string;
  /** Why it can't be opened. */ problem?: string;
}

export interface OpenTree { id: string; dir: string; state: TreeState; backups: Backups; app: FastifyInstance; /** The same for whoever can only look: without what is private, and without the living unless they may see them. Made when someone like that comes. */ forViewer(seesLiving: boolean): Promise<FastifyInstance>; close(): Promise<void> }
export interface TreeDetails { media: number; bytes: number; backupAt?: string }
export interface RemovedTree { file: string; name: string; people: number; at?: string; changedAt?: string }
/** What there is to know before a tree is removed or deleted. */
export interface TreeStakes {
  people: number; media: number; changedAt?: string;
  /** The copy in the second folder, looked for just now. `latest`: it has everything. */
  copy?: { at: string; latest: boolean };
  /** They said it is backed up some other way. */
  elsewhere?: true;
  /** The tree that stays and has the most of the same people, and what it lacks. */
  like?: { name: string; people: number; changedAt?: string; onlyHere: { people: number; changes: number; records: number } };
}
interface Entry { id: string; ready: Promise<OpenTree>; tree?: OpenTree; using: number; usedAt: number; markedAt: number; mark?: string; closing?: Promise<void> }

/** Something the user can do something about. */
export class TreeError extends Error {}
/** There is no tree at this address. */
export class NoTree extends Error { constructor() { super(did("There is no such tree. It may have been removed or renamed.")); } }

export class Trees {
  private readonly entries = new Map<string, Entry>();
  readonly lists: ListFolder;
  /** Set by the server, so that all trees write to one log. */
  log?: FastifyBaseLogger;
  /** Told when an address stops being a tree's, or becomes another's. */
  onOther?: (id: string) => void;
  /** Told when a suggestion is made, taken back or answered. */
  onSuggestion?: (tree: string, what: Happened, s: Suggestion) => void;
  private timers: NodeJS.Timeout[] = [];
  private closed = false;

  constructor(private readonly o: TreesOptions) {
    this.lists = new ListFolder(o.placesDir ?? join(o.single ? dirname(resolve(o.single)) : resolve(o.folder), "geonames"));
  }

  // ---------------------------------------------------------------- which there are

  /** Folder of each tree, by its address: the name of the folder, which stays when the tree gets another name. */
  private dirs(): Map<string, string> {
    const out = new Map<string, string>(), { single, folder } = this.o;
    if (single && treeExists(resolve(single))) out.set(basename(resolve(single)), resolve(single));
    let names: string[] = [];
    try { names = readdirSync(folder).sort(); } catch { /* not made yet */ }
    for (const n of names) {
      const dir = resolve(folder, n);
      if (n.startsWith(".") || n === REMOVED || !treeExists(dir) || (single && dir === resolve(single))) continue;
      let id = n;
      for (let i = 2; out.has(id); i++) id = `${n}-${i}`;
      out.set(id, dir);
    }
    return out;
  }

  private peeked = new Map<string, { stamp: string; peek: TreePeek }>();
  /** Name and size of a tree that is not open, without opening it; looked at again when its files change. */
  private peek(dir: string): TreePeek {
    const stamp = ["tree.sqlite", "tree.sqlite-wal"].map((f) => { try { const s = statSync(join(dir, f)); return `${s.size}.${s.mtimeMs}`; } catch { return ""; } }).join();
    let p = this.peeked.get(dir);
    if (p?.stamp !== stamp) this.peeked.set(dir, (p = { stamp, peek: peekTree(dir) }));
    return p!.peek;
  }

  /** All trees, the one opened last first. */
  list(): TreeRow[] {
    return [...this.dirs()].map(([id, dir]): TreeRow => {
      const openedAt = openedAtOf(dir), t = this.entries.get(id)?.tree;
      try {
        const p = t ? { name: t.state.tree.meta.name, people: t.state.tree.persons.size, changedAt: t.state.changedAt() } : this.peek(dir), worry = worryOf(readBackupConfig(dir));
        return { id, name: p.name, people: p.people, ...(openedAt && { openedAt }), ...(p.changedAt && { changedAt: p.changedAt.slice(0, 24) }), ...(worry && { worry }) };
      } catch (e) { return { id, name: id, people: 0, ...(openedAt && { openedAt }), problem: e instanceof Error ? e.message : String(e) }; }
    }).sort((a, b) => (b.openedAt ?? "").localeCompare(a.openedAt ?? "") || a.name.localeCompare(b.name));
  }

  // ---------------------------------------------------------------- opening and closing

  /**
   * The tree at this address, opened when it isn't. It stays open until
   * `done` is called; call it once, whatever happens.
   */
  async use(id: string, by: "user" | "server" = "user"): Promise<{ tree: OpenTree; done: () => void }> {
    for (let w = this.wait(id); w; w = this.wait(id)) await w;
    if (this.closed) throw new NoTree();
    let e = this.entries.get(id);
    if (!e) {
      const dir = this.dirs().get(id);
      if (!dir) throw new NoTree();
      const made: Entry = { id, ready: this.open(id, dir), using: 0, usedAt: Date.now(), markedAt: 0 };
      this.entries.set(id, (e = made));
      made.ready.then((t) => { made.tree = t; made.mark = t.state.changedAt(); }, () => this.entries.delete(id));
    }
    const entry = e;
    entry.using++; // before waiting, so that it isn't closed meanwhile
    let over = false;
    const done = () => { if (over) return; over = true; entry.using--; if (by === "user") entry.usedAt = Date.now(); };
    try {
      const tree = await entry.ready;
      if (by === "user" && Date.now() - entry.markedAt > 10 * MINUTE) { entry.markedAt = Date.now(); markOpened(tree.dir); }
      this.makeRoom(id);
      return { tree, done };
    } catch (err) { done(); throw err; }
  }

  private locked = new Map<string, Promise<unknown>>();
  /** What to wait for before the tree can be opened. */
  private wait(id: string): Promise<unknown> | undefined { return this.locked.get(id) ?? this.entries.get(id)?.closing; }

  private async open(id: string, dir: string): Promise<OpenTree> {
    const state = new TreeState(dir), backups = new Backups(state);
    state.onSuggestion = (what, s) => this.onSuggestion?.(id, what, s);
    try {
      const app = await buildApp(state, { backups, lists: this.lists, log: this.log });
      await app.ready();
      // one for each language too when the living are hidden: they are called “Living” in the language of who looks
      const others = new Map<string, Promise<FastifyInstance>>();
      const make = async (seesLiving: boolean) => { const a = await buildApp(new TreeState(dir, state, seesLiving), { backups, lists: this.lists, log: this.log }); await a.ready(); return a; };
      return {
        id, dir, state, backups, app,
        forViewer: async (seesLiving) => {
          if (seesLiving && !state.anyPrivate) return app; // nothing to keep from them
          const key = seesLiving ? "living" : packCode();
          let a = others.get(key);
          if (!a) { a = make(seesLiving); others.set(key, a); a.catch(() => others.delete(key)); }
          return a;
        },
        close: async () => { await Promise.all([app.close(), ...[...others.values()].map((o) => o.then((a) => a.close(), () => undefined))]); },
      };
    } catch (e) { state.close(); throw e; }
  }

  private free(e: Entry) { return !!e.tree && !e.closing && !e.using && !e.tree.backups.busy && !e.tree.state.busy; }

  /** Close what was used longest ago when there are too many open. */
  private makeRoom(keep?: string) {
    const open = [...this.entries.values()].filter((e) => !e.closing), most = this.o.most ?? 3;
    let over = open.length - most;
    for (const e of open.filter((x) => x.id !== keep && this.free(x)).sort((a, b) => a.usedAt - b.usedAt)) if (over-- > 0) void this.shut(e);
  }
  /** Close the trees nobody has used for a while. */
  tidy(at = Date.now()) {
    for (const e of this.entries.values()) if (this.free(e) && at - e.usedAt >= (this.o.idleMs ?? 30 * MINUTE)) void this.shut(e);
  }
  /** The last change of a tree, when it is open; asking does not open it or keep it open. */
  /** How many wait for an answer. */
  suggestions(id: string) { const e = this.entries.get(id); return e?.closing ? 0 : e?.tree?.state.suggestionsOpen() ?? 0; }
  lastChange(id: string) { const e = this.entries.get(id); return e?.closing ? undefined : e?.tree?.state.lastChange(); }
  isOpen(id: string) { const e = this.entries.get(id); return !!e && !e.closing; }

  private shut(e: Entry): Promise<void> {
    return (e.closing ??= (async () => {
      try {
        const t = await e.ready.catch(() => undefined);
        if (!t) return;
        try { await t.close(); await t.backups.stop(); } catch (err) { this.say(err, e.id); }
        // what was changed since it was opened, with the last hour's changes
        try {
          const last = listBackups(t.state.store)[0];
          if (t.state.changedAt() !== e.mark && !(last && isCurrent(t.state.store, last))) backup(t.state.store);
        } catch (err) { this.say(err, e.id); }
        t.state.close();
      } finally { if (this.entries.get(e.id) === e) this.entries.delete(e.id); }
    })());
  }

  // ---------------------------------------------------------------- second copies, for every tree

  private checking?: Promise<void>;
  /** Make the second copies that are due, one tree after the other; a closed tree is opened for it. */
  copyWhatIsDue(at = Date.now()): Promise<void> {
    return (this.checking ??= (async () => {
      for (const [id, dir] of this.dirs()) {
        if (this.closed) return;
        try {
          const open = () => this.entries.get(id)?.tree; // asked again each time: it may close by itself meanwhile
          const c = readBackupConfig(dir), mark = () => this.peek(dir).changedAt;
          const now = open();
          if (now ? now.backups.due(at) : copyDue(c, mark, at)) {
            const { tree, done } = await this.use(id, "server");
            try { await tree.backups.startCopy(); } finally { done(); }
          }
          // after the copy: the newest one is what is tried
          const then = open();
          if (then ? then.backups.testDue(at) : testDue(readBackupConfig(dir), listBackups({ dir })[0]?.file, mark, at)) {
            const { tree, done } = await this.use(id, "server");
            try { await tree.backups.test(); } finally { done(); }
          }
        } catch (e) { this.say(e, id); }
      }
    })().finally(() => { this.checking = undefined; }));
  }

  /** Put the newest backup of the accounts in the second folder of every tree that has one. */
  async keepBeside(file: string) {
    for (const [id, dir] of this.dirs()) {
      const c = readBackupConfig(dir);
      // a folder that can't be reached is told about by the copying of the tree
      if (c.folder && !c.failed) await copyBeside(c.folder, c.id, file, "accounts").catch((e: unknown) => this.say(e, id));
    }
  }

  // ---------------------------------------------------------------- making, copying and removing trees

  /** Make a tree in a folder of its own. It only counts as a tree when all of it is there. */
  async add(name: string, fill: (dir: string) => Promise<void>, called: () => string | undefined = () => undefined): Promise<string> {
    const part = join(this.o.folder, `${PART}${randomBytes(6).toString("hex")}`);
    this.making.add(part);
    try {
      mkdirSync(part, { recursive: true });
      await fill(part);
      const id = this.newId(called() ?? name);
      this.onOther?.(id);
      await move(part, join(this.o.folder, id));
      return id;
    } catch (e) { await rm(part, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); throw e; } finally { this.making.delete(part); }
  }
  /** A place for a file while it is being worked on. */
  async withFile<T>(fileName: string, fn: (file: string) => Promise<T>): Promise<T> {
    const file = join(this.o.folder, `${PART}${randomBytes(6).toString("hex")}${/\.[a-z0-9]{1,8}$/i.exec(fileName)?.[0].toLowerCase() ?? ""}`);
    this.making.add(file);
    try { mkdirSync(this.o.folder, { recursive: true }); return await fn(file); } finally { await rm(file, { force: true, maxRetries: 5 }).catch(() => {}); this.making.delete(file); }
  }
  private making = new Set<string>();
  /** What was left when the program stopped halfway. */
  private async sweep() {
    try { for (const n of await readdir(this.o.folder)) if (n.startsWith(PART) && !this.making.has(join(this.o.folder, n))) await rm(join(this.o.folder, n), { recursive: true, force: true }); } catch { /* no folder yet, or next time */ }
  }

  /** A folder name for a tree: what it is called, as far as every system takes it. */
  private newId(name: string): string {
    const taken = new Set([...this.dirs().keys()].map((d) => d.toLowerCase()));
    let base = name.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "tree";
    if (base === REMOVED || /^(con|prn|aux|nul|com\d|lpt\d)$/.test(base)) base += "-tree";
    for (let i = 1; ; i++) { const id = i === 1 ? base : `${base}-${i}`; if (!taken.has(id) && !existsSync(join(this.o.folder, id))) return id; }
  }

  /** A new tree with its first person. */
  create(name: string, person: NewPersonInput): Promise<string> {
    const t = emptyTree(name);
    applyOps(t, runCommand(t, buildIndex(t), { cmd: "person.add", person }).ops);
    t.meta.homePersonId = t.persons.keys().next().value!;
    return this.save(t);
  }
  createExample(): Promise<string> { return this.save(exampleTree()); }
  private save(t: Tree) { return this.add(t.meta.name, async (dir) => { const s = openTree(dir); try { saveTree(s, t); } finally { closeTree(s); } }); }

  async rename(id: string, name: string) {
    const { tree, done } = await this.use(id, "server");
    try { tree.state.setOptions(name, tree.state.options()); } finally { done(); }
  }

  async copy(id: string, name: string): Promise<string> {
    const { tree, done } = await this.use(id, "server");
    try { return await working({ kind: "tree-copy", label: did("Copying “{name}”", { name: tree.state.tree.meta.name }) }, () => this.add(name, (dir) => copyTree(tree.state.store, dir, name))); } finally { done(); }
  }

  /** Photos, size and last backup of a tree: takes a moment, so asked for one by one. */
  async details(id: string): Promise<TreeDetails> {
    const dir = this.dirs().get(id);
    if (!dir) throw new NoTree();
    const t = this.entries.get(id)?.tree, backupAt = listBackups({ dir })[0]?.at;
    return { media: t ? t.state.tree.media.size : this.peek(dir).media, bytes: await sizeOf(dir), ...(backupAt && { backupAt }) };
  }

  /** What would go with this tree, whether there is a copy, and which other tree is much the same. */
  stakes(id: string): Promise<TreeStakes> {
    const dir = this.dirs().get(id);
    if (!dir) throw new NoTree();
    return this.stakesOf(dir);
  }
  stakesOfRemoved(file: string): Promise<TreeStakes> { return this.stakesOf(this.removedDir(file)); }
  private async stakesOf(dir: string): Promise<TreeStakes> {
    const p = this.peek(dir), c = readBackupConfig(dir);
    let copy: TreeStakes["copy"], like: TreeStakes["like"], best: OnlyIn | undefined;
    if (c.folder && c.copied) {
      const { file, changedAt } = c.copied;
      // that it was made once is not enough: it has to be there now
      try { if ((await listFolder(c.folder, c.id)).some((b) => b.file === file)) copy = { at: c.copied.at, latest: !!changedAt && changedAt === p.changedAt }; } catch { /* not there, or not to be reached */ }
    }
    for (const other of this.dirs().values()) {
      if (other === dir) continue;
      try {
        const o = this.peek(other), only = onlyIn(dir, other);
        if (only && (!best || only.shared > best.shared || (only.shared === best.shared && only.changes + only.records < best.changes + best.records))) { best = only; like = { name: o.name, people: o.people, ...(o.changedAt && { changedAt: o.changedAt.slice(0, 24) }), onlyHere: { people: only.people, changes: only.changes, records: only.records } }; }
      } catch { /* one that can't be read is no comfort */ }
    }
    return { people: p.people, media: p.media, ...(p.changedAt && { changedAt: p.changedAt.slice(0, 24) }), ...(copy && { copy }), ...(c.elsewhere && { elsewhere: true as const }), ...(like && { like }) };
  }

  /** Close a tree and keep it closed while something is done with its folder. */
  private async alone<T>(id: string, fn: () => Promise<T>): Promise<T> {
    for (let w = this.wait(id); w; w = this.wait(id)) await w;
    const e = this.entries.get(id);
    if (e && !this.free(e)) throw new TreeError(did("Something is still being done with this tree. Try again in a moment."));
    const work = (async () => { if (e) await this.shut(e); return fn(); })();
    this.locked.set(id, work.catch(() => {}));
    try { return await work; } finally { this.locked.delete(id); }
  }

  /** Put a tree aside. It can be put back. */
  remove(id: string): Promise<void> {
    return this.alone(id, async () => {
      const dir = this.dirs().get(id);
      if (!dir) throw new NoTree();
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
      mkdirSync(join(this.o.folder, REMOVED), { recursive: true });
      let to = `${stamp} ${basename(dir)}`;
      for (let i = 2; existsSync(join(this.o.folder, REMOVED, to)); i++) to = `${stamp}-${i} ${basename(dir)}`;
      await move(dir, join(this.o.folder, REMOVED, to));
      this.onOther?.(id);
    });
  }

  private removedDir(file: string): string {
    const dir = join(this.o.folder, REMOVED, file);
    if (!STAMP.test(file) || /[\\/]/.test(file) || !treeExists(dir)) throw new TreeError(did("This tree is no longer there."));
    return dir;
  }
  /** Trees put aside, the last one first. */
  removed(): RemovedTree[] {
    let names: string[];
    try { names = readdirSync(join(this.o.folder, REMOVED)); } catch { return []; }
    return names.filter((n) => STAMP.test(n) && treeExists(join(this.o.folder, REMOVED, n))).sort().reverse().map((file) => {
      const [, d, h, m, s] = STAMP.exec(file)!, at = `${d}T${h}:${m}:${s}Z`;
      try { const p = this.peek(join(this.o.folder, REMOVED, file)); return { file, name: p.name, people: p.people, at, ...(p.changedAt && { changedAt: p.changedAt.slice(0, 24) }) }; } catch { return { file, name: file.replace(STAMP, ""), people: 0, at }; }
    });
  }
  async putBack(file: string): Promise<string> {
    const dir = this.removedDir(file), id = this.newId(file.replace(STAMP, ""));
    this.onOther?.(id);
    await move(dir, join(this.o.folder, id));
    return id;
  }
  /** Delete a tree that was put aside, with its photos and backups. This can't be undone. */
  async deleteForGood(file: string) { const dir = this.removedDir(file); await working({ kind: "tree-delete", label: did("Deleting “{name}”", { name: file.replace(STAMP, "") }) }, () => rm(dir, { recursive: true, force: true, maxRetries: 5 })); }

  private say(err: unknown, id: string) { if (this.log) this.log.error({ err, tree: id }, "tree"); else console.error(err); }

  start() {
    const check = () => { this.tidy(); void this.copyWhatIsDue(); };
    void this.sweep();
    this.timers = [setTimeout(check, MINUTE), setInterval(check, 5 * MINUTE)];
    for (const t of this.timers) t.unref();
  }
  /** Close everything, and wait for copies under way. */
  async close() {
    this.closed = true;
    for (const t of this.timers) { clearTimeout(t); clearInterval(t); }
    await this.checking;
    await Promise.all([...this.entries.values()].map((e) => this.shut(e)));
    await this.lists.close();
  }
}

const REMOVED = "removed", PART = ".making-", STAMP = /^(\d{4}-\d\d-\d\d)_(\d\d)-(\d\d)-(\d\d)(?:-\d+)? /;

/** Windows lets go of a file a moment after it is closed. */
async function move(from: string, to: string) {
  for (let i = 0; ; i++) {
    try { await rename(from, to); return; } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "EXDEV") throw new TreeError(did("This tree is on another drive than the other trees, so it can't be moved from here."));
      if (!["EPERM", "EBUSY", "EACCES"].includes(code ?? "")) throw e;
      if (i >= 10) throw new TreeError(did("A file of this tree is in use by another program. Close that program and try again."));
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}
async function sizeOf(dir: string): Promise<number> {
  const files = (await readdir(dir, { withFileTypes: true, recursive: true })).filter((f) => f.isFile());
  let n = 0;
  for (let i = 0; i < files.length; i += 64) for (const size of await Promise.all(files.slice(i, i + 64).map((f) => stat(join(f.parentPath, f.name)).then((x) => x.size, () => 0)))) n += size;
  return n;
}

// when a tree was last opened: in a file of its own, as it is no change to the tree
const OPENED = "opened.json";
function openedAtOf(dir: string): string | undefined {
  try { const at = (JSON.parse(readFileSync(join(dir, OPENED), "utf8")) as { at?: unknown }).at; return typeof at === "string" ? at : undefined; } catch { return undefined; }
}
function markOpened(dir: string) {
  try { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, OPENED), JSON.stringify({ at: new Date().toISOString() })); } catch { /* only for the order of the list */ }
}
