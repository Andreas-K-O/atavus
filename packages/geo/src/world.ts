// The map of the world: reading the built-in outlines (made by tools/
// outlines.mjs from Natural Earth, public domain), and the sums behind the
// dots and moves. Drawing is up to the app.
//
// The map is a square of WORLD units (Mercator, as other maps on the web).
// The files hold whole numbers of at most seven bits a byte (the eighth says
// that more follow), and for lines the steps from point to point:
//   unit; arcs (border or coast, points); countries (code, name, where its
//   name goes, from which zoom, rings of arc numbers, ~n for one that runs
//   the other way); lakes; lines within countries

import type { FamilyGraph, Id, MapFact, MapFacts, MapPlace } from "@atavus/model";
import { km } from "./register";

export const WORLD = 2 ** 20;
const TOP = 84.5;
export function project(lat: number, long: number): [number, number] {
  const y = (Math.min(TOP, Math.max(-TOP, lat)) * Math.PI) / 180;
  return [((long + 180) / 360) * WORLD, (0.5 - Math.log(Math.tan(Math.PI / 4 + y / 2)) / (2 * Math.PI)) * WORLD];
}
export function unproject(x: number, y: number): { lat: number; long: number } {
  return { lat: ((2 * Math.atan(Math.exp((0.5 - y / WORLD) * 2 * Math.PI)) - Math.PI / 2) * 180) / Math.PI, long: (x / WORLD) * 360 - 180 };
}

/** x and y by turns. */
export type Line = Float32Array;
export interface Outlines {
  coasts: Line[]; borders: Line[]; /** Of states and counties. */ inner: Line[]; lakes: Line[];
  /** Everything that is land, ring by ring. */ land: Line[];
  countries: { code: string; name: string; x: number; y: number; zoom: number }[];
}

export function readOutlines(b: Uint8Array): Outlines {
  let at = 0;
  const n = () => { let v = 0, k = 1; for (;;) { const c = b[at++]; if (c === undefined) throw new Error("The outlines are damaged"); v += (c & 127) * k; if (c < 128) return v; k *= 128; } };
  const z = () => { const v = n(); return v % 2 ? -(v + 1) / 2 : v / 2; };
  const unit = n();
  const line = (): Line => { const l = new Float32Array(n() * 2); let x = 0, y = 0; for (let i = 0; i < l.length; i += 2) { x += z(); y += z(); l[i] = x * unit; l[i + 1] = y * unit; } return l; };
  const out: Outlines = { coasts: [], borders: [], inner: [], lakes: [], land: [], countries: [] }, arcs: Line[] = [];
  for (let i = n(); i > 0; i--) { const shared = n(), l = line(); arcs.push(l); (shared ? out.borders : out.coasts).push(l); }
  const text = new TextDecoder();
  for (let i = n(); i > 0; i--) {
    const c = [n(), n()], len = n(), name = text.decode(b.subarray(at, at + len));
    at += len;
    out.countries.push({ code: c[0] ? String.fromCharCode(...c) : "", name, x: n() * unit, y: n() * unit, zoom: n() / 10 });
    for (let r = n(); r > 0; r--) {
      const ring: number[] = [];
      for (let k = n(); k > 0; k--) {
        const a = z(), l = arcs[a < 0 ? ~a : a]!;
        if (a >= 0) for (let j = 0; j < l.length; j += 2) ring.push(l[j]!, l[j + 1]!); else for (let j = l.length - 2; j >= 0; j -= 2) ring.push(l[j]!, l[j + 1]!);
      }
      out.land.push(Float32Array.from(ring));
    }
  }
  for (let i = n(); i > 0; i--) out.lakes.push(line());
  for (let i = n(); i > 0; i--) out.inner.push(line());
  return out;
}

// ---------------------------------------------------------------- dots

export interface Dot { x: number; y: number; /** Places in it, the one with most facts first. */ places: number[]; /** All facts there. */ n: number }

