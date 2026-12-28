// Backups on small made-up trees.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyOps, buildIndex, emptyTree, runCommand, type Tree } from "@atavus/model";
import {
  backup, backupDir, backupIfDue, closeTree, copyToFolder, deleteBackup, fetchCopy, getSetting, history, isCurrent, listBackups, listFolder, loadTree,
  openTree, prepareFolder, rebuildFromFolder, recordChange, restoreFrom, saveTree, setSetting, testBackup, toThin, undoChange, type Backup, type TreeStore,
} from "./index";

let base: string, s: TreeStore, t: Tree, second: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "atavus-backup-"));
  second = join(base, "nas", "Family tree");
  t = emptyTree("Test");
  t.persons.set("p1", { id: "p1", sex: "F", names: [{ given: "Kari", surnames: [{ name: "Lien" }] }], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] });
  s = openTree(join(base, "tree"));
  saveTree(s, t);
  mkdirSync(join(s.mediaDir, "ab"));
  mkdirSync(join(s.mediaDir, ".thumbs"));
  writeFileSync(join(s.mediaDir, "ab", "one.jpg"), "picture one");
  writeFileSync(join(s.mediaDir, ".thumbs", "x.webp"), "cache");
});
afterEach(() => { closeTree(s); rmSync(base, { recursive: true, force: true }); });

const rename = (given: string) => {
  const ch = runCommand(t, buildIndex(t), { cmd: "person.update", personId: "p1", names: [{ index: 0, given, surnames: [] }] });
  applyOps(t, ch.ops);
  recordChange(s, ch);
};
const given = (x = s) => loadTree(x).persons.get("p1")!.names[0]!.given;
const damage = (path: string) => { const b = readFileSync(path); b.fill(7, 0, 3000); writeFileSync(path, b); };

describe("who made a change", () => {
  it("is written down, and a tree from before that is updated with its history kept", () => {
    rename("Before");
    s.db.exec("ALTER TABLE changes DROP COLUMN made_by; ALTER TABLE changes DROP COLUMN made_by_id; UPDATE meta SET value = '2' WHERE key = 'schema_version'");
    closeTree(s);
    s = openTree(join(base, "tree"));
    const ch = runCommand(t, buildIndex(t), { cmd: "person.update", personId: "p1", names: [{ index: 0, given: "After", surnames: [] }] });
    recordChange(s, ch, { id: "a1", name: "Ada" });
    expect(history(s).map((h) => h.by)).toEqual(["Ada", undefined]);
  });
});

