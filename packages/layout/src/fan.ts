// The fan chart: one person in the middle, parents around them, grandparents
// around those. This file both places and draws it: the app and the PDF each
// lend it a pen, so the fan is the same in both.

import { t as t_, displayName, parentsOf, years, type FamilyGraph, type GraphPerson } from "@atavus/model";
import type { ChartData } from "./chart";

/** What the colours stand for. */
export const FAN_COLOURS = { sex: 0, lines: 1, born: 2, known: 3 } as const;

export interface FanData {
  cx: number; cy: number;
  /** Where the fan begins and how far it goes round, in radians, clockwise. */
  from: number; span: number;
  /** The outer edge of each ring; ring 0 is the middle. */
  rings: number[];
  by: number;
  /** Position in ids, ring, place in the ring (the father of n is 2n, the mother 2n+1), colour (-1 by sex, 0 not known, 1… a colour). */
  cells: number[];
  /** Parents nobody knows: ring, place in the ring. */
  gaps: number[];
  legend: { colour: number; label: string }[];
}
export interface FanOptions { up: number; /** Degrees. */ span: number; by: number; /** Where someone was born: the place and the places it lies in, smallest first. */ born?: (id: string) => string[] }

const MIDDLE = 82, PLACE_COLOURS = 7, EDGE = 24, LEGEND = 46;
/** Room along the ring for writing around it; with less, names point outwards. */
const ROUND = 85;

export function fanChart(g: FamilyGraph, id: string, o: FanOptions): ChartData {
  const span = (o.span * Math.PI) / 180, from = -Math.PI / 2 - span / 2;
  const slots: { id: string; ring: number; n: number }[] = [{ id, ring: 0, n: 0 }], gaps: number[] = [];
  for (const s of slots) {
    if (s.ring >= o.up) continue;
    const { father, mother } = parentsOf(g, s.id);
    [father, mother].forEach((p, i) => { if (p) slots.push({ id: p, ring: s.ring + 1, n: s.n * 2 + i }); else gaps.push(s.ring + 1, s.n * 2 + i); });
  }
  const last = slots.at(-1)!.ring, rings = [MIDDLE];
  for (let r = 1; r <= last; r++) { const at = rings[r - 1]!; rings.push(at + (((at + 54) * span) / 2 ** r >= ROUND ? 108 : 156)); }
  const R = rings.at(-1)!, low = Math.max(MIDDLE, o.span >= 360 ? R : R * Math.sin(from + span));

  // ---- colours
  const colour = slots.map(() => -1), legend: FanData["legend"] = [];
  if (o.by === FAN_COLOURS.lines) {
    slots.forEach((s, i) => {
      if (s.ring >= 2) colour[i] = (s.n >> (s.ring - 2)) + 1;
      if (s.ring === 2) legend.push({ colour: s.n + 1, label: displayName(g.persons.get(s.id)!) });
    });
  } else if (o.by === FAN_COLOURS.born) {
    // by country; but where nearly everyone is from the same one, that one by its regions
    const chains = slots.map((s) => o.born?.(s.id) ?? []), most = common(chains.map((c) => c.at(-1)))[0];
    const area = chains.map((c) => (c.at(-1) === most && c.length > 1 ? c.at(-2) : c.at(-1)));
    const all = common(area), named = all.length > PLACE_COLOURS + 1 ? all.slice(0, PLACE_COLOURS) : all;
    area.forEach((a, i) => { colour[i] = a === undefined ? 0 : named.includes(a) ? named.indexOf(a) + 1 : named.length + 1; });
    named.forEach((label, i) => legend.push({ colour: i + 1, label }));
    if (all.length > named.length) legend.push({ colour: named.length + 1, label: t_("Other places") });
    if (colour.includes(0)) legend.push({ colour: 0, label: t_("Not known") });
  } else if (o.by === FAN_COLOURS.known) {
    slots.forEach((s, i) => { const p = g.persons.get(s.id)!; colour[i] = [0, 1, 3][(p.birth ? 1 : 0) + (p.death || !p.deceased ? 1 : 0)]!; });
    legend.push({ colour: 3, label: t_("Birth and death dated") }, { colour: 1, label: t_("One of them dated") }, { colour: 0, label: t_("Neither") });
  }

  const ids = [...new Set(slots.map((s) => s.id))], at = new Map(ids.map((x, i) => [x, i]));
  return {
    w: Math.ceil(2 * (R + EDGE)), h: Math.ceil(R + low + 2 * EDGE + (legend.length ? LEGEND : 0)), around: id, people: ids.length, loose: 0, ids, blocks: [], links: [],
    fan: { cx: R + EDGE, cy: R + EDGE, from, span, rings, by: o.by, cells: slots.flatMap((s, i) => [at.get(s.id)!, s.ring, s.n, colour[i]!]), gaps: ringsOnly(gaps, last), legend },
  };
}
/** Unknown parents beyond the last ring that has anyone need no ring of their own. */
function ringsOnly(gaps: number[], last: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < gaps.length; i += 2) if (gaps[i]! <= last) out.push(gaps[i]!, gaps[i + 1]!);
  return out;
}
function common(list: (string | undefined)[]): string[] {
  const n = new Map<string, number>();
  for (const x of list) if (x !== undefined) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([x]) => x);
}

