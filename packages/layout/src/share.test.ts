import { describe, expect, it } from "vitest";
import { parentsOf } from "@atavus/model";
import { CHARTS, readValues } from "./charts";
import { FAN_COLOURS, fanChart } from "./fan";
import { made } from "./made";
import { shared } from "./share";

const g = made(300, 2);
for (const p of g.persons.values()) { p.id = `secret-${p.id}`; p.given = `Name${p.id}`; p.birth = "1950"; p.death = "2001"; p.photo = "pic"; }
// the same tree with ids that would be recognised if they got out
const S = (x: string) => `secret-${x}`;
g.persons = new Map([...g.persons].map(([id, p]) => [S(id), { ...p, childOf: p.childOf.map(S), partnerIn: p.partnerIn.map(S) }]));
g.families = new Map([...g.families].map(([id, f]) => [S(id), { ...f, id: S(id), partners: f.partners.map(S), children: f.children.map(S) }]));
const grand = (x: string) => { const { father, mother } = parentsOf(g, x); return father && mother ? parentsOf(g, father).father : undefined; };
const id = [...g.persons.keys()].find(grand)!, out = (x: ReturnType<typeof shared>) => JSON.stringify([x.chart, [...x.graph.persons.values()], [...x.graph.families.values()]]);

describe("a chart to give away", () => {
  it("has the people on the chart and no one else, and none of the tree's ids", () => {
    for (const k of CHARTS) {
      const chart = k.make(g, id, readValues(k, {})), s = shared(chart, g, { hide: new Set(), names: true });
      expect([k.id, s.graph.persons.size, s.chart.people]).toEqual([k.id, chart.people, chart.people]);
      expect(out(s).replaceAll(/Namesecret-/g, "")).not.toContain("secret-");
      expect(s.was.get(s.chart.around)).toBe(chart.around);
      for (const f of s.graph.families.values()) for (const p of [...f.partners, ...f.children]) expect(s.graph.persons.has(p)).toBe(true);
      chart.ids.forEach((old, i) => expect(s.graph.persons.get(s.chart.ids[i]!)!.given).toBe(g.persons.get(old)!.given));
    }
    expect(g.persons.get(id)!.birth).toBe("1950"); // the tree itself is left alone
  });
  it("leaves out dates and photos, or names too, of those withheld", () => {
    const chart = fanChart(g, id, { up: 3, span: 180, by: 0 }), hide = new Set([id]);
    const some = shared(chart, g, { hide, names: true }), none = shared(chart, g, { hide, names: false }), me = some.chart.around;
    expect(some.graph.persons.get(me)).toMatchObject({ given: g.persons.get(id)!.given, birth: "", death: "" });
    expect(some.graph.persons.get(me)!.photo).toBeUndefined();
    expect(none.graph.persons.get(me)).toMatchObject({ given: "Living", surname: "" });
    expect(some.graph.persons.get(some.chart.ids[1]!)).toMatchObject({ birth: "1950", death: "2001" });
  });
  it("does not give them away by the colours of a fan or their key", () => {
    const gf = grand(id)!, hide = new Set([id, gf]);
    const born = shared(fanChart(g, id, { up: 3, span: 180, by: FAN_COLOURS.born, born: (x) => [x === id ? "Hidden Town" : "Open Town"] }), g, { hide, names: true });
    expect(born.chart.fan!.legend.map((l) => l.label)).toEqual(["Open Town", "Not known"]);
    expect(born.chart.fan!.cells[3]).toBe(0);
    const lines = shared(fanChart(g, id, { up: 3, span: 180, by: FAN_COLOURS.lines }), g, { hide, names: false });
    expect(lines.chart.fan!.legend[0]!.label).toBe("Living");
    expect(out(lines)).not.toContain(g.persons.get(gf)!.given);
  });
});
