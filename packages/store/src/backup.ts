// Backups: checked copies of the tree file in <tree>/backups/, going back to
// one, and a second copy (tree file and photos) in another folder such as a
// NAS. Photo files are written once and never changed, so the second copy
// only ever adds the new ones, and never deletes any.
//
// Settings live in <tree>/backup.json, outside the tree file: going back to
// an old backup must not bring back an old folder choice.

import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { access, mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DatabaseSync } from "node:sqlite";
import { buildIndex, COLLECTIONS, type Tree, did } from "@atavus/model";
import { changedAt, closeTree, inTransaction, loadTree, migrate, openTree, treeExists, type TreeStore } from "./index";

/** Something the user can act on (a folder that can't be reached, a damaged backup). */
export class BackupError extends Error {}

export type BackupReason = "auto" | "manual" | "restore" | "bring-in";
export interface BackupInfo {
  reason: BackupReason;
  /** What the user called it. */
  note?: string;
  persons: number;
  families: number;
  /** The latest change in it. */
  last?: { at: string; label: string };
  /** The tree's own "last changed" mark: equal marks mean the same content. */
  changedAt?: string;
  /** Checksum of the tree file (second copies). */
  sha256?: string;
}
export interface Backup { file: string; at: string; bytes: number; info?: BackupInfo }