export interface FanCell { r0: number; r1: number; a0: number; a1: number; /** The middle, on the sheet. */ x: number; y: number; /** Letter height. */ size: number }
export function fanCell(f: FanData, ring: number, n: number): FanCell {
  if (!ring) return { r0: 0, r1: f.rings[0]!, a0: 0, a1: 2 * Math.PI, x: f.cx, y: f.cy, size: 13 };
  const step = f.span / 2 ** ring, a0 = f.from + n * step, r0 = f.rings[ring - 1]!, r1 = f.rings[ring]!, m = a0 + step / 2, r = (r0 + r1) / 2;
  return { r0, r1, a0, a1: a0 + step, x: f.cx + r * Math.cos(m), y: f.cy + r * Math.sin(m), size: Math.min(12, r0 * step * 0.72) };
}
/** Which cell lies at a point of the sheet: its position in the list of cells, or -1. */
export function fanAt(f: FanData, x: number, y: number): number {
  const r = Math.hypot(x - f.cx, y - f.cy), ring = f.rings.findIndex((e) => r <= e);
  if (ring < 0) return -1;
  const turn = 2 * Math.PI, a = (((Math.atan2(y - f.cy, x - f.cx) - f.from) % turn) + turn) % turn;
  if (ring && a >= f.span) return -1;
  const n = ring ? Math.floor((a / f.span) * 2 ** ring) : 0;
  for (let i = 0; i < f.cells.length; i += 4) if (f.cells[i + 1] === ring && f.cells[i + 2] === n) return i / 4;
  return -1;
}

// ---------------------------------------------------------------- drawing

export interface FanPen {
  /** A filled shape: x, y, x, y… */
  shape(points: number[], fill: string): void;
  disc(x: number, y: number, r: number, fill: string): void;
  /** Text around a point on its baseline, turned clockwise (radians). */
  text(x: number, y: number, turn: number, t: string, size: number, colour: string, bold: boolean): void;
  width(t: string, size: number, bold: boolean): number;
  fit(t: string, size: number, room: number, bold: boolean): string;
  /** A round photo; false if there is none (yet). */
  photo(p: GraphPerson, x: number, y: number, r: number): boolean;
  /** Is any of this in sight? */
  sees(x0: number, y0: number, x1: number, y1: number): boolean;
}
export interface FanLook {
  dark: boolean; ink: string; soft: string; faint: string;
  people: Record<"M" | "F" | "U", { card: string; edge: string; tag: string }>;
  /** Whose cells get a border of their own. */
  marks: { id?: string; colour: string }[];
  /** Only the marked cells, to put on a picture of the rest. */
  marksOnly?: boolean;
}

