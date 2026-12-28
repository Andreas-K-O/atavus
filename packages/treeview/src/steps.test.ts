import { describe, expect, it } from "vitest";
import type { LayoutEdge } from "@atavus/layout";
import { stepFrom, type Way } from "./steps";

describe("arrow keys between cards", () => {
  const cards = [["gran", -100, -120], ["mum", -100, 0], ["dad", 100, 0], ["uncle", 400, 0], ["a", -150, 120], ["b", 40, 120], ["wife", 240, 120]].map(([key, x, y]) => ({ key, x, y }) as { key: string; x: number; y: number });
  const edges = [{ type: "couple", a: "mum", b: "dad" }, { type: "children", parents: ["mum", "dad"], children: ["a", "b"] }, { type: "children", parents: ["gran"], children: ["mum"] }] as unknown as LayoutEdge[];
  const go = (from: string, way: Way) => stepFrom(cards.find((c) => c.key === from)!, way, cards, edges)?.key;
  it("goes to the nearest parent and child", () => {
    expect([go("a", "up"), go("b", "up"), go("mum", "up"), go("mum", "down"), go("dad", "down")]).toEqual(["mum", "dad", "gran", "a", "b"]);
  });
  it("goes sideways to the card beside it", () => {
    expect([go("mum", "right"), go("dad", "right"), go("dad", "left"), go("b", "left"), go("b", "right")]).toEqual(["dad", "uncle", "mum", "a", "wife"]);
  });
  it("stays where there is nobody", () => {
    expect([go("gran", "up"), go("gran", "left"), go("wife", "up"), go("a", "down")]).toEqual([undefined, undefined, undefined, undefined]);
  });
});
