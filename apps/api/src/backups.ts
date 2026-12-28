// Backups for the Backups page, and the second copy. When a copy is due is
// looked at every few minutes for all trees (trees.ts), so a computer that was
// off catches up when it is on again.

import { did } from "@atavus/model";
import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  backup, backupDir, BackupError, changedAt, copyMedia, copyToFolder, deleteBackup, fetchCopy, history, isCurrent, KEEP, listBackups, listFolder, prepareFolder,
  readBackupConfig, restoreFrom, testBackup, writeBackupConfig, type Backup, type BackupConfig, type CopyEvery, type CopyProgress, type KeepLevel, type Tested,
} from "@atavus/store";
import { inDocker, lookAt, lostWithContainer, sameDisk, type Look } from "./folders";
import type { TreeState } from "./tree-state";
import { working } from "./working";

const MINUTE = 60_000;
const EVERY: Record<CopyEvery, number> = { hour: 60 * MINUTE, day: 24 * 60 * MINUTE, week: 7 * 24 * 60 * MINUTE };
/** Copy once the tree has been left alone this long, so a copy holds a whole sitting. */
const QUIET = 10 * MINUTE;
const RETRY = 30 * MINUTE;
/** Tell the user when copies have failed for this long. */
const WORRY = 3 * 24 * 60 * MINUTE;

/** Whether the automatic copy of a tree should run now. `mark`: when the tree last changed, asked for only when it matters. */
export function copyDue(c: BackupConfig, mark: () => string | undefined, at = Date.now()): boolean {
  if (!c.folder || (c.failed && at - Date.parse(c.failed.at) < RETRY)) return false;
  const m = mark();
  if (c.copied && (c.copied.changedAt === m || at - Date.parse(c.copied.at) < EVERY[c.every])) return false;
  return !m || at - Date.parse(m.slice(0, 24)) >= QUIET;
}
const DAY = 24 * 60 * MINUTE;
/** Whether the test restore should run now: every week, and after one that failed when there is a newer backup, or the next day. */
export function testDue(c: BackupConfig, newest: string | undefined, mark: () => string | undefined, at = Date.now()): boolean {
  if (!newest) return false;
  const age = c.tested ? at - Date.parse(c.tested.at) : Infinity, bad = !!(c.tested?.here?.error || c.tested?.folder?.error);
  if (age < (bad ? (c.tested!.here?.error && c.tested!.here.file !== newest ? RETRY : DAY) : 7 * DAY)) return false;
  const m = mark();
  return !m || at - Date.parse(m.slice(0, 24)) >= QUIET; // not while someone is at work
}
/** A sentence for the user when a backup turned out to be of no use, or the second copies have stopped working. */
export function worryOf(c: BackupConfig): string | null {
  const { here, folder } = c.tested ?? {};
  if (here?.error) return did("The newest backup can't be used. {change}", { change: here.error });
  if (folder?.error) return did("The newest second copy can't be used. {change}", { change: folder.error });
  const copy = copyWorry(c);
  return copy && did("The second copy has not worked for days. {change}", { change: copy });
}
function copyWorry(c: BackupConfig): string | null {
  if (!c.folder || !c.failed) return null;
  if (c.copied && Date.now() - Date.parse(c.copied.at) < Math.max(WORRY, 2 * EVERY[c.every])) return null;
  return c.failed.error;
}

/** A backup file someone sent in, looked at before it is used. */
export interface Uploaded { tree: string; persons: number; families: number; at?: string; last?: string; /** How many of its people are in this tree too. */ common: number; current: boolean }

export interface BackupRow extends Backup { current: boolean; changesSince?: number }

export class Backups {
  private config: BackupConfig;
  private progress?: CopyProgress;
  private running?: Promise<void>;
  private restoring = false;

  constructor(private readonly state: TreeState) {
    this.config = readBackupConfig(state.dir);
    // left when the program stopped halfway
    if (!state.of) try { for (const f of readdirSync(state.dir)) if (/^(testing-[0-9a-f]{8}|uploaded\.sqlite|tested\.sqlite|fetched\.sqlite)$/.test(f)) rmSync(join(state.dir, f), { recursive: true, force: true }); } catch { /* next time */ }
  }
  private get store() { return this.state.store; }
  private save(c: Partial<BackupConfig>) {
    this.config = { ...this.config, ...c };
    if (!this.config.id) this.config.id = randomUUID();
    writeBackupConfig(this.state.dir, this.config);
  }

  private rows(list: Backup[]): BackupRow[] {
    const changes = history(this.store, 100_000).filter((h) => !h.undone);
    const known = new Set(changes.map((h) => h.at));
    return list.map((b) => ({
      ...b, current: isCurrent(this.store, b),
      // only when the backup is an earlier point of this same history
      ...(b.info && (!b.info.last || known.has(b.info.last.at)) ? { changesSince: changes.filter((h) => h.at > (b.info!.last?.at ?? "")).length } : {}),
    }));
  }

