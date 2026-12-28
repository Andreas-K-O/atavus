// What the place lists (list-folder.ts) say about the places of one tree.
// They are only needed for matching: approved positions are saved with the
// places. Nothing about the tree is sent anywhere; matching happens here, in
// threads of its own.

import { working } from "../working";
import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import { mayBeIn, placesOf, together, type PlaceMatch, type Spot, type TreePlace, type Verdict, type Why } from "@atavus/geo";
import { did, compareText, placeChain, placeSummaries, type Id } from "@atavus/model";
import type { TreeState } from "../tree-state";
import { ListError, said, SIZES, SOURCE, TOWNS, type LastRun, type ListFolder, type ListJob } from "./list-folder";
import type { MatchAnswer, MatchJob } from "./work";

/** Lists read at the same time. */
const THREADS = 3;

export interface PlaceList {
  code: string;
  /** Size of the download, about. */ kb: number;
  /** The date of the list that is here. */ date?: string;
  /** Places of the tree in this country, and the facts there. */ places: number; events: number;
  /** Places in a country that is no more, which may be here. */ maybe: number;
}
export interface ListsStatus {
  source: string; ownSource: boolean; lists: PlaceList[]; job: ListJob | null;
  /** How the last downloads or update went. */
  last: LastRun | null;
}

export interface SpotRow { name: string; lat: number; long: number; kind: Spot["kind"]; cls: string; within: string; people: number }
export interface MatchRow {
  id: Id; chain: string; country?: string; events: number; verdict: Verdict; why?: Why; part?: true; spots: SpotRow[];
  /** What to keep with a "no", and whether the user said it to these very spots. */
  key: string; no?: true;
  /** What was looked through, when it was not a full list. */
  only?: "towns" | "nothing";
}
export type Matches = { ready: false; done: number; total: number } | { ready: true; rows: MatchRow[]; /** Places that have a position. */ placed: number };

export class PlaceLists {
  constructor(readonly folder: ListFolder, private readonly state: TreeState) { folder.readers.add(this.letGo); }
  private readonly letGo = () => this.stopMatching();

  async close() { this.folder.readers.delete(this.letGo); await this.stopMatching(); }

  // ---------------------------------------------------------------- the lists that are here

  private counted?: { version: number; places: TreePlace[]; events: Map<Id, number>; by: Map<string, { places: number; events: number; maybe: number }> };
  /** The places of the tree, counted by country; once per version of the tree. */
  private count() {
    if (this.counted?.version === this.state.version) return this.counted;
    const { tree, index, version } = this.state, places = placesOf(tree);
    const events = new Map(placeSummaries(tree, index).map((p) => [p.id, p.events]));
    const by = new Map<string, { places: number; events: number; maybe: number }>();
    const of = (c: string) => by.get(c) ?? by.set(c, { places: 0, events: 0, maybe: 0 }).get(c)!;
    for (const p of places) {
      if (p.country) { const n = of(p.country); n.places++; n.events += events.get(p.id) ?? 0; }
      for (const c of p.maybe ?? []) of(c).maybe++;
    }
    return (this.counted = { version, places, events, by });
  }

  status(): ListsStatus {
    const here = this.folder.here(), { by } = this.count(), source = this.folder.source();
    return {
      source, ownSource: source !== SOURCE, job: this.folder.now, last: this.folder.last,
      lists: Object.entries(SIZES).map(([code, kb]) => ({ code, kb, ...(here.has(code) && { date: here.get(code)!.at.toISOString() }), ...(by.get(code) ?? { places: 0, events: 0, maybe: 0 }) })),
    };
  }

  // ---------------------------------------------------------------- what they say about the places

  /** By country, with what it was worked out from: only a country whose list or places changed is read again. */
  private found = new Map<string, { key: string; m: Map<Id, PlaceMatch> }>();
  private threads = new Set<Worker>();
  private matching?: { done: number; total: number; stopped: boolean; promise: Promise<void> };
  private matchError?: string;
  private keys?: { of: string; keys: Map<string, { key: string; towns: boolean }> };
  private rows?: { of: string; rows: Omit<MatchRow, "no">[]; placed: number };

  /** The countries to look through, each with what its answer depends on. */
  private wanted() {
    const here = this.folder.here(), { places, by, version } = this.count();
    const of = `${version};${[...here].map(([c, h]) => c + h.stamp).join()}`;
    if (this.keys?.of === of) return this.keys;
    const keys = new Map<string, { key: string; towns: boolean }>(), towns = here.get(TOWNS);
    for (const c of new Set([...here.keys(), ...by.keys()])) {
      const own = here.get(c), from = own ?? towns;
      if (c === TOWNS || !from) continue;
      const mine = places.filter((p) => mayBeIn(p, c));
      if (mine.length) keys.set(c, { key: createHash("sha1").update(`${own ? c : TOWNS}${from.stamp}${JSON.stringify(mine)}`).digest("hex"), towns: !own });
    }
    return (this.keys = { of, keys });
  }

