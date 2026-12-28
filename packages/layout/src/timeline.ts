// The timeline: a bar for every life, on one line of years, with what happened
// in the world above them. Like the fan, this file both places and draws it,
// with a pen from the app or the PDF.
//
// A bar ends straight where a date is certain and in a point where it is not:
// the point reaches as far as the date may be off.

import { t as t_, tn, displayName, generationName, parentsOf, years, type FamilyGraph, type Life } from "@atavus/model";
import type { ChartData } from "./chart";
import type { FanLook, FanPen } from "./fan";

/** Whom the timeline is about. */
export const TIME_WHO = { family: 0, up: 1, down: 2, picked: 3 } as const;

export interface HistoryEvent { from: number; to?: number; text: string }
export interface HistorySet { /** A country's two letters, or a name of its own. */ id: string; label: string; events: HistoryEvent[] }

export interface TimeRow {
  /** Position in ids. */
  i: number;
  /** Which group of rows. */
  g: number;
  /** The bar: where its left point starts, the straight part, where the right point ends. Without: no dates known. */
  bar?: [number, number, number, number];
  marks: { y: number; kind: "marriage" | "child"; of?: string[] }[];
  /** Dates not shown, by choice. */
  closed?: true;
}
export interface TimeSet extends HistorySet {
  /** Shown because of these people, by row, and the years they were in the country. Without: always shown. */
  by?: { i: number; from: number; to: number }[];
}
interface Placed { set: number; text: string; x0: number; x1: number; tx: number; y: number }
/** What the timeline is made of, and where it all goes. */
export interface TimeInput { rows: TimeRow[]; groups: string[]; sets: TimeSet[]; now: number; /** People left out because there are too many. */ more: number }
export interface TimeData extends TimeInput {
  /** The years at both ends, and the width of one. */
  from: number; to: number; unit: number;
  /** The top of each row, and of the name of each group that has one. */
  tops: number[]; heads: { text: string; y: number }[];
  history: Placed[]; names: { text: string; y: number }[];
  /** Where the lives begin and end. */
  top: number; bottom: number;
}

export const TIME_ROW = 28, TIME_BAR = 22;
const EDGE = 26, AXIS = 30, HEAD = 26, LANE = 18, LEGEND = 40;
/** Too many rows to follow; whoever is nearest is kept. */
const MOST = 600;
const FADE = 12;
/** A country is shown when at least this part of the people were there, and three at most. */
const SHARE = 0.1, COUNTRIES = 3;

export interface TimeOptions {
  who: number; generations: number; partners: boolean; picked?: readonly string[];
  life?: (id: string) => Life;
  /** What there is to show, already without what was switched off. always: also when nobody was there. */
  history?: { sets: HistorySet[]; always: ReadonlySet<string> };
  now?: number;
}

function whom(g: FamilyGraph, id: string, o: TimeOptions): { groups: string[]; people: { id: string; g: number }[] } {
  const groups: string[] = [], people: { id: string; g: number }[] = [], had = new Set<string>();
  const group = (label: string, ids: readonly (string | undefined)[]) => {
    const now = ids.filter((x): x is string => !!x && g.persons.has(x) && !had.has(x) && !!had.add(x));
    if (now.length) { groups.push(label); for (const x of now) people.push({ id: x, g: groups.length - 1 }); }
    return now;
  };
  const partners = (x: string) => (g.persons.get(x)?.partnerIn ?? []).flatMap((f) => g.families.get(f)?.partners.filter((p) => p !== x) ?? []);
  const children = (x: string) => (g.persons.get(x)?.partnerIn ?? []).flatMap((f) => g.families.get(f)?.children ?? []);
  if (o.who === TIME_WHO.picked) group("", o.picked ?? []);
  else if (o.who === TIME_WHO.family) {
    const { family } = parentsOf(g, id);
    group(t_("Parents"), family?.partners ?? []);
    group("", [id, ...partners(id)]);
    group(t_("Brothers and sisters"), family?.children ?? []);
    group(t_("Children"), children(id));
  } else if (o.who === TIME_WHO.up) {
    let now = group("", [id]);
    for (let n = 1; n <= o.generations && now.length; n++) now = group(generationName(n, "parents"), now.flatMap((x) => { const { father, mother } = parentsOf(g, x); return [father, mother]; }));
  } else {
    let now = group("", [id, ...(o.partners ? partners(id) : [])]).slice(0, 1);
    for (let n = 1; n <= o.generations && now.length; n++) {
      const kids = [...new Set(now.flatMap(children))].filter((x) => !had.has(x));
      group(generationName(n, "children"), kids.flatMap((x) => (o.partners ? [x, ...partners(x)] : [x])));
      now = kids;
    }
  }
  return { groups, people };
}