  status() {
    const c = this.config;
    return {
      backups: this.rows(listBackups(this.store)),
      keep: c.keep, keepLevels: KEEP, every: c.every, folder: c.folder ?? null,
      sameDisk: !!c.folder && !!c.sameDisk, elsewhere: !!c.elsewhere, dir: this.state.dir, docker: inDocker(),
      copy: { running: !!this.running, progress: this.progress ?? null, last: c.copied ?? null, failed: c.failed ?? null, upToDate: !!c.copied?.changedAt && c.copied.changedAt === changedAt(this.store.db) },
      worry: this.worry(), tested: c.tested ?? null, testing: this.testing,
    };
  }

  // ---------------------------------------------------------------- trying whether they can be used

  private testing = false;
  testDue(at = Date.now()): boolean { return !this.testing && !this.busy && testDue(this.config, listBackups(this.store)[0]?.file, () => changedAt(this.store.db), at); }
  /** Open the newest backup here, and the newest in the second folder, as if the tree had to be brought back from them. */
  async test(): Promise<NonNullable<BackupConfig["tested"]>> {
    if (this.testing) throw new BackupError(did("The backups are being tested already."));
    this.testing = true;
    try {
      return await working({ kind: "copy", label: did("Testing the newest backups"), tree: this.state.tree.meta.name }, async () => {
        const tryOne = async (b: Backup, path: () => string | Promise<string>): Promise<Tested> => {
          try { return { file: b.file, persons: testBackup(await path(), this.state.dir, b.info).tree.persons.size }; } catch (e) {
            if (!(e instanceof BackupError)) throw e;
            return { file: b.file, error: e.message.replace(/ Nothing was changed\.$/, "") };
          }
        };
        const newest = listBackups(this.store)[0], here = newest && (await tryOne(newest, () => join(backupDir(this.store), newest.file)));
        let folder: Tested | undefined;
        if (this.config.folder) {
          const dir = this.config.folder, tmp = join(this.state.dir, "tested.sqlite");
          // a folder that can't be reached is told about by the copying
          const there = await listFolder(dir, this.config.id).then((l) => l[0], () => undefined);
          if (there) try { folder = await tryOne(there, async () => { await fetchCopy(dir, there, tmp); return tmp; }); } finally { rmSync(tmp, { force: true }); }
        }
        const tested = { at: new Date().toISOString(), ...(here && { here }), ...(folder && { folder }) };
        this.save({ tested });
        return tested;
      });
    } finally { this.testing = false; }
  }

  // ---------------------------------------------------------------- a backup from a file

  private get uploaded() { return join(this.state.dir, "uploaded.sqlite"); }
  private receiving = false;
  private forget?: ReturnType<typeof setTimeout>;
  /** Take in a backup file and look at it; `restore("", "upload")` then goes back to it. It is kept for an hour. */
  async receive(body: Readable): Promise<Uploaded> {
    if (this.receiving || this.restoring) { body.resume(); throw new BackupError(did("A backup is already being restored.")); }
    this.receiving = true;
    this.dropUpload();
    try {
      await pipeline(body, createWriteStream(this.uploaded));
      const { tree, info } = testBackup(this.uploaded, this.state.dir);
      let common = 0;
      for (const id of tree.persons.keys()) if (this.state.tree.persons.has(id)) common++;
      this.forget = setTimeout(() => this.dropUpload(), 60 * MINUTE);
      this.forget.unref();
      return { tree: tree.meta.name, persons: info.persons, families: info.families, common, current: !!info.changedAt && info.changedAt === changedAt(this.store.db),
        ...(info.changedAt && { at: info.changedAt.slice(0, 24) }), ...(info.last && { last: info.last.label }) };
    } catch (e) { this.dropUpload(); throw e; } finally { this.receiving = false; }
  }
  dropUpload() { clearTimeout(this.forget); rmSync(this.uploaded, { force: true }); }

  worry(): string | null { return worryOf(this.config); }

  make(note?: string) { return backup(this.store, { reason: "manual", ...(note ? { note } : {}) }); }
  remove(file: string) { deleteBackup(this.store, this.here(file).file); }
  private here(file: string): Backup {
    const b = listBackups(this.store).find((x) => x.file === file);
    if (!b) throw new BackupError(did("This backup is no longer there."));
    return b;
  }
  download(file: string) { return { dir: backupDir(this.store), file: this.here(file).file }; }
  async inFolder(): Promise<BackupRow[]> {
    return this.config.folder ? this.rows(await listFolder(this.config.folder, this.config.id)) : [];
  }