  matches(): Matches {
    if (this.matchError) { const e = this.matchError; this.matchError = undefined; throw new ListError(e); }
    const { of, keys } = this.wanted();
    if (!this.matching) {
      const need = [...keys].filter(([c, k]) => this.found.get(c)?.key !== k.key);
      if (need.length) this.start(need);
    }
    if (this.matching) return { ready: false, done: this.matching.done, total: this.matching.total };
    for (const c of this.found.keys()) if (!keys.has(c)) this.found.delete(c);
    if (this.rows?.of !== of) this.rows = { of, ...this.makeRows(keys) };
    const no = this.state.marks("notThere");
    return { ready: true, placed: this.rows.placed, rows: this.rows.rows.map((r) => (r.key && no[r.id] === r.key ? { ...r, no: true } : r)) };
  }

  private makeRows(keys: Map<string, { towns: boolean }>) {
    const { places, events } = this.count(), { tree } = this.state, all = together(places, new Map([...this.found].map(([c, f]) => [c, f.m]))), rows: Omit<MatchRow, "no">[] = [];
    let placed = 0;
    for (const p of places) {
      if (tree.places.get(p.id)!.lat !== undefined) { placed++; continue; }
      const m = all.get(p.id)!, spots = m.verdict === "none" ? [] : [m.spot!, ...(m.others ?? [])];
      const country = p.country ?? m.country, k = p.country ? keys.get(p.country) : undefined;
      rows.push({
        id: p.id, chain: placeChain(tree, p.id).join(", "), events: events.get(p.id) ?? 0, verdict: m.verdict, key: spots.map((s) => s.id).join(),
        ...(country && { country }), ...(m.why && { why: m.why }), ...(m.part && { part: true as const }), ...(p.country && (!k ? { only: "nothing" as const } : k.towns ? { only: "towns" as const } : {})),
        spots: spots.map((s) => ({ name: s.name, lat: s.lat, long: s.long, kind: s.kind, cls: s.cls, within: s.within ?? "", people: s.people })),
      });
    }
    return { rows: rows.sort((a, b) => b.events - a.events || compareText(a.chain, b.chain)), placed };
  }

  private start(need: [string, { key: string; towns: boolean }][]) {
    const { places } = this.count(), key = new Map(need.map(([c, k]) => [c, k.key])), towns = need.filter(([, k]) => k.towns).map(([c]) => c);
    // the largest first, so that the threads finish at about the same time
    const jobs: MatchJob[] = need.filter(([, k]) => !k.towns).map(([c]) => ({ file: this.folder.file(c), countries: [c], townsOnly: false, places: places.filter((p) => mayBeIn(p, c)) }));
    if (towns.length) jobs.push({ file: this.folder.file(TOWNS), countries: towns, townsOnly: true, places: places.filter((p) => towns.some((c) => mayBeIn(p, c))) });
    const size = (j: MatchJob) => SIZES[j.townsOnly ? TOWNS : j.countries[0]!] ?? 0;
    jobs.sort((a, b) => size(b) - size(a));
    const run = { done: 0, total: jobs.length, stopped: false, promise: Promise.resolve() };
    let tell: (done: number, total: number) => void = () => {};
    const one = async () => {
      for (let j = jobs.shift(); j && !run.stopped; j = jobs.shift()) {
        const answer = await this.thread(j);
        for (const [c, m] of answer) this.found.set(c, { key: key.get(c)!, m });
        run.done++;
        tell(run.done, run.total);
      }
    };
    run.promise = working({ kind: "matches", label: did("Looking up places in the lists") }, (t) => { tell = t; return Promise.all(Array.from({ length: Math.min(THREADS, jobs.length) }, one)); }).then(() => {}, async (e) => {
      jobs.length = 0;
      if (!run.stopped) { run.stopped = true; this.matchError = did("The lists could not be read: {change}", { change: said(e) }); await Promise.all([...this.threads].map((w) => w.terminate())); }
    }).finally(() => { if (this.matching === run) this.matching = undefined; });
    this.matching = run;
  }
  private thread(job: MatchJob): Promise<MatchAnswer> {
    return new Promise((done, fail) => {
      const w = new Worker(new URL("./worker.mjs", import.meta.url), { workerData: job });
      this.threads.add(w);
      w.once("message", done);
      w.once("error", fail);
      w.once("exit", () => { this.threads.delete(w); fail(new Error("stopped")); }); // no effect once it has answered
    });
  }
  private async stopMatching() {
    if (!this.matching) return;
    const m = this.matching;
    m.stopped = true;
    await Promise.all([...this.threads].map((w) => w.terminate()));
    await m.promise;
  }
}
