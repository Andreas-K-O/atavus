// A file that is meant for a tree that is there already: read into a tree of its
// own in a folder inside that tree, and held against it (model/aside.ts).
// Nothing of it is in the tree; what the user says about it is kept with it. One at a time; a new one takes its place.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { copyFile, link, mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { did, t,
  anySaid, answerAside, asideCompare, asideView, asideWork, bringIn, buildIndex, chooseAgain, EditError, findDuplicates, graphFromTree, isMarked, noAnswers, pairKey, parseDateInput, recallAside, rememberAside, sameRelative, withRecalled, withoutRecalled,
  type AsideAnswer, type AsideAnswers, type AsideCompare, type AsideMemory, type AsideSince, type AsideView, type AsideWork, type BringReport, type Brought, type DuplicatePair, type Finding, type FamilyGraph, type Tree, type TreeIndex,
} from "@atavus/model";
import { closeTree, dropSetting, getSetting, loadTree, openTree, saveTree, setSetting, settingsLike, treeExists, type ImportStep } from "@atavus/store";
import type { TreeState } from "../tree-state";
import { working } from "../working";
import type { ImportSummary } from "./imports";

const ASIDE = "aside", PART = "aside.part", /** The one before, until what was said about it is remembered (Aside.settle). */ WAS = "aside.was";
const gone = (dir: string) => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });

