import { describe, expect, it } from "vitest";
import { displayName, parentsOf, type Life } from "@atavus/model";
import type { ChartData } from "./chart";
import { chartKind, readValues } from "./charts";
import type { FanPen } from "./fan";
import { HISTORY, historyFor, readHistory } from "./history";
import { made } from "./made";
import { shared } from "./share";
import { drawTime, rowEnds, timeAt, timelineChart, TIME_ROW, TIME_WHO, type TimeLook, type TimeOptions } from "./timeline";

const g = made(600, 2);
const depth = (x: string, n = 0): number => { const { father, mother } = parentsOf(g, x); return n > 20 ? n : Math.max(n, ...[father, mother].filter((p) => !!p).map((p) => depth(p!, n + 1))); };
const id = [...g.persons.keys()].sort((a, b) => depth(b) - depth(a))[0]!, NOW = 2026;
// made-up lives of every kind: whole, open at either end, unknown, contradicting, living
const num = (x: string) => Number(x.slice(1));
const born = (x: string) => 1990 - 30 * (num(x) % 9);
const life = (x: string): Life => {
  const k = num(x) % 7, b = born(x), marks: Life["marks"] = k === 6 ? [] : [{ y: b + 25, kind: "marriage", of: [`w${x}`] }, { y: b + 27, kind: "child", of: [`c${x}`] }];
  return {
    ...(k !== 1 && k !== 6 && { birth: k === 2 ? [b - 2, b + 3] : [b, b + 1] }), ...(k !== 3 && k !== 6 && b < 1930 && { death: k === 4 ? [b - 5, b - 4] : k === 5 ? [b + 50, b + 62] : [b + 70, b + 71] }),
    ...(k !== 6 && { seen: [b + 25, b + 27] }), living: k !== 6 && b >= 1930, marks, countries: k === 6 ? [] : [{ code: num(x) % 2 ? "DE" : "US", from: b, to: b + 40 }],
  };
};
const make = (o: Partial<TimeOptions> = {}) => timelineChart(g, id, { who: TIME_WHO.up, generations: 15, partners: true, life, now: NOW, history: historyFor({ sets: {}, own: [] }), ...o });
const WHO = [TIME_WHO.family, TIME_WHO.up, TIME_WHO.down, TIME_WHO.picked], picked = [...g.persons.keys()].slice(0, 40);

/** Draws it and keeps what was drawn. */
function drawn(c: ChartData, graph = g, pin?: TimeLook["pin"]) {
  const texts: { x0: number; x1: number; y: number; t: string; size: number }[] = [], points: number[] = [];
  const width = (t: string, size: number, bold: boolean) => t.length * size * (bold ? 0.6 : 0.55);
  const pen: FanPen = {
    width, fit: (t, size, room, bold) => { let s = t; while (s && width(s, size, bold) > room) s = s.slice(0, -1); return s; },
    shape: (p) => { for (const v of p) points.push(v); }, disc: (x, y, r) => points.push(x - r, y - r, x + r, y + r), photo: () => false, sees: () => true,
    text: (x, y, _turn, t, size, _c, bold) => texts.push({ x0: x - width(t, size, bold) / 2, x1: x + width(t, size, bold) / 2, y, t, size }),
  };
  const col = { card: "#1", edge: "#2", tag: "#3" };
  drawTime(pen, c, graph, { dark: false, ink: "#0", soft: "#0", faint: "#0", line: "#0", paper: "#f", people: { M: col, F: col, U: col }, marks: [{ id, colour: "#a" }], ...(pin && { pin }) });
  return { texts, points };
}