/** The bar of a life. */
function barOf(l: Life, now: number): TimeRow["bar"] {
  const { birth, death, seen } = l;
  if (!birth && !death && !seen) return undefined;
  let a = birth?.[1] ?? Math.min(seen?.[0] ?? Infinity, death?.[0] ?? Infinity), b = l.living ? now : death?.[0] ?? Math.max(seen?.[1] ?? -Infinity, a);
  // an exact year is a year wide: straight at both ends all the same
  const sharp = (s: [number, number]) => s[1] - s[0] <= 1.01;
  let left = birth ? (sharp(birth) ? (a = birth[0]) : birth[0]) : a - FADE, right = l.living ? now : death ? (sharp(death) ? (b = death[1]) : death[1]) : b + FADE;
  if (b < a) b = a = (a + b) / 2; // the dates contradict each other, or both are wide
  left = Math.min(left, a); right = Math.max(right, b);
  return [left, a, b, right];
}

export function timelineChart(g: FamilyGraph, id: string, o: TimeOptions): ChartData {
  const now = o.now ?? new Date().getFullYear() + new Date().getMonth() / 12, { groups, people: all } = whom(g, id, o);
  const people = all.length ? all.slice(0, MOST) : [{ id, g: 0 }], ids = people.map((p) => p.id);
  const lives = people.map((p) => o.life?.(p.id)), rows = people.map((p, i): TimeRow => {
    const l = lives[i], bar = l && barOf(l, now);
    return { i, g: p.g, ...(bar && { bar }), marks: (l?.marks ?? []).map(({ y, kind, of }) => ({ y, kind, of })) };
  });
  if (o.who === TIME_WHO.picked) rows.sort((a, b) => (a.bar?.[1] ?? Infinity) - (b.bar?.[1] ?? Infinity) || a.i - b.i);
  const was = new Map<string, { i: number; from: number; to: number }[]>();
  lives.forEach((l, i) => { for (const c of l?.countries ?? []) (was.get(c.code) ?? was.set(c.code, []).get(c.code)!).push({ i, from: c.from, to: c.to }); });
  const placed = new Set([...was.values()].flat().map((x) => x.i)).size;
  const often = new Set([...was].filter(([, by]) => by.length >= placed * SHARE).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).slice(0, COUNTRIES).map(([c]) => c));
  const sets = (o.history?.sets ?? []).flatMap((s): TimeSet[] => (o.history!.always.has(s.id) ? [s] : often.has(s.id) ? [{ ...s, by: was.get(s.id)! }] : []));
  const t = placeTime({ rows, groups: groups.length ? groups : [""], sets, now, more: all.length - people.length });
  return { ...t.size, around: id, people: ids.length, loose: 0, ids, blocks: [], links: [], time: t.time };
}

/** About how wide a text will be, when there is no pen yet. */
const about = (t: string, size: number) => t.length * size * 0.56;
const when = (e: HistoryEvent) => `${year(e.from)}${e.to && e.to !== e.from ? `–${year(e.to)}` : ""}`;
const year = (y: number) => (y < 0 ? t_("{year} BC", { year: String(-y) }) : String(y));