describe("backups", () => {
  it("knows what is in each, and whether the tree changed since", () => {
    rename("Kari Anne");
    const b = backup(s, { reason: "manual", note: "Before the big clean-up" });
    expect(listBackups(s)).toEqual([b]);
    expect(b.info).toMatchObject({ reason: "manual", note: "Before the big clean-up", persons: 1, families: 0, last: { label: "Changed name of Kari Anne" } });
    expect(isCurrent(s, b)).toBe(true);
    expect(backupIfDue(s, 0)).toBeUndefined(); // nothing changed since: no new one, however old
    setSetting(s, "view", { a: 1 });
    expect(isCurrent(s, b)).toBe(false);
    const b2 = backupIfDue(s, 0)!; // the same second: another name, not the same file
    expect(listBackups(s).map((x) => x.file)).toEqual([b2.file, b.file]);
    deleteBackup(s, b.file);
    expect(readdirSync(backupDir(s)).length).toBe(2); // the other and its .json
    expect(() => deleteBackup(s, "../tree.sqlite")).toThrow("No such backup");
  });

  it("goes back to one: records, settings and history, and forward again", () => {
    rename("Kari Anne");
    setSetting(s, "view", { a: 1 });
    const old = backup(s);
    rename("Kari Anne Marie");
    setSetting(s, "view", { a: 2 });
    const safety = backup(s, { reason: "restore" });
    restoreFrom(s, join(backupDir(s), old.file));
    expect([given(), getSetting(s, "view"), history(s).length, isCurrent(s, old)]).toEqual(["Kari Anne", { a: 1 }, 1, true]);
    undoChange(s); // the history in the backup works
    expect(given()).toBe("Kari");
    restoreFrom(s, join(backupDir(s), safety.file));
    expect([given(), getSetting(s, "view"), history(s).length]).toEqual(["Kari Anne Marie", { a: 2 }, 2]);
    expect(readdirSync(s.dir).filter((f) => f.startsWith("restore"))).toEqual([]);
  });

  it("refuses a damaged backup or another file, and changes nothing", () => {
    const b = backup(s);
    const path = join(backupDir(s), b.file);
    rename("Kari Anne");
    damage(path);
    expect(() => restoreFrom(s, path)).toThrow(/Nothing was changed/);
    writeFileSync(path, "");
    expect(() => restoreFrom(s, path)).toThrow(/damaged/);
    expect([given(), history(s).length]).toEqual(["Kari Anne", 1]);
  });

  it("upgrades an older backup when going back to it, without changing the file", () => {
    const b = backup(s), path = join(backupDir(s), b.file);
    const old = openTree(join(base, "old"));
    saveTree(old, t);
    old.db.exec("ALTER TABLE changes DROP COLUMN undone; UPDATE meta SET value = '1' WHERE key = 'schema_version'");
    old.db.exec(`VACUUM INTO '${path.replace(".sqlite", "-9.sqlite")}'`);
    closeTree(old);
    const v1 = path.replace(".sqlite", "-9.sqlite"), before = readFileSync(v1);
    rename("Kari Anne");
    restoreFrom(s, v1);
    expect([given(), history(s)]).toEqual(["Kari", []]);
    rename("Again");
    expect(readFileSync(v1).equals(before)).toBe(true);
  });

  it("keeps the newest, then one a day and one a month", () => {
    const at = (iso: string, reason: "auto" | "manual" | "restore" = "auto"): Backup => ({ file: `tree-${iso}.sqlite`, at: iso, bytes: 1, info: { reason, persons: 1, families: 1 } });
    const list: Backup[] = [];
    for (let m = 1; m <= 12; m++) for (let d = 1; d <= 28; d++) for (const h of ["09", "15"]) list.push(at(`2020-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T${h}:00:00.000Z`));
    list.push(at("2019-01-01T00:00:00.000Z", "manual"), at("2019-01-02T00:00:00.000Z", "restore"));
    const gone = new Set(toThin(list, "normal").map((b) => b.file));
    const kept = list.filter((b) => !gone.has(b.file)).map((b) => b.at.slice(0, 13));
    // newest 10 = 5 days; then the last of 2 more days, and of 5 more months
    expect(kept).toEqual(["2020-07-28T15", "2020-08-28T15", "2020-09-28T15", "2020-10-28T15", "2020-11-28T15", "2020-12-22T15", "2020-12-23T15",
      ...["24", "25", "26", "27", "28"].flatMap((d) => [`2020-12-${d}T09`, `2020-12-${d}T15`]), "2019-01-01T00"]);
  });
});

describe("second copy in another folder", () => {
  it("copies the tree and only new photos, never deletes any, and rebuilds a lost tree", async () => {
    await prepareFolder(s.dir, second, "me");
    expect(await copyToFolder(s, backup(s), second, "me", "normal")).toEqual({ files: 1, copied: 1 });
    rmSync(join(s.mediaDir, "ab", "one.jpg")); // lost here: stays there
    writeFileSync(join(s.mediaDir, "two.jpg"), "picture two");
    rename("Kari Anne");
    const b = backup(s);
    expect(await copyToFolder(s, b, second, "me", "normal")).toEqual({ files: 1, copied: 1 });
    expect((await listFolder(second, "me")).length).toBe(2);
    expect(existsSync(join(second, "media", ".thumbs"))).toBe(false);

    // a folder from before the program was called Atavus
    renameSync(join(second, "atavus-backup.json"), join(second, "oftb-backup.json"));
    const r = await rebuildFromFolder(second, join(base, "new"));
    expect([r.backup.file, r.files]).toEqual([b.file, 2]);
    const n = openTree(join(base, "new"));
    expect(given(n)).toBe("Kari Anne");
    expect(readFileSync(join(n.mediaDir, "ab", "one.jpg"), "utf8")).toBe("picture one");
    closeTree(n);
    await expect(rebuildFromFolder(second, join(base, "new"))).rejects.toThrow("already a tree");
  });

  it("keeps a photo there when the one here got damaged", async () => {
    await prepareFolder(s.dir, second, "me");
    await copyToFolder(s, backup(s), second, "me", "normal");
    writeFileSync(join(s.mediaDir, "ab", "one.jpg"), "");
    await copyToFolder(s, listBackups(s)[0]!, second, "me", "normal");
    const names = readdirSync(join(second, "media", "ab"));
    expect(names.map((n) => readFileSync(join(second, "media", "ab", n), "utf8")).sort()).toEqual(["", "picture one"]);
  });

  it("notices a damaged copy", async () => {
    await prepareFolder(s.dir, second, "me");
    const b = backup(s);
    await copyToFolder(s, b, second, "me", "normal");
    damage(join(second, "backups", b.file));
    const there = (await listFolder(second, "me"))[0]!;
    await expect(fetchCopy(second, there, join(base, "x.sqlite"))).rejects.toThrow("damaged");
    expect(existsSync(join(base, "x.sqlite"))).toBe(false);
  });

  it("only uses its own folder", async () => {
    await expect(prepareFolder(s.dir, "Family tree", "me")).rejects.toThrow("full path");
    await expect(prepareFolder(s.dir, join(s.dir, "copy"), "me")).rejects.toThrow("outside");
    mkdirSync(second, { recursive: true });
    writeFileSync(join(second, "mine.txt"), "x");
    await expect(prepareFolder(s.dir, second, "me")).rejects.toThrow("other files");
    await expect(prepareFolder(s.dir, join(second, "mine.txt"), "me")).rejects.toThrow("can't be reached");
    const other = join(base, "nas", "other");
    await prepareFolder(s.dir, other, "you");
    await expect(prepareFolder(s.dir, other, "me")).rejects.toThrow("another tree");
    // a drive that isn't connected: an empty folder in its place is not filled
    const gone = join(base, "nas", "gone");
    await expect(copyToFolder(s, backup(s), gone, "me", "normal")).rejects.toThrow("can't be reached");
    mkdirSync(gone);
    await expect(copyToFolder(s, listBackups(s)[0]!, gone, "me", "normal")).rejects.toThrow("right drive");
    expect(readdirSync(gone)).toEqual([]);
  });
});

