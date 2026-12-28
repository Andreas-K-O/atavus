// Where the user's trees are: a folder they choose the first time, the same for
// the program without installing and the one from the Store. Which one is
// written in .atavus in their user folder. No windows here (main.ts has them),
// so that the tests can try it.

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { copyFile, mkdir, open, readdir, rename, stat, statfs } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, parse, resolve, sep } from "node:path";
import { t } from "@atavus/model";

/** Something the user can do something about. */
export class HomeError extends Error {}

const WINDOWS = process.platform === "win32", SAME_CASE = WINDOWS || process.platform === "darwin"; // where Trees and trees are one folder
const note = () => join(homedir(), ".atavus");
const fold = (s: string) => (SAME_CASE ? s.toLowerCase() : s);
const read = (file: string) => { try { return readFileSync(file, "utf8").trim(); } catch { return undefined; } };
const entries = (dir: string) => { try { return readdirSync(dir).sort().map((n) => join(dir, n)); } catch { return []; } };
const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };

export const same = (a: string, b: string) => fold(resolve(a)) === fold(resolve(b));
/** Whether it is the outer folder, or somewhere in it. */
const within = (dir: string, outer: string) => same(dir, outer) || fold(resolve(dir)).startsWith(fold(resolve(outer)).replace(/[\\/]$/, "") + sep);
const full = (s: string) => isAbsolute(s) && (!WINDOWS || /^([a-z]:[\\/]|\\\\)/i.test(s)) && !(WINDOWS ? /[<>"|?*\0-\x1f]|.:.*:/ : /\0/).test(s);

/** What is suggested the first time; never the folder of the program itself, should it be there. */
export const suggested = (program: string) => { const d = join(homedir(), "Atavus"); return within(program, d) || within(d, program) ? join(homedir(), "Atavus trees") : d; }; // a name, not shown
/** The folder chosen before. */
export const chosen = () => { const s = read(note()); return s && full(s) ? s : undefined; };
export const choose = (dir: string) => writeFileSync(note(), `${dir}\n`);

const isTree = (dir: string) => existsSync(join(dir, "tree.sqlite"));
/** Trees in it, without those that were removed. */
export const treesIn = (home: string) => entries(join(home, "trees")).filter((d) => isTree(d) && !basename(d).startsWith(".")).length;
const ours = (dir: string) => isDir(join(dir, "trees"));

/** The folder to use when this one was picked: itself when it is new, empty or has trees of this program, else a new one in it. */
export function fit(picked: string, program: string): string {
  let dir = resolve(picked);
  if (!full(picked) || (existsSync(dir) && !isDir(dir))) throw new HomeError(t("That is a file. Choose a folder."));
  if (ours(dir)) return dir;
  if (parse(dir).root === dir || entries(dir).length) {
    dir = join(dir, "Atavus"); // not shown
    if (existsSync(dir) && !ours(dir) && entries(dir).length) throw new HomeError(t("There is already another folder called Atavus there. Choose another place, or type a new name."));
  }
  if (within(dir, program)) throw new HomeError(t("That is in the folder of the program itself, which is replaced when you get a newer version. Choose a place outside it."));
  return dir;
}

/** Makes the folder, and tries to write in it. */
export function ready(dir: string): void {
  try { mkdirSync(dir, { recursive: true }); const probe = join(dir, ".probe"); writeFileSync(probe, ""); rmSync(probe); }
  catch { throw new HomeError(t("The program is not allowed to save in this folder:\n{folder}", { folder: dir })); }
}

/** Why a tree can be damaged in that folder, if it can. */
export function worry(dir: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (network(dir)) return t("This folder is on a network drive.");
  for (const k of ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]) if (env[k] && within(dir, env[k])) return t("This folder is kept in step by {program}.", { program: "OneDrive" });
  const synced = /[\\/](Dropbox|Google Drive|My Drive|iCloudDrive|OneDrive|Mobile Documents|CloudStorage)[\\/]/i.exec(`${resolve(dir)}${sep}`)?.[1];
  return synced && t("This folder is kept in step by {program}.", { program: /^(iCloudDrive|Mobile Documents|CloudStorage)$/i.test(synced) ? "iCloud" : /^my drive$/i.test(synced) ? "Google Drive" : synced }); // not shown
}
const NETWORK = new Set([0x6969, 0xff534d42, 0xfe534d42, 0x517b, 0x65735546]); // NFS, SMB three ways, sshfs and the like
function network(dir: string): boolean {
  if (dir.startsWith("\\\\")) return true;
  try {
    if (WINDOWS) return realpathSync.native(parse(resolve(dir)).root).startsWith("\\\\"); // a letter given to a network drive
    return process.platform === "linux" && NETWORK.has(statfsSync(nearest(dir)).type >>> 0);
  } catch { return false; }
}
/** The folder itself, or the first one above it that is there. */
const nearest = (dir: string): string => { let d = resolve(dir); while (!existsSync(d) && dirname(d) !== d) d = dirname(d); return d; };

export interface Moved { trees: number; /** They were on another disk, so those left there are kept, here. */ kept?: string }
interface Step { from: string; to: string; part?: string; aside: string; done: 0 | 1 | 2 }

/**
 * Moves everything of the user's from one folder to the other, beside what is
 * there already: nothing is written over. All of it, or nothing. On another
 * disk it is copied and compared, and the old files are put in a folder of
 * their own instead of being deleted. Nothing may be using either folder.
 */
export async function move(from: string, to: string, tell: (part: number) => void = () => {}, { otherDisk = false, patience = 3000 } = {}): Promise<Moved> {
  from = resolve(from); to = resolve(to);
  if (within(from, to) || within(to, from)) throw new HomeError(t("One of the folders is inside the other. Choose another place."));
  ready(to);
  const copy = otherDisk || statSync(from).dev !== statSync(to).dev, aside = free(join(from, "moved")), steps = plan(from, to, aside), made: string[] = [];
  const trees = steps.filter((s) => isTree(s.from) && !s.from.includes(`${sep}removed${sep}`)).length; // not shown
  try {
    if (copy) {
      let need = 0; for (const s of steps) need += await sizeOf(s.from);
      const disk = await statfs(to).catch(() => undefined); // not all network shares say
      if (disk && need > disk.bavail * disk.bsize - 100e6) throw new HomeError(t("There is not enough room there: {n} MB is needed.", { n: Math.floor(need / 1e6 + 100) }));
      let done = 0;
      for (const s of steps) { make(dirname(s.to), made); s.part = `${s.to}.part`; await copyAll(s.from, s.part, (n) => { done += n; tell(need ? done / need : 1); }); } // not shown
    }
    for (const s of steps) {
      if (!copy) { make(dirname(s.to), made); await shift(s.from, s.to, patience); s.done = 1; continue; }
      await shift(s.part!, s.to, patience); s.done = 1;
      mkdirSync(dirname(s.aside), { recursive: true }); await shift(s.from, s.aside, patience); s.done = 2;
    }
  } catch (e) {
    for (const s of steps.reverse()) {
      if (!copy) { if (s.done) await shift(s.to, s.from, patience); continue; }
      if (s.done === 2) await shift(s.aside, s.from, patience);
      const mine = s.done ? s.to : s.part; // a copy made just now; the files themselves are back where they were
      if (mine) try { rmSync(mine, { recursive: true, force: true }); } catch { /* it stays, as .part */ }
    }
    if (copy) tidy(aside);
    for (const d of made.reverse()) tidy(d);
    if (e instanceof HomeError) throw e;
    throw new HomeError(`${t("The trees could not be moved, and are still in {folder}.", { folder: from })}\n\n${(e as Error).message}`);
  }
  for (const sub of [join("trees", "removed"), "trees", "places", "languages"]) tidy(join(from, sub));
  for (const own of ["log.txt", "address.txt", "place-accepted.txt", "window.json"]) try { rmSync(join(from, own), { force: true }); } catch { /* not worth stopping for */ }
  tidy(from);
  return { trees, ...(copy && steps.length && { kept: aside }) };
}

function plan(from: string, to: string, aside: string): Step[] {
  const steps: Step[] = [], taken = new Set<string>(), into = join(to, "trees");
  const add = (a: string, b: string) => { taken.add(fold(b)); steps.push({ from: a, to: b, aside: aside + a.slice(from.length), done: 0 }); };
  const there = (p: string) => taken.has(fold(p)) || existsSync(p);
  let renamed = false;
  for (const e of entries(join(from, "trees"))) {
    const name = basename(e);
    if (/^(removed|assistants\.json)$/i.test(name)) continue;
    let b = join(into, name);
    if (isTree(e)) { for (let i = 2; there(b); i++) { b = join(into, `${name}-${i}`); renamed = true; } add(e, b); }
    else if (!there(b)) add(e, b);
  }
  for (const e of entries(join(from, "trees", "removed"))) { const first = join(into, "removed", basename(e)); let b = first; for (let i = 2; there(b); i++) b = `${first}-${i}`; add(e, b); }
  // the keys of AI apps name the folder of a tree: not when that is another tree now
  const keys = join(from, "trees", "assistants.json");
  if (existsSync(keys) && !renamed && !there(join(into, "assistants.json"))) add(keys, join(into, "assistants.json"));
  for (const sub of ["places", "languages"]) for (const e of entries(join(from, sub))) { const b = join(to, sub, basename(e)); if (!there(b)) add(e, b); }
  const settings = join(from, SETTINGS); // the theme and the like
  if (existsSync(settings) && !there(join(to, SETTINGS))) add(settings, join(to, SETTINGS));
  return steps;
}
/** What the window itself keeps, beside the trees. */
export const SETTINGS = "window-settings";

const free = (p: string) => { let q = p; for (let i = 2; existsSync(q); i++) q = `${p}-${i}`; return q; };
function make(dir: string, made: string[]): void { if (existsSync(dir)) return; make(dirname(dir), made); mkdirSync(dir); made.push(dir); }
/** Something that looks through new files, or a program just closed, can hold one for a moment. */
async function shift(a: string, b: string, patience: number): Promise<void> {
  for (const until = Date.now() + patience; ;) {
    try { await rename(a, b); return; } catch (e) { if (!/^(EPERM|EBUSY|EACCES)$/.test((e as NodeJS.ErrnoException).code ?? "") || Date.now() > until) throw e; }
    await new Promise((ok) => setTimeout(ok, 100));
  }
}
/** Only when nothing is in it. */
function tidy(dir: string): void {
  if (!isDir(dir)) return;
  if (basename(dir).startsWith("moved")) for (const d of entries(dir)) if (isDir(d)) tidyAll(d);
  try { rmdirSync(dir); } catch { /* something is */ }
}
function tidyAll(dir: string): void { for (const d of entries(dir)) if (isDir(d)) tidyAll(d); try { rmdirSync(dir); } catch { /* something is in it */ } }
async function sizeOf(p: string): Promise<number> {
  const s = await stat(p);
  if (!s.isDirectory()) return s.size;
  let n = 0; for (const f of await readdir(p)) n += await sizeOf(join(p, f));
  return n;
}
async function copyAll(a: string, b: string, done: (bytes: number) => void): Promise<void> {
  const s = await stat(a);
  if (!s.isDirectory()) {
    await copyFile(a, b);
    if ((await stat(b)).size !== s.size || !(await alike(a, b))) throw new Error(t("A copied file differs from the original: {file}", { file: a }));
    done(s.size); return;
  }
  await mkdir(b, { recursive: true });
  for (const f of await readdir(a)) await copyAll(join(a, f), join(b, f), done);
}
async function alike(a: string, b: string): Promise<boolean> {
  const f = await open(a), g = await open(b).catch(async (e) => { await f.close(); throw e; }), x = Buffer.alloc(1 << 20), y = Buffer.alloc(1 << 20);
  try {
    for (;;) {
      const { bytesRead: n } = await f.read(x, 0, x.length, null);
      let m = 0; while (m < n) { const { bytesRead: k } = await g.read(y, m, n - m, null); if (!k) return false; m += k; }
      if (!n) return true;
      if (x.compare(y, 0, n, 0, n)) return false;
    }
  } finally { await f.close(); await g.close(); }
}