const HUES = [32, 205, 130, 325, 265, 52, 175, 10];
export function hslHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l), k = (n: number) => (n + h / 30) % 12, c = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return `#${[0, 8, 4].map((n) => Math.round(255 * c(n)).toString(16).padStart(2, "0")).join("")}`;
}
function tint(colour: number, dark: boolean) {
  const h = colour ? HUES[(colour - 1) % HUES.length]! : 40, k = colour ? 1 : 0.2;
  return dark ? { card: hslHex(h, 0.32 * k, 0.22), edge: hslHex(h, 0.4 * k, 0.55), tag: hslHex(h, 0.32 * k, 0.32) }
    : { card: hslHex(h, 0.5 * k, 0.86), edge: hslHex(h, 0.4 * k, 0.42), tag: hslHex(h, 0.45 * k, 0.77) };
}
/** A piece of a ring as a polygon, `in_` smaller on every side. */
function wedge(f: FanData, c: FanCell, in_: number): number[] {
  const out: number[] = [], r0 = c.r0 + in_, r1 = c.r1 - in_, steps = Math.max(1, Math.ceil(((c.a1 - c.a0) * 180) / Math.PI / 2.5));
  for (const [r, way] of [[r1, 1], [r0, -1]] as const) {
    const cut = Math.min(in_ / r, (c.a1 - c.a0) * 0.45), a = c.a0 + cut, b = c.a1 - cut;
    for (let i = 0; i <= steps; i++) { const t = (way > 0 ? i : steps - i) / steps, q = a + (b - a) * t; out.push(f.cx + r * Math.cos(q), f.cy + r * Math.sin(q)); }
  }
  return out;
}

