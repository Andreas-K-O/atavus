import { describe, expect, it } from "vitest";
import { parseGedcom, syntheticGedcom } from "@atavus/gedcom";
import { DEFAULT_LAYOUT, layoutFamily, type Layout } from "./index";

const { graph } = parseGedcom(syntheticGedcom({ persons: 16000, seed: 7 }));

function overlaps(l: Layout): string[] {
  const rows = new Map<number, { x: number; w: number }[]>();
  for (const n of l.nodes) (rows.get(n.y) ?? rows.set(n.y, []).get(n.y)!).push({ x: n.x, w: n.w });
  const bad: string[] = [];
  for (const [y, cards] of rows) {
    cards.sort((a, b) => a.x - b.x);
    for (let i = 1; i < cards.length; i++) {
      const a = cards[i - 1]!, b = cards[i]!;
      if (b.x - b.w / 2 < a.x + a.w / 2 - 0.01) bad.push(`row ${y}: ${a.x} / ${b.x}`);
    }
  }
  return bad;
}

const STRESS = { ...DEFAULT_LAYOUT, ancestorGens: 8, descendantGens: 6, siblingDescendantGens: 2, autoCollapse: 0 };

// people with both parents and children: the interesting focus persons
const candidates = [...graph.persons.values()].filter((p) => p.childOf.length && p.partnerIn.length).slice(0, 300);

