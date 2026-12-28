import { describe, expect, it } from "vitest";
import { parentsOf } from "@atavus/model";
import type { ChartData } from "./chart";
import { drawFan, FAN_COLOURS, fanAt, fanCell, fanChart, type FanPen } from "./fan";
import { made } from "./made";

const g = made(600, 2);
const depth = (id: string, n = 0): number => { const { father, mother } = parentsOf(g, id); return n > 20 ? n : Math.max(n, ...[father, mother].filter((x) => !!x).map((x) => depth(x!, n + 1))); };
const id = [...g.persons.keys()].sort((a, b) => depth(b) - depth(a))[0]!;
const cells = (c: ChartData) => Array.from({ length: c.fan!.cells.length / 4 }, (_, i) => { const [who, ring, n, colour] = c.fan!.cells.slice(i * 4, i * 4 + 4) as [number, number, number, number]; return { id: c.ids[who]!, ring, n, colour }; });
const spans = [180, 270, 360];

describe("the fan chart", () => {
  it("puts every ancestor in the ring and place of their line", () => {
    const c = fanChart(g, id, { up: 10, span: 180, by: 0 }), all = cells(c), at = new Map(all.map((x) => [`${x.ring} ${x.n}`, x.id]));
    expect(all[0]).toMatchObject({ id, ring: 0, n: 0 });
    expect(at.size).toBe(all.length);
    for (const x of all) { const { father, mother } = parentsOf(g, x.id); if (x.ring < 10) expect([at.get(`${x.ring + 1} ${x.n * 2}`), at.get(`${x.ring + 1} ${x.n * 2 + 1}`)]).toEqual([father, mother]); }
    expect(c.people).toBe(new Set(all.map((x) => x.id)).size);
    expect(cells(fanChart(g, id, { up: 2, span: 180, by: 0 })).every((x) => x.ring <= 2)).toBe(true);
  });
  it("keeps on the sheet, and finds each cell where it is drawn", () => {
    for (const span of spans) for (const up of [1, 3, 10]) for (const by of [0, 1]) {
      const c = fanChart(g, id, { up, span, by }), f = c.fan!;
      cells(c).forEach((x, i) => {
        const k = fanCell(f, x.ring, x.n);
        expect(fanAt(f, k.x, k.y)).toBe(i);
        for (const a of [k.a0, k.a1]) { const px = f.cx + k.r1 * Math.cos(a), py = f.cy + k.r1 * Math.sin(a); expect(px >= 0 && px <= c.w && py >= 0 && py <= c.h).toBe(true); }
      });
      expect(fanAt(f, -500, -500)).toBe(-1);
    }
    const half = fanChart(g, id, { up: 3, span: 180, by: 0 }).fan!;
    expect(fanAt(half, half.cx, half.cy + 150)).toBe(-1); // under a half circle there is nobody
  });
  it("writes inside each cell, and never upside down", () => {
    for (const span of spans) for (const by of [0, 1, 3]) {
      const c = fanChart(g, id, { up: 8, span, by }), f = c.fan!, bad: string[] = [];
      let texts = 0;
      const width = (t: string, size: number) => t.length * size * 0.55;
      const pen: FanPen = {
        width, fit: (t, size, room) => (width(t, size) <= room ? t : t.slice(0, Math.max(0, Math.floor(room / (size * 0.55))))), shape: () => {}, disc: () => {}, photo: () => false, sees: () => true,
        text: (x, y, turn, t, size) => {
          texts++;
          if (Math.cos(turn) < -0.03) bad.push(`${t} is upside down`);
          if (y > c.h - 40 && f.legend.length) return; // the row of colours
          const ends = [-1, 1].map((k) => fanAt(f, x + (k * Math.cos(turn) * width(t, size)) / 2 + Math.sin(turn) * size * 0.3, y + (k * Math.sin(turn) * width(t, size)) / 2 - Math.cos(turn) * size * 0.3));
          if (ends[0] !== ends[1] || ends[0] === -1) bad.push(`${t} leaves its cell`);
        },
      };
      drawFan(pen, c, g, { dark: false, ink: "#000000", soft: "#000000", faint: "#000000", people: { M: { card: "", edge: "", tag: "" }, F: { card: "", edge: "", tag: "" }, U: { card: "", edge: "", tag: "" } }, marks: [] });
      expect(texts).toBeGreaterThan(cells(c).length);
      expect([span, by, bad.slice(0, 5)]).toEqual([span, by, []]);
    }
  });
  it("colours by grandparent, by place and by what is dated", () => {
    const lines = cells(fanChart(g, id, { up: 5, span: 180, by: FAN_COLOURS.lines }));
    for (const x of lines) expect(x.colour).toBe(x.ring < 2 ? -1 : Math.floor(x.n / 2 ** (x.ring - 2)) + 1);
    // nearly all from one country: its regions, and the other countries whole
    const { father, mother } = parentsOf(g, id), from: Record<string, string[]> = { [id]: ["Farm", "Here", "Land"], [father!]: ["Town", "There", "Land"], [mother!]: ["City", "Abroad"] };
    const born = fanChart(g, id, { up: 2, span: 180, by: FAN_COLOURS.born, born: (x) => from[x] ?? [] });
    expect(born.fan!.legend.map((l) => l.label).sort()).toEqual(["Abroad", "Here", "Not known", "There"]);
    const many = fanChart(g, id, { up: 10, span: 180, by: FAN_COLOURS.born, born: (x) => [`Place ${x}`] });
    expect(many.fan!.legend.length).toBeLessThanOrEqual(9);
    expect(many.fan!.legend.at(-1)!.label).toBe("Other places");
    expect(cells(fanChart(g, id, { up: 3, span: 180, by: FAN_COLOURS.known })).every((x) => [0, 1, 3].includes(x.colour))).toBe(true);
  });
  it("stops at the generations asked for when someone is their own ancestor, and copes with no parents", () => {
    const bad = made(300, 5), kids = (x: string) => bad.persons.get(x)!.partnerIn.flatMap((f) => bad.families.get(f)!.children);
    const top = [...bad.persons.keys()].find((x) => !bad.persons.get(x)!.childOf.length && kids(x).length)!, own = bad.persons.get(kids(top)[0]!)!;
    const fam = own.partnerIn[0] ?? "loop";
    if (fam === "loop") { bad.families.set(fam, { id: fam, partners: [own.id], children: [] }); own.partnerIn.push(fam); }
    bad.families.get(fam)!.children.push(top); bad.persons.get(top)!.childOf.push(fam);
    expect(fanChart(bad, top, { up: 10, span: 360, by: 0 }).fan!.rings.length).toBe(11);
    const alone = [...g.persons.values()].find((p) => !p.childOf.length)!;
    expect(fanChart(g, alone.id, { up: 5, span: 180, by: 1 })).toMatchObject({ people: 1, fan: { rings: [expect.any(Number)], gaps: [] } });
  });
});
