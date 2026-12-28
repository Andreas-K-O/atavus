// Where each card starts and ends when the tree is laid out anew: cards that
// stay go from where they are, new ones grow out of the family they belong to,
// and those that go fold back into it.

import type { LayoutEdge } from "@atavus/layout";
import type { Item } from "./render";

export interface Moves { from: Item[]; to: Item[] }
/** With more cards than this on the move, only those in sight are. */
export const MANY = 300;
type Point = { x: number; y: number };

/** For cards without a place: that of the nearest family, along the lines. */
function familyOf(edges: readonly LayoutEdge[], at: Map<string, Point>): (key: string) => Point | undefined {
  const known = new Map(at);
  let open = [...edges];
  while (open.length) {
    const found: [string, Point][] = [], left: LayoutEdge[] = [];
    for (const e of open) {
      const [a, b] = e.type === "couple" ? [[e.a], [e.b]] : [e.parents, e.children];
      const known1 = a.filter((k) => known.has(k)), known2 = b.filter((k) => known.has(k));
      const from = known1.length ? known1 : known2;
      if (!from.length) { left.push(e); continue; }
      // children come out from between their parents; parents out of their child
      const pts = from.map((k) => known.get(k)!), mid = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
      for (const k of [...a, ...b]) if (!known.has(k)) found.push([k, mid]);
    }
    if (!found.length && left.length === open.length) break;
    for (const [k, p] of found) if (!known.has(k)) known.set(k, p);
    open = left;
  }
  return (key) => known.get(key);
}

/** sees: whether a card at this place is in sight, now or when the view has arrived. */
export function movesOf(old: readonly Item[], oldEdges: readonly LayoutEdge[], next: readonly Item[], edges: readonly LayoutEdge[], sees: (i: Item) => boolean = () => true): Moves {
  // the same card, or else another one of the same person
  const waiting = new Map<string, Item>(old.map((i) => [i.key, i])), was = new Map<string, Item>();
  for (const n of next) { const o = waiting.get(n.key); if (o && o.person.id === n.person.id) { was.set(n.key, o); waiting.delete(n.key); } }
  const byPerson = new Map<string, Item[]>();
  for (const o of waiting.values()) byPerson.set(o.person.id, [...(byPerson.get(o.person.id) ?? []), o]);
  for (const n of next) if (!was.has(n.key)) { const o = byPerson.get(n.person.id)?.shift(); if (o) { was.set(n.key, o); waiting.delete(o.key); } }

  const out = familyOf(edges, was), goes = new Map<string, Point>();
  for (const n of next) { const o = was.get(n.key); if (o) goes.set(o.key, n); }
  const back = familyOf(oldEdges, goes);
  const from: Item[] = [], to: Item[] = [];
  for (const n of next) {
    const o = was.get(n.key), p = o ?? out(n.key) ?? n;
    from.push({ ...n, x: p.x, y: p.y, alpha: o ? o.alpha : 0 });
    to.push(n);
  }
  const keys = new Set(next.map((n) => n.key));
  for (const o of waiting.values()) {
    if (keys.has(o.key)) continue; // its name is another's now
    const p = back(o.key) ?? o;
    from.push({ ...o });
    to.push({ ...o, x: p.x, y: p.y, alpha: 0 });
  }
  const moves = (i: number) => from[i]!.x !== to[i]!.x || from[i]!.y !== to[i]!.y || from[i]!.alpha !== to[i]!.alpha;
  if (from.filter((_, i) => moves(i)).length > MANY) for (let i = 0; i < from.length; i++) if (!sees(from[i]!) && !sees(to[i]!)) from[i] = { ...to[i]! };
  return { from, to };
}