const NAME = /^tree-(\d{4}-\d\d-\d\d)_(\d\d)-(\d\d)-(\d\d)(?:-\d+)?\.sqlite$/;
const TABLES = [...COLLECTIONS, "changes", "meta"];
const now = () => new Date().toISOString();
const timeOf = (file: string) => { const m = NAME.exec(file); return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.000Z` : undefined; };
const sidecar = (path: string) => path.replace(/\.sqlite$/, ".json");
const newestFirst = (a: Backup, b: Backup) => b.at.localeCompare(a.at) || b.file.length - a.file.length || b.file.localeCompare(a.file);

export const backupDir = (s: Pick<TreeStore, "dir">) => join(s.dir, "backups");

function describe(db: DatabaseSync): Omit<BackupInfo, "reason"> {
  const n = (t: string) => (db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;
  const undone = (db.prepare("PRAGMA table_info(changes)").all() as { name: string }[]).some((c) => c.name === "undone");
  const last = db.prepare(`SELECT at, label FROM changes ${undone ? "WHERE undone = 0" : ""} ORDER BY seq DESC LIMIT 1`).get() as { at: string; label: string } | undefined;
  const mark = changedAt(db);
  return { persons: n("persons"), families: n("families"), ...(last ? { last: { at: last.at, label: last.label } } : {}), ...(mark ? { changedAt: mark } : {}) };
}

const described = new Map<string, BackupInfo | undefined>();
/** What a backup holds: from its .json, or (older backups) from the file itself. */
function infoOf(path: string): BackupInfo | undefined {
  try { return JSON.parse(readFileSync(sidecar(path), "utf8")) as BackupInfo; } catch { /* made before there were .json files */ }
  if (!described.has(path)) {
    let info: BackupInfo | undefined;
    try {
      const db = new DatabaseSync(path, { readOnly: true });
      try { info = { reason: "auto", ...describe(db) }; } finally { db.close(); }
    } catch { /* not readable: listed without details */ }
    described.set(path, info);
  }
  return described.get(path);
}

/** Backups of this tree, newest first. */
export function listBackups(s: Pick<TreeStore, "dir">): Backup[] {
  const dir = backupDir(s);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => NAME.test(f)).map((file) => {
    const info = infoOf(join(dir, file));
    return { file, at: timeOf(file)!, bytes: statSync(join(dir, file)).size, ...(info ? { info } : {}) };
  }).sort(newestFirst);
}

// ---------------------------------------------------------------- how many to keep

export type KeepLevel = "few" | "normal" | "many";
export const KEEP: Record<KeepLevel, { newest: number; days: number; months: number }> = {
  few: { newest: 5, days: 4, months: 3 },
  normal: { newest: 10, days: 7, months: 6 },
  many: { newest: 24, days: 30, months: 36 },
};

/**
 * The ones to delete: all but the newest few, the last one of each recent day
 * and the last one of each recent month. Those the user made stay until
 * deleted, and those made before going back to an old backup stay 30 days.
 */
export function toThin(list: Backup[], level: KeepLevel): Backup[] {
  const k = KEEP[level];
  const keep = new Set<string>();
  const mine = [...list].sort(newestFirst);
  const lastOf = (len: number, max: number) => {
    const seen = new Set<string>();
    for (const b of mine) {
      const key = b.at.slice(0, len);
      if (seen.has(key)) continue;
      if (seen.size >= max) break;
      seen.add(key);
      keep.add(b.file);
    }
  };
  for (const b of mine.slice(0, k.newest)) keep.add(b.file);
  lastOf(10, k.days);
  lastOf(7, k.months);
  for (const b of mine) {
    if (b.info?.reason === "manual") keep.add(b.file);
    if ((b.info?.reason === "restore" || b.info?.reason === "bring-in") && Date.now() - Date.parse(b.at) < 30 * 86400_000) keep.add(b.file);
  }
  return mine.filter((b) => !keep.has(b.file));
}

// ---------------------------------------------------------------- making and deleting

/**
 * A copy of the whole tree file (SQLite's VACUUM INTO: consistent even while
 * the tree is open), checked before it counts as a backup.
 */
export function backup(s: TreeStore, opts: { reason?: BackupReason; note?: string; /** Not thinned out now: it is about to be gone back to. */ spare?: string } = {}): Backup {
  const dir = backupDir(s);
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.endsWith(".part")) rmSync(join(dir, f), { force: true }); // left by a crash
  const stamp = now().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
  let file = `tree-${stamp}.sqlite`;
  for (let n = 2; existsSync(join(dir, file)); n++) file = `tree-${stamp}-${n}.sqlite`;
  const path = join(dir, file), part = `${path}.part`;
  rmSync(part, { force: true });
  let info: BackupInfo;
  try {
    s.db.exec(`VACUUM INTO '${part.replace(/'/g, "''")}'`);
    const db = new DatabaseSync(part, { readOnly: true });
    try {
      if (!healthy(db)) throw new BackupError(did("The new backup did not pass its check. The disk may be failing."));
      info = { reason: opts.reason ?? "auto", ...(opts.note ? { note: opts.note } : {}), ...describe(db) };
    } finally { db.close(); }
    writeFileSync(sidecar(path), JSON.stringify(info, null, 2));
    renameSync(part, path);
  } catch (e) {
    rmSync(part, { force: true });
    rmSync(sidecar(path), { force: true });
    throw e;
  }
  for (const old of toThin(listBackups(s), readBackupConfig(s.dir).keep)) if (old.file !== file && old.file !== opts.spare) deleteBackup(s, old.file);
  return { file, at: timeOf(file)!, bytes: statSync(path).size, info };
}

export function deleteBackup(s: TreeStore, file: string) {
  if (!NAME.test(file)) throw new BackupError(did("No such backup"));
  rmSync(join(backupDir(s), file), { force: true });
  rmSync(sidecar(join(backupDir(s), file)), { force: true });
}

/** Back up unless the newest backup is younger than `maxAgeMs` (default an hour) or holds the same content. */
export function backupIfDue(s: TreeStore, maxAgeMs = 3600_000): Backup | undefined {
  const last = listBackups(s)[0];
  if (last && Date.now() - Date.parse(last.at) < maxAgeMs) return undefined;
  return last && isCurrent(s, last) ? undefined : backup(s);
}

/** Whether a backup holds exactly what the tree holds now. */
export function isCurrent(s: TreeStore, b: Backup): boolean {
  const mark = changedAt(s.db);
  return !!mark && b.info?.changedAt === mark;
}

// ---------------------------------------------------------------- going back to one

/** What makes a file a tree file: our tables, and nothing that does something by itself when they are read. */
function ours(db: DatabaseSync): boolean {
  db.exec("PRAGMA trusted_schema = OFF");
  const all = db.prepare("SELECT type, name FROM sqlite_master").all() as { type: string; name: string }[], tables = new Set(all.filter((x) => x.type === "table").map((x) => x.name));
  return TABLES.every((t) => tables.has(t)) && !all.some((x) => x.type === "trigger" || x.type === "view") && healthy(db);
}

