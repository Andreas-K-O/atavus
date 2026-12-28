import { readFileSync } from "node:fs";
import type { FamilyGraph, MapFact, MapFacts } from "@atavus/model";
import { describe, expect, it } from "vitest";
import { boxOf, dotsOf, movesOf, project, readOutlines, unproject, WORLD, type Line, type Outlines } from "./world";

const file = (n: string) => readOutlines(readFileSync(new URL(`../../../apps/web/src/map/world-${n}.bin`, import.meta.url)));
const inRing = (l: Line, x: number, y: number) => { let c = false; for (let i = 0, j = l.length - 2; i < l.length; j = i, i += 2) if (l[i + 1]! > y !== l[j + 1]! > y && x < ((l[j]! - l[i]!) * (y - l[i + 1]!)) / (l[j + 1]! - l[i + 1]!) + l[i]!) c = !c; return c; };
const onLand = (o: Outlines, lat: number, long: number) => { const [x, y] = project(lat, long); return o.land.some((l) => inRing(l, x, y)); };

describe("the projection", () => {
  it("goes there and back", () => {
    for (const [lat, long] of [[0, 0], [60.39, 5.32], [-33.9, 151.2], [71, -156]] as const) {
      const p = unproject(...project(lat, long));
      expect(p.lat).toBeCloseTo(lat, 6); expect(p.long).toBeCloseTo(long, 6);
    }
    expect(project(0, 0)).toEqual([WORLD / 2, expect.closeTo(WORLD / 2, 3)]);
    expect(project(90, 180)[1]).toBeGreaterThanOrEqual(0); // the poles are cut off, not infinitely far
  });
});

describe("the built-in outlines", () => {
  for (const size of ["far", "mid", "near"]) it(`know land from sea (${size})`, () => {
    const o = file(size);
    expect(o.countries.length).toBeGreaterThan(240);
    expect(o.countries.find((c) => c.code === "NO")!.name).toBe("Norway");
    for (const [lat, long] of [[61, 9], [22, 79], [-25, 134], [40, -100], [51.5, -1], [-29.5, 28.2], [65, 100]] as const) expect([lat, long, onLand(o, lat, long)]).toEqual([lat, long, true]);
    for (const [lat, long] of [[57, 3], [30, -40], [-40, 90], [42, 50.5]] as const) expect([lat, long, onLand(o, lat, long)]).toEqual([lat, long, false]);
  });
  it("have the same borders on both sides, so nothing gapes", () => {
    const o = file("near"); // nothing is left out of this one
    // every point of a border is in the ring of a country on each side
    const count = new Map<string, number>();
    for (const l of o.land) { const own = new Set<string>(); for (let i = 0; i < l.length; i += 2) own.add(`${l[i]},${l[i + 1]}`); for (const k of own) count.set(k, (count.get(k) ?? 0) + 1); }
    for (const b of o.borders) for (let i = 0; i < b.length; i += 2) expect(count.get(`${b[i]},${b[i + 1]}`)).toBeGreaterThanOrEqual(2);
  });
  it("say so when they are damaged", () => { expect(() => readOutlines(new Uint8Array([4, 200]))).toThrow("damaged"); });
});

describe("dots", () => {
  const at = [{ x: 0, y: 0, n: 1 }, { x: 5, y: 0, n: 10 }, { x: 100, y: 0, n: 2 }, { x: 9, y: 0, n: 0 }, { x: -4, y: 3, n: 3 }];
  it("join what is near, where most happened, and lose nothing", () => {
    expect(dotsOf(at, 12)).toEqual([{ x: 5, y: 0, places: [1, 4, 0], n: 14 }, { x: 100, y: 0, places: [2], n: 2 }]);
    expect(dotsOf(at, 1).map((d) => d.n)).toEqual([10, 3, 2, 1]);
  });
  it("frame where nearly everything is", () => {
    const many = [...Array.from({ length: 100 }, (_, i) => ({ x: i, y: i, n: 1 })), { x: 9999, y: 0, n: 1 }];
    expect(boxOf(many)!.x1).toBeLessThan(100);
    expect(boxOf(many, 1)!.x1).toBe(9999);
    expect(boxOf([{ x: 3, y: 4, n: 0 }])).toBeUndefined();
    expect(boxOf([{ x: 3, y: 4, n: 7 }])).toEqual({ x0: 3, x1: 3, y0: 4, y1: 4 });
  });
});

describe("moves", () => {
  const places: MapFacts["places"] = [
    { id: "a", chain: "Hill, Westshire, Northland", lat: 60, long: 5 }, { id: "w", chain: "Westshire, Northland", lat: 60.3, long: 5.5 }, { id: "b", chain: "Port, Farland", lat: 41, long: -74 }, { id: "c", chain: "Hillside, Westshire, Northland", lat: 60.001, long: 5.001 },
  ];
  const f = (p: number, k: MapFact["k"], y: number, who: number[]): MapFact => ({ p, k, l: 0, y: [y, y], s: y * 10000, who });
  const g = { persons: new Map([["mum", { childOf: [], partnerIn: ["f"] }], ["kid", { childOf: ["f"], partnerIn: [] }], ["foster", { childOf: ["f"], partnerIn: [] }]]), families: new Map([["f", { id: "f", partners: ["mum"], children: ["kid", "foster"], relation: { foster: "foster" } }]]) } as unknown as FamilyGraph;
  const facts = (...x: MapFact[]): MapFacts => ({ places, labels: ["x"], people: ["mum", "kid", "foster"], facts: x, missing: 0 });
  const ways = (m: MapFacts, ok: (id: string) => boolean = () => true) => movesOf(m, g, ok).map((x) => [x.who, places[x.from]!.id, places[x.to]!.id, x.y0, x.y1]);
  it("follow the years, whatever order the facts come in", () => {
    expect(ways(facts(f(2, "death", 1950, [0]), f(0, "birth", 1880, [0])))).toEqual([["mum", "a", "b", 1880, 1950]]);
  });
  it("know a mother was where her child was born, but not a foster mother", () => {
    expect(ways(facts(f(0, "birth", 1880, [0]), f(2, "birth", 1905, [1])))).toEqual([["mum", "a", "b", 1880, 1905]]);
    expect(ways(facts(f(0, "birth", 1880, [0]), f(2, "birth", 1905, [2])))).toEqual([]);
  });
  it("leave out the parish around the farm, the farm next door, and what has no year", () => {
    expect(ways(facts(f(0, "birth", 1880, [0]), f(1, "home", 1890, [0]), f(3, "home", 1900, [0]), { p: 2, k: "home", l: 0, who: [0] }))).toEqual([]);
    expect(ways(facts(f(0, "birth", 1880, [0]), f(1, "home", 1890, [0]), f(2, "home", 1900, [0])))).toEqual([["mum", "a", "b", 1880, 1900]]);
  });
  it("are only of the people chosen", () => { expect(ways(facts(f(2, "death", 1950, [0]), f(0, "birth", 1880, [0])), (id) => id === "kid")).toEqual([]); });
});
