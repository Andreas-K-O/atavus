import { describe, expect, it } from "vitest";
import { buildIndex, emptyTree, kinship, type ChildRef, type Family, type Sex, type Tree } from "./index";

const none = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] as { mediaId: string }[] });
/** "f:a+b>c,d" is a family; people are made as they are named, women in capitals. */
function tree(...families: string[]): Tree {
  const t = emptyTree("Made up");
  const person = (id: string) => {
    if (t.persons.has(id)) return id;
    const sex: Sex = id.startsWith("?") ? "U" : id === id.toUpperCase() ? "F" : "M";
    t.persons.set(id, { id, sex, names: [{ given: id, surnames: [] }], eventRefs: [], ...none() });
    return id;
  };
  families.forEach((s, i) => {
    const [pair, kids = ""] = s.split(">"), [x, y] = pair!.split("+");
    const f: Family = { id: `f${i}`, type: "married", children: [], eventRefs: [], ...none() };
    if (x) f.fatherId = person(x);
    if (y) f.motherId = person(y);
    f.children = kids.split(",").filter(Boolean).map((k): ChildRef => {
      const [id, rel] = k.split(":");
      return { personId: person(id!), ...(rel ? { fatherRel: rel as "step" } : {}), ...(rel === "adopted" ? { motherRel: "adopted" } : {}) };
    });
    t.families.set(f.id, f);
  });
  return t;
}
const ways = (t: Tree, a: string, b: string) => kinship(t, buildIndex(t), a, b).ways;
const words = (t: Tree, a: string, b: string) => ways(t, a, b).map((w) => w.words);

describe("by blood", () => {
  // two lines down from one couple, and a second wife
  const t = tree("g+G>a1,B1,c1", "a1+W1>a2", "a2+W2>a3", "a3+W3>a4", "a4+W4>a5", "a5+W5>a6", "h1+B1>B2,b2", "h2+B2>B3", "g+G2>x1", "x1+X>x2");
  it("names ancestors and descendants", () => {
    expect(["g", "a1", "a2", "a3", "a4", "a5"].map((x) => words(t, "a6", x)[0])).toEqual(["4× great-grandfather", "3× great-grandfather", "great-great-grandfather", "great-grandfather", "grandfather", "father"]);
    expect([words(t, "G", "a2")[0], words(t, "G", "B3")[0], words(t, "a6", "G")[0]]).toEqual(["grandson", "great-granddaughter", "4× great-grandmother"]);
  });
  it("names siblings, uncles, nieces and cousins", () => {
    expect([words(t, "a1", "B1"), words(t, "a1", "x1"), words(t, "a2", "B1"), words(t, "a3", "B1"), words(t, "a1", "B2"), words(t, "a2", "x1")])
      .toEqual([["sister"], ["half-brother"], ["aunt"], ["great-aunt"], ["niece"], ["half-uncle"]]);
    expect([words(t, "a2", "B2"), words(t, "a3", "B3"), words(t, "a3", "B2"), words(t, "a5", "B2"), words(t, "a2", "x2")])
      .toEqual([["first cousin"], ["second cousin"], ["first cousin once removed"], ["first cousin 3 times removed"], ["half first cousin"]]);
  });
  it("gives the steps, with the couple at the top, and both ways round", () => {
    const [w] = ways(t, "a3", "B2");
    expect(w!.steps.map((s) => [s.id, s.by, s.with, s.words])).toEqual([
      ["a3", undefined, undefined, undefined], ["a2", "up", undefined, "father"], ["a1", "up", undefined, "grandfather"], ["g", "up", "G", "great-grandfather"],
      ["B1", "down", undefined, "great-aunt"], ["B2", "down", undefined, "first cousin once removed"]]);
    expect([w!.steps[3]!.withWords, w!.up, w!.back, w!.said]).toEqual(["great-grandmother", [3, 2], "first cousin once removed", "a3's first cousin once removed"]);
  });
  it("finds every way when cousins married", () => {
    const c = tree("g+G>a,b", "a+A>c", "b+B>D", "c+D>e,f", "e+E>h");
    expect(words(c, "h", "g")).toEqual(["great-great-grandfather", "great-great-grandfather"]);
    expect(words(c, "c", "D")).toEqual(["wife", "first cousin"]);
    // brothers, and nothing more: that their parents are cousins is between their parents
    expect(words(c, "e", "f")).toEqual(["brother"]);
  });
  it("doesn't call a detour another way", () => {
    // both descend from m only: whoever is above m adds nothing
    const c = tree("p+P>m", "m+M>a,b", "a+A>c", "b+B>d");
    expect(words(c, "c", "d")).toEqual(["first cousin"]);
  });
  it("takes siblings with one known parent as full, and says parent when the sex isn't known", () => {
    const c = tree("+G>a,b", "?q+Q>a2");
    expect([words(c, "a", "b"), words(c, "a2", "?q")]).toEqual([["brother"], ["parent"]]);
  });
  it("survives a loop in the tree", () => {
    const c = tree("a+A>b", "b+B>a", "z+Z>y");
    expect(words(c, "a", "y")).toEqual([]);
    expect(words(c, "a", "b")).toContain("son");
  });
});