export function placeTime(input: TimeInput): { time: TimeData; size: { w: number; h: number } } {
  const bars = input.rows.flatMap((r) => (r.bar ? [r.bar] : [])), first = bars.length ? Math.min(...bars.map((b) => b[0])) : input.now - 100, last = bars.length ? Math.max(...bars.map((b) => b[3])) : input.now;
  // round years at both ends, and never so short that names have no room
  const from = Math.floor((Math.min(first, last - 60) - 4) / 10) * 10, to = Math.ceil((last + 3) / 10) * 10, unit = 8, x = (y: number) => EDGE + (y - from) * unit, w = Math.ceil(2 * EDGE + (to - from) * unit);
  const history: Placed[] = [], names: TimeData["names"] = [];
  let y = AXIS + 6;
  input.sets.forEach((s, n) => {
    const here = s.by && { from: Math.min(...s.by.map((b) => b.from)) - 5, to: Math.max(...s.by.map((b) => b.to)) + 5 };
    const events = s.events.filter((e) => (e.to ?? e.from) >= Math.max(from, here?.from ?? -Infinity) && e.from <= Math.min(to, here?.to ?? Infinity)).sort((a, b) => a.from - b.from);
    if (!events.length) return;
    names.push({ text: s.label, y });
    y += 17;
    const lanes: number[] = [];
    for (const e of events) {
      const text = `${when(e)}  ${e.text}`, long = about(text, 11) + 14, x0 = Math.max(EDGE, x(e.from)), x1 = Math.min(w - EDGE, Math.max(x0 + 3, x(e.to !== undefined ? e.to + 1 : e.from) + (e.to === undefined ? 3 : 0)));
      // the words stay on the sheet: near the right edge they stand to the left
      const tx = Math.max(EDGE, Math.min(x0 + 7, w - EDGE - long)), start = Math.min(tx, x0), end = Math.max(tx + long, x1);
      let k = lanes.findIndex((free) => free <= start);
      if (k < 0) k = lanes.push(0) - 1;
      lanes[k] = end + 6;
      history.push({ set: n, text, x0, x1, tx, y: y + k * LANE });
    }
    y += lanes.length * LANE + 6;
  });
  const top = y, tops: number[] = [], heads: TimeData["heads"] = [];
  let g = -1;
  y += 6;
  for (const r of input.rows) {
    if (r.g !== g) { if (g >= 0) y += 8; g = r.g; const text = input.groups[g]; if (text) { heads.push({ text, y }); y += HEAD; } }
    tops.push(y);
    y += TIME_ROW;
  }
  const bottom = y + 6;
  return { time: { ...input, from, to, unit, tops, heads, history, names, top, bottom }, size: { w, h: Math.ceil(bottom + AXIS + LEGEND) } };
}

/** The timeline without the dates of some: their bars go, and all that would tell where they were. */
export function closedTime(t: TimeInput, closed: (i: number) => boolean, hide: ReadonlySet<string>): { time: TimeData; size: { w: number; h: number } } {
  const rows = t.rows.map((r): TimeRow => (closed(r.i) ? { i: r.i, g: r.g, marks: [], closed: true } : { ...r, marks: r.marks.filter((m) => !m.of?.some((x) => hide.has(x))).map(({ y, kind }) => ({ y, kind })) }));
  // among those of their group they come last: their place would tell about when
  rows.sort((a, b) => a.g - b.g || Number(!!a.closed) - Number(!!b.closed));
  const sets = t.sets.flatMap((s): TimeSet[] => { if (!s.by) return [s]; const by = s.by.filter((b) => !closed(b.i)); return by.length ? [{ ...s, by }] : []; });
  return placeTime({ rows, groups: t.groups, sets, now: t.now, more: t.more });
}

/** The left and right end of a row's bar, or of its name when it has none. */
export function rowEnds(t: TimeData, n: number): [number, number] {
  const b = t.rows[n]!.bar, x = (y: number) => EDGE + (y - t.from) * t.unit;
  return b ? [x(b[0]), x(b[3])] : [EDGE, EDGE + 200];
}
/** Whose row is at a point: its number, or -1. */
export function timeAt(t: TimeData, px: number, py: number): number {
  const n = t.tops.findIndex((y) => py >= y && py < y + TIME_ROW);
  if (n < 0) return -1;
  if (!t.rows[n]!.bar) return n; // its name comes along when scrolling
  const [a, b] = rowEnds(t, n);
  // a name that does not fit in its bar stands beside it
  return px >= a - 4 && px <= Math.max(b, a + 200) + 4 ? n : -1;
}