describe("layoutFamily", () => {
  it("puts the focus at the origin", () => {
    const l = layoutFamily(graph, candidates[0]!.id);
    const f = l.nodes.find((n) => n.role === "focus")!;
    expect([f.x, f.y]).toEqual([0, 0]);
  });

  it("gives every card a real position", () => {
    for (const p of candidates) {
      const bad = layoutFamily(graph, p.id).nodes.filter((n) => !Number.isFinite(n.x) || !Number.isFinite(n.y));
      expect(bad, p.id).toEqual([]);
    }
  });

  it("never overlaps cards in a row", () => {
    for (const p of candidates) expect(overlaps(layoutFamily(graph, p.id)), p.id).toEqual([]);
  });

  it("never overlaps cards in stress mode, with compact cards", () => {
    for (const p of candidates.slice(0, 100)) expect(overlaps(layoutFamily(graph, p.id, STRESS)), p.id).toEqual([]);
  });

  it("uses compact cards from the set generation upwards", () => {
    for (const p of candidates.slice(0, 100)) {
      for (const n of layoutFamily(graph, p.id, STRESS).nodes) {
        expect(n.compact, `${p.id} gen ${n.gen}`).toBe(n.gen <= -DEFAULT_LAYOUT.compactFromGen);
        expect(n.w).toBe(n.compact ? DEFAULT_LAYOUT.compactW : DEFAULT_LAYOUT.cardW);
      }
    }
  });

  it("respects the ancestor generation setting", () => {
    for (const gens of [0, 1, 2, 5]) {
      for (const p of candidates.slice(0, 50)) {
        const l = layoutFamily(graph, p.id, { ...DEFAULT_LAYOUT, ancestorGens: gens });
        expect(Math.min(0, ...l.nodes.map((n) => n.gen))).toBeGreaterThanOrEqual(-gens);
      }
    }
  });

  it("collapses an ancestor line upwards", () => {
    for (const p of candidates) {
      const l = layoutFamily(graph, p.id);
      const dad = l.nodes.find((n) => n.gen === -1 && n.parentsShown);
      if (!dad) continue;
      const shut = layoutFamily(graph, p.id, { ...DEFAULT_LAYOUT, collapsedUp: new Set([dad.personId]) });
      expect(shut.nodes.find((n) => n.personId === dad.personId)).toMatchObject({ parentsShown: false, hiddenParents: true });
      expect(shut.nodes.length).toBeLessThan(l.nodes.length);
      return;
    }
    throw new Error("no candidate");
  });

  it("draws a repeated ancestor's tree only once", () => {
    let repeats = 0;
    for (const p of [...graph.persons.values()].filter((q) => q.childOf.length).slice(-2000)) { // the youngest: deepest pedigrees
      const l = layoutFamily(graph, p.id, STRESS);
      const byPerson = new Map<string, typeof l.nodes>();
      for (const n of l.nodes) if (n.role === "ancestor") (byPerson.get(n.personId) ?? byPerson.set(n.personId, []).get(n.personId)!).push(n);
      for (const copies of byPerson.values()) {
        if (copies.length < 2) continue;
        repeats++;
        for (const c of copies) expect(c.copies).toBe(l.nodes.filter((n) => n.personId === c.personId).length);
        expect(copies.filter((c) => c.parentsShown).length).toBeLessThanOrEqual(1);
        const owner = copies.find((c) => c.parentsShown);
        if (owner) for (const c of copies) if (c !== owner) expect(c.treeElsewhere).toBe(true);
      }
    }
    expect(repeats).toBeGreaterThan(0); // the synthetic tree has cousin marriages
  });

  it("every edge refers to drawn cards", () => {
    for (const p of candidates.slice(0, 50)) {
      const l = layoutFamily(graph, p.id);
      const keys = new Set(l.nodes.map((n) => n.key));
      for (const e of l.edges) {
        const ks = e.type === "couple" ? [e.a, e.b] : [...e.parents, ...e.children];
        for (const k of ks) expect(keys.has(k)).toBe(true);
      }
    }
  });

  it("puts children under their parents", () => {
    let total = 0, far = 0;
    for (const p of candidates) {
      const l = layoutFamily(graph, p.id);
      const at = new Map(l.nodes.map((n) => [n.key, n]));
      for (const e of l.edges) {
        if (e.type !== "children") continue;
        const mx = e.parents.reduce((a, k) => a + at.get(k)!.x, 0) / e.parents.length;
        const xs = e.children.map((k) => at.get(k)!.x);
        total++;
        if (mx < Math.min(...xs) - DEFAULT_LAYOUT.cardW || mx > Math.max(...xs) + DEFAULT_LAYOUT.cardW) far++;
      }
    }
    expect(far / total).toBeLessThan(0.02);
  });

  it("collapses a branch and reports what it hides", () => {
    const p = candidates.find((c) => c.partnerIn.some((f) => graph.families.get(f)!.children.length))!;
    const kids = p.partnerIn.reduce((a, f) => a + graph.families.get(f)!.children.length, 0);
    const l = layoutFamily(graph, p.id, { ...DEFAULT_LAYOUT, collapsed: new Set([p.id]) });
    const focus = l.nodes.find((n) => n.role === "focus")!;
    expect(focus).toMatchObject({ hiddenChildren: kids, childrenShown: false });
    expect(l.nodes.some((n) => n.gen > 0)).toBe(false);
  });

  it("expands a branch past the generation limit", () => {
    const p = candidates.find((c) => c.partnerIn.some((f) => graph.families.get(f)!.children.length))!;
    const base = { ...DEFAULT_LAYOUT, descendantGens: 0 };
    const closed = layoutFamily(graph, p.id, base);
    expect(closed.nodes.find((n) => n.role === "focus")!.hiddenChildren).toBeGreaterThan(0);
    const open = layoutFamily(graph, p.id, { ...base, expanded: new Set([p.id]) });
    expect(open.nodes.some((n) => n.gen === 1)).toBe(true);
    expect(open.nodes.some((n) => n.gen === 2)).toBe(false);
  });

  it("shows more ancestors when one is expanded upwards", () => {
    const base = { ...DEFAULT_LAYOUT, ancestorGens: 1 };
    for (const p of candidates) {
      const l = layoutFamily(graph, p.id, base);
      const top = l.nodes.find((n) => n.hiddenParents);
      if (!top) continue;
      const open = layoutFamily(graph, p.id, { ...base, expandedUp: new Set([top.personId]) });
      expect(open.nodes.some((n) => n.gen === -2)).toBe(true);
      return;
    }
    throw new Error("no candidate with hidden parents");
  });

  it("auto-collapse keeps big families narrow", () => {
    let widest = 0, widestOff = 0;
    for (const p of candidates.slice(0, 100)) {
      const on = layoutFamily(graph, p.id);
      const off = layoutFamily(graph, p.id, { ...DEFAULT_LAYOUT, autoCollapse: 0 });
      widest = Math.max(widest, on.bounds.maxX - on.bounds.minX);
      widestOff = Math.max(widestOff, off.bounds.maxX - off.bounds.minX);
    }
    expect(widest).toBeLessThan(widestOff);
  });

  it("is fast: under 5 ms per layout on average", () => {
    const t = performance.now();
    for (const p of candidates) layoutFamily(graph, p.id);
    expect((performance.now() - t) / candidates.length).toBeLessThan(5);
  });
});
