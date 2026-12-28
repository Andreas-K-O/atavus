import { describe, expect, it } from "vitest";
import { emptyGraph } from "@atavus/model";
import { CHART_CARD, makeChart, type ChartData } from "./chart";
import { made } from "./made";
import { overlaps } from "./overlap";

const cardsOf = (c: ChartData) => c.blocks.flatMap((b, block) => Array.from({ length: b.c.length / 4 }, (_, i) => ({ block, id: c.ids[b.c[i * 4]!]!, x: b.c[i * 4 + 1]!, y: b.c[i * 4 + 2]!, away: b.c[i * 4 + 3] === 1 })));
const behind = (p: number[], k: { x: number; y: number }) => {
  for (let i = 0; i + 3 < p.length; i += 2) {
    const x0 = Math.min(p[i]!, p[i + 2]!), x1 = Math.max(p[i]!, p[i + 2]!), y0 = Math.min(p[i + 1]!, p[i + 3]!), y1 = Math.max(p[i + 1]!, p[i + 3]!);
    if (x1 > k.x + 2 && x0 < k.x + CHART_CARD.w - 2 && y1 > k.y + 2 && y0 < k.y + CHART_CARD.h - 2) return true;
  }
  return false;
};

for (const [name, g] of [["small", made(60, 5)], ["middling", made(400, 2)], ["large", made(2500, 3)]] as const) {
  const c = makeChart(g, "p0"), cards = cardsOf(c), at = new Map(cards.filter((k) => !k.away).map((k) => [k.id, k]));
  describe(`the whole-tree chart, ${name} (${g.persons.size} people)`, () => {
    it("has everyone, each living in one place", () => {
      const live = cards.filter((k) => !k.away).map((k) => k.id);
      expect(live.length).toBe(g.persons.size);
      expect(new Set(live).size).toBe(g.persons.size);
      expect(cards.filter((k) => k.away && !at.has(k.id))).toEqual([]);
    });
    it("lays no card on another, all on the sheet", () => {
      const cell = new Map<string, typeof cards>();
      let hits = 0;
      for (const k of cards) {
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
          for (const o of cell.get(`${Math.floor(k.x / 200) + dx},${Math.floor(k.y / 200) + dy}`) ?? []) if (Math.abs(o.x - k.x) < CHART_CARD.w && Math.abs(o.y - k.y) < CHART_CARD.h) hits++;
        const key = `${Math.floor(k.x / 200)},${Math.floor(k.y / 200)}`;
        cell.set(key, [...(cell.get(key) ?? []), k]);
      }
      expect(hits).toBe(0);
      expect(cards.every((k) => k.x >= 0 && k.y >= 0 && k.x + CHART_CARD.w <= c.w && k.y + CHART_CARD.h <= c.h)).toBe(true);
    });
    it("keeps lines between families clear of every card", () => {
      let hits = 0;
      for (const l of c.links) for (const k of cards) if (behind(l.p, k)) hits++;
      expect(hits).toBe(0);
    });
    it("gives every line its own track: none runs along another", () => expect(overlaps(c)).toEqual([]));
    it("ends each of those lines at the child, coming from above", () => {
      for (const l of c.links) {
        const child = at.get(c.ids[l.c]!)!;
        expect(Math.abs(l.p.at(-1)! - child.y)).toBeLessThan(2);
        expect(l.p.at(-2)!).toBeGreaterThan(child.x); expect(l.p.at(-2)!).toBeLessThan(child.x + CHART_CARD.w);
        expect(l.p[1]!).toBeLessThan(l.p.at(-1)!);
      }
    });
    it("puts parents above their children wherever they are drawn together", () => {
      for (const f of g.families.values()) for (const p of f.partners) for (const id of f.children)
        for (const a of cards) if (a.id === p) for (const b of cards) if (b.id === id && b.block === a.block && !b.away && !a.away && g.persons.get(id)!.childOf[0] === f.id) expect(a.y).toBeLessThan(b.y);
    });
    it("shows every couple side by side somewhere", () => {
      const inBlock = new Map<string, Set<number>>();
      for (const k of cards) (inBlock.get(k.id) ?? inBlock.set(k.id, new Set()).get(k.id)!).add(k.block);
      const apart = [...g.families.values()].filter((f) => f.partners.length === 2 && ![...inBlock.get(f.partners[0]!)!].some((b) => inBlock.get(f.partners[1]!)!.has(b)));
      expect(apart.length).toBe(0);
    });
  });
}

describe("part of the tree on a chart", () => {
  const g = made(400, 2);
  it("takes the closest people only", () => {
    const c = makeChart(g, "p0", 50);
    expect(c.people).toBe(50);
    expect(c.ids).toContain("p0");
    expect(c.loose).toBe(0);
    for (const id of g.families.get(g.persons.get("p0")!.partnerIn[0] ?? "")?.children ?? []) expect(c.ids).toContain(id);
  });
  it("is the same every time", () => expect(JSON.stringify(makeChart(g, "p0"))).toBe(JSON.stringify(makeChart(g, "p0"))));
  it("copes with one person", () => {
    const one = emptyGraph();
    one.persons.set("a", { id: "a", given: "A", surname: "", sex: "U", birth: "", death: "", deceased: false, childOf: [], partnerIn: [] });
    expect(makeChart(one, "a").people).toBe(1);
  });
});

it("keeps lines apart in other trees and around other people too", () => {
  for (const [people, seed] of [[800, 7], [800, 8], [1500, 6], [2500, 4]] as const) {
    const g = made(people, seed);
    for (const around of ["p0", `p${people >> 1}`]) expect([seed, around, overlaps(makeChart(g, around))]).toEqual([seed, around, []]);
  }
});
