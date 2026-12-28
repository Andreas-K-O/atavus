// A chart ready to draw: the family map flattened to numbers, small enough to
// send. The app and the PDF both draw from this.

import { type FamilyGraph } from "@atavus/model";
import type { FanData } from "./fan";
import { familyMap } from "./family-map";
import { nearest } from "./nearest";
import type { TimeData } from "./timeline";

export const CHART_CARD = { w: 170, h: 64 };
/** How wide the cards of a narrow block are. */
export const NARROW_CARD = 124;

export interface ChartBlock {
  /** Which branch around the middle person: 0 their own family, 1… the branches, -1 not connected. */
  a: number;
  /** The ground: left, top, right, bottom of each generation. */
  r: number[];
  /** Cards: position in ids, left, top, 1 if the person lives elsewhere on the chart. */
  c: number[];
  /** Its cards are narrow: far back, where there are many. */
  narrow?: true;
  /** Lines within the family. */
  l: number[][];
  /** Dashed ones: a parent's other partners, and half-siblings. */
  d?: number[][];
}
export interface ChartData {
  w: number; h: number;
  around: string;
  people: number;
  /** People on it with no link to the middle person. */
  loose: number;
  ids: string[];
  blocks: ChartBlock[];
  /** Lines from parents to a child in another family: points, the child, the child's family, where it comes into it. */
  links: { p: number[]; c: number; to: number; gate: number }[];
  /** A fan has rings instead of blocks and links. */
  fan?: FanData;
  /** A timeline has bars instead. */
  time?: TimeData;
}

/** How wide the cards of a block are. */
export const cardWidth = (b: ChartBlock) => (b.narrow ? NARROW_CARD : CHART_CARD.w);

/** people: only this many, the closest ones; 0 = everyone. */
export function makeChart(g: FamilyGraph, around: string, people = 0): ChartData {
  const all = people && people < g.persons.size ? nearest(g, around, people) : g, small = all.persons.size <= 100;
  const m = familyMap(all, around, { cardW: CHART_CARD.w, cardH: CHART_CARD.h, hGap: 18, vGap: 56, maxWide: small ? 24 : 14, maxGens: small ? 9 : 6, rigid: 40, maxLine: 2500 });
  const ids = [...all.persons.keys()], at = new Map(ids.map((id, i) => [id, i])), n = (v: number) => Math.round(v * 10) / 10;
  return {
    w: Math.ceil(m.w), h: Math.ceil(m.h), around, people: ids.length, ids,
    loose: m.blocks.reduce((s, b) => s + (b.area < 0 ? b.people : 0), 0),
    blocks: m.blocks.map((b) => ({
      a: b.area,
      r: b.rows.flatMap(([l, t, r, bot]) => [n(b.x + l), n(b.y + t), n(b.x + r), n(b.y + bot)]),
      c: b.cards.filter((c) => c.kind !== "port").flatMap((c) => [at.get(c.id)!, n(b.x + c.x), n(b.y + c.y), c.kind === "pointer" ? 1 : 0]),
      l: b.lines.map((l) => l.pts.map((v, i) => n(v + (i % 2 ? b.y : b.x)))),
    })),
    links: m.links.map((l) => ({ p: l.pts.map(n), c: at.get(l.child)!, to: l.to, gate: n(l.gate) })),
  };
}