/** Places nearer to each other than r become one dot, where the one with most facts is. */
export function dotsOf(at: readonly { x: number; y: number; n: number }[], r: number): Dot[] {
  const cells = new Map<number, Dot[]>(), out: Dot[] = [], cell = (x: number, y: number) => Math.floor(x / r) * 0x4000000 + Math.floor(y / r);
  const order = at.map((_, i) => i).filter((i) => at[i]!.n > 0).sort((a, b) => at[b]!.n - at[a]!.n || a - b);
  for (const i of order) {
    const p = at[i]!;
    let best: Dot | undefined, near = r * r;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const d of cells.get(cell(p.x + dx * r, p.y + dy * r)) ?? []) {
      const q = (d.x - p.x) ** 2 + (d.y - p.y) ** 2;
      if (q <= near) { near = q; best = d; }
    }
    if (best) { best.places.push(i); best.n += p.n; continue; }
    const d: Dot = { x: p.x, y: p.y, places: [i], n: p.n }, k = cell(p.x, p.y);
    out.push(d);
    (cells.get(k) ?? cells.set(k, []).get(k)!).push(d);
  }
  return out;
}

/** The part of the map where nearly all facts are; what lies far off is left out. */
export function boxOf(at: readonly { x: number; y: number; n: number }[], share = 0.96): { x0: number; y0: number; x1: number; y1: number } | undefined {
  const used = at.filter((p) => p.n > 0), total = used.reduce((s, p) => s + p.n, 0), cut = (total * (1 - share)) / 2;
  if (!used.length) return undefined;
  const ends = (f: (p: { x: number; y: number }) => number): [number, number] => {
    const s = [...used].sort((a, b) => f(a) - f(b));
    let lo = 0, hi = s.length - 1;
    for (let sum = 0; lo < hi && sum + s[lo]!.n <= cut; lo++) sum += s[lo]!.n;
    for (let sum = 0; hi > lo && sum + s[hi]!.n <= cut; hi--) sum += s[hi]!.n;
    return [f(s[lo]!), f(s[hi]!)];
  };
  const [x0, x1] = ends((p) => p.x), [y0, y1] = ends((p) => p.y);
  return { x0, y0, x1, y1 };
}

// ---------------------------------------------------------------- moves

export interface Move { from: number; to: number; /** The years it happened between, at most. */ y0: number; y1: number; who: Id }
const FIRST: Record<MapFact["k"], number> = { birth: 0, home: 1, move: 1, other: 1, marriage: 2, death: 3 };

/** One place lies in the other, or they are too near to tell apart: nobody moved. */
function same(a: MapPlace, b: MapPlace): boolean {
  if (a.chain === b.chain || a.chain.endsWith(`, ${b.chain}`) || b.chain.endsWith(`, ${a.chain}`)) return true;
  return km(a, b) < (a.rough || b.rough ? 10 : 1);
}

/**
 * From where to where each of these people moved: their dated facts in order,
 * with the births of their children, since a parent was there too.
 */
export function movesOf(m: MapFacts, g: FamilyGraph, chosen: (id: Id) => boolean): Move[] {
  const stops = new Map<Id, MapFact[]>(), out: Move[] = [], stop = (id: Id, f: MapFact) => { if (chosen(id)) (stops.get(id) ?? stops.set(id, []).get(id)!).push(f); };
  for (const f of m.facts) {
    if (!f.y) continue;
    for (const w of f.who) {
      const id = m.people[w]!;
      stop(id, f);
      if (f.k === "birth") for (const fid of g.persons.get(id)?.childOf ?? []) { const fam = g.families.get(fid); if (fam && (fam.relation?.[id] ?? "birth") === "birth") for (const p of fam.partners) stop(p, f); }
    }
  }
  for (const [who, list] of stops) {
    list.sort((a, b) => a.y![0] + a.y![1] - b.y![0] - b.y![1] || (a.s ?? 0) - (b.s ?? 0) || FIRST[a.k] - FIRST[b.k]);
    let last: MapFact | undefined;
    for (const f of list) {
      if (last && !same(m.places[last.p]!, m.places[f.p]!)) out.push({ from: last.p, to: f.p, y0: last.y![0], y1: f.y![1], who });
      // a farm says more than the parish it lies in
      if (!last || !m.places[last.p]!.chain.endsWith(`, ${m.places[f.p]!.chain}`)) last = f;
    }
  }
  return out;
}