/**
 * Whether a backup can really be used: it is opened as a tree in a folder of
 * its own (in `near`, removed afterwards), every record is read and counted.
 * Throws a BackupError that says what is wrong. The file itself is only read.
 */
export function testBackup(file: string, near: string, expected?: Pick<BackupInfo, "persons" | "families">): { tree: Tree; info: Omit<BackupInfo, "reason"> } {
  const dir = join(near, `testing-${randomUUID().slice(0, 8)}`), to = join(dir, "tree.sqlite");
  try {
    try { mkdirSync(dir, { recursive: true }); copyFileSync(file, to); } catch (e) { throw new BackupError((e as NodeJS.ErrnoException).code ? did("The file can't be read ({code}).", { code: (e as NodeJS.ErrnoException).code! }) : did("The file can't be read.")); }
    try {
      const db = new DatabaseSync(to);
      try { if (!ours(db)) throw new BackupError(did("The file is damaged, or it is not a family tree backup.")); } finally { db.close(); }
      const s = openTree(dir);
      try {
        const info = describe(s.db), tree = loadTree(s);
        buildIndex(tree);
        if ((s.db.prepare("SELECT count(*) AS n FROM changes WHERE NOT json_valid(ops)").get() as { n: number }).n) throw new BackupError(did("Its history of changes is damaged."));
        if (expected && (expected.persons !== tree.persons.size || expected.families !== tree.families.size)) throw new BackupError(did("It has {people} people and {pairs} families, but should have {persons} and {families}.", { people: String(tree.persons.size), pairs: String(tree.families.size), persons: expected.persons, families: expected.families }));
        for (const m of tree.media.values()) if (m.path && (isAbsolute(m.path) || m.path.split(/[\\/]/).includes(".."))) throw new BackupError(did("It names files outside the tree's own folder."));
        return { tree, info };
      } finally { closeTree(s); }
    } catch (e) {
      if (e instanceof BackupError) throw e;
      throw new BackupError(/newer version/.test(String(e)) ? did("It was made by a newer version of the program. Update the program first.") : did("The file is damaged, or it is not a family tree backup."));
    }
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
}

const healthy = (db: DatabaseSync) => (db.prepare("PRAGMA quick_check").get() as { quick_check: string }).quick_check === "ok";

/**
 * Make the tree what it was in a backup file: records, settings and history.
 * The file is checked first and only read. All or nothing: one transaction.
 */
export function restoreFrom(s: TreeStore, file: string) {
  const tmp = join(s.dir, `restore-${randomUUID().slice(0, 8)}.sqlite`);
  try {
    copyFileSync(file, tmp); // work on a copy: an older one may need upgrading
    try {
      const db = new DatabaseSync(tmp);
      try {
        if (!ours(db)) throw new BackupError(did("This backup is damaged. Nothing was changed."));
        migrate(db);
      } finally { db.close(); }
    } catch (e) {
      if (e instanceof BackupError || /newer version/.test(String(e))) throw e;
      throw new BackupError(did("This backup can't be read. Nothing was changed."));
    }
    s.db.exec(`ATTACH '${tmp.replace(/'/g, "''")}' AS old`);
    try {
      inTransaction(s.db, () => {
        for (const t of TABLES) {
          const cols = (s.db.prepare(`PRAGMA main.table_info(${t})`).all() as { name: string }[]).map((c) => c.name).join(", ");
          s.db.exec(`DELETE FROM main.${t}; INSERT INTO main.${t} (${cols}) SELECT ${cols} FROM old.${t}`);
        }
      });
    } finally { s.db.exec("DETACH old"); }
  } finally {
    for (const end of ["", "-wal", "-shm", "-journal"]) rmSync(tmp + end, { force: true });
  }
}

// ---------------------------------------------------------------- settings

export type CopyEvery = "hour" | "day" | "week";
export interface BackupConfig {
  /** Which tree this is: a second folder holds one tree's copies only. */
  id: string;
  keep: KeepLevel;
  every: CopyEvery;
  /** The second folder, if one is chosen. */
  folder?: string;
  /** That folder is on the same disk as the tree, so it is no help when the disk fails. */
  sameDisk?: boolean;
  /** Backed up some other way: no second folder is asked for. */
  elsewhere?: boolean;
  /** The latest second copy that worked. */
  copied?: { at: string; file: string; changedAt?: string; files: number };
  /** The latest attempt, when it failed. */
  failed?: { at: string; error: string };
  /** The latest test restore: of the newest backup here, and of the newest in the second folder. */
  tested?: { at: string; here?: Tested; folder?: Tested };
}
export interface Tested { file: string; persons?: number; /** Why it can't be used. */ error?: string }

const configFile = (dir: string) => join(dir, "backup.json");
export function readBackupConfig(dir: string): BackupConfig {
  const base = { keep: "normal", every: "day" } as const;
  try { return { ...base, ...(JSON.parse(readFileSync(configFile(dir), "utf8")) as BackupConfig) }; } catch { /* none yet */ }
  return { ...base, id: "" };
}
export function writeBackupConfig(dir: string, c: BackupConfig) {
  const f = configFile(dir);
  writeFileSync(`${f}.part`, JSON.stringify(c, null, 2));
  renameSync(`${f}.part`, f);
}

// ---------------------------------------------------------------- the second copy

const MARKER = "atavus-backup.json", OLD_MARKER = "oftb-backup.json"; // from before the program was called Atavus
const README = `This folder is a copy of a family tree, kept by Atavus.

backups/   the tree itself, one file per copy (tree-<date>_<time>.sqlite, UTC)
media/     every photo and document
accounts/  who may sign in, if the program runs with accounts (passwords scrambled)

To bring the tree back on another computer, with Atavus installed:

  pnpm --filter @atavus/store cli restore <this folder> <new tree folder>

Or by hand: make a new folder, copy the newest file in backups/ into it with
the name tree.sqlite, and copy the media folder next to it.

Please don't change or add files here.
`;

/** The folder as chosen, made ready: its own, empty or already holding this tree's copies. Throws a BackupError. */
export async function prepareFolder(treeDir: string, folder: string, id: string): Promise<string> {
  if (!isAbsolute(folder)) throw new BackupError(process.platform === "win32" ? did("Give the full path, such as V:\\Backups\\Family tree or \\\\server\\share\\Family tree.") : did("Give the full path, such as /backups/family-tree."));
  const dir = resolve(folder);
  const rel = relative(resolve(treeDir), dir);
  if (!rel || (!rel.startsWith("..") && !isAbsolute(rel))) throw new BackupError(did("Choose a folder outside the tree's own folder."));
  let names: string[];
  try {
    await mkdir(dir, { recursive: true });
    names = await readdir(dir);
  } catch (e) { throw new BackupError(reach(e)); }
  if (names.includes(MARKER) || names.includes(OLD_MARKER)) {
    if ((await markerOf(dir)) !== id) throw new BackupError(did("This folder holds copies of another tree. Choose a new folder."));
  } else if (names.length) {
    throw new BackupError(did("This folder has other files in it. Choose a new or empty folder (add a name at the end to make one)."));
  }
  try {
    await writeFile(join(dir, MARKER), JSON.stringify({ what: "Atavus backup", id }, null, 2));
    await writeFile(join(dir, "README.txt"), README);
  } catch (e) { throw new BackupError(reach(e)); }
  return dir;
}

const reach = (e: unknown) => {
  const code = (e as NodeJS.ErrnoException)?.code;
  return code === "ENOSPC" ? did("The folder's disk is full.")
    : code === "EACCES" || code === "EPERM" ? process.env.ATAVUS_BACKUPS ? did("No permission to write in this folder. In Docker it must be in {folder}, and that folder must be given to the container.", { folder: process.env.ATAVUS_BACKUPS }) : did("No permission to write in this folder.")
      : code ? did("This folder can't be reached. Is the drive connected? ({code})", { code }) : did("This folder can't be reached. Is the drive connected?");
};
/** Which tree's copies a folder holds, if it holds any. */
export const copiesIn = (dir: string): Promise<string | undefined> => markerOf(dir);
async function markerOf(dir: string): Promise<string | undefined> {
  for (const m of [MARKER, OLD_MARKER]) try { return (JSON.parse(await readFile(join(dir, m), "utf8")) as { id?: string }).id; } catch { /* not this one */ }
  return undefined;
}
/** An unplugged drive can leave an empty folder in its place: only the marker says this is really it. */
async function ownFolder(dir: string, id: string) {
  try { await access(dir); } catch (e) { throw new BackupError(reach(e)); }
  if (!id || (await markerOf(dir)) !== id) throw new BackupError(did("The folder is there, but this tree's copies are not in it. Is the right drive connected?"));
}

export async function listFolder(dir: string, id: string): Promise<Backup[]> {
  await ownFolder(dir, id);
  const bdir = join(dir, "backups");
  let names: string[] = [];
  try { names = await readdir(bdir); } catch { /* no copy yet */ }
  const list = await Promise.all(names.filter((f) => NAME.test(f)).map(async (file): Promise<Backup> => {
    let info: BackupInfo | undefined;
    try { info = JSON.parse(await readFile(sidecar(join(bdir, file)), "utf8")) as BackupInfo; } catch { /* listed without details */ }
    return { file, at: timeOf(file)!, bytes: (await stat(join(bdir, file))).size, ...(info ? { info } : {}) };
  }));
  return list.sort(newestFirst);
}

async function hashFile(path: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(path, { highWaterMark: 1 << 20 })) h.update(chunk as Buffer);
  return h.digest("hex");
}

