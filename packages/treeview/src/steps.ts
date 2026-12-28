// Where an arrow key goes from a card: up to a parent, down to a child, and
// left or right to the card beside it (a partner, a brother or a sister).

import type { LayoutEdge } from "@atavus/layout";

export type Way = "up" | "down" | "left" | "right";
interface Card { key: string; x: number; y: number }

export function stepFrom<T extends Card>(at: T, way: Way, cards: readonly T[], edges: readonly LayoutEdge[]): T | undefined {
  const closest = (list: readonly T[]) => list.reduce<T | undefined>((best, c) => (!best || Math.abs(c.x - at.x) < Math.abs(best.x - at.x) ? c : best), undefined);
  if (way === "left" || way === "right") {
    const side = way === "left" ? -1 : 1;
    return closest(cards.filter((c) => Math.abs(c.y - at.y) < 1 && (c.x - at.x) * side > 0));
  }
  const keys = new Set<string>();
  for (const e of edges) if (e.type === "children") {
    if (way === "up" ? e.children.includes(at.key) : e.parents.includes(at.key)) for (const k of way === "up" ? e.parents : e.children) keys.add(k);
  }
  return closest(cards.filter((c) => keys.has(c.key)));
}
