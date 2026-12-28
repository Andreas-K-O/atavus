import { describe, expect, it } from "vitest";
import type { LayoutEdge } from "@atavus/layout";
import { CARD_H, V_GAP, edgeLines, linesPath, setsLabel, type Item } from "./render";

const card = (key: string, x: number, y: number, w = 186): Item => ({
  key, x, y, w, alpha: 1, role: "relative" as Item["role"], duplicate: false, copies: 1, hiddenChildren: 0, childrenShown: false,
  hiddenParents: false, parentsShown: false, treeElsewhere: false, compact: false,
  person: { id: key, given: key, surname: "", sex: "U", deceased: false } as unknown as Item["person"],
});

describe("connector lines", () => {
  const pos = new Map<string, Item>([
    ["mum", card("mum", -100, 0)], ["dad", card("dad", 100, 0)],
    ["a", card("a", -200, 120)], ["b", card("b", 0, 120)], ["c", card("c", 200, 120)],
  ]);

  it("joins partners edge to edge, and runs trunk, bus and drop to each child", () => {
    const edges = [
      { type: "couple", a: "mum", b: "dad" },
      { type: "children", parents: ["mum", "dad"], children: ["a", "b", "c"] },
    ] as unknown as LayoutEdge[];
    const lines = edgeLines(edges, pos);
    expect(lines[0]).toEqual([-7, 0, 7, 0]);
    const bus = CARD_H / 2 + V_GAP / 2, top = 120 - CARD_H / 2;
    expect(lines.slice(1)).toEqual([
      [0, 0, 0, bus, -200, bus, -200, top],
      [0, 0, 0, top], // straight below the couple: no corners
      [0, 0, 0, bus, 200, bus, 200, top],
    ]);
  });

  it("starts below a single parent's card", () => {
    const edges = [{ type: "children", parents: ["mum"], children: ["a"] }] as unknown as LayoutEdge[];
    expect(edgeLines(edges, pos)[0]!.slice(0, 2)).toEqual([-100, CARD_H / 2]);
  });

  it("skips edges whose cards are not shown", () => {
    const edges = [{ type: "couple", a: "mum", b: "nobody" }] as unknown as LayoutEdge[];
    expect(edgeLines(edges, pos)).toEqual([]);
  });

  it("rounds corners, never more than half a segment, and draws square ones at radius 0", () => {
    const l = [[0, 0, 0, 60, 100, 60, 100, 80]];
    expect(linesPath(l, 0)).toBe("M0 0L0 60L100 60L100 80");
    // first corner: radius 12; second: the last segment is 20 long, so radius 10
    expect(linesPath(l, 12)).toBe("M0 0L0 48Q0 60 12 60L90 60Q100 60 100 70L100 80");
    expect(linesPath([[0, 0, 0, 40]], 12)).toBe("M0 0L0 40");
  });
});

describe("the switch between sets of parents", () => {
  it("says the kind when it tells them apart, and which one when it doesn't", () => {
    expect(setsLabel(["birth", "adopted"], 0)).toBe("⇄ 2");
    expect(setsLabel(["birth", "adopted"], 1)).toBe("⇄ adopted");
    expect(setsLabel(["birth", "birth"], 1)).toBe("⇄ parents 2 of 2");
    expect(setsLabel(["birth", "foster", "birth"], 1)).toBe("⇄ foster");
    expect(setsLabel(["birth", "foster", "birth"], 2)).toBe("⇄ parents 3 of 3");
  });
});