/** Copy one file, then read the copy back: it only gets its name when it is the same. Returns the checksum. */
async function copyChecked(from: string, to: string): Promise<string> {
  await mkdir(dirname(to), { recursive: true });
  const part = `${to}.part`;
  try {
    const h = createHash("sha256");
    await pipeline(createReadStream(from, { highWaterMark: 1 << 20 }), new Transform({ transform(c: Buffer, _e, done) { h.update(c); done(null, c); } }), createWriteStream(part));
    const sum = h.digest("hex");
    if ((await hashFile(part)) !== sum) throw new BackupError(did("A copied file differs from the original. The folder's disk or network may be failing."));
    await rename(part, to);
    return sum;
  } catch (e) {
    await rm(part, { force: true }).catch(() => {});
    throw e;
  }
}

/** Files under a folder with their sizes, by path with forward slashes; caches (.thumbs) and unfinished files left out. */
async function filesIn(dir: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const walk = async (rel: string): Promise<void> => {
    let entries;
    try { entries = await readdir(join(dir, rel), { withFileTypes: true }); } catch (e) {
      if (!rel && (e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw e;
    }
    await each(entries.filter((e) => !e.name.startsWith(".") && !e.name.endsWith(".part")), 4, async (e) => {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) out.set(p, (await stat(join(dir, p))).size);
    });
  };
  await walk("");
  return out;
}

async function each<T>(items: T[], parallel: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(parallel, items.length) }, async () => { while (i < items.length) await fn(items[i++]!); }));
}

