// The lines between the cards of the family layout, for the tree on screen and
// for the same tree on paper.

import { CHART_CARD } from "./chart";
import type { LayoutEdge } from "./index";

/** The middle of a card, and how wide it is. */
export interface Spot { x: number; y: number; w: number }

/**
 * Connector lines as polylines [x0, y0, x1, y1, …] in world coordinates:
 * partner to partner, and from the parents down a trunk, along a bus and
 * down to each child (one polyline per child, so corners can be rounded).
 */
export function edgeLines(edges: LayoutEdge[], pos: ReadonlyMap<string, Spot>, half = false): number[][] {
  const out: number[][] = [];
  const H2 = CHART_CARD.h / 2;
  for (const e of edges) {
    if (!!e.half !== half) continue;
    if (e.type === "couple") {
      const a = pos.get(e.a), b = pos.get(e.b);
      if (!a || !b) continue;
      // straight, behind any cards in between; several partners on one side are evenly
      // spaced by the layout (dy), the nearest lowest, so no children's line crosses them
      const dy = e.dy ?? 0;
      const [l, r] = a.x < b.x ? [a, b] : [b, a];
      out.push([l.x + l.w / 2, l.y + dy, r.x - r.w / 2, r.y + dy]);
      continue;
    }
    const parents = e.parents.map((k) => pos.get(k)).filter((p): p is Spot => !!p);
    const kids = e.children.map((k) => pos.get(k)).filter((p): p is Spot => !!p);
    if (!parents.length || !kids.length) continue;
    const py = parents[0]!.y;
    const mx = parents.reduce((a, p) => a + p.x, 0) / parents.length;
    const startY = parents.length === 2 ? py + (e.dy ?? 0) : py + H2;
    // the layout makes each gap tall enough for its lines, and says where each runs
    const gap = kids[0]!.y - H2 - (py + H2);
    const busY = py + H2 + gap * (e.bus ?? 0.5);
    for (const k of kids) {
      if (Math.abs(k.x - mx) < 0.5) out.push([mx, startY, mx, k.y - H2]);
      else out.push([mx, startY, mx, busY, k.x, busY, k.x, k.y - H2]);
    }
  }
  return out;
}

/** A polyline in dashes: the pieces to draw, corners kept. */
export function dashes(l: number[], on: number, off: number): number[][] {
  const out: number[][] = [];
  let piece: number[] | undefined = [l[0]!, l[1]!], left = on;
  for (let i = 2; i < l.length; i += 2) {
    let [x, y] = [l[i - 2]!, l[i - 1]!];
    const [tx, ty] = [l[i]!, l[i + 1]!];
    for (let far = Math.hypot(tx - x, ty - y); far > 0;) {
      const go = Math.min(far, left);
      x += ((tx - x) * go) / far; y += ((ty - y) * go) / far; far -= go; left -= go;
      if (far < 1e-6) far = 0;
      piece?.push(x, y);
      if (left > 1e-6) continue;
      if (piece) { out.push(piece); piece = undefined; left = off; } else { piece = [x, y]; left = on; }
    }
  }
  if (piece && piece.length > 2) out.push(piece);
  return out;
}
