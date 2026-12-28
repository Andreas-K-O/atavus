import { describe, expect, it } from "vitest";
import { alikeIndex, alikePeople, exampleTree, graphFromTree, type NewPerson } from "./index";

const g = graphFromTree(exampleTree()), ix = alikeIndex(g);
const ask = (n: Partial<NewPerson>) => alikePeople(g, ix, { given: "", surname: "", sex: "U", ...n });
const ids = (n: Partial<NewPerson>) => ask(n).likely.map((a) => a.id);

describe("someone who may be in the tree already", () => {
  it("is found by name and year, however it is spelled", () => {
    expect(ids({ given: "Rose", surname: "Hartwell", born: 1926 })).toEqual(["p11"]);
    expect(ids({ given: "Emile", surname: "Laurier", born: 1871 })).toEqual(["p3"]);
    expect(ids({ given: "Clara", surname: "Penrose", born: 1874 })).toEqual(["p2"]); // recorded as about 1871
    expect(ask({ given: "Rose", surname: "Hartwell", born: 1926 }).likely[0]!.reasons).toEqual(["same name", "born the same year"]);
  });
  it("is only told of as a name when nothing else is known", () => {
    const r = ask({ given: "Rose", surname: "Hartwell" });
    expect([r.likely, r.named.map((a) => a.id)]).toEqual([[], ["p11"]]);
  });
  it("is not someone who can't be", () => {
    expect(ids({ given: "Rose", surname: "Hartwell", born: 1935 })).toEqual([]);
    expect(ids({ given: "Rose", surname: "Hartwell", born: 1926, sex: "M" })).toEqual([]);
    expect(ask({ given: "Rose", surname: "Laurier", born: 1926 })).toEqual({ likely: [], named: [] });
    // a child of someone born in 1929 was not born in 1868
    expect(ask({ given: "Edmund", surname: "Hartwell", anchorId: "p13", as: "child" })).toEqual({ likely: [], named: [] });
    expect(ask({ given: "", surname: "Hartwell" })).toEqual({ likely: [], named: [] });
  });
  it("is told when they are that relative already", () => {
    expect(ask({ given: "Arthur", surname: "Hartwell", anchorId: "p1", as: "child" }).likely).toMatchObject([{ id: "p5", already: true }]);
  });
  it("is not the person they are added to, nor a son named after his father", () => {
    expect(ask({ given: "Edmund", surname: "Hartwell", anchorId: "p1", as: "child" })).toEqual({ likely: [], named: [] });
    expect(ask({ given: "Edmund", surname: "Hartwell", anchorId: "p5", as: "child" })).toEqual({ likely: [], named: [] });
  });
  it("may have another surname, when year and family fit", () => {
    // Rose, recorded as Hartwell, added as Averill, the name she married into
    expect(ids({ given: "Rose", surname: "Averill", born: 1926, anchorId: "p15", as: "partner" })).toEqual(["p11"]);
    expect(ids({ given: "Rose", surname: "Averill", born: 1926 })).toEqual([]);
  });
});