/** Read something into the folder; what was there before only goes when all of the new one is here. */
export async function putAside(treeDir: string, fill: (dir: string) => Promise<void>): Promise<void> {
  const part = join(treeDir, PART);
  await gone(part); // left by a crash
  try {
    await fill(part);
    // one that waits already was looked at last: nobody has opened the page since
    if (treeExists(join(treeDir, WAS))) await gone(join(treeDir, ASIDE));
    else { await gone(join(treeDir, WAS)); if (existsSync(join(treeDir, ASIDE))) await move(join(treeDir, ASIDE), join(treeDir, WAS)); }
    await move(part, join(treeDir, ASIDE));
  } catch (e) { await gone(part).catch(() => {}); throw e; }
}
async function move(from: string, to: string): Promise<void> {
  for (let i = 0; ; i++) {
    try { await rename(from, to); return; } catch (e) { // Windows lets go of a file a moment after it is closed
      if (i >= 20 || !["EPERM", "EBUSY", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}
/**
 * Another tree of this server as it is now, in the folder `dir`: its records, without its history and
 * settings. Photos are not copied where the disk can give a file a second name. What was said about the same tree before is kept.
 */
export async function asideOfTree(from: { id: string; state: TreeState }, into: string, dir: string, signal: AbortSignal, tell: (step: ImportStep, done?: number, total?: number) => void): Promise<ImportSummary> {
  const began = Date.now(), { store } = from.state, files = [...from.state.tree.media.values()].flatMap((m) => m.path ?? []), there = new Set<string>(), stop = () => { if (signal.aborted) throw new Error("cancelled"); };
  let at = 0, bytes = 0, told = 0;
  const next = async () => {
    while (at < files.length) {
      stop();
      const p = files[at++]!, a = join(store.mediaDir, p), b = join(dir, "media", p);
      if (there.has(p)) continue;
      there.add(p);
      try {
        await mkdir(dirname(b), { recursive: true });
        await link(a, b).catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") throw e; return copyFile(a, b); });
        bytes += statSync(b).size;
      } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; there.delete(p); }
      if (Date.now() - told > 200) { told = Date.now(); tell("photos", at, files.length); }
    }
  };
  await mkdir(dir, { recursive: true });
  const all = await Promise.allSettled(Array.from({ length: 8 }, next)), bad = all.find((x) => x.status === "rejected");
  if (bad) throw (bad as PromiseRejectedResult).reason;
  tell("save");
  await new Promise((r) => setTimeout(r, 20)); // saying so first: what follows takes a second for a large tree
  stop();
  // only now, in one go: the tree can change while its photos are taken over. A photo without its file is one the tree only names
  const { tree } = from.state, missing: string[] = [], media: Tree["media"] = new Map([...tree.media].map(([id, m]) => { if (!m.path || there.has(m.path)) return [id, m]; missing.push(m.originalPath || m.title || "?"); const { path: _, ...rest } = m; return [id, rest]; }));
  const report: ImportSummary = {
    file: tree.meta.name, from: from.id, at: new Date().toISOString(), format: "atavus", program: "", name: tree.meta.name, people: tree.persons.size,
    checks: [], unmapped: {}, warnings: [], problems: {}, files: { copied: there.size, bytes, missing, web: 0, changed: [], unlinked: [] }, ms: Date.now() - began,
  };
  const s = openTree(dir);
  try {
    saveTree(s, { ...tree, media });
    setSetting(s, "importReport", report);
    const was = saidBefore(join(into, ASIDE), from.id);
    if (was) {
      const has = (id: string) => tree.persons.has(id), pairs = (l: [string, string][]) => l.filter(([a]) => has(a)), a = was.answers;
      setSetting(s, ANSWERS, { same: pairs(a.same), not: pairs(a.not), brought: pairs(a.brought), leave: a.leave.filter(has), take: a.take.filter(has), choices: a.choices } satisfies AsideAnswers);
      if (was.found) setSetting(s, FOUND, was.found);
    }
  } finally { closeTree(s); }
  return report;
}
/** What was said about this tree, when it is the one that is beside it already. */
function saidBefore(dir: string, id: string): { answers: AsideAnswers; found?: Record<string, string> } | undefined {
  if (!treeExists(dir)) return undefined;
  const s = openTree(dir);
  try { return getSetting<ImportSummary>(s, "importReport")?.from === id ? { answers: { ...noAnswers(), ...getSetting<Partial<AsideAnswers>>(s, ANSWERS) }, found: getSetting<Record<string, string>>(s, FOUND) } : undefined; } finally { closeTree(s); }
}

/** What is sent to the page. */
export interface AsideFile extends AsideView { file: string; /** It is another tree of this server, called `file`. */ from?: string; at: string; program: string; format: ImportSummary["format"]; /** Something was brought in, and checked. */ checked: boolean; /** The earlier file from the same relative, whose answers are used. */ since?: { id: string; file: string; at: string } }
/** What is remembered of a relative's file, in numbers. */
export interface AsideKept { id: string; file: string; from?: string; at: string; people: number; /** Said to be someone here, or brought in. */ same: number; /** Said not to be someone here. */ not: number; /** Stayed out. */ left: number; /** Facts where ours was kept. */ mine: number }
/** What to look at among what came in: the ones marked as right or as not the same are not in it. */
export interface AsideChecks { findings: Finding[]; pairs: DuplicatePair[] }

/** How long what was read stays in memory when nobody asks about it. */
const KEEP = 5 * 60_000;
const ANSWERS = "asideAnswers", FOUND = "asideFound", SINCE = "asideSince", MEMORY = "relative:";

interface Read { stamp: string; tree: Tree; ix: TreeIndex; graph: FamilyGraph; report?: ImportSummary; answers: AsideAnswers; /** What the checks found that was not there before it came in: by key, how it was. */ found?: Record<string, string>; /** What was used of an earlier file from them; undefined: not looked for yet. */ since?: AsideSince | null; /** For this version of the tree and these pairs. */ work?: { key: string; w: AsideWork } }

export class Aside {
  private kept?: Read;
  private timer?: NodeJS.Timeout;
  /** Being brought in: nothing may change about it meanwhile. */ busy = false;
  private readonly sums = new Map<string, string>();
  constructor(private readonly state: TreeState) {}

  private get dir() { return join(this.state.dir, ASIDE); }
  private stamp() { const f = statSync(join(this.dir, "tree.sqlite")); return `${f.ino} ${f.birthtimeMs}`; }

  private read(): Read | undefined {
    this.settle();
    if (!treeExists(this.dir)) { this.forget(); return undefined; }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.forget(), KEEP);
    this.timer.unref();
    const stamp = this.stamp();
    if (this.kept?.stamp === stamp) return this.kept;
    const s = openTree(this.dir);
    try {
      const tree = loadTree(s), ix = buildIndex(tree);
      this.kept = { stamp, tree, ix, graph: graphFromTree(tree, ix), report: getSetting<ImportSummary>(s, "importReport"), answers: { ...noAnswers(), ...getSetting<Partial<AsideAnswers>>(s, ANSWERS) }, found: getSetting<Record<string, string>>(s, FOUND), since: getSetting<AsideSince | null>(s, SINCE) };
    } finally { closeTree(s); }
    const r = this.kept;
    if (r.since === undefined) this.recall(r, sameRelative(r.tree, r.report?.from, this.memories()));
    return r;
  }

  // ---------- what was said about earlier files (model/aside-memory.ts), in the tree's own settings
  private memories(): AsideMemory[] { return Object.values(settingsLike<AsideMemory>(this.state.store, MEMORY)); }
  /** Use what was said about an earlier file from them, or nothing. */
  private recall(r: Read, m: AsideMemory | undefined) {
    const own = r.since ? withoutRecalled(r.answers, r.since.answers) : r.answers;
    let answers = own;
    r.since = m ? recallAside(m, r.tree, this.state.tree) : null;
    if (r.since) {
      answers = withRecalled(own, r.since.answers);
      r.since.answers.choices = chooseAgain(this.work({ ...r, answers, work: undefined }), r.since);
      answers.choices = { ...r.since.answers.choices, ...own.choices };
    }
    this.keep(r, answers);
  }
  private remember(r: Read, all: boolean) {
    const at = r.report?.at ?? new Date().toISOString(), id = r.since?.id ?? at;
    this.state.setSetting(MEMORY + id, rememberAside(this.work(r), this.state.tree, r.answers, { id, file: r.report?.file ?? "", ...(r.report?.from && { from: r.report.from }), at }, all, this.state.getSetting<AsideMemory>(MEMORY + id)));
  }
  /** Another file has come in the place of one that was looked at: remember what was said about that one, then let it go. */
  private settle() {
    const dir = join(this.state.dir, WAS);
    if (!treeExists(dir)) return;
    try {
      const s = openTree(dir);
      let r: Read | undefined;
      try {
        const answers = { ...noAnswers(), ...getSetting<Partial<AsideAnswers>>(s, ANSWERS) }, found = getSetting<Record<string, string>>(s, FOUND);
        if (found || anySaid(answers)) { const tree = loadTree(s), ix = buildIndex(tree); r = { stamp: "", tree, ix, graph: graphFromTree(tree, ix), report: getSetting<ImportSummary>(s, "importReport"), answers, found, since: getSetting<AsideSince | null>(s, SINCE) }; }
      } finally { closeTree(s); }
      // not brought in yet: only what was said, as the rest may not have been looked at
      if (r) this.remember(r, !!r.found);
    } finally {
      rmSync(join(dir, "tree.sqlite"), { force: true, maxRetries: 10, retryDelay: 50 });
      void gone(dir).catch(() => {});
    }
  }
  /** What is remembered, the last one first. */
  remembered(): AsideKept[] {
    this.settle();
    return this.memories().map(({ id, file, from, at, people, known }): AsideKept => ({
      id, file, ...(from && { from }), at, people, same: known.filter((k) => k.is).length, not: known.reduce((n, k) => n + (k.not?.length ?? 0), 0),
      left: known.filter((k) => k.out).length, mine: known.reduce((n, k) => n + (k.facts?.filter((f) => f[2] === "mine").length ?? 0), 0),
    })).sort((a, b) => (a.at < b.at ? 1 : -1));
  }
  /** The file is from the same relative as this one; without an id: from none of them. */
  use(at: unknown, id: unknown): AsideFile {
    const r = this.its(at), m = id === null ? undefined : this.memories().find((x) => x.id === id);
    if (id !== null && !m) throw new EditError(t("That is no longer remembered."));
    this.recall(r, m);
    return this.view()!;
  }
  forgetMemory(id: string) {
    if (!this.memories().some((m) => m.id === id)) throw new EditError(t("That is no longer remembered."));
    const r = this.read();
    dropSetting(this.state.store, MEMORY + id);
    if (r?.since?.id === id) { r.since = null; this.keep(r, r.answers); }
  }
  /** Put it away. */
  async drop(remember: boolean) {
    if (this.busy) throw new EditError(t("It is being brought in. Wait until that is done."));
    const r = this.read();
    if (r && remember) this.remember(r, true);
    this.forget();
    await gone(join(this.state.dir, ASIDE));
    await gone(join(this.state.dir, WAS));
  }

  forget() { clearTimeout(this.timer); this.kept = undefined; }

  private work(r: Read): AsideWork {
    const key = `${this.state.version} ${JSON.stringify([r.answers.same, r.answers.not, r.answers.brought])}`;
    if (r.work?.key !== key) r.work = { key, w: asideWork(r.tree, r.ix, r.graph, this.state.tree, this.state.index, r.answers, this.photos(r.tree)) };
    return r.work.w;
  }

  /** Photos of the file that are here too, byte for byte. */
  private photos(file: Tree): Map<string, string> {
    const out = new Map<string, string>(), theirs = [...file.media.values()].filter((m) => m.path);
    if (!theirs.length) return out;
    const dir = join(this.dir, "media"), here = this.state.store.mediaDir, size = (p: string) => statSync(p, { throwIfNoEntry: false })?.size ?? -1;
    const sum = (p: string) => { let s = this.sums.get(p); if (!s) this.sums.set(p, (s = createHash("md5").update(readFileSync(p)).digest("hex"))); return s; };
    const sizes = new Set(theirs.map((m) => size(join(dir, m.path!)))), by = new Map<string, string>();
    // the sum is there for nearly all; the others are only read when one of the same size has come
    for (const m of this.state.tree.media.values()) if (m.path) { const p = join(here, m.path), s = m.checksum?.toLowerCase() ?? (sizes.has(size(p)) ? sum(p) : undefined); if (s && !by.has(s)) by.set(s, m.id); }
    for (const m of theirs) { const p = join(dir, m.path!), s = m.checksum?.toLowerCase() ?? (existsSync(p) ? sum(p) : undefined), b = s && by.get(s); if (b) out.set(m.id, b); }
    return out;
  }

  /** Which file it is, without comparing anything. */
  file(): { file: string; from?: string; at: string } | null {
    if (!treeExists(this.dir)) return null;
    const s = openTree(this.dir);
    try { const r = getSetting<ImportSummary>(s, "importReport"); return { file: r?.file ?? "", ...(r?.from && { from: r.from }), at: r?.at ?? "" }; } finally { closeTree(s); }
  }

  /** Who of the file is here, may be, or is new, and what differs; as the tree and the answers are now. */
  view(): AsideFile | null {
    const r = this.read();
    return r ? { file: r.report?.file ?? "", ...(r.report?.from && { from: r.report.from }), at: r.report?.at ?? "", program: r.report?.program ?? "", format: r.report?.format ?? "gedcom", checked: !!r.found, ...(r.since && { since: { id: r.since.id, file: r.since.file, at: r.since.at } }), ...asideView(this.work(r), r.answers, r.since) } : null;
  }

  compare(a: string, b?: string): AsideCompare | undefined {
    const r = this.read();
    return r && asideCompare(this.work(r), this.state.tree, this.state.index, this.state.graph, a, b);
  }

  /** Keep an answer with the file. `at`: the file the page is about; it may have been replaced meanwhile. */
  answer(at: unknown, x: unknown): AsideFile {
    const r = this.its(at), y = readAnswer(x);
    let next: AsideAnswers;
    try { next = answerAside(this.work(r), this.state.tree, r.answers, y); } catch (e) { throw new EditError((e as Error).message); }
    this.keep(r, next);
    return this.view()!;
  }
  private its(at: unknown): Read {
    if (this.busy) throw new EditError(t("It is being brought in. Wait until that is done."));
    const r = this.read();
    if (!r || at !== (r.report?.at ?? "")) throw new EditError(t("Another file has taken the place of this one. Open the page again."));
    return r;
  }
  /** Mistakes that came with it, and people who may be here twice now; as the tree is now. */
  checks(): AsideChecks {
    const r = this.read();
    if (!r?.found) return { findings: [], pairs: [] };
    const { findings, marks } = this.state.consistency(), not = this.state.marks("notSame"), earlier = new Set(r.since?.answers.brought.map(([, b]) => b)), came = new Set(r.answers.brought.map(([, b]) => b).filter((id) => this.state.tree.persons.has(id) && !earlier.has(id)));
    return {
      findings: findings.filter((f) => Object.hasOwn(r.found!, f.key) && !isMarked(f, marks)),
      // the one who was here first: that one stays when they are merged
      pairs: came.size ? findDuplicates(this.state.tree, this.state.index, 1000, came).filter((p) => !(pairKey(p) in not)).map((p) => (came.has(p.a) && !came.has(p.b) ? { ...p, a: p.b, b: p.a } : p)) : [],
    };
  }

  private keep(r: Read, next: AsideAnswers, found = r.found) {
    if (!treeExists(this.dir) || this.stamp() !== r.stamp) return; // another file came meanwhile
    const s = openTree(this.dir);
    try { setSetting(s, ANSWERS, next); setSetting(s, SINCE, r.since ?? null); if (found) setSetting(s, FOUND, found); } finally { closeTree(s); }
    r.answers = next; r.found = found;
  }

  private make(r: Read, source: string | undefined, ids?: Map<string, string>): Brought {
    const day = new Date(r.report?.at ?? Date.now()), months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    return bringIn(this.work(r), this.state.tree, this.state.index, r.answers, { file: r.report?.file || did("a file"), source, date: parseDateInput(`${day.getDate()} ${months[day.getMonth()]} ${day.getFullYear()}`).value, ids });
  }
  /** What would come in; changes nothing. */
  preview(at: unknown): BringReport { return this.make(this.its(at), undefined).report; }

  /** Bring it in: photos first, then all of it as one change. `source`: what the file is called as a source; empty for none. */
  async bring(at: unknown, source: unknown, page?: string): Promise<{ label: string; version: number; seq: number; report: BringReport; people: string[] }> {
    const r = this.its(at);
    if (typeof source !== "string" || source.length > 500) throw new EditError(t("Give the source a name."));
    const title = source.trim() || undefined, ids = new Map<string, string>(), copied: string[] = [], from = join(this.dir, "media"), to = this.state.store.mediaDir;
    if (!this.make(r, title, ids).change.ops.length) throw new EditError(t("There is nothing to bring in: all of it is here, or left out."));
    this.busy = true;
    clearTimeout(this.timer);
    try {
      return await working({ kind: "bring-in", label: r.report?.file ? did("Bringing in {file}", { file: r.report.file }) : did("Bringing in a file"), tree: this.state.tree.meta.name }, async (tell) => {
        const copy = async (l: Brought["media"]) => {
          let done = 0;
          const next = async (): Promise<void> => { for (let m = l.pop(); m; m = l.pop()) { const p = join(to, m.to); if (!existsSync(p)) { await mkdir(dirname(p), { recursive: true }); copied.push(p); await copyFile(join(from, m.from), p); } tell(++done, done + l.length); } };
          const all = await Promise.allSettled(Array.from({ length: 6 }, next)), bad = all.find((x) => x.status === "rejected");
          if (bad) throw (bad as PromiseRejectedResult).reason;
        };
        // the tree can change while photos are copied: what is saved is worked out from how it is then
        for (;;) {
          const was = this.state.version;
          await copy(this.make(r, title, ids).media);
          if (was === this.state.version) break;
        }
        const b = this.make(r, title, ids);
        if (!b.change.ops.length) throw new EditError(t("There is nothing to bring in: all of it is here by now."));
        const as = (f: Finding) => f.mark ?? f.detail, before = new Map(this.state.consistency().findings.map((f) => [f.key, as(f)]));
        const { entry, version } = this.state.bringIn(b.change, page);
        const mine = new Set(b.pairs.map(([a]) => a));
        const found = { ...r.found };
        for (const f of this.state.consistency().findings) if (before.get(f.key) !== as(f)) found[f.key] = as(f);
        this.keep(r, { ...r.answers, brought: [...r.answers.brought.filter(([a]) => !mine.has(a)), ...b.pairs] }, found);
        // said already: not asked again among the duplicates
        const here = new Map(b.pairs), not = r.answers.not.flatMap(([a, p]) => { const id = here.get(a); return id && this.state.tree.persons.has(p) ? [pairKey({ a: id, b: p })] : []; });
        for (const k of not) this.state.setMark("notSame", k, "");
        return { label: entry.label, version, seq: entry.seq, report: b.report, people: b.pairs.map(([, id]) => id) };
      });
    } catch (e) {
      for (const p of copied) if (![...this.state.tree.media.values()].some((m) => m.path && join(to, m.path) === p)) await rm(p, { force: true }).catch(() => {});
      if ((e as NodeJS.ErrnoException).code === "ENOSPC") throw new EditError(t("The disk is full. Nothing was brought in."));
      throw e;
    } finally { this.busy = false; this.read(); }
  }
}

/** Only what an answer can be. */
function readAnswer(x: unknown): AsideAnswer {
  const o = (x ?? {}) as Record<string, unknown>, text = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 300, texts = (v: unknown): v is string[] => Array.isArray(v) && v.every(text);
  if ((o.do === "same" || o.do === "not" || o.do === "forget") && text(o.a) && text(o.b)) return { do: o.do, a: o.a, b: o.b };
  if (o.do === "tick" && texts(o.ids) && typeof o.on === "boolean") return { do: "tick", ids: o.ids, on: o.on };
  if (o.do === "choose" && texts(o.ids) && (o.as === "mine" || o.as === "theirs" || o.as === "both")) return { do: "choose", ids: o.ids.filter((id) => id !== "__proto__"), as: o.as };
  throw new EditError(t("That is no answer."));
}
