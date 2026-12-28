// Half-siblings on a small made-up family.
import { describe, expect, it } from "vitest";
import { emptyGraph, type FamilyGraph, type GraphSex } from "@atavus/model";
import { parseGedcom, syntheticGedcom } from "@atavus/gedcom";
import { DEFAULT_LAYOUT, layoutFamily, type Layout } from "./index";

/** Lines of one person's families that cross: a line coming down through another's bus. */
function crossings(l: Layout): number {
  const at = new Map(l.nodes.map((n) => [n.key, n]));
  const fams = l.edges.flatMap((e) => {
    if (e.type !== "children") return [];
    const ps = e.parents.map((k) => at.get(k)!);
    const drop = ps.reduce((a, p) => a + p.x, 0) / ps.length;
    const xs = e.children.map((k) => at.get(k)!.x);
    return [{ y: ps[0]!.y, drop, bus: e.bus ?? 0.5, lo: Math.min(drop, ...xs), hi: Math.max(drop, ...xs), xs }];
  });
  let n = 0;
  for (const a of fams) for (const b of fams) {
    if (a === b || a.y !== b.y) continue;
    const inside = (x: number) => x > b.lo + 1 && x < b.hi - 1;
    if (b.bus < a.bus && inside(a.drop)) n++; // a comes down through b's line
    if (b.bus > a.bus && a.xs.some(inside)) n++; // a's children's lines go through b's line
    if (b.bus === a.bus && a.lo < b.hi - 1 && b.lo < a.hi - 1) n++; // both lines on top of each other
  }
  return n;
}

function family(spec: { people: Record<string, GraphSex>; fams: Record<string, [string[], string[]]> }): FamilyGraph {
  const g = emptyGraph();
  for (const [id, sex] of Object.entries(spec.people)) g.persons.set(id, { id, given: id, surname: "", sex, birth: "", death: "", deceased: false, childOf: [], partnerIn: [] });
  for (const [id, [partners, children]] of Object.entries(spec.fams)) {
    g.families.set(id, { id, partners, children });
    for (const p of partners) g.persons.get(p)!.partnerIn.push(id);
    for (const c of children) g.persons.get(c)!.childOf.push(id);
  }
  return g;
}

// dad has two other families (with ex1, ex2), mum one earlier (with ex3) and one with nobody known
const g = family({
  people: { dad: "M", mum: "F", me: "F", sis: "F", ex1: "F", ex2: "F", ex3: "M", h1: "M", h2: "F", h3: "M", h4: "F", h5: "M", h1kid: "F", h1wife: "F", h1grand: "M", ex4: "F" },
  fams: {
    home: [["dad", "mum"], ["sis", "me"]],
    d1: [["dad", "ex1"], ["h1", "h2"]],
    d2: [["dad", "ex2"], ["h3"]],
    m1: [["ex3", "mum"], ["h4"]],
    m2: [["mum"], ["h5"]],
    h1f: [["h1", "h1wife"], ["h1kid"]],
    h1k: [["h1kid"], ["h1grand"]],
    d3: [["dad", "ex4"], []], // a partner without children together
  },
});

const at = (l: Layout, id: string) => l.nodes.filter((n) => n.personId === id);
const one = (l: Layout, id: string) => { const n = at(l, id); expect(n, id).toHaveLength(1); return n[0]!; };

function overlaps(l: Layout): string[] {
  const rows = new Map<number, { x: number; w: number; id: string }[]>();
  for (const n of l.nodes) (rows.get(n.y) ?? rows.set(n.y, []).get(n.y)!).push({ x: n.x, w: n.w, id: n.personId });
  const bad: string[] = [];
  for (const cards of rows.values()) {
    cards.sort((a, b) => a.x - b.x);
    for (let i = 1; i < cards.length; i++) if (cards[i]!.x - cards[i]!.w / 2 < cards[i - 1]!.x + cards[i - 1]!.w / 2 - 0.01) bad.push(`${cards[i - 1]!.id}/${cards[i]!.id}`);
  }
  return bad;
}

