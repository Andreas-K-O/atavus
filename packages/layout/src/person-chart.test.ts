import { describe, expect, it } from "vitest";
import { parentsOf } from "@atavus/model";
import { CHART_CARD, type ChartData } from "./chart";
import { CHARTS, chartKind, readValues } from "./charts";
import { made } from "./made";
import { personChart } from "./person-chart";

const { w: W, h: H } = CHART_CARD;
const cardsOf = (c: ChartData) => c.blocks.flatMap((b) => Array.from({ length: b.c.length / 4 }, (_, i) => ({ id: c.ids[b.c[i * 4]!]!, x: b.c[i * 4 + 1]!, y: b.c[i * 4 + 2]!, away: b.c[i * 4 + 3] === 1 })));
const problems = (c: ChartData) => {
  const cards = cardsOf(c), out: string[] = [], live = cards.filter((k) => !k.away).map((k) => k.id);
  if (new Set(live).size !== live.length) out.push("someone lives in two places");
  if (live.length !== c.people || cards.some((k) => !live.includes(k.id))) out.push("someone has no place of their own");
  cards.forEach((a, i) => { for (let j = i + 1; j < cards.length; j++) { const b = cards[j]!; if (Math.abs(a.x - b.x) < W && Math.abs(a.y - b.y) < H) out.push(`${a.id} lies on ${b.id}`); } });
  if (cards.some((k) => k.x < 0 || k.y < 0 || k.x + W > c.w || k.y + H > c.h)) out.push("off the sheet");
  // lines: none along another family's
  const runs = c.blocks.flatMap((b, n) => b.l.flatMap((p) => Array.from({ length: p.length / 2 - 1 }, (_, i) => { const [x0, y0, x1, y1] = p.slice(i * 2, i * 2 + 4) as [number, number, number, number], up = Math.abs(x0 - x1) < 0.5; return { n, up, at: up ? x0 : y0, a: up ? Math.min(y0, y1) : Math.min(x0, x1), b: up ? Math.max(y0, y1) : Math.max(x0, x1) }; })));
  const by = new Map<string, typeof runs>();
  for (const r of runs) { const k = `${r.up}${Math.round(r.at)}`; for (const q of by.get(k) ?? []) if (q.n !== r.n && Math.min(q.b, r.b) - Math.max(q.a, r.a) > 1) out.push("lines on each other"); by.set(k, [...(by.get(k) ?? []), r]); }
  return [...new Set(out)];
};
const g = made(600, 2), pick = (f: (id: string) => boolean) => [...g.persons.keys()].filter(f);
const young = pick((id) => { const { father, mother } = parentsOf(g, id); return !!(father && parentsOf(g, father).father) || !!(mother && parentsOf(g, mother).father); }).slice(-12);

describe("charts about one person", () => {
  for (const sideways of [false, true]) {
    it(`places ancestors, descendants and both without collisions, ${sideways ? "sideways" : "upright"}`, () => {
      for (const id of ["p0", "p1", "p2", ...young]) for (const o of [{ up: Infinity, down: 0 }, { up: 0, down: Infinity }, { up: 0, down: 3, partners: false }, { up: Infinity, down: Infinity }])
        expect([id, o, problems(personChart(g, id, { partners: true, sideways, ...o }))]).toEqual([id, o, []]);
    });
  }
  it("has the right people", () => {
    const id = young.at(-1)!, { father, mother } = parentsOf(g, id);
    const two = personChart(g, id, { up: 1, down: 0, sideways: false, partners: false });
    expect(new Set(two.ids)).toEqual(new Set([id, father, mother].filter(Boolean)));
    const kids = new Set(g.persons.get("p0")!.partnerIn.flatMap((f) => [...g.families.get(f)!.children, ...g.families.get(f)!.partners]));
    expect(new Set(personChart(g, "p0", { up: 0, down: 1, sideways: false, partners: true }).ids).size).toBeGreaterThanOrEqual(kids.size);
    // every descendant, by going down the tree
    const all = new Set(["p0"]), q = ["p0"];
    for (const x of q) for (const f of g.persons.get(x)!.partnerIn) for (const c of g.families.get(f)!.children) if (!all.has(c)) { all.add(c); q.push(c); }
    expect(new Set(personChart(g, "p0", { up: 0, down: Infinity, sideways: true, partners: false }).ids)).toEqual(all);
  });
  it("puts ancestors above and descendants below, or before and after", () => {
    const id = young.find((x) => g.persons.get(x)!.partnerIn.some((f) => g.families.get(f)!.children.length)) ?? young[0]!;
    for (const sideways of [false, true]) {
      const c = cardsOf(personChart(g, id, { up: 2, down: 2, sideways, partners: true })), at = (x: string) => { const k = c.find((q) => q.id === x && !q.away)!; return sideways ? k.x : k.y; };
      expect(at(parentsOf(g, id).father!)).toBeLessThan(at(id));
      for (const f of g.persons.get(id)!.partnerIn) for (const k of g.families.get(f)!.children) expect(at(k)).toBeGreaterThan(at(id));
    }
  });
  it("copes with someone who has no one", () => { for (const k of CHARTS) expect(k.make(g, "p0", readValues(k, {})).people).toBeGreaterThan(0); const alone = pick((id) => !g.persons.get(id)!.childOf.length && !g.persons.get(id)!.partnerIn.length)[0]!; for (const k of CHARTS.filter((x) => x.person)) expect(k.make(g, alone, readValues(k, {})).people).toBe(1); });
  it("does not go round in circles when someone is their own ancestor", () => {
    const bad = made(300, 5), kids = (x: string) => bad.persons.get(x)!.partnerIn.flatMap((f) => bad.families.get(f)!.children);
    // someone with grandchildren, made the child of their own child
    const top = [...bad.persons.keys()].find((x) => !bad.persons.get(x)!.childOf.length && kids(x).some((k) => kids(k).length))!;
    const own = bad.persons.get(kids(top).find((k) => kids(k).length)!)!.partnerIn[0]!;
    bad.families.get(own)!.children.push(top); bad.persons.get(top)!.childOf.push(own);
    expect(personChart(bad, top, { up: Infinity, down: Infinity, sideways: false, partners: true }).people).toBeGreaterThan(1);
  });
});

describe("the list of charts", () => {
  it("has a name of its own for each, and a usual value that is on offer", () => {
    expect(new Set(CHARTS.map((k) => k.id)).size).toBe(CHARTS.length);
    for (const k of CHARTS) for (const o of k.options) expect(o.choices?.map((c) => c.value) ?? [0, 1]).toContain(o.start);
  });
  it("reads choices, and falls back on the usual ones", () => {
    const k = chartKind("hourglass")!;
    expect(readValues(k, { up: "2", down: "lots", partners: "0", other: "1" })).toEqual({ up: 2, down: 3, sideways: 0, partners: 0 });
  });
});