/**
 * Copy the media files that are missing in the other media folder. Never
 * deletes: a file there with another size (one of the two is damaged) is
 * kept beside the new one.
 */
export async function copyMedia(from: string, to: string, onProgress?: (done: number, total: number) => void): Promise<{ total: number; copied: number }> {
  const [have, there] = await Promise.all([filesIn(from), filesIn(to)]);
  const todo = [...have].filter(([p, size]) => there.get(p) !== size);
  const bytes = todo.reduce((n, [, size]) => n + size, 0);
  if (bytes) {
    await mkdir(to, { recursive: true });
    const fs = await statfs(to);
    const free = fs.bavail * fs.bsize;
    if (free > 0 && free < bytes) throw new BackupError(did("Not enough room for the photos: {needed} MB needed, {free} MB free.", { needed: Math.ceil(bytes / 1e6), free: Math.floor(free / 1e6) }));
  }
  let done = 0;
  onProgress?.(0, todo.length);
  await each(todo, 4, async ([p]) => { 
    if (there.has(p)) await rename(join(to, p), join(to, `${p}.old-${Date.now()}`));
    await copyChecked(join(from, p), join(to, p));
    onProgress?.(++done, todo.length);
  });
  return { total: have.size, copied: todo.length };
}

export interface CopyProgress { step: "tree" | "photos"; done: number; total: number }