describe("half-siblings", () => {
  const opt = (halfSiblingGens: number) => ({ ...DEFAULT_LAYOUT, halfSiblingGens });

  it("are off at 0: the layout is the same as without them", () => {
    const l = layoutFamily(g, "me", opt(0));
    expect(l.nodes.map((n) => n.personId).sort()).toEqual(["dad", "me", "mum", "sis"]);
  });

  it("sit on each parent's outer side, the other partner next to the parent", () => {
    const l = layoutFamily(g, "me", opt(1));
    expect(overlaps(l)).toEqual([]);
    expect([one(l, "me").x, one(l, "me").y]).toEqual([0, 0]);
    const x = (id: string) => one(l, id).x;
    // father's side to the left, in order outwards; mother's to the right
    expect(x("ex1")).toBeLessThan(x("dad"));
    expect(x("ex2")).toBeLessThan(x("ex1"));
    expect(x("ex3")).toBeGreaterThan(x("mum"));
    for (const h of ["h1", "h2", "h3"]) expect(x(h)).toBeLessThan(Math.min(x("sis"), x("me")));
    for (const h of ["h4", "h5"]) expect(x(h)).toBeGreaterThan(Math.max(x("sis"), x("me")));
    for (const h of ["h1", "h2", "h3", "h4", "h5"]) expect(one(l, h)).toMatchObject({ role: "halfSibling", gen: 0 });
    expect(one(l, "ex1")).toMatchObject({ role: "partner", gen: -1 });
    // the lines: one dashed family per other partnership, the unknown partner without a card
    const half = l.edges.filter((e) => e.type === "children" && e.half);
    expect(half.map((e) => e.type === "children" && e.familyId).sort()).toEqual(["d1", "d2", "m1", "m2"]);
    const m2 = half.find((e) => e.type === "children" && e.familyId === "m2");
    expect(m2?.type === "children" && m2.parents.length).toBe(1);
  });

  it("give a later partner their own line over the row, and hang their children from them", () => {
    const l = layoutFamily(g, "me", opt(1));
    const key = (id: string) => one(l, id).key;
    const couple = (id: string) => l.edges.find((e) => e.type === "couple" && e.b === key(id));
    expect(couple("ex1")).not.toHaveProperty("lane"); // next to dad: a straight line
    expect(couple("ex2")).toMatchObject({ lane: 1 });
    expect(couple("ex4")).toMatchObject({ lane: 2 });
    const d2 = l.edges.find((e) => e.type === "children" && e.familyId === "d2");
    expect(d2).toMatchObject({ parents: [key("ex2")], lane: 1 });
    const d1 = l.edges.find((e) => e.type === "children" && e.familyId === "d1");
    expect(d1).toMatchObject({ parents: [key("ex1")] }); // from the partner, not from above a full sibling
  });

  it("always show a parent's other partners, even without children", () => {
    const l = layoutFamily(g, "me", opt(1));
    expect(one(l, "ex4")).toMatchObject({ role: "partner", gen: -1 });
    expect(one(l, "ex4").x).toBeLessThan(one(l, "ex2").x);
    expect(l.edges.some((e) => e.type === "couple" && e.half && [e.a, e.b].includes(one(l, "ex4").key))).toBe(true);
    expect(overlaps(l)).toEqual([]);
  });

  it("show only the half-siblings at 1, with a badge for their children", () => {
    const l = layoutFamily(g, "me", opt(1));
    expect(at(l, "h1kid")).toHaveLength(0);
    expect(one(l, "h1")).toMatchObject({ hiddenChildren: 1 });
    expect(one(l, "h1wife").gen).toBe(0); // partners stay beside them
  });

  it("never cross or merge their lines", () => {
    expect(crossings(layoutFamily(g, "me", opt(3)))).toBe(0);
  });

  it("make the gap between two rows taller when many lines run through it", () => {
    // a father with eight other partners, each with three children: wider than the
    // partners' cards, so every family's line overlaps the next one's
    const people: Record<string, GraphSex> = { dad: "M", mum: "F", me: "M" };
    const fams: Record<string, [string[], string[]]> = { home: [["dad", "mum"], ["me"]] };
    for (let i = 0; i < 8; i++) {
      people[`w${i}`] = "F";
      const kids = [0, 1, 2].map((j) => `k${i}${j}`);
      for (const k of kids) people[k] = "M";
      fams[`f${i}`] = [["dad", `w${i}`], kids];
    }
    const l = layoutFamily(family({ people, fams }), "me", opt(1));
    expect(crossings(l)).toBe(0);
    const gap = one(l, "me").y - one(l, "dad").y - DEFAULT_LAYOUT.cardH;
    expect(gap).toBeGreaterThan(DEFAULT_LAYOUT.vGap);
    const buses = l.edges.flatMap((e) => (e.type === "children" && e.bus !== undefined ? [e.bus * gap] : [])).sort((a, b) => a - b);
    for (let i = 1; i < buses.length; i++) expect(buses[i]! - buses[i - 1]!).toBeGreaterThanOrEqual(10.9);
  });

  it("go down one generation per step", () => {
    const l2 = layoutFamily(g, "me", opt(2));
    expect(one(l2, "h1kid").gen).toBe(1);
    expect(at(l2, "h1grand")).toHaveLength(0);
    const l3 = layoutFamily(g, "me", opt(3));
    expect(one(l3, "h1grand").gen).toBe(2);
    expect(overlaps(l3)).toEqual([]);
  });

  it("work with one parent only", () => {
    const solo = family({
      people: { dad: "M", me: "M", ex: "F", h: "F" },
      fams: { home: [["dad"], ["me"]], other: [["dad", "ex"], ["h"]] },
    });
    const l = layoutFamily(solo, "me", opt(1));
    expect(overlaps(l)).toEqual([]);
    expect(one(l, "h").x).toBeLessThan(0);
    expect(one(l, "ex").x).toBeLessThan(one(l, "dad").x);
  });
});