describe("the timeline", () => {
  it("has everyone it is about, once, by generation", () => {
    const up = make(), ids = new Set(up.ids);
    expect(ids.size).toBe(up.ids.length);
    for (const x of up.ids) { const { father, mother } = parentsOf(g, x); for (const p of [father, mother]) if (p) expect(ids.has(p)).toBe(true); }
    expect(make({ generations: 1 }).time!.groups).toEqual(["", "Parents"]);
    expect(make({ who: TIME_WHO.down, generations: 1 }).ids[0]).toBe(id);
    expect(new Set(make({ who: TIME_WHO.picked, picked }).ids)).toEqual(new Set(picked));
    expect(make({ who: TIME_WHO.family }).ids).toContain(id);
    expect(make({ who: TIME_WHO.picked, picked: [] }).ids).toEqual([id]); // nobody: never an empty sheet
  });

  it("draws bars where the years are, pointed where they are not certain", () => {
    const c = make({ who: TIME_WHO.picked, picked }), t = c.time!;
    let known = 0;
    for (const r of t.rows) {
      const l = life(c.ids[r.i]!), k = num(c.ids[r.i]!) % 7;
      if (k === 6) { expect(r.bar).toBeUndefined(); continue; }
      const [a0, a1, b1, b0] = r.bar!;
      known++;
      expect(a0 <= a1 && a1 <= b1 && b1 <= b0).toBe(true);
      expect(a0 >= t.from && b0 <= t.to).toBe(true);
      if (k === 0) { expect([a0, a1]).toEqual([l.birth![0], l.birth![0]]); if (l.death) expect([b1, b0]).toEqual([l.death[1], l.death[1]]); }
      if (k === 1 && !l.living) expect(a0).toBeLessThan(a1);
      if (l.living) expect([b1, b0]).toEqual([NOW, NOW]);
    }
    expect(known).toBeGreaterThan(20);
    const starts = t.rows.flatMap((r) => (r.bar ? [r.bar[1]] : []));
    expect(starts).toEqual([...starts].sort((a, b) => a - b)); // picked people: by birth
  });

  it("keeps everything on the sheet, and no words over other words", () => {
    for (const who of WHO) for (const generations of [1, 3, 15]) for (const lives of [life, undefined]) {
      const c = make({ who, generations, picked, life: lives }), { texts, points } = drawn(c), bad: string[] = [];
      for (let i = 0; i < points.length; i += 2) if (points[i]! < -0.1 || points[i]! > c.w + 0.1 || points[i + 1]! < -0.1 || points[i + 1]! > c.h + 0.1) bad.push(`shape ${points[i]} ${points[i + 1]}`);
      for (const x of texts) if (x.x0 < 0 || x.x1 > c.w || x.y > c.h || x.y - x.size < 0) bad.push(`off the sheet: ${x.t}`);
      const rows = [...texts].sort((a, b) => a.y - b.y);
      rows.forEach((a, i) => { for (let j = i + 1; j < rows.length && rows[j]!.y - a.y < 9; j++) { const b = rows[j]!; if (a.x0 < b.x1 - 0.5 && a.x1 > b.x0 + 0.5) bad.push(`${a.t} | ${b.t}`); } });
      expect(bad.slice(0, 5)).toEqual([]);
      for (const x of c.ids) expect(texts.some((s) => displayName(g.persons.get(x)!).startsWith(s.t))).toBe(true);
    }
  });

  it("keeps the years readable and in sight on a screen, at any zoom", () => {
    const c = make();
    for (const scale of [0.04, 0.06, 0.1, 0.3, 1, 3]) for (const y of [-500, 0, 700, c.h - 800]) {
      const { texts } = drawn(c, g, { x: 300, y, scale }), top = texts.filter((t) => /^\d{3,4}$/.test(t.t) && t.y < c.time!.bottom).sort((a, b) => a.x0 - b.x0);
      expect(top.length).toBeGreaterThan(0);
      expect(top.every((t) => t.size * scale > 10)).toBe(true);
      expect(top.every((t, i) => !i || t.x0 > top[i - 1]!.x1)).toBe(true);
      expect(top[0]!.y - top[0]!.size).toBeGreaterThanOrEqual(Math.min(y, c.time!.bottom - 40 / scale) - 30 / scale);
    }
  });

  it("finds the row under the mouse", () => {
    const c = make(), t = c.time!;
    t.rows.forEach((_, n) => { const [a, b] = rowEnds(t, n); expect(timeAt(t, (a + b) / 2, t.tops[n]! + TIME_ROW / 2)).toBe(n); });
    expect(timeAt(t, 100, 5)).toBe(-1);
  });

  it("shows a country's history only for the years people were there", () => {
    const of = (code: string, from: number, to: number) => (x: string): Life => ({ ...life(x), birth: [from, from + 1], death: [to, to + 1], living: false, countries: [{ code, from, to }] });
    const texts = (c: ChartData, set: string) => c.time!.history.filter((h) => c.time!.sets[h.set]!.id === set).map((h) => h.text);
    const us = make({ life: of("US", 1850, 1870) });
    expect(us.time!.sets.map((s) => s.id)).toEqual(["world", "US"]);
    expect(texts(us, "US").join()).toMatch(/Civil War/);
    expect(texts(us, "US").join()).not.toMatch(/Mayflower|Dust Bowl/);
    expect(texts(us, "world").join()).not.toMatch(/First World War|Black Death/);
    // from one country to another
    const moved = make({ life: (x) => ({ ...of("DE", 1820, 1900)(x), countries: [{ code: "DE", from: 1820, to: 1850 }, { code: "US", from: 1851, to: 1900 }] }) });
    expect(texts(moved, "DE").join()).not.toMatch(/German Empire founded/);
    expect(texts(moved, "US").join()).toMatch(/Civil War/);
    // no country is special
    for (const s of HISTORY) if (s.id !== "world") expect(make({ life: of(s.id, 1500, 1950) }).time!.sets.map((x) => x.id)).toEqual(["world", s.id]);
    expect(make({ history: undefined }).time!.history).toEqual([]);
  });

  it("follows what the user chose, and cleans what was saved", () => {
    const h = readHistory({ sets: { world: "off", NO: "on", US: "off", XX: "on", DE: "maybe" }, own: [{ from: 1900, text: " The barn burns " }, { from: 1900, to: 1890, text: "x" }, { from: 0, text: "x" }, { from: 1950 }, null, { from: "1", text: "x" }] });
    expect(h).toEqual({ sets: { world: "off", NO: "on", US: "off" }, own: [{ from: 1900, text: "The barn burns" }, { from: 1900, text: "x" }] });
    expect(make({ history: historyFor(h) }).time!.sets.map((s) => s.id)).toEqual(["DE", "NO", "own"]);
    for (const x of [null, 1, "x", [], { own: 3, sets: 4 }]) expect(readHistory(x)).toEqual({ sets: {}, own: [] });
  });

  it("has history sets that make sense", () => {
    for (const s of HISTORY) {
      expect(s.events.length).toBeGreaterThan(9);
      for (const e of s.events) expect([s.id, e.text, e.to === undefined || e.to > e.from, e.from <= NOW, e.text.length < 60]).toEqual([s.id, e.text, true, true, true]);
      expect(s.events.map((e) => e.from)).toEqual(s.events.map((e) => e.from).sort((a, b) => a - b));
    }
    expect(new Set(HISTORY.map((s) => s.id)).size).toBe(HISTORY.length);
  });

  it("gives nothing away about people whose dates are withheld", () => {
    const c = make(), hide = new Set([id, c.ids[3]!, `c${c.ids[4]}`, `w${c.ids[5]}`]), s = shared(c, g, { hide, names: true }), t = s.chart.time!;
    const row = (x: string) => t.rows.find((r) => s.was.get(s.chart.ids[r.i]!) === x)!;
    for (const x of [id, c.ids[3]!]) expect(row(x)).toEqual({ i: c.ids.indexOf(x), g: expect.any(Number), marks: [], closed: true });
    expect(JSON.stringify(s.chart)).not.toMatch(/"of"/);
    expect(row(c.ids[4]!).marks.some((m) => m.kind === "child")).toBe(false);
    expect(row(c.ids[5]!).marks.some((m) => m.kind === "marriage")).toBe(false);
    // all withheld: neither the years on the line nor the countries say anything
    const all = shared(c, g, { hide: new Set(c.ids), names: false }).chart.time!, other = shared(make({ life: (x) => ({ ...life(x), birth: [1700, 1701], seen: [1700, 1701], countries: [{ code: "FR", from: 1700, to: 1750 }] }) }), g, { hide: new Set(c.ids), names: false }).chart.time!;
    expect(JSON.stringify(all)).toBe(JSON.stringify(other));
    expect(all.sets.map((x) => x.id)).toEqual(["world"]);
    // the drawing of it says so too, and stays on the sheet
    expect(drawn(s.chart, s.graph).texts.some((x) => x.t.includes("no dates"))).toBe(t.rows.some((r) => !r.bar && !r.closed));
  });

  it("reads its choices from the list of charts", () => {
    const k = chartKind("timeline")!, v = readValues(k, { who: "3", generations: "99" });
    expect([v.who, v.generations, k.picks!(v)]).toEqual([3, 4, true]);
    expect(k.options.filter((o) => !o.when || o.when(readValues(k, {}))).map((o) => o.id)).toEqual(["who", "history"]);
  });
});