describe("trying whether a backup can be used", () => {
  const file = () => { const b = backup(s); return { b, path: join(backupDir(s), b.file) }; };
  it("opens it as a tree, and leaves nothing behind", () => {
    const { b, path } = file(), before = readFileSync(path);
    const r = testBackup(path, s.dir, b.info);
    expect([r.tree.persons.size, r.info.persons, r.tree.meta.name]).toEqual([1, 1, "Test"]);
    expect(readFileSync(path).equals(before)).toBe(true);
    expect(readdirSync(s.dir).filter((f) => f.startsWith("testing"))).toEqual([]);
  });
  it("says what is wrong with one that can't", () => {
    const { b, path } = file();
    expect(() => testBackup(path, s.dir, { persons: 2, families: 0 })).toThrow("should have 2");
    const change = (sql: string) => { const x = join(base, "changed.sqlite"); writeFileSync(x, readFileSync(path)); const db = new DatabaseSync(x); db.exec(sql); db.close(); return x; };
    expect(() => testBackup(change("UPDATE persons SET data = 'no'"), s.dir)).toThrow("damaged");
    expect(() => testBackup(change("CREATE TRIGGER x AFTER UPDATE ON meta BEGIN DELETE FROM persons; END"), s.dir)).toThrow("not a family tree");
    expect(() => testBackup(change("UPDATE meta SET value = '99' WHERE key = 'schema_version'"), s.dir)).toThrow("newer version");
    expect(() => testBackup(change("INSERT INTO media VALUES ('m9', NULL, '{\"id\":\"m9\",\"path\":\"../../x.jpg\",\"noteIds\":[],\"citationIds\":[]}', '')"), s.dir)).toThrow("outside");
    writeFileSync(join(base, "x.txt"), "not a tree at all, only some words");
    expect(() => testBackup(join(base, "x.txt"), s.dir)).toThrow("not a family tree");
    damage(path);
    expect(() => testBackup(path, s.dir, b.info)).toThrow("damaged");
    expect(readdirSync(s.dir).filter((f) => f.startsWith("testing"))).toEqual([]);
  });
});

it("does not thin out the backup it is about to go back to", () => {
  const old = backup(s);
  // much newer ones than fit
  for (let i = 0; i < 12; i++) for (const end of ["", ".json"]) { const from = join(backupDir(s), old.file.replace(/\.sqlite$/, end || ".sqlite")); if (existsSync(from)) writeFileSync(join(backupDir(s), `tree-2090-01-${String(i + 10)}_00-00-00${end || ".sqlite"}`), readFileSync(from)); }
  for (let m = 1; m <= 9; m++) writeFileSync(join(backupDir(s), `tree-2089-0${m}-01_00-00-00.sqlite`), readFileSync(join(backupDir(s), old.file)));
  backup(s, { reason: "restore", spare: old.file });
  expect(existsSync(join(backupDir(s), old.file))).toBe(true);
  backup(s);
  expect(existsSync(join(backupDir(s), old.file))).toBe(false);
});
