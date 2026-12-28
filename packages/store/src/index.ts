// Tree storage: one folder per tree, holding `tree.sqlite` and a `media/` folder.
// Uses Node's built-in SQLite (no native packages to build).
//
// Each record type has its own table of JSON documents (id, ref, data), much
// like Gramps stores its objects. The whole tree is loaded into memory for
// layout and search; edits write single rows. The `changes` table is the
// history that undo/redo will use.

import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { COLLECTIONS, emptyTree, type Change, type Collection, type Op, type Tree, type TreeMeta } from "@atavus/model";

export const SCHEMA_VERSION = 4;

export interface TreeStore {
  dir: string;
  db: DatabaseSync;
  mediaDir: string;
}

const now = () => new Date().toISOString();

export function openTree(dir: string): TreeStore {
  mkdirSync(join(dir, "media"), { recursive: true });
  const db = new DatabaseSync(join(dir, "tree.sqlite"));
  try {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;");
    migrate(db);
  } catch (e) { db.close(); throw e; } // a damaged file must not stay locked
  return { dir, db, mediaDir: join(dir, "media") };
}

export function treeExists(dir: string): boolean {
  return existsSync(join(dir, "tree.sqlite"));
}

export interface TreePeek { name: string; people: number; media: number; changedAt?: string }
/** The name and size of a tree, without opening it for use. Throws when it can't be read. */
export function peekTree(dir: string): TreePeek {
  const db = new DatabaseSync(join(dir, "tree.sqlite"), { readOnly: true });
  try {
    const meta = db.prepare("SELECT value FROM meta WHERE key = 'tree'").get() as { value: string } | undefined, at = changedAt(db);
    const count = (c: "persons" | "media") => (db.prepare(`SELECT COUNT(*) AS n FROM ${c}`).get() as { n: number }).n;
    return { name: (meta && (JSON.parse(meta.value) as TreeMeta).name) || "Family tree", people: count("persons"), media: count("media"), ...(at && { changedAt: at }) };
  } finally { db.close(); }
}

/** What one tree has and another lacks. */
export interface OnlyIn { shared: number; people: number; changes: number; /** Records that are missing or say something else there, though it wasn't changed there later. */ records: number }
/** Compare two trees without opening them for use; undefined when they share nobody. */
export function onlyIn(dir: string, other: string): OnlyIn | undefined {
  const db = new DatabaseSync(join(dir, "tree.sqlite"), { readOnly: true });
  try {
    db.prepare("ATTACH DATABASE ? AS other").run(join(other, "tree.sqlite"));
    const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    const shared = n("SELECT COUNT(*) AS n FROM main.persons a JOIN other.persons b ON a.id = b.id");
    if (!shared) return undefined;
    const has = (schema: string) => n(`SELECT COUNT(*) AS n FROM ${schema}.sqlite_master WHERE name = 'changes'`) > 0; // not from before there was a history
    const [here, there] = [has("main"), has("other")], same = "b.at = a.at AND b.label = a.label AND b.undone = 0";
    const changes = !here ? 0 : n(`SELECT COUNT(*) AS n FROM main.changes a WHERE a.undone = 0${there ? ` AND NOT EXISTS (SELECT 1 FROM other.changes b WHERE ${same})` : ""}`);
    const later = !there ? [] : db.prepare(`SELECT ops FROM other.changes a${here ? ` WHERE NOT EXISTS (SELECT 1 FROM main.changes b WHERE ${same})` : ""} ORDER BY a.seq`).all() as { ops: string }[];
    // what a record said before it was first changed there: when that is what it says here, nothing is lost
    const was = new Map<string, unknown>();
    for (const r of later) for (const o of JSON.parse(r.ops) as { c: string; id: string; before: unknown }[]) if (!was.has(`${o.c} ${o.id}`)) was.set(`${o.c} ${o.id}`, o.before);
    let records = 0;
    for (const c of COLLECTIONS) for (const r of db.prepare(`SELECT a.id, a.data FROM main.${c} a LEFT JOIN other.${c} b ON a.id = b.id WHERE b.data IS NOT a.data`).all() as { id: string; data: string }[]) {
      const before = was.get(`${c} ${r.id}`);
      if (!before || !isDeepStrictEqual(before, JSON.parse(r.data))) records++;
    }
    return { shared, people: n("SELECT COUNT(*) AS n FROM main.persons") - shared, changes, records };
  } finally { db.close(); }
}

