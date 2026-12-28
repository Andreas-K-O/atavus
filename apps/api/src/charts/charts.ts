// Charts on the server, of every kind in layout/charts.ts. Placing 16,000 people
// takes seconds, so slow kinds and all PDFs are made in a thread of their own
// while the server goes on answering.

import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import type { ChartFacts, ChartKind, ChartValues } from "@atavus/layout/charts";
import { historyFor, readHistory } from "@atavus/layout/history";
import type { ChartData } from "@atavus/layout/chart";
import type { PaperId, PaperSize } from "@atavus/layout/paper";
import { shared } from "@atavus/layout/share";
import type { Opened } from "@atavus/layout/shown";
import { packCode, say, t, tn, did, writing, displayName, encodeGraph, lifeOf, placeChain } from "@atavus/model";
import { thumbnail } from "../thumbs";
import { today } from "../reports";
import { working } from "../working";
import type { TreeState } from "../tree-state";
import { chartPage } from "./page";

export interface PdfPhoto { id: string; file: string; mediaId: string; region?: [number, number, number, number] }
export type ChartJob =
  | { kind: "place"; graph: string; chart: string; person: string; values: ChartValues }
  | { kind: "draw"; as: "pdf" | "svg"; graph: string; /** The placed chart, and which kind it is. */ chart: string; of: string; title?: string; /** Whose card is marked. */ homeId?: string; mediaDir: string; photos: PdfPhoto[]; /** Whose details are left out, and whether their names stay. */ hide: string[]; names: boolean; paper?: PaperId; size?: PaperSize; /** No background. */ plain: boolean };
/** living: everything about living people, only their names, or not even those. title: over the web page and in the PDF; without, what the chart is. */
export interface FileOptions { photos: boolean; living: "all" | "names" | "none"; title?: string; /** A PDF on sheets of paper, and how big on them; without, one page as big as the chart. */ paper?: PaperId; size?: PaperSize; /** An SVG without its background. */ plain?: boolean }
/** Events whose dates and places are on a chart. */
const SHOWN = new Set(["birth", "christening", "baptism", "death", "burial", "cremation"]);

/** What is asked for: which kind, about whom, and the choices made. */
export interface ChartAsk { kind: ChartKind; person?: string; values: ChartValues; /** Whom the user picked, for a kind that takes them. */ people?: string[]; /** What is open on the screen, for the tree as shown. */ open?: Opened }

/** Charts kept at a time. */
const KEEP = 8;

export class Charts {
  private kept = new Map<string, Promise<string>>();
  private making = new Map<string, Promise<Buffer | string>>();
  private workers = new Set<Worker>();
  private shape?: { version: number; key: string };

  constructor(private state: TreeState) {}
  async close() { await Promise.all([...this.workers].map((w) => w.terminate())); }

  /** Who is related to whom, in a few letters: a corrected name or date does not move anyone, so the chart stays. */
  private shapeKey(): string {
    if (this.shape?.version !== this.state.version) {
      const h = createHash("sha1"), g = this.state.graph;
      for (const p of g.persons.values()) h.update(`${p.id} ${p.sex} ${p.childOf} ${p.partnerIn};`);
      for (const f of g.families.values()) h.update(`${f.id} ${f.partners} ${f.children} ${JSON.stringify(f.relation ?? 0)};`);
      this.shape = { version: this.state.version, key: h.digest("hex") };
    }
    return this.shape!.key;
  }

  /** Whom a chart is about: the person asked for, else the home person, else anyone. */
  private about(a: ChartAsk): string {
    const { persons } = this.state.graph;
    return [a.kind.person ? a.person : undefined, this.state.homePersonId()].find((id) => id && persons.has(id)) ?? persons.keys().next().value!;
  }

  /** The birthplace and what it lies in; where someone was baptised will do. */
  private born = (id: string, open: boolean): string[] => {
    const t = this.state.tree, events = (t.persons.get(id)?.eventRefs ?? []).filter((r) => r.role === "primary").map((r) => t.events.get(r.eventId));
    for (const types of [["birth"], ["christening", "baptism"]]) { const e = events.find((x) => x?.placeId && types.includes(x.type)); if (e) return placeChain(t, e.placeId, open); }
    return [];
  };

  private facts(a: ChartAsk, open: boolean): ChartFacts {
    const s = this.state, living = s.alive;
    return { born: (id) => this.born(id, open), life: (id) => lifeOf(s.tree, s.index, id, living), picked: a.people, open: a.open, history: historyFor(readHistory(s.getSetting("history"))) };
  }
  /** What a chart depends on besides the people and the choices. */
  private more(a: ChartAsk) { return JSON.stringify([a.kind.picks?.(a.values) ? a.people ?? [] : 0, a.kind.history ? readHistory(this.state.getSetting("history")) : 0, a.open ?? 0]); }

  /** The chart as JSON. `open`: for others, so without the names of private places. */
  chart(a: ChartAsk, open = false): Promise<string> {
    const person = this.about(a), key = `${open && a.kind.facts ? "open " : ""}${a.kind.facts ? `${this.state.version} ${packCode()}` : this.shapeKey()} ${a.kind.id} ${person} ${JSON.stringify(a.values)} ${this.more(a)}`;
    let c = this.kept.get(key);
    if (!c) {
      c = a.kind.slow ? working({ kind: "chart", label: did("Placing everyone on the chart"), tree: this.state.tree.meta.name }, () => this.run<string>({ kind: "place", graph: this.state.graphJson(), chart: a.kind.id, person, values: a.values }))
        : Promise.resolve(JSON.stringify(a.kind.make(this.state.graph, person, a.values, this.facts(a, open))));
      c.catch(() => this.kept.delete(key));
    }
    // the one asked for last goes to the end; the oldest is dropped
    this.kept.delete(key);
    this.kept.set(key, c);
    while (this.kept.size > KEEP) this.kept.delete(this.kept.keys().next().value!);
    return c;
  }

