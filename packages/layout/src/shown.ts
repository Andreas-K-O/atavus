// The tree as someone has it open on the screen, as a chart: the same people in
// the same places, with the branches they opened and closed. So it can be
// printed and saved as every other chart.

import type { FamilyGraph } from "@atavus/model";
import { CHART_CARD, NARROW_CARD, type ChartBlock, type ChartData } from "./chart";
import { DEFAULT_LAYOUT, layoutFamily, type LayoutOptions } from "./index";
import { edgeLines, type Spot } from "./lines";

const SETTINGS = ["ancestorGens", "descendantGens", "siblingDescendantGens", "halfSiblingGens", "autoCollapse", "compactFromGen"] as const;
/** What is open, short enough for an address: the settings in the order above, and people by what was done with them. */
export interface Opened { s: number[]; /** Children shown and hidden. */ e?: string[]; c?: string[]; /** Parents shown and hidden. */ u?: string[]; d?: string[]; /** Another set of parents: person, family. */ p?: [string, string][] }

/** From the view to something that can be sent; only what is about people on the screen. */
export function openedOf(o: LayoutOptions, here: ReadonlySet<string>): Opened {
  const out: Opened = { s: SETTINGS.map((k) => o[k]) }, some = (l?: ReadonlySet<string>) => [...(l ?? [])].filter((id) => here.has(id));
  for (const [k, l] of [["e", some(o.expanded)], ["c", some(o.collapsed)], ["u", some(o.expandedUp)], ["d", some(o.collapsedUp)]] as const) if (l.length) out[k] = l;
  const p = [...(o.parentChoice ?? [])].filter(([id]) => here.has(id));
  if (p.length) out.p = p;
  return out;
}
/** As it was sent; anything odd is left out. */
export function readOpened(text: unknown): Opened | undefined {
  let v: unknown;
  try { v = JSON.parse(String(text)); } catch { return undefined; }
  if (!v || typeof v !== "object") return undefined;
  const q = v as Record<string, unknown>, ids = (x: unknown) => (Array.isArray(x) ? x.filter((i): i is string => typeof i === "string") : []);
  const s = Array.isArray(q.s) ? q.s : [];
  return {
    s: SETTINGS.map((k, i) => (Number.isInteger(s[i]) && s[i] >= 0 ? Math.min(s[i] as number, k === "autoCollapse" ? 10_000 : 30) : DEFAULT_LAYOUT[k])),
    e: ids(q.e), c: ids(q.c), u: ids(q.u), d: ids(q.d),
    p: (Array.isArray(q.p) ? q.p : []).filter((x): x is [string, string] => Array.isArray(x) && x.length === 2 && x.every((i) => typeof i === "string")),
  };
}

export function shownChart(g: FamilyGraph, person: string, o?: Opened): ChartData {
  const opt = { ...DEFAULT_LAYOUT, cardW: CHART_CARD.w, compactW: NARROW_CARD, cardH: CHART_CARD.h };
  SETTINGS.forEach((k, i) => { if (o?.s[i] !== undefined) opt[k] = o.s[i]!; });
  const l = layoutFamily(g, person, { ...opt, expanded: new Set(o?.e), collapsed: new Set(o?.c), expandedUp: new Set(o?.u), collapsedUp: new Set(o?.d), parentChoice: new Map(o?.p) });
  const M = 40, x0 = Math.min(...l.nodes.map((n) => n.x - n.w / 2)) - M, y0 = Math.min(...l.nodes.map((n) => n.y)) - CHART_CARD.h / 2 - M;
  const n = (v: number) => Math.round(v * 10) / 10, move = (p: number[]) => p.map((v, i) => n(v - (i % 2 ? y0 : x0)));
  // someone drawn more than once lives where their ancestors are, or where they are closest
  const main = new Map<string, string>();
  for (const node of [...l.nodes].sort((a, b) => Number(b.role === "focus") - Number(a.role === "focus") || Number(b.parentsShown) - Number(a.parentsShown) || Math.abs(a.gen) - Math.abs(b.gen))) if (!main.has(node.personId)) main.set(node.personId, node.key);
  const ids = [...main.keys()], at = new Map(ids.map((id, i) => [id, i])), pos = new Map<string, Spot>(l.nodes.map((x) => [x.key, x]));
  const block = (narrow: boolean): ChartBlock => ({ a: 0, r: [], l: [], ...(narrow && { narrow: true as const }), c: l.nodes.filter((x) => x.compact === narrow).flatMap((x) => [at.get(x.personId)!, n(x.x - x.w / 2 - x0), n(x.y - CHART_CARD.h / 2 - y0), main.get(x.personId) === x.key ? 0 : 1]) });
  const wide = block(false), narrow = block(true);
  wide.l = edgeLines(l.edges, pos).map(move);
  const half = edgeLines(l.edges, pos, true).map(move);
  if (half.length) wide.d = half;
  return {
    w: Math.ceil(Math.max(...l.nodes.map((x) => x.x + x.w / 2)) - x0 + M), h: Math.ceil(Math.max(...l.nodes.map((x) => x.y)) + CHART_CARD.h / 2 - y0 + M),
    around: person, people: ids.length, loose: 0, ids, blocks: narrow.c.length ? [wide, narrow] : [wide], links: [],
  };
}