export function closeTree(s: TreeStore) {
  s.db.close();
}

export function migrate(db: DatabaseSync) {
  db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | undefined;
  const version = row ? Number(row.value) : 0;
  if (version > SCHEMA_VERSION) throw new Error(`Tree was written by a newer version (schema ${version}).`);
  if (version < 1) {
    db.exec("BEGIN");
    for (const c of COLLECTIONS) {
      db.exec(`CREATE TABLE IF NOT EXISTS ${c} (id TEXT PRIMARY KEY, ref TEXT, data TEXT NOT NULL, updated_at TEXT NOT NULL)`);
      db.exec(`CREATE INDEX IF NOT EXISTS ${c}_ref ON ${c}(ref)`);
    }
    db.exec(`CREATE TABLE IF NOT EXISTS changes (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, label TEXT NOT NULL, ops TEXT NOT NULL)`);
    setMeta(db, "schema_version", "1");
    db.exec("COMMIT");
  }
  if (version < 2) {
    // undo/redo: a change stays in the history after being undone, marked, until a new change replaces it
    db.exec("BEGIN");
    const cols = (db.prepare("PRAGMA table_info(changes)").all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes("undone")) db.exec("ALTER TABLE changes ADD COLUMN undone INTEGER NOT NULL DEFAULT 0");
    setMeta(db, "schema_version", "2");
    db.exec("COMMIT");
  }
  if (version < 3) {
    // who made a change, by name: the history stays readable when an account is gone
    db.exec("BEGIN");
    const cols = (db.prepare("PRAGMA table_info(changes)").all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes("made_by")) db.exec("ALTER TABLE changes ADD COLUMN made_by TEXT");
    setMeta(db, "schema_version", "3");
    db.exec("COMMIT");
  }
  if (version < 4) {
    // and by account: everyone undoes their own changes
    db.exec("BEGIN");
    const cols = (db.prepare("PRAGMA table_info(changes)").all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes("made_by_id")) db.exec("ALTER TABLE changes ADD COLUMN made_by_id TEXT");
    setMeta(db, "schema_version", "4");
    db.exec("COMMIT");
  }
  if (!changedAt(db)) touch(db); // trees from before there was a mark
}

