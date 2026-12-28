// The tree on the screen as a chart, on the made-up example family.
import { describe, expect, it } from "vitest";
import { exampleTree, graphFromTree } from "@atavus/model";
import { cardWidth } from "./chart";
import { DEFAULT_LAYOUT, layoutFamily } from "./index";
import { dashes } from "./lines";
import { openedOf, readOpened, shownChart } from "./shown";

const t = exampleTree(), g = graphFromTree(t), F = "p20";
const cards = (c: ReturnType<typeof shownChart>) => c.blocks.flatMap((b) => Array.from({ length: b.c.length / 4 }, (_, i) => ({ id: c.ids[b.c[i * 4]!]!, x: b.c[i * 4 + 1]!, y: b.c[i * 4 + 2]!, away: b.c[i * 4 + 3] === 1, w: cardWidth(b) })));

describe("the tree as shown, as a chart", () => {
  it("has the same people in the same places as the screen", () => {
    const l = layoutFamily(g, F), c = shownChart(g, F), a = cards(c);
    expect(a.map((x) => x.id).sort()).toEqual(l.nodes.map((n) => n.personId).sort());
    const focus = a.find((x) => x.id === F)!;
    for (const n of l.nodes.filter((x) => x.copies === 1)) { const k = a.find((x) => x.id === n.personId)!; expect([k.x + k.w / 2 - focus.x - focus.w / 2, k.y - focus.y].map(Math.round)).toEqual([n.x, n.y].map(Math.round)); }
    for (const k of a) expect(k.x >= 39 && k.y >= 39 && k.x + k.w <= c.w - 39 && k.y + 64 <= c.h - 39).toBe(true);
    expect(c.ids).toHaveLength(new Set(c.ids).size);
    expect(a.filter((x) => !x.away)).toHaveLength(c.people); // everyone lives in one place
  });
  it("follows what was opened and closed, also after being sent", () => {
    const parents = g.families.get(g.persons.get(F)!.childOf[0]!)!.partners, here = new Set(layoutFamily(g, F).nodes.map((n) => n.personId));
    const o = openedOf({ ...DEFAULT_LAYOUT, ancestorGens: 2, collapsedUp: new Set([parents[1]!, "someone not shown"]) }, here);
    expect(o).toEqual({ s: [2, 3, 1, 1, 40, 5], d: [parents[1]] });
    const sent = readOpened(JSON.stringify(o))!, c = shownChart(g, F, sent);
    expect(cards(c).map((x) => x.id).sort()).toEqual(layoutFamily(g, F, { ...DEFAULT_LAYOUT, ancestorGens: 2, collapsedUp: new Set([parents[1]!]) }).nodes.map((n) => n.personId).sort());
    expect(c.people).toBeLessThan(shownChart(g, F).people);
  });
  it("makes old generations narrow, and leaves out what makes no sense", () => {
    const c = shownChart(g, F, { s: [4, 3, 1, 1, 40, 2] });
    expect(c.blocks.map((b) => !!b.narrow)).toEqual([false, true]);
    expect(readOpened("{")).toBeUndefined();
    expect(readOpened('{"s":[-1,1.5,999,"a"],"e":[1,"p1"],"p":[["a"],["a","b"]]}')).toEqual({ s: [4, 3, 30, 1, 40, 5], e: ["p1"], c: [], u: [], d: [], p: [["a", "b"]] });
  });
  it("cuts a line in dashes, round its corners", () => {
    expect(dashes([0, 0, 10, 0], 4, 2)).toEqual([[0, 0, 4, 0], [6, 0, 10, 0]]);
    expect(dashes([0, 0, 3, 0, 3, 3], 4, 1)).toEqual([[0, 0, 3, 0, 3, 1], [3, 2, 3, 3]]);
  });
});