describe("several partners", () => {
  // eva had children with four men: the first sits left of her, the rest to the right
  const g4 = family({
    people: { eva: "F", m1: "M", m2: "M", m3: "M", m4: "M", c1: "F", c2: "M", c3: "F", c4: "M", c5: "F" },
    fams: { f1: [["m1", "eva"], ["c1"]], f2: [["m2", "eva"], ["c2", "c3"]], f3: [["m3", "eva"], ["c4"]], f4: [["m4", "eva"], ["c5"]] },
  });

  it("gives partners further out their own lane, and hangs their children from them", () => {
    const l = layoutFamily(g4, "eva");
    expect(overlaps(l)).toEqual([]);
    const key = (id: string) => one(l, id).key;
    const lane = (id: string) => (l.edges.find((e) => e.type === "couple" && e.b === key(id)) as { lane?: number }).lane ?? 0;
    expect([lane("m1"), lane("m2"), lane("m3"), lane("m4")]).toEqual([0, 0, 1, 2]);
    const fam = (f: string) => l.edges.find((e) => e.type === "children" && e.familyId === f)!;
    expect(fam("f2")).toMatchObject({ parents: [key("eva"), key("m2")] }); // next to her: from the couple
    expect(fam("f3")).toMatchObject({ parents: [key("m3")], lane: 1 });
    expect(fam("f4")).toMatchObject({ parents: [key("m4")], lane: 2 });
    // each family's children no further from their partner than the family next door's
    expect(Math.abs(one(l, "c5").x - one(l, "m4").x)).toBeLessThan(Math.abs(one(l, "c5").x - one(l, "m2").x));
    expect(crossings(l)).toBe(0);
    // the three partners on her right: evenly spaced lines, the nearest lowest
    const dy = (id: string) => (l.edges.find((e) => e.type === "couple" && e.b === key(id)) as { dy?: number }).dy!;
    expect(dy("m2")).toBeGreaterThan(0);
    expect(dy("m2") - dy("m3")).toBeCloseTo(dy("m3") - dy("m4"));
    expect(fam("f2")).toMatchObject({ dy: dy("m2") }); // her children's line starts at that line
  });

  it("keeps the lines of people with several families from crossing, in a big tree", () => {
    const { graph } = parseGedcom(syntheticGedcom({ persons: 16000, seed: 7 }));
    const many = [...graph.persons.values()].filter((p) => p.partnerIn.length > 1).slice(0, 150);
    expect(many.length).toBeGreaterThan(20);
    let total = 0;
    for (const p of many) total += crossings(layoutFamily(graph, p.id));
    expect(total).toBe(0);
  });
});

describe("more than one set of parents", () => {
  // ivo: born to bf and bm, adopted by af and am (who have a child of their own)
  const g2 = family({
    people: { ivo: "M", bf: "M", bm: "F", af: "M", am: "F", sib: "F" },
    fams: { birth: [["bf", "bm"], ["ivo"]], adopt: [["af", "am"], ["sib", "ivo"]] },
  });

  it("shows the main set by default, and another when chosen", () => {
    const main = layoutFamily(g2, "ivo");
    expect(main.nodes.filter((n) => n.gen === -1).map((n) => n.personId).sort()).toEqual(["bf", "bm"]);
    const other = layoutFamily(g2, "ivo", { ...DEFAULT_LAYOUT, parentChoice: new Map([["ivo", "adopt"]]) });
    expect(other.nodes.filter((n) => n.gen === -1).map((n) => n.personId).sort()).toEqual(["af", "am"]);
    expect(other.nodes.find((n) => n.personId === "sib")).toMatchObject({ role: "sibling", gen: 0 });
    // a choice of a family the person isn't a child in is ignored
    const bad = layoutFamily(g2, "ivo", { ...DEFAULT_LAYOUT, parentChoice: new Map([["ivo", "nope"]]) });
    expect(bad.nodes.filter((n) => n.gen === -1).map((n) => n.personId).sort()).toEqual(["bf", "bm"]);
  });
});