// ---------------------------------------------------------------- drawing

export interface TimeLook extends FanLook {
  paper: string; line: string;
  /** On a screen: the corner in sight, where the years and headings stay, and the pixels per unit, for years that can always be read. null: without them. */
  pin?: { x: number; y: number; scale: number } | null;
}
const box = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];
const TINT = ["#8a7a5f", "#4c6a8a", "#a2563f", "#5b7f5a", "#7a5a8a", "#3f7f86", "#96813a"], TINT_DARK = ["#b8a98c", "#8fb0d0", "#d99a84", "#9cc09a", "#bb9dcb", "#86c0c6", "#d0bd78"];

export function drawTime(pen: FanPen, chart: ChartData, g: FamilyGraph, look: TimeLook) {
  const t = chart.time!, x = (y: number) => EDGE + (y - t.from) * t.unit, right = chart.w - EDGE, tint = look.dark ? TINT_DARK : TINT;
  const left = (tx: number, ty: number, s: string, size: number, colour: string, bold: boolean) => pen.text(tx + pen.width(s, size, bold) / 2, ty, 0, s, size, colour, bold);
  const pin = look.pin, side = pin ? Math.max(EDGE, Math.min(pin.x + 10 / pin.scale, chart.w - 200)) : EDGE;
  const span = t.to - t.from, step = span > 1200 ? 50 : span > 400 ? 20 : 10;
  if (!look.marksOnly) {
    for (let y = Math.ceil(t.from / step) * step; y <= t.to; y += step) { const at = x(y), wide = y % (step * 5) === 0 ? 1.4 : 0.7; if (pen.sees(at - 1, t.top, at + 1, t.bottom)) pen.shape(box(at - wide / 2, AXIS, at + wide / 2, t.bottom), look.line); }
    // what happened, and its shade down through the lives
    for (const h of t.history) if (pen.sees(h.x0, t.top, h.x1, t.bottom)) pen.shape(box(h.x0, t.top, h.x1, t.bottom), look.faint);
    for (const h of t.history) {
      if (!pen.sees(Math.min(h.x0, h.tx), h.y, right, h.y + LANE)) continue;
      pen.shape(box(h.x0, h.y + 14, h.x1, h.y + 17), tint[h.set % tint.length]!);
      left(h.tx, h.y + 11, pen.fit(h.text, 11, right - h.tx, false), 11, look.ink, false);
    }
    if (t.now <= t.to && t.now >= t.from) pen.shape(box(x(t.now) - 0.6, t.top, x(t.now) + 0.6, t.bottom), look.soft);
  }

  // what stands at the left comes along sideways
  for (const n of pin === null ? [] : t.names) if (pen.sees(side, n.y, side + 300, n.y + 16)) left(side, n.y + 12, n.text, 11.5, look.soft, true);
  for (const h of pin === null ? [] : t.heads) if (pen.sees(side, h.y, side + 400, h.y + HEAD)) left(side, h.y + 18, h.text, 13, look.soft, true);

  t.rows.forEach((r, n) => {
    const p = g.persons.get(chart.ids[r.i]!), y = t.tops[n]!, mark = look.marks.find((m) => m.id !== undefined && m.id === p?.id)?.colour;
    if (!p || (r.bar ? look.marksOnly && !mark : pin === null) || !pen.sees(0, y, chart.w, y + TIME_ROW)) return;
    const col = look.people[p.sex] ?? look.people.U, y0 = y + (TIME_ROW - TIME_BAR) / 2, y1 = y0 + TIME_BAR, mid = (y0 + y1) / 2;
    const name = displayName(p), dates = r.closed ? "" : r.bar ? years(p) : t_("no dates known");
    const wide = pen.width(name, 12.5, true) + (dates ? 8 + pen.width(dates, 11, false) : 0);
    const say = (tx: number, room: number) => {
      const s = pen.fit(name, 12.5, room, true), used = pen.width(s, 12.5, true);
      left(tx, mid + 4.4, s, 12.5, look.ink, true);
      if (dates && s === name && room - used > 30) left(tx + used + 8, mid + 4.2, pen.fit(dates, 11, room - used - 8, false), 11, look.soft, false);
    };
    if (!r.bar) {
      if (mark) pen.disc(side + 5, mid, 5, mark);
      say(side + (mark ? 16 : 0), right - side - 16);
      return;
    }
    const [a0, a1, b1, b0] = r.bar.map(x) as [number, number, number, number];
    const shape = (o: number) => {
      const s = [a1, y0 - o, b1, y0 - o];
      if (b0 - b1 > 1) s.push(b0 + o * 1.5, mid); else s.push(b1 + o, y0 - o, b1 + o, y1 + o);
      s.push(b1, y1 + o, a1, y1 + o);
      if (a1 - a0 > 1) s.push(a0 - o * 1.5, mid); else s.push(a1 - o, y1 + o, a1 - o, y0 - o);
      return s;
    };
    pen.shape(shape(mark ? 2.5 : 1), mark ?? col.edge);
    pen.shape(shape(0), col.card);
    // inside when it fits; else on the side that has room
    const inside = b1 - a1 >= wide + 12, room = right - b0 - 8;
    if (inside) say(a1 + 6, b1 - a1 - 10);
    else if (room >= wide || room >= a0 - EDGE) say(b0 + 7, room);
    else { const w = Math.min(wide + 1, a0 - EDGE - 8); say(a0 - 8 - w, w); }
    for (const m of r.marks) {
      const at = x(m.y);
      if (m.kind === "marriage") pen.shape([at, y1 - 5, at + 5, y1, at, y1 + 5, at - 5, y1], look.dark ? "#e8c56a" : "#a8761a"); else pen.disc(at, y1, 2.6, col.edge);
    }
  });

  // the years, at the top and at the bottom; on a screen the top ones stay in sight, large enough to read
  const axis = (y: number, k: number) => {
    if (!pen.sees(0, y, chart.w, y + AXIS * k)) return;
    pen.shape(box(0, y, chart.w, y + AXIS * k), look.paper);
    const every = [step, 20, 50, 100, 200, 500].find((n) => n >= step && n * t.unit >= 44 * k) ?? 1000, round = every < 50 ? every * 5 : every * 2;
    for (let n = Math.ceil(t.from / every) * every; n <= t.to; n += every) { const at = x(n), big = n % round === 0, r = 20 * k; if ((pin || (at >= r && at <= chart.w - r)) && pen.sees(at - r, y, at + r, y + AXIS * k)) pen.text(at, y + 19 * k, 0, year(n), (big ? 13 : 11) * k, big ? look.ink : look.soft, big); }
  };
  // standing still they are above the history, however large
  if (pin) { const k = Math.max(1, 0.95 / pin.scale); axis(Math.min(Math.max(AXIS * (1 - k), pin.y), t.bottom - AXIS * k), k); } else if (pin === undefined) axis(0, 1);
  if (look.marksOnly) return;
  axis(t.bottom, 1);

  // what the signs mean
  const y = t.bottom + AXIS + 12, items: [number, (at: number) => void, string][] = [
    [12, (at) => pen.shape([at + 5, y - 5, at + 10, y, at + 5, y + 5, at, y], look.dark ? "#e8c56a" : "#a8761a"), t_("Marriage")],
    [10, (at) => pen.disc(at + 4, y, 2.8, look.people.U.edge), t_("Child born")],
    [30, (at) => { pen.shape([at, y, at + 12, y - 6, at + 26, y - 6, at + 26, y + 6, at + 12, y + 6], look.people.U.edge); pen.shape([at + 2, y, at + 12.4, y - 5, at + 25, y - 5, at + 25, y + 5, at + 12.4, y + 5], look.people.U.card); }, t_("Ends in a point: the date is not certain")],
  ];
  let at = EDGE;
  for (const [w, sign, text] of items) { sign(at); left(at + w + 4, y + 4, text, 11, look.soft, false); at += w + 24 + pen.width(text, 11, false); }
  if (t.more) left(at, y + 4, tn(t.more, "{n} more person is not shown", "{n} more people are not shown"), 11, look.ink, true);
}
