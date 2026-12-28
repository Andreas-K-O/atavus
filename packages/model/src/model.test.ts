import { describe, expect, it } from "vitest";
import {
  decodeGraph, encodeGraph, graphFromTree,
  buildIndex, checkTree, emptyTree, mapRefs, PlaceBuilder, placeChain, undeclaredLinks, COLLECTIONS,
  type Collection, type Family, type Person, type Tree,
} from "./index";

const person = (t: Tree, id: string, given: string): Person => {
  const p: Person = { id, sex: "U", names: [{ given, surnames: [{ name: "Test" }] }], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] };
  t.persons.set(id, p);
  return p;
};
const family = (t: Tree, id: string, fatherId?: string, motherId?: string, kids: string[] = []): Family => {
  const f: Family = { id, type: "married", children: kids.map((personId) => ({ personId })), eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] };
  if (fatherId) f.fatherId = fatherId;
  if (motherId) f.motherId = motherId;
  t.families.set(id, f);
  return f;
};
const kinds = (t: Tree) => checkTree(t).map((p) => `${p.severity}:${p.kind}`).sort();
const errors = (t: Tree) => kinds(t).filter((k) => k.startsWith("error"));

describe("index", () => {
  it("derives back-links and orders them", () => {
    const t = emptyTree("t");
    person(t, "a", "A"); person(t, "b", "B"); person(t, "c", "C"); person(t, "d", "D");
    family(t, "f1", "a", "b", ["c"]);
    const f2 = family(t, "f2", "d", undefined, ["c"]);
    f2.children[0]!.fatherRel = "adopted";
    family(t, "f3", "a", "d");
    const ix = buildIndex(t);
    expect(ix.parentFamilies.get("c")).toEqual(["f1", "f2"]);
    expect(ix.partnerFamilies.get("a")).toEqual(["f1", "f3"]);
    t.persons.get("c")!.preferredParentFamilyId = "f2";
    t.persons.get("a")!.familyOrder = ["f3", "f1"];
    const ix2 = buildIndex(t);
    expect(ix2.parentFamilies.get("c")).toEqual(["f2", "f1"]);
    expect(ix2.partnerFamilies.get("a")).toEqual(["f3", "f1"]);
    expect(ix2.usedBy.get("c")!.map((u) => u.id).sort()).toEqual(["f1", "f2"]);
    expect(kinds(t)).toEqual([]);
    expect(undeclaredLinks(t)).toEqual([]);
  });
});

describe("places", () => {
  it("shares places between titles, ignoring case and spacing", () => {
    const t = emptyTree("t");
    const pb = new PlaceBuilder(t);
    const a = pb.fromTitle("Haugen, Sunndal, Norge")!;
    const b = pb.fromTitle("Lien ,sunndal,  Norge")!;
    expect(t.places.size).toBe(4); // Norge, Sunndal, Haugen, Lien
    expect(placeChain(t, a)).toEqual(["Haugen", "Sunndal", "Norge"]);
    expect(t.places.get(a)!.enclosedBy).toEqual(t.places.get(b)!.enclosedBy);
    expect(pb.fromTitle("Haugen, Sunndal, Norge")).toBe(a);
    expect(pb.fromTitle("  ")).toBeUndefined();
  });

  it("merges two places by repointing every link", () => {
    const t = emptyTree("t");
    const pb = new PlaceBuilder(t);
    const a = pb.fromTitle("Sunndal, Norge")!;
    const b = pb.fromTitle("Sunndalsøra, Norge")!;
    const farm = pb.fromTitle("Haugen, Sunndalsøra, Norge")!;
    t.events.set("e1", { id: "e1", type: "birth", placeId: b, noteIds: [], citationIds: [], mediaRefs: [] });
    // merge b into a: repoint every link, then delete b
    for (const c of COLLECTIONS) for (const obj of t[c].values()) mapRefs(c as Collection, obj, (target, id) => (target === "places" && id === b ? a : id));
    t.places.delete(b);
    expect(t.events.get("e1")!.placeId).toBe(a);
    expect(placeChain(t, farm)).toEqual(["Haugen", "Sunndal", "Norge"]);
    expect(errors(t)).toEqual([]);
  });
});

describe("checker", () => {
  it("finds broken links, loops and duplicates", () => {
    const t = emptyTree("t");
    person(t, "a", "A"); person(t, "b", "B");
    family(t, "f1", "a", "b", ["b", "x"]); // b is own child; x doesn't exist
    family(t, "f2", "b", undefined, ["a", "a"]); // a twice; a → b → a is a loop
    t.notes.set("n1", { id: "n1", text: "nobody uses me" });
    const pb = new PlaceBuilder(t);
    const p = pb.fromTitle("A, B")!;
    const top = t.places.get(p)!.enclosedBy[0]!.placeId;
    t.places.get(top)!.enclosedBy.push({ placeId: p }); // place loop
    t.persons.get("a")!.preferredParentFamilyId = "f1"; // a isn't a child in f1
    expect(kinds(t)).toEqual([
      "error:bad-preferred-parents",
      "error:dangling-link",
      "error:duplicate-child",
      "error:own-ancestor", // a → b → a
      "error:own-ancestor", // b is a child of their own family
      "error:own-child",
      "error:place-loop",
      "error:place-loop",
      "warning:unused",
    ]);
  });
});

describe("wire format", () => {
  it("round-trips the layout graph", () => {
    const t = emptyTree("t");
    person(t, "a", "A"); person(t, "b", "B"); person(t, "c", "C");
    const f = family(t, "f1", "a", "b", ["c"]);
    f.children[0]!.motherRel = "adopted";
    const g = graphFromTree(t);
    g.persons.get("a")!.photo = "k1";
    const back = decodeGraph(JSON.parse(JSON.stringify(encodeGraph(g))));
    expect(back).toEqual(g);
  });
});
