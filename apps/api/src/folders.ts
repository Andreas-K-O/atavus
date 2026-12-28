// Finding a folder for the second copy: what this computer can reach, what a
// folder already holds, and whether it is on the same disk as the tree.
// Names of folders only; never what is in the files.

import { t } from "@atavus/model";
import { access, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, resolve } from "node:path";
import { copiesIn } from "@atavus/store";

export interface Place { name: string; path: string }
export interface Look {
  /** In a container, only folders it was given can be used. */ docker: boolean;
  /** Where to start looking. */ places: Place[];
  path?: string; parent?: string; folders?: string[];
  /** Where the copies would go: this folder, or a new one in it when it has other things in it. */ use?: string;
  sameDisk?: boolean;
  error?: string;
}

/** The image sets ATAVUS_BACKUPS. */
export const inDocker = (env: Record<string, string | undefined> = process.env) => !!env.ATAVUS_BACKUPS;

/** The folders a container was given, from /proc/self/mountinfo: its own system folders left out. */
export function mountsIn(info: string): string[] {
  const out: string[] = [];
  for (const line of info.split("\n")) {
    const [left, right] = line.split(" - "), path = left?.split(" ")[4]?.replace(/\\(\d{3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8)));
    if (!path || !right || path === "/" || /^\/(proc|sys|dev|etc|run)(\/|$)/.test(path) || /^(tmpfs|overlay|proc|sysfs)$/.test(right.split(" ")[0]!)) continue;
    out.push(path);
  }
  return [...new Set(out)].sort();
}
const holds = (outer: string, inner: string) => inner === outer || inner.startsWith(`${outer.replace(/\/$/, "")}/`);
const mounts = async () => { try { return mountsIn(await readFile("/proc/self/mountinfo", "utf8")); } catch { return []; } };
/** What is written elsewhere in a container is gone when the program is updated. */
export async function lostWithContainer(folder: string, given?: string[]): Promise<boolean> {
  const path = posix.resolve(folder);
  return !(given ?? await mounts()).some((m) => holds(m, path));
}

/** Whether both are on one disk; a folder that isn't there yet goes by the one it would be made in. Undefined: can't tell. */
export async function sameDisk(a: string, b: string): Promise<boolean | undefined> {
  const disk = async (p: string): Promise<bigint | undefined> => {
    for (let at = resolve(p); ; at = dirname(at)) {
      try { return (await stat(at, { bigint: true })).dev; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT" || dirname(at) === at) return undefined; }
    }
  };
  const [x, y] = await Promise.all([disk(a), disk(b)]);
  return x === undefined || y === undefined ? undefined : x === y;
}

const there = (p: string) => Promise.race([access(p).then(() => true, () => false), new Promise<boolean>((r) => setTimeout(r, 2000, false).unref())]);
async function placesHere(treeDir: string, docker: boolean): Promise<Place[]> {
  if (docker) {
    const dirs = await Promise.all((await mounts()).filter((m) => !holds(m, treeDir)).map(async (m) => ((await stat(m).catch(() => undefined))?.isDirectory() ? m : undefined)));
    return dirs.filter((m) => m !== undefined).map((path) => ({ name: path, path }));
  }
  const all: Place[] = process.platform === "win32" ? [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((l) => ({ name: `${l}:`, path: `${l}:\\` })) : ["/Volumes", "/media", "/mnt", "/"].map((path) => ({ name: path, path }));
  const found = await Promise.all(all.map((p) => there(p.path)));
  return [{ name: t("Home folder"), path: homedir() }, ...all.filter((_, i) => found[i])];
}

/** One folder, looked at: `id` is the tree's, as its copies are marked with. */
export async function lookAt(treeDir: string, id: string, path?: string, docker = inDocker()): Promise<Look> {
  const places = await placesHere(treeDir, docker), look: Look = { docker, places };
  const from = path?.trim() || (docker ? places[0]?.path : undefined);
  if (!from) return look;
  if (!isAbsolute(from)) return { ...look, error: t("Give the full path.") };
  const dir = resolve(from);
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return { ...look, path: dir, ...(dirname(dir) !== dir && { parent: dirname(dir) }), error: code === "ENOENT" ? t("There is no such folder.") : code === "EACCES" || code === "EPERM" ? t("No permission to look in this folder.") : t("This folder can't be reached. Is the drive connected?") };
  }
  const folders = entries.filter((e) => (e.isDirectory() || e.isSymbolicLink()) && !/^[.$]|^System Volume Information$/.test(e.name)).map((e) => e.name).sort((a, b) => a.localeCompare(b)).slice(0, 1000);
  const parent = dirname(dir) !== dir && (!docker || places.some((p) => p.path !== dir && holds(p.path, dir))) ? dirname(dir) : undefined;
  // its own folder: this one when it is empty or has this tree's copies, else one in it
  let use = dir;
  const own = await copiesIn(dir);
  if (own !== undefined ? own !== id || !id : entries.length || places.some((p) => p.path === dir)) {
    const names = new Set(entries.map((e) => e.name)), base = own === undefined ? dir : dirname(dir);
    // copies of another tree here: a folder beside it, not among them
    const taken = own === undefined ? names : new Set(await readdir(base).catch(() => []));
    for (let i = 1; ; i++) {
      use = join(base, i === 1 ? basename(treeDir) : `${basename(treeDir)}-${i}`);
      if (!taken.has(basename(use)) || (id && (await copiesIn(use)) === id)) break;
    }
  }
  const same = await sameDisk(treeDir, use);
  return { ...look, path: dir, ...(parent && { parent }), folders, use, ...(same !== undefined && { sameDisk: same }) };
}