/** Bring the second folder up to date with one backup and every photo. */
export async function copyToFolder(s: TreeStore, b: Backup, folder: string, id: string, keep: KeepLevel, onProgress?: (p: CopyProgress) => void): Promise<{ files: number; copied: number }> {
  try {
    await ownFolder(folder, id);
    onProgress?.({ step: "tree", done: 0, total: 1 });
    const to = join(folder, "backups", b.file);
    const sha256 = await copyChecked(join(backupDir(s), b.file), to);
    await writeFile(sidecar(to), JSON.stringify({ ...(b.info ?? { reason: "auto", persons: 0, families: 0 }), sha256 }, null, 2));
    const m = await copyMedia(s.mediaDir, join(folder, "media"), (done, total) => onProgress?.({ step: "photos", done, total }));
    for (const old of toThin(await listFolder(folder, id), keep)) {
      if (old.file === b.file) continue;
      await rm(join(folder, "backups", old.file), { force: true });
      await rm(sidecar(join(folder, "backups", old.file)), { force: true });
    }
    return { files: m.total, copied: m.copied };
  } catch (e) {
    throw e instanceof BackupError ? e : new BackupError(reach(e));
  }
}

/** Keep a copy of a file that belongs to all trees (the accounts) in a tree's second folder: the newest few of its kind. */
export async function copyBeside(folder: string, id: string, file: string, sub: string, keep = 5): Promise<boolean> {
  await ownFolder(folder, id);
  const dir = join(folder, sub), name = basename(file);
  if (existsSync(join(dir, name))) return false;
  await copyChecked(file, join(dir, name));
  const kind = name.replace(/\d.*$/, "");
  for (const old of (await readdir(dir)).filter((f) => f.startsWith(kind) && !f.endsWith(".part")).sort().slice(0, -keep)) await rm(join(dir, old), { force: true });
  return true;
}

/** Fetch a second copy's tree file to `to`, checked against its checksum. */
export async function fetchCopy(folder: string, b: Backup, to: string) {
  let sum: string;
  try { sum = await copyChecked(join(folder, "backups", b.file), to); } catch (e) { throw e instanceof BackupError ? e : new BackupError(reach(e)); }
  if (b.info?.sha256 && b.info.sha256 !== sum) {
    await rm(to, { force: true });
    throw new BackupError(did("This copy is damaged: it no longer matches its checksum. Nothing was changed."));
  }
}

/** A lost tree back from its second folder: the newest copy (or `file`) and every photo, into a new tree folder. */
export async function rebuildFromFolder(folder: string, treeDir: string, file?: string): Promise<{ backup: Backup; files: number }> {
  if (treeExists(treeDir)) throw new BackupError(did("There is already a tree in {folder}. Choose a new folder.", { folder: treeDir }));
  const id = await markerOf(folder);
  if (!id) throw new BackupError(did("This is not a backup folder (no atavus-backup.json in it)."));
  const list = await listFolder(folder, id);
  const b = file ? list.find((x) => x.file === file) : list[0];
  if (!b) throw new BackupError(file ? did("No such backup in this folder.") : did("There is no backup in this folder."));
  await mkdir(treeDir, { recursive: true });
  const { total } = await copyMedia(join(folder, "media"), join(treeDir, "media"));
  await fetchCopy(folder, b, join(treeDir, "tree.sqlite")); // last: a tree folder counts as one once this is there
  // the same tree, so it may go on using this folder; choosing it is left to the user (this could be a test)
  writeBackupConfig(treeDir, { id, keep: "normal", every: "day" });
  return { backup: b, files: total };
}