function setMeta(db: DatabaseSync, key: string, value: string) {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

/** Mark the tree as changed; backups with the same mark hold the same content. */
function touch(db: DatabaseSync) { setMeta(db, "changed_at", `${now()} ${randomUUID().slice(0, 8)}`); }
/** The tree's mark: when it last changed in any way (records, settings, undo), and a random part. Older backup files have none. */
export function changedAt(db: DatabaseSync): string | undefined {
  return (db.prepare("SELECT value FROM meta WHERE key = 'changed_at'").get() as { value: string } | undefined)?.value;
}

/** Replace everything in the store with `tree` (used by import), in one transaction. */
export function saveTree(s: TreeStore, tree: Tree) {
  const { db } = s;
  const at = now();
  db.exec("BEGIN");
  try {
    for (const c of COLLECTIONS) {
      db.exec(`DELETE FROM ${c}`);
      const ins = db.prepare(`INSERT INTO ${c} (id, ref, data, updated_at) VALUES (?, ?, ?, ?)`);
      for (const obj of tree[c].values()) {
        const o = obj as { id: string; ref?: string };
        ins.run(o.id, o.ref ?? null, JSON.stringify(obj), at);
      }
    }
    db.exec("DELETE FROM changes");
    setMeta(db, "tree", JSON.stringify(tree.meta));
    touch(db);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/** Load the whole tree into memory. */
export function loadTree(s: TreeStore): Tree {
  const metaRow = s.db.prepare("SELECT value FROM meta WHERE key = 'tree'").get() as { value: string } | undefined;
  const meta: TreeMeta = metaRow ? JSON.parse(metaRow.value) : { name: "Untitled" };
  const tree = emptyTree(meta.name);
  tree.meta = meta;
  for (const c of COLLECTIONS) {
    const map = tree[c] as Map<string, unknown>;
    // many at a time: one by one takes twice as long in a very large tree
    const some = s.db.prepare(`SELECT max(at) AS last, group_concat(data, ',') AS data FROM (SELECT rowid AS at, data FROM ${c} WHERE rowid > ? ORDER BY rowid LIMIT 500)`);
    for (let at = 0; ;) {
      const { last, data } = some.get(at) as { last: number | null; data: string | null };
      if (last === null) break;
      for (const o of JSON.parse(`[${data}]`) as { id: string }[]) map.set(o.id, o);
      at = last;
    }
  }
  return tree;
}

/** Insert or replace one object. */
export function putObject<T extends { id: string; ref?: string }>(s: TreeStore, c: Collection, obj: T) {
  s.db.prepare(`INSERT INTO ${c} (id, ref, data, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET ref = excluded.ref, data = excluded.data, updated_at = excluded.updated_at`)
    .run(obj.id, obj.ref ?? null, JSON.stringify(obj), now());
}

export function deleteObject(s: TreeStore, c: Collection, id: string) {
  s.db.prepare(`DELETE FROM ${c} WHERE id = ?`).run(id);
}

export function setTreeMeta(s: TreeStore, meta: TreeMeta) {
  setMeta(s.db, "tree", JSON.stringify(meta));
  touch(s.db);
}

export function counts(s: TreeStore): Record<Collection, number> {
  return Object.fromEntries(COLLECTIONS.map((c) => [c, (s.db.prepare(`SELECT count(*) AS n FROM ${c}`).get() as { n: number }).n])) as Record<Collection, number>;
}

/** Per-tree settings (view options and the like), stored as JSON in the meta table. */
export function getSetting<T>(s: TreeStore, key: string): T | undefined {
  const row = s.db.prepare("SELECT value FROM meta WHERE key = ?").get(`setting:${key}`) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as T) : undefined;
}

export function setSetting(s: TreeStore, key: string, value: unknown) {
  setMeta(s.db, `setting:${key}`, JSON.stringify(value));
  touch(s.db);
}

export function dropSetting(s: TreeStore, key: string) {
  s.db.prepare("DELETE FROM meta WHERE key = ?").run(`setting:${key}`);
  touch(s.db);
}
/** Those whose key begins like this, by key. */
export function settingsLike<T>(s: TreeStore, start: string): Record<string, T> {
  const from = `setting:${start}`, rows = s.db.prepare("SELECT key, value FROM meta WHERE substr(key, 1, ?) = ?").all(from.length, from) as { key: string; value: string }[];
  return Object.fromEntries(rows.map((r) => [r.key.slice(8), JSON.parse(r.value) as T]));
}

export function getTreeMeta(s: TreeStore): TreeMeta {
  const row = s.db.prepare("SELECT value FROM meta WHERE key = 'tree'").get() as { value: string } | undefined;
  return row ? JSON.parse(row.value) : { name: "Untitled" };
}

// ---------------------------------------------------------------- changes: history, undo, redo

export interface HistoryEntry { seq: number; at: string; label: string; undone: boolean; /** Who made it, when people sign in. */ by?: string; /** The account it was made with. */ byId?: string }

export function inTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

function writeOps(s: TreeStore, ops: Op[], direction: "do" | "undo") {
  const list = direction === "do" ? ops : [...ops].reverse();
  for (const op of list) {
    const v = (direction === "do" ? op.after : op.before) as { id: string; ref?: string } | null;
    if (v === null) deleteObject(s, op.c, op.id);
    else putObject(s, op.c, v);
  }
  touch(s.db);
}

/** Who is asking: their own changes are the ones they undo. Left out when nobody signs in: then all are everyone's. */
export interface Maker { id: string; name: string; /** Also theirs: changes from before there were accounts. */ old?: boolean }
const theirs = (by?: Maker): [string, string[]] => (!by ? ["1 = 1", []] : by.old ? ["(made_by_id = ? OR made_by_id IS NULL)", [by.id]] : ["made_by_id = ?", [by.id]]);

/** Write a change and remember it. What its maker had undone can't be redone after this. */
export function recordChange(s: TreeStore, change: Change, by?: Maker): HistoryEntry {
  const at = now(), [mine, who] = theirs(by);
  return inTransaction(s.db, () => {
    s.db.prepare(`DELETE FROM changes WHERE undone > 0 AND ${mine}`).run(...who);
    writeOps(s, change.ops, "do");
    const r = s.db.prepare("INSERT INTO changes (at, label, ops, undone, made_by, made_by_id) VALUES (?, ?, ?, 0, ?, ?)").run(at, change.label, JSON.stringify(change.ops), by?.name ?? null, by?.id ?? null);
    return { seq: Number(r.lastInsertRowid), at, label: change.label, undone: false, ...(by && { by: by.name }) };
  });
}

/** What to undo or redo, and how. */
export interface Which {
  by?: Maker;
  /** This change, whoever made it; else the last one of `by`. */
  seq?: number;
  /** Makes the change fit the tree as it is now; `last`: nothing has changed since. Its result goes from what is there to what will be. */
  fit?: (ops: Op[], last: boolean, seq: number) => Op[];
}
type Row = { seq: number; at: string; label: string; ops: string };

/** Undo the latest change that isn't undone: returns it (the caller applies its ops backwards in memory too). */
export function undoChange(s: TreeStore, { by, seq, fit }: Which = {}): (HistoryEntry & { ops: Op[] }) | undefined {
  return inTransaction(s.db, () => {
    const [mine, who] = theirs(by), top = (s.db.prepare("SELECT MAX(seq) AS seq FROM changes WHERE undone = 0").get() as { seq: number | null }).seq;
    const row = (seq === undefined ? s.db.prepare(`SELECT seq, at, label, ops FROM changes WHERE undone = 0 AND ${mine} ORDER BY seq DESC LIMIT 1`).get(...who)
      : s.db.prepare("SELECT seq, at, label, ops FROM changes WHERE undone = 0 AND seq = ?").get(seq)) as Row | undefined;
    if (!row) return undefined;
    let ops = JSON.parse(row.ops) as Op[];
    if (fit) ops = fit(ops, row.seq === top, row.seq).map((o) => ({ ...o, before: o.after, after: o.before })).reverse();
    writeOps(s, ops, "undo");
    // counting up, so that what was undone last is redone first
    s.db.prepare("UPDATE changes SET undone = (SELECT MAX(undone) + 1 FROM changes) WHERE seq = ?").run(row.seq);
    return { seq: row.seq, at: row.at, label: row.label, undone: true, ops };
  });
}

/** Redo what was undone last. */
export function redoChange(s: TreeStore, { by, seq, fit }: Which = {}): (HistoryEntry & { ops: Op[] }) | undefined {
  return inTransaction(s.db, () => {
    const [mine, who] = theirs(by);
    const row = (seq === undefined ? s.db.prepare(`SELECT seq, at, label, ops FROM changes WHERE undone > 0 AND ${mine} ORDER BY undone DESC, seq ASC LIMIT 1`).get(...who)
      : s.db.prepare("SELECT seq, at, label, ops FROM changes WHERE undone > 0 AND seq = ?").get(seq)) as Row | undefined;
    if (!row) return undefined;
    let ops = JSON.parse(row.ops) as Op[];
    if (fit) ops = fit(ops, !s.db.prepare("SELECT 1 FROM changes WHERE undone = 0 AND seq > ? LIMIT 1").get(row.seq), row.seq);
    writeOps(s, ops, "do");
    s.db.prepare("UPDATE changes SET undone = 0 WHERE seq = ?").run(row.seq);
    return { seq: row.seq, at: row.at, label: row.label, undone: false, ops };
  });
}

/** What Undo and Redo would do next, by name. */
export const nextUndo = (s: TreeStore, { by }: Which): string | undefined => { const [mine, who] = theirs(by); return (s.db.prepare(`SELECT label FROM changes WHERE undone = 0 AND ${mine} ORDER BY seq DESC LIMIT 1`).get(...who) as { label: string } | undefined)?.label; };
export const nextRedo = (s: TreeStore, { by }: Which): string | undefined => { const [mine, who] = theirs(by); return (s.db.prepare(`SELECT label FROM changes WHERE undone > 0 AND ${mine} ORDER BY undone DESC, seq ASC LIMIT 1`).get(...who) as { label: string } | undefined)?.label; };

/** Changes made after a time or a change, oldest first, with what they did. */
export function changesSince(s: TreeStore, o: { at: string } | { seq: number }): { seq: number; at: string; label: string; ops: Op[]; by?: string; byId?: string }[] {
  const rows = ("at" in o ? s.db.prepare("SELECT seq, at, label, ops, made_by, made_by_id FROM changes WHERE undone = 0 AND at > ? ORDER BY seq").all(o.at)
    : s.db.prepare("SELECT seq, at, label, ops, made_by, made_by_id FROM changes WHERE undone = 0 AND seq > ? ORDER BY seq").all(o.seq)) as (Row & { made_by: string | null; made_by_id: string | null })[];
  return rows.map((r) => ({ seq: r.seq, at: r.at, label: r.label, ops: JSON.parse(r.ops) as Op[], ...(r.made_by && { by: r.made_by }), ...(r.made_by_id && { byId: r.made_by_id }) }));
}

/** The latest changes, newest first. */
export function history(s: TreeStore, limit = 200): HistoryEntry[] {
  return (s.db.prepare("SELECT seq, at, label, undone, made_by, made_by_id FROM changes ORDER BY seq DESC LIMIT ?").all(limit) as
    { seq: number; at: string; label: string; undone: number; made_by: string | null; made_by_id: string | null }[]).map(({ made_by, made_by_id, ...r }) => ({ ...r, undone: !!r.undone, ...(made_by && { by: made_by }), ...(made_by_id && { byId: made_by_id }) }));
}

// ---------------------------------------------------------------- whole-tree copies (archive export and restore)

/** Every setting of the tree, by key. */
export function allSettings(s: TreeStore): Record<string, unknown> {
  const rows = s.db.prepare("SELECT key, value FROM meta WHERE key LIKE 'setting:%'").all() as { key: string; value: string }[];
  return Object.fromEntries(rows.map((r) => [r.key.slice(8), JSON.parse(r.value)]));
}

/** The whole change history with its ops, oldest first. */
export function fullHistory(s: TreeStore): { at: string; label: string; ops: Op[]; undone: boolean; by?: string }[] {
  return (s.db.prepare("SELECT at, label, ops, undone, made_by FROM changes ORDER BY seq").all() as { at: string; label: string; ops: string; undone: number; made_by: string | null }[])
    .map((r) => ({ at: r.at, label: r.label, ops: JSON.parse(r.ops) as Op[], undone: !!r.undone, ...(r.made_by && { by: r.made_by }) }));
}

/** Put a history back (after saveTree, which empties it). */
export function restoreHistory(s: TreeStore, rows: { at: string; label: string; ops: Op[]; undone: boolean; by?: string }[]) {
  inTransaction(s.db, () => {
    const ins = s.db.prepare("INSERT INTO changes (at, label, ops, undone, made_by) VALUES (?, ?, ?, ?, ?)");
    for (const r of rows) ins.run(r.at, r.label, JSON.stringify(r.ops), r.undone ? 1 : 0, r.by ?? null);
  });
}

export * from "./zip";
export * from "./archive";
export * from "./backup";
export * from "./copy";
export * from "./verify";
export * from "./export";
export { importTreeFile, nameFrom, ImportError, kindOfFile, type ImportStep, type FileImportResult, type MediaReport } from "./import-file";
