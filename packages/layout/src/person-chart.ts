// Charts around one person: ancestors, descendants, or both. One engine places
// them all: people in rows (a person and their partners), rows below rows,
// each branch pushed against the last until their outlines touch. It works in
// "across" and "deep", so the same chart can stand upright or lie sideways.

import { parentsOf, type FamilyGraph } from "@atavus/model";
import { CHART_CARD, type ChartBlock, type ChartData } from "./chart";

export interface PersonChartOptions {
  /** Generations; 0 = none, Infinity = all. */
  up: number; down: number;
  sideways: boolean;
  partners: boolean;
  /** Ancestors go on from the person in the reading direction (a classic pedigree), not back from them. */
  onward?: boolean;
}
interface Card { id: string; away: boolean }
/** Cards beside each other, and the rows that hang on them; from: the card the line starts at, or the couple left of it (between). */
interface Row { cards: Card[]; me: number; groups: { from: number; between: boolean; kids: Row[] }[] }

export function personChart(g: FamilyGraph, id: string, o: PersonChartOptions): ChartData {
  const drawn = new Set<string>([id]);
  const card = (x: string): Card => { const away = drawn.has(x); drawn.add(x); return { id: x, away }; };

  // ---- who: generation by generation, so someone who turns up twice is drawn in full where they are closest
  const ancestors = (): Row => {
    const root: Row = { cards: [{ id, away: false }], me: 0, groups: [] };
    for (let gen = 0, ring = [root]; ring.length && gen < o.up; gen++) {
      const next: Row[] = [];
      for (const r of ring) {
        const { father, mother } = parentsOf(g, r.cards[0]!.id);
        const kids = [father, mother].filter((x): x is string => !!x && g.persons.has(x)).map((x): Row => ({ cards: [card(x)], me: 0, groups: [] }));
        if (kids.length) r.groups.push({ from: 0, between: false, kids });
        next.push(...kids.filter((k) => !k.cards[0]!.away));
      }
      ring = next;
    }
    return root;
  };
  const descendants = (): Row => {
    // everyone of the blood first: a partner who is one of them has their own place
    const blood = new Set([id]);
    for (let gen = 0, ring = [id]; ring.length && gen < o.down; gen++) {
      const next: string[] = [];
      for (const x of ring) for (const f of g.persons.get(x)!.partnerIn) for (const c of g.families.get(f)?.children ?? []) if (g.persons.has(c) && !blood.has(c)) { blood.add(c); next.push(c); }
      ring = next;
    }
    const root: Row = { cards: [{ id, away: false }], me: 0, groups: [] }, done = new Set<string>();
    for (let gen = 0, ring = [root]; ring.length; gen++) {
      const next: Row[] = [];
      for (const r of ring) {
        const x = r.cards[0]!.id;
        // a couple who are both on the chart have their children under the one who comes first
        const fams = g.persons.get(x)!.partnerIn.filter((f) => g.families.has(f) && !done.has(f)).map((f) => ({ id: f, partner: g.families.get(f)!.partners.find((p) => p !== x && g.persons.has(p)) }));
        const withP = o.partners ? fams.filter((f) => f.partner) : [], places: (typeof fams[number] | undefined)[] = [undefined, ...withP];
        // him left of her; with several partners, one on the left and the rest on the right
        const sex = (y: string) => g.persons.get(y)!.sex;
        if (withP.length === 1 ? sex(x) === "F" && sex(withP[0]!.partner!) !== "F" : withP.length > 1) { places[0] = withP[0]; places[1] = undefined; }
        const own = r.cards[0]!;
        r.me = places.indexOf(undefined);
        r.cards = places.map((f) => (!f ? own : blood.has(f.partner!) ? { id: f.partner!, away: true } : card(f.partner!)));
        for (const f of fams) {
          done.add(f.id);
          if (gen >= o.down) continue;
          const kids = g.families.get(f.id)!.children.filter((c) => g.persons.has(c)).map((c): Row => ({ cards: [card(c)], me: 0, groups: [] }));
          const i = places.indexOf(f);
          if (kids.length) r.groups.push(i < 0 ? { from: r.me, between: false, kids } : { from: i < r.me ? i + 1 : i, between: true, kids });
          next.push(...kids.filter((k) => !k.cards[0]!.away));
        }
        r.groups.sort((a, b) => a.from - b.from);
      }
      ring = next;
    }
    return root;
  };

  // ---- where
  const { w: W, h: H } = CHART_CARD, [A, D] = o.sideways ? [H, W] : [W, H], gap = o.sideways ? 14 : 18, air = o.sideways ? 64 : 56, step = D + air;
  const n = (v: number) => Math.round(v * 10) / 10, ids: string[] = [], at = new Map<string, number>(), blocks: ChartBlock[] = [];
  const num = (x: string) => { let i = at.get(x); if (i === undefined) { i = ids.length; at.set(x, i); ids.push(x); } return i; };
  /** l, r: the outline per generation from the row itself on; me: where the person is. All from the middle of the row. */
  interface Placed { me: number; l: number[]; r: number[]; put(a: number, d: number, dir: 1 | -1, skip?: boolean): void }
  const place = (row: Row): Placed => {
    const x = (i: number) => (i - (row.cards.length - 1) / 2) * (A + gap), me = x(row.me);
    const groups = row.groups.map((q) => ({ joint: q.between ? x(q.from) - (A + gap) / 2 : x(q.from), between: q.between, subs: q.kids.map(place), at: [] as number[] }));
    const L: number[] = [], R: number[] = [];
    for (const q of groups) q.subs.forEach((s, i) => {
      let to = L.length ? -Infinity : 0;
      for (let d = 0; d < Math.min(R.length, s.l.length); d++) to = Math.max(to, R[d]! - s.l[d]! + gap * (i ? 1 : 1.6));
      q.at.push(to);
      s.l.forEach((v, d) => { L[d] = Math.min(L[d] ?? Infinity, v + to); R[d] = Math.max(R[d] ?? -Infinity, s.r[d]! + to); });
    });
    // the row stands at the middle of what hangs on it
    const mid = groups.reduce((s, q) => s + (q.at[0]! + q.subs[0]!.me + q.at.at(-1)! + q.subs.at(-1)!.me) / 2 - q.joint, 0) / (groups.length || 1);
    const l = [x(0) - A / 2], r = [x(row.cards.length - 1) + A / 2];
    L.forEach((v, d) => { l[d + 1] = v - mid; r[d + 1] = R[d]! - mid; });
    // the line across to the next generation may reach further than its cards
    for (const q of groups) { l[1] = Math.min(l[1]!, q.joint); r[1] = Math.max(r[1]!, q.joint); }
    return { me, l, r, put: (a, d, dir, skip) => {
      const b: ChartBlock = { a: 0, r: [], c: [], l: [] }, line = (...p: [number, number][]) => b.l.push(p.flatMap(([u, v]) => (o.sideways ? [n(v), n(u)] : [n(u), n(v)])));
      row.cards.forEach((c, i) => {
        if (skip && i === row.me) return;
        const [cx, cy] = o.sideways ? [d, a + x(i)] : [a + x(i), d];
        b.c.push(num(c.id), n(cx - W / 2), n(cy - H / 2), c.away ? 1 : 0);
      });
      row.cards.forEach((_, i) => { if (i !== row.me) line([a + x(Math.min(i, row.me)) + A / 2, d], [a + x(Math.max(i, row.me)) - A / 2, d]); });
      groups.forEach((q, k) => {
        const from = q.between ? d : d + dir * (D / 2), bus = d + dir * (D / 2 + (air * (k + 1)) / (groups.length + 1)), to = d + dir * (step - D / 2);
        q.subs.forEach((s, i) => {
          const u = a + q.at[i]! - mid, kid = u + s.me, j = a + q.joint;
          if (Math.abs(kid - j) < 1) line([j, from], [kid, to]); else line([j, from], [j, bus], [kid, bus], [kid, to]);
          s.put(u, d + dir * step, dir);
        });
      });
      blocks.push(b);
    } };
  };
  num(id);
  const up = o.up > 0 ? place(ancestors()) : undefined;
  if (o.down > 0 || !up) { const s = place(descendants()); s.put(-s.me, 0, 1); }
  up?.put(-up.me, 0, o.onward ? 1 : -1, o.down > 0);

  // ---- onto the sheet
  const box = [Infinity, Infinity, -Infinity, -Infinity] as [number, number, number, number], M = 40;
  for (const b of blocks) for (let i = 0; i < b.c.length; i += 4) { box[0] = Math.min(box[0], b.c[i + 1]!); box[1] = Math.min(box[1], b.c[i + 2]!); box[2] = Math.max(box[2], b.c[i + 1]! + W); box[3] = Math.max(box[3], b.c[i + 2]! + H); }
  const dx = M - box[0], dy = M - box[1];
  for (const b of blocks) {
    for (let i = 0; i < b.c.length; i += 4) { b.c[i + 1] = n(b.c[i + 1]! + dx); b.c[i + 2] = n(b.c[i + 2]! + dy); }
    for (const l of b.l) for (let i = 0; i < l.length; i += 2) { l[i] = n(l[i]! + dx); l[i + 1] = n(l[i + 1]! + dy); }
  }
  return { w: Math.ceil(box[2] + dx + M), h: Math.ceil(box[3] + dy + M), around: id, people: ids.length, loose: 0, ids, blocks, links: [] };
}