  look(path?: string): Promise<Look> { return lookAt(this.state.dir, this.config.id, path); }

  async configure(c: { keep?: KeepLevel; every?: CopyEvery; folder?: string | null; elsewhere?: boolean }) {
    if (c.folder !== undefined && this.running) throw new BackupError(did("A copy is being made. Try again when it is done."));
    if (!this.config.id) this.save({});
    const next: Partial<BackupConfig> = { ...(c.keep ? { keep: c.keep } : {}), ...(c.every ? { every: c.every } : {}), ...(c.elsewhere !== undefined ? { elsewhere: c.elsewhere || undefined } : {}) };
    if (c.folder === null) Object.assign(next, { folder: undefined, sameDisk: undefined, copied: undefined, failed: undefined });
    else if (c.folder) {
      if (inDocker() && (await lostWithContainer(c.folder))) throw new BackupError(did("This folder is inside the container, and is gone when the program is updated. Choose one the container was given."));
      const folder = await prepareFolder(this.state.dir, c.folder, this.config.id);
      Object.assign(next, { elsewhere: undefined, sameDisk: await sameDisk(this.state.dir, folder) });
      if (folder !== this.config.folder) Object.assign(next, { folder, copied: undefined, failed: undefined });
    }
    this.save(next);
  }

  /** Bring the second folder up to date. Returns at once; status() tells how it goes. */
  startCopy(): Promise<void> {
    const folder = this.config.folder;
    if (!folder) throw new BackupError(did("Choose a folder first."));
    return (this.running ??= working({ kind: "copy", label: did("Making the second copy"), tree: this.state.tree.meta.name }, async (tell) => {
      try {
        const newest = listBackups(this.store)[0];
        const b = newest && isCurrent(this.store, newest) ? newest : backup(this.store);
        const r = await copyToFolder(this.store, b, folder, this.config.id, this.config.keep, (p) => { this.progress = p; if (p.step === "photos") tell(p.done, p.total); });
        this.save({ sameDisk: await sameDisk(this.state.dir, folder), copied: { at: new Date().toISOString(), file: b.file, ...(b.info?.changedAt ? { changedAt: b.info.changedAt } : {}), files: r.files }, failed: undefined });
      } catch (e) {
        this.save({ failed: { at: new Date().toISOString(), error: e instanceof BackupError ? e.message : did("The copy failed.") } });
        if (!(e instanceof BackupError)) console.error(e);
      } finally { this.running = undefined; this.progress = undefined; }
    }));
  }

  /** Whether the automatic copy should run now. */
  due(at = Date.now()): boolean { return !this.running && copyDue(this.config, () => changedAt(this.store.db), at); }
  get busy() { return !!this.running || this.restoring || this.testing || this.receiving; }
  /** Wait for a copy under way. */
  async stop() { this.dropUpload(); await this.running; }

  /** Go back to a backup. The tree as it is now is backed up first, so this can be undone the same way. */
  restore(file: string, from: "here" | "folder" | "upload") {
    return working({ kind: "restore", label: did("Going back to a backup"), tree: this.state.tree.meta.name }, () => this.goBack(file, from));
  }
  private async goBack(file: string, from: "here" | "folder" | "upload"): Promise<{ safety: string; missing: number; fetched: number }> {
    if (this.restoring) throw new BackupError(did("A backup is already being restored."));
    this.restoring = true;
    const tmp = join(this.state.dir, "fetched.sqlite");
    try {
      let path: string;
      if (from === "folder") {
        const b = (await this.inFolder()).find((x) => x.file === file);
        if (!b) throw new BackupError(did("This backup is no longer there."));
        await fetchCopy(this.config.folder!, b, tmp);
        path = tmp;
      } else if (from === "upload") {
        path = this.uploaded;
        if (!existsSync(path)) throw new BackupError(did("The file is no longer there. Choose it again."));
      } else path = join(backupDir(this.store), this.here(file).file);
      const safety = backup(this.store, { reason: "restore", spare: from === "here" ? file : undefined });
      restoreFrom(this.store, path);
      this.state.reload();
      if (from === "upload") this.dropUpload();
      return { safety: safety.file, ...(await this.missingPhotos()) };
    } finally { rmSync(tmp, { force: true }); this.restoring = false; }
  }

  /** Photos the tree names but the media folder lacks; taken from the second folder when it has them. */
  private async missingPhotos() {
    const lacking = () => [...this.state.tree.media.values()].filter((m) => m.path && !existsSync(join(this.store.mediaDir, m.path))).length;
    const before = lacking();
    if (!before || !this.config.folder) return { missing: before, fetched: 0 };
    try { await copyMedia(join(this.config.folder, "media"), this.store.mediaDir); } catch { /* told as missing */ }
    const missing = lacking();
    return { missing, fetched: before - missing };
  }
}