export function drawFan(pen: FanPen, chart: ChartData, g: FamilyGraph, look: FanLook) {
  const f = chart.fan!, n = f.cells.length / 4, seen = (c: FanCell) => { const r = Math.max(c.r1 - c.r0, (c.a1 - c.a0) * c.r1) / 2 + 4; return pen.sees(c.x - r, c.y - r, c.x + r, c.y + r); };
  if (!look.marksOnly) for (let i = 0; i < f.gaps.length; i += 2) { const c = fanCell(f, f.gaps[i]!, f.gaps[i + 1]!); if (seen(c)) pen.shape(wedge(f, c, gap(c)), look.faint); }
  // someone in more than one place says which of them this is
  const times = new Map<number, number>(), nth: number[] = [];
  for (let i = 0; i < n; i++) { const k = (times.get(f.cells[i * 4]!) ?? 0) + 1; times.set(f.cells[i * 4]!, k); nth.push(k); }

  for (let i = 0; i < n; i++) {
    const [who, ring, slot, colour] = f.cells.slice(i * 4, i * 4 + 4) as [number, number, number, number], p = g.persons.get(chart.ids[who]!), c = fanCell(f, ring, slot);
    if (!p || (look.marksOnly && !look.marks.some((m) => m.id === p.id)) || !seen(c)) continue;
    const look1 = colour < 0 ? look.people[p.sex] ?? look.people.U : tint(colour, look.dark), mark = look.marks.find((m) => m.id === p.id)?.colour, edge = mark ? 3 : 1, all = times.get(who)!;
    const when = [years(p), all > 1 ? `${nth[i]}/${all}` : ""].filter(Boolean).join(" · "), first = p.given || displayName(p), g0 = gap(c);
    if (!ring) { pen.disc(c.x, c.y, c.r1 - 3, mark ?? look1.edge); pen.disc(c.x, c.y, c.r1 - 3 - edge, look1.card); }
    else { pen.shape(wedge(f, c, g0), mark ?? look1.edge); pen.shape(wedge(f, c, g0 + Math.min(edge, g0 * (mark ? 2.5 : 1))), look1.card); }
    const face = (x: number, y: number, r: number) => {
      if (pen.photo(p, x, y, r)) return;
      pen.disc(x, y, r, look1.tag);
      pen.text(x, y + r * 0.27, 0, [p.given, p.surname].map((s) => s.trim()[0] ?? "").join("").toUpperCase() || "?", r * 0.75, look1.edge, false);
    };
    const lines = ([[first, 12, look.ink, true], [p.surname, 12, look.ink, false], [when, 10.5, look.soft, false]] as const).filter(([t]) => t);
    if (!ring) {
      face(c.x, c.y - 34, 27);
      lines.forEach(([t, size, col, bold], k) => { const y = 13 + k * 15; pen.text(c.x, c.y + y, 0, pen.fit(t, size, 2 * Math.sqrt((c.r1 - 9) ** 2 - y * y), bold), size, col, bold); });
      continue;
    }
    const mid = (c.a0 + c.a1) / 2, arc = c.a1 - c.a0;
    if (c.r1 - c.r0 < 120) {
      // around the ring; in the lower half the other way, so nothing stands on its head
      const over = Math.sin(mid) > 0.01, way = over ? -1 : 1, down = (d: number) => (over ? c.r0 + d : c.r1 - d);
      face(f.cx + down(30) * Math.cos(mid), f.cy + down(30) * Math.sin(mid), 21);
      lines.forEach(([t, size, col, bold], k) => {
        const r = down(65 + k * 14.5), words = pen.fit(t, size, r * arc - 14, bold).split(" "), space = pen.width(" ", size, bold), wide = words.map((w) => pen.width(w, size, bold));
        let u = -(wide.reduce((s, w) => s + w, 0) + space * (words.length - 1)) / 2;
        words.forEach((w, j) => { const a = mid + (way * (u + wide[j]! / 2)) / r; pen.text(f.cx + r * Math.cos(a), f.cy + r * Math.sin(a), a + (way * Math.PI) / 2, w, size, col, bold); u += wide[j]! + space; });
      });
    } else {
      // outwards
      const turn = Math.cos(mid) < -0.001 ? mid + Math.PI : mid, room = c.r1 - c.r0 - 14, high = c.r0 * arc - 2 * g0;
      const put = (t: string, size: number, col: string, bold: boolean, v: number) => pen.text(c.x - Math.sin(turn) * v, c.y + Math.cos(turn) * v, turn, pen.fit(t, size, room, bold), size, col, bold);
      if (high >= 42) lines.forEach(([t, size, col, bold], k) => put(t, size, col, bold, (k - (lines.length - 1) / 2) * 13.5 + size * 0.35));
      else if (high >= 27 && when) { put(displayName(p), 11, look.ink, true, -2.5); put(when, 10, look.soft, false, 9.5); }
      else put([displayName(p), when].filter(Boolean).join("  "), c.size, look.ink, false, c.size * 0.35);
    }
  }

  // what the colours mean, in a row under the fan
  if (!f.legend.length || look.marksOnly) return;
  const room = (chart.w - 2 * EDGE) / f.legend.length - 34, size = 13, text = f.legend.map((l) => pen.fit(l.label, size, Math.max(room, 24), false)), wide = text.map((t) => pen.width(t, size, false));
  let x = (chart.w - wide.reduce((s, w) => s + w + 40, -18)) / 2;
  const y = chart.h - 28;
  f.legend.forEach((l, i) => {
    const t = tint(l.colour, look.dark);
    pen.disc(x + 7, y, 7, t.edge); pen.disc(x + 7, y, 6, t.card);
    pen.text(x + 20 + wide[i]! / 2, y + 4.5, 0, text[i]!, size, look.ink, false);
    x += wide[i]! + 40;
  });
}
/** Half the space between two cells: less where they are narrow. */
const gap = (c: FanCell) => Math.min(2, c.r0 * (c.a1 - c.a0) * 0.06);
