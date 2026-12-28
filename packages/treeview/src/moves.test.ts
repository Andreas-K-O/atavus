import { describe, expect, it } from "vitest";
import type { LayoutEdge } from "@atavus/layout";
import { MANY, movesOf } from "./moves";
import type { Item } from "./render";

const card = (key: string, x: number, y: number, person = key) => ({ key, x, y, w: 186, alpha: 1, person: { id: person } }) as unknown as Item;
const kids = (parents: string[], children: string[]) => ({ type: "children", parents, children, familyId: "f" }) as LayoutEdge;
const pair = (a: string, b: string) => ({ type: "couple", a, b }) as LayoutEdge;
const at = (list: Item[], key: string) => { const i = list.find((c) => c.key === key)!; return [i.x, i.y, i.alpha]; };

describe("how cards move", () => {
  const old = [card("mum", -100, 0), card("dad", 100, 0)], couple = pair("mum", "dad");
  it("lets children grow out from between their parents, with their own families", () => {
    const next = [card("mum", -100, 0), card("dad", 100, 0), card("a", 0, 120), card("wife", 200, 120), card("grandchild", 100, 240)];
    const { from, to } = movesOf(old, [couple], next, [kids(["a", "wife"], ["grandchild"]), pair("a", "wife"), couple, kids(["mum", "dad"], ["a"])]);
    for (const k of ["a", "wife", "grandchild"]) expect(at(from, k)).toEqual([0, 0, 0]);
    expect(to).toEqual(next);
  });
  it("lets parents grow out of their child, and a partner out of the other", () => {
    const { from } = movesOf([card("mum", -100, 0)], [], [card("mum", -80, 0), card("dad", 100, 0), card("gran", -80, -120)], [pair("mum", "dad"), kids(["gran"], ["mum"])]);
    expect(at(from, "dad")).toEqual([-100, 0, 0]); expect(at(from, "gran")).toEqual([-100, 0, 0]);
  });
  it("folds a closed branch into where its family ends up", () => {
    const { from, to } = movesOf([...old, card("a", 0, 120), card("b", 0, 240)], [couple, kids(["mum", "dad"], ["a"]), kids(["a"], ["b"])], [card("mum", -50, 0), card("dad", 150, 0)], [couple]);
    expect(at(from, "b")).toEqual([0, 240, 1]);
    expect(at(to, "a")).toEqual([50, 0, 0]); expect(at(to, "b")).toEqual([50, 0, 0]);
  });
  it("starts from where a card is, also in the middle of another movement", () => {
    const half = { ...card("a", 30, 60), alpha: 0.4 };
    expect(at(movesOf([...old, half], [couple], [...old, card("a", 0, 120)], [couple]).from, "a")).toEqual([30, 60, 0.4]);
  });
  it("keeps every card of someone shown more than once", () => {
    const { from, to } = movesOf([card("p", 0, 0, "p"), card("p#2", 500, 0, "p")], [], [card("p#2", 480, 0, "p"), card("p#3", 10, 0, "p")], []);
    expect(at(from, "p#2")).toEqual([500, 0, 1]); expect(at(from, "p#3")).toEqual([0, 0, 1]);
    expect(from.length).toBe(2); expect(new Set(to.map((i) => i.key)).size).toBe(2);
  });
  it("fades where it is when there is no family left", () => {
    expect(at(movesOf([card("x", 7, 8)], [], [card("y", 1, 2)], []).to, "x")).toEqual([7, 8, 0]);
    expect(at(movesOf([card("x", 7, 8)], [], [card("y", 1, 2)], []).from, "y")).toEqual([1, 2, 0]);
  });
  it("only moves what is in sight when very many do", () => {
    const row = (dy: number, n: number) => Array.from({ length: n }, (_, i) => card(`c${i}`, i * 200, dy)), sees = (i: Item) => i.x < 1000;
    const count = (n: number) => { const { from, to } = movesOf(row(0, n), [], row(50, n), [], sees); return from.filter((f, i) => f.y !== to[i]!.y).length; };
    expect(count(MANY)).toBe(MANY); expect(count(MANY + 1)).toBe(5);
  });
});