describe("by adoption and through marriages", () => {
  it("names adopted and step links", () => {
    const t = tree("a+A>b:adopted,c", "s+M>k:step,n", "o+M>k", "b+B>d");
    expect([words(t, "b", "a"), words(t, "A", "b"), words(t, "c", "b"), words(t, "k", "s"), words(t, "d", "a")])
      .toEqual([["adoptive father"], ["adopted son"], ["brother by adoption"], ["stepfather"], ["grandfather by adoption"]]);
    expect(words(t, "k", "n")[0]).toBe("half-brother");
  });
  it("names in-laws", () => {
    const t = tree("g+G>a,S", "p+P>W,q", "a+W>k", "h+S>N", "q+Q>r", "g+X>");
    expect([words(t, "a", "W"), words(t, "a", "p"), words(t, "P", "a"), words(t, "a", "q"), words(t, "a", "h"), words(t, "N", "W"), words(t, "a", "r"), words(t, "a", "X")])
      .toEqual([["wife"], ["father-in-law"], ["son-in-law"], ["brother-in-law"], ["brother-in-law"], ["aunt by marriage"], ["nephew by marriage"], ["stepmother"]]);
  });
  it("strings longer ways together so that they can be read", () => {
    const t = tree("g+G>a,b", "a+A>c", "b+B>d", "c+C>e", "d+D>f", "f+F>", "z+Z>F,y");
    expect(ways(t, "e", "F")[0]).toMatchObject({ words: "wife of a second cousin", said: "the wife of e's second cousin", back: "husband's second cousin" });
    expect(ways(t, "e", "y")[0]!.said).toBe("the brother of the wife of e's second cousin");
    expect(ways(t, "A", "B")[0]!.words).toBe("husband's brother's wife");
  });
  it("shows a marriage beside a more distant blood tie, and marks one that ended", () => {
    const t = tree("g+G>a,b", "a+A>c", "b+B>d", "c+C>e", "d+D>f", "e+E>H", "f+F>k,J", "k+H>");
    expect(words(t, "J", "H")).toEqual(["sister-in-law", "third cousin"]);
    t.events.set("x", { id: "x", type: "divorce", ...none() });
    t.families.get("f7")!.eventRefs.push({ eventId: "x", role: "family" });
    expect(words(t, "k", "H")).toEqual(["former wife", "third cousin"]);
  });
  it("says nothing when there is no way", () => {
    const t = tree("a+A>b", "c+C>d");
    expect([kinship(t, buildIndex(t), "b", "d"), kinship(t, buildIndex(t), "b", "b")]).toEqual([{ ways: [] }, { ways: [] }]);
  });
});