  pdf(a: ChartAsk, o: FileOptions): Promise<Buffer> { return this.once("pdf", a, o, async () => Buffer.from(await this.drawn<Uint8Array>("pdf", a, o))); }
  svg(a: ChartAsk, o: FileOptions): Promise<string> { return this.once("svg", a, o, () => this.drawn<string>("svg", a, o)); }
  /** The chart as one web page, to look around in without the app. */
  page(a: ChartAsk, o: FileOptions): Promise<string> { return this.once("html", a, o, () => this.makePage(a, o)); }
  /** Asked for twice at the same time (a double click): made once. */
  private once<T extends Buffer | string>(what: string, a: ChartAsk, o: FileOptions, make: () => Promise<T>): Promise<T> {
    const key = `${what} ${packCode()} ${this.state.version} ${a.kind.id} ${this.about(a)} ${JSON.stringify([a.values, o])} ${this.more(a)}`;
    let p = this.making.get(key) as Promise<T> | undefined;
    if (!p) this.making.set(key, (p = working({ kind: "chart", label: what === "html" ? did("Making the web page of the chart") : did("Making the {format} of the chart", { format: what.toUpperCase() }), tree: this.state.tree.meta.name }, make).finally(() => this.making.delete(key))));
    return p;
  }

  /** Whose details are left out: living people, and whoever has a private record that would show. */
  private hidden(o: FileOptions): Set<string> {
    if (o.living === "all") return new Set();
    const s = this.state, t = s.tree, out = new Set<string>(s.alive);
    for (const p of t.persons.values()) if (p.private || p.eventRefs.some((r) => r.role === "primary" && SHOWN.has(t.events.get(r.eventId)?.type ?? "") && t.events.get(r.eventId)?.private)) out.add(p.id);
    // a private wedding shows on neither partner's line
    for (const f of t.families.values()) if (f.private || f.eventRefs.some((r) => { const e = t.events.get(r.eventId); return e?.type === "marriage" && e.private; })) out.add(f.id);
    return out;
  }
  private photos(ids: Iterable<string>, hide: Set<string>, o: FileOptions): PdfPhoto[] {
    if (!o.photos) return [];
    return [...ids].flatMap((id) => {
      const p = hide.has(id) ? undefined : this.state.cardPhoto(id);
      return p && (o.living === "all" || !this.state.tree.media.get(p.mediaId)?.private) ? [{ id, file: p.file, mediaId: p.mediaId, region: p.region }] : [];
    });
  }
  private marked(a: ChartAsk) { return a.kind.person ? this.about(a) : this.state.homePersonId(); }

  private async drawn<T>(as: "pdf" | "svg", a: ChartAsk, o: FileOptions): Promise<T> {
    const s = this.state, graph = s.graphJson(), homeId = this.marked(a), hide = this.hidden(o), chart = await this.chart(a, o.living !== "all");
    const photos = this.photos((JSON.parse(chart) as ChartData).ids, hide, o);
    return this.run<T>({ kind: "draw", as, graph, chart, of: a.kind.id, title: o.title, homeId, mediaDir: s.store.mediaDir, photos, hide: [...hide], names: o.living !== "none", paper: o.paper, size: o.size, plain: as === "pdf" ? !!o.paper : !!o.plain });
  }

  private async makePage(a: ChartAsk, o: FileOptions): Promise<string> {
    const s = this.state, home = this.marked(a), hide = this.hidden(o), whole = JSON.parse(await this.chart(a, o.living !== "all")) as ChartData;
    const { chart, graph, was } = shared(whole, s.graph, { hide, names: o.living !== "none" }), now = new Map([...was].map(([id, old]) => [old, id]));
    const list = this.photos(whole.ids, hide, o), size = list.length <= 300 ? 256 : 128, photos: Record<string, string> = {};
    await Promise.all(list.map(async ({ id, ...p }) => {
      try { photos[now.get(id)!] = `data:image/webp;base64,${(await thumbnail({ mediaDir: s.store.mediaDir, ...p, size })).toString("base64")}`; } catch { /* a picture that can't be read: initials instead */ }
    }));
    for (const p of graph.persons.values()) if (!photos[p.id]) delete p.photo;
    const about = a.kind.person ? graph.persons.get(now.get(this.about(a))!) : undefined, n = chart.people;
    return chartPage({
      title: o.title?.trim() || (about ? `${say(a.kind.label)}: ${displayName(about)}` : t("Family tree")),
      about: `${tn(n, "{n} person", "{n} people")} · ${today()}`,
      chart, graph: encodeGraph(graph), home: home && now.get(home), photos,
    });
  }

  private run<T>(job: ChartJob): Promise<T> {
    return new Promise((done, fail) => {
      const w = new Worker(new URL("./worker.mjs", import.meta.url), { workerData: { ...job, pack: writing().pack } });
      this.workers.add(w);
      w.once("message", done);
      w.once("error", fail);
      w.once("exit", () => { this.workers.delete(w); fail(new Error("The chart was stopped")); }); // no effect once it has answered
    });
  }
}
