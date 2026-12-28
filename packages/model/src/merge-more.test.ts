import { describe, expect, it } from "vitest";
import { applyOps, buildIndex, checkTree, emptyTree, exampleTree, familySide, runCommand, type EditCommand, type Tree } from "./index";

const blank = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] });
const sorted = (t: Tree) => JSON.stringify(Object.entries(t).map(([k, v]) => [k, v instanceof Map ? [...v].sort(([a], [b]) => (a < b ? -1 : 1)) : v]));
function act(t: Tree, cmd: EditCommand) {
  const ch = runCommand(t, buildIndex(t), cmd);
  applyOps(t, ch.ops);
  expect(checkTree(t).filter((p) => p.severity === "error")).toEqual([]);
  return ch;
}
const err = (t: Tree, cmd: EditCommand) => { try { runCommand(t, buildIndex(t), cmd); return ""; } catch (e) { return (e as Error).message; } };
const family = (t: Tree, id: string, fatherId: string | undefined, motherId: string | undefined, children: object[], extra = {}) =>
  t.families.set(id, { id, ...(fatherId && { fatherId }), ...(motherId && { motherId }), type: "unknown", children: children as never, eventRefs: [], ...blank(), ...extra });
const kids = (t: Tree, id: string) => t.families.get(id)!.children.map((c) => c.personId);

// f0: Edmund (p1) and Clara (p2) with p5, p6, p7
describe("merging two families", () => {
  it("makes one of a couple entered twice, also the other way round, and undoes", () => {
    const t = exampleTree();
    t.notes.set("nx", { id: "nx", text: "A note" });
    family(t, "twice", "p2", "p1", [{ personId: "p9", motherRel: "adopted" }, { personId: "p5" }], { noteIds: ["nx"] });
    const before = sorted(t), ch = act(t, { cmd: "family.merge", keepId: "f0", mergeId: "twice" });
    expect(ch.label).toBe("Merged two families of Edmund Hartwell and Clara Penrose");
    expect([t.families.has("twice"), kids(t, "f0"), t.families.get("f0")!.noteIds]).toEqual([false, ["p5", "p6", "p7", "p9"], ["nx"]]);
    // adopted by p1, who was in the mother's place there
    expect(t.families.get("f0")!.children.at(-1)).toEqual({ personId: "p9", fatherRel: "adopted" });
    applyOps(t, ch.ops, "undo");
    expect(sorted(t)).toBe(before);
  });
  it("joins a mother alone and a father alone", () => {
    const t = exampleTree();
    family(t, "m", undefined, "p13", [{ personId: "p18" }]); family(t, "f", "p17", undefined, [{ personId: "p18" }]);
    act(t, { cmd: "family.merge", keepId: "m", mergeId: "f", type: "unmarried" });
    expect(t.families.get("m")).toMatchObject({ fatherId: "p17", motherId: "p13", type: "unmarried", children: [{ personId: "p18" }] });
    // two mothers: the second takes the free place
    family(t, "a", undefined, "p20", []); family(t, "b", undefined, "p4", []);
    act(t, { cmd: "family.merge", keepId: "a", mergeId: "b" });
    expect(t.families.get("a")).toMatchObject({ fatherId: "p4", motherId: "p20" });
  });
  it("keeps a wedding both have once, and leaves out a fact when asked", () => {
    const t = exampleTree(), wedding = t.families.get("f0")!.eventRefs[0]!.eventId, w = t.events.get(wedding)!;
    t.events.set("same", { ...structuredClone(w), id: "same" }); t.events.set("wrong", { ...blank(), id: "wrong", type: "marriage", description: "Wrong" });
    family(t, "twice", "p1", "p2", [], { eventRefs: [{ eventId: "same", role: "family" }, { eventId: "wrong", role: "family" }].map((r) => ({ ...r, role: t.families.get("f0")!.eventRefs[0]!.role })) });
    expect(familySide(t, buildIndex(t), "twice")).toMatchObject({ partners: [{ name: "Edmund Hartwell" }, { name: "Clara Penrose" }], events: [{ label: "Marriage", date: "16 May 1895" }, { description: "Wrong" }] });
    act(t, { cmd: "family.merge", keepId: "f0", mergeId: "twice", dropEventIds: ["wrong"] });
    expect(t.families.get("f0")!.eventRefs.map((r) => r.eventId)).toEqual([wedding]);
    expect([t.events.has("same"), t.events.has("wrong")]).toEqual([false, false]);
  });
  it("refuses what can't be one family", () => {
    const t = exampleTree();
    family(t, "other", "p1", "p4", []); family(t, "son", undefined, "p5", []); family(t, "dad", "p1", undefined, []); family(t, "x", undefined, "p18", []); family(t, "y", "p17", undefined, [{ personId: "p18" }]);
    expect(err(t, { cmd: "family.merge", keepId: "f0", mergeId: "other" })).toBe("Clara Penrose and Odette Marchand are two people, so these are two families. If they are the same person, merge the two people first.");
    expect(err(t, { cmd: "family.merge", keepId: "dad", mergeId: "son" })).toMatch(/parent and child/);
    expect(err(t, { cmd: "family.merge", keepId: "x", mergeId: "y" })).toMatch(/their own parent/);
    expect(err(t, { cmd: "family.merge", keepId: "f0", mergeId: "f0" })).toMatch(/two different/);
  });
});

describe("merging two sources", () => {
  function sample() {
    const t = emptyTree("t");
    t.repositories.set("r", { id: "r", name: "An archive", ...blank() });
    t.sources.set("s1", { id: "s1", title: "Church book", author: "The parish", repositoryRefs: [{ repositoryId: "r" }], ...blank() });
    t.sources.set("s2", { id: "s2", title: "Church book, Hill 1850-60", author: "The parish", pubInfo: "Filmed 1950", repositoryRefs: [{ repositoryId: "r", callNumber: "12" }], ...blank() });
    const cite = (id: string, sourceId: string, page: string) => t.citations.set(id, { id, sourceId, page, ...blank() });
    cite("c1", "s1", "p. 4"); cite("c2", "s2", "p. 4"); cite("c3", "s2", "p. 4"); cite("c4", "s2", "p. 9");
    const person = (id: string, citationIds: string[]) => t.persons.set(id, { id, sex: "U", names: [{ given: id, surnames: [] }], eventRefs: [], ...blank(), citationIds });
    person("one", ["c1", "c2", "c4"]); person("two", ["c3"]);
    return t;
  }
  it("moves the citations, fills in what was missing, and keeps the rest in a note", () => {
    const t = sample(), before = sorted(t), ch = act(t, { cmd: "source.merge", keepId: "s1", mergeId: "s2" });
    expect(ch.label).toBe("Merged the source “Church book, Hill 1850-60” into “Church book”");
    const s = t.sources.get("s1")!;
    expect(s).toMatchObject({ title: "Church book", pubInfo: "Filmed 1950", repositoryRefs: [{ repositoryId: "r", callNumber: "12" }] });
    expect(t.notes.get(s.noteIds[0]!)!.text).toBe("Also recorded as\nTitle: Church book, Hill 1850-60");
    // the same page cited twice by one person is once; another person's own citation stays theirs
    expect([t.persons.get("one")!.citationIds, t.persons.get("two")!.citationIds, [...t.citations.keys()]]).toEqual([["c1", "c4"], ["c3"], ["c1", "c3", "c4"]]);
    expect([...t.citations.values()].every((c) => c.sourceId === "s1")).toBe(true);
    applyOps(t, ch.ops, "undo");
    expect(sorted(t)).toBe(before);
  });
  it("takes a field from the other when asked", () => {
    const t = sample();
    act(t, { cmd: "source.merge", keepId: "s1", mergeId: "s2", take: ["title"] });
    const s = t.sources.get("s1")!;
    expect([s.title, t.notes.get(s.noteIds[0]!)!.text]).toEqual(["Church book, Hill 1850-60", "Also recorded as\nTitle: Church book"]);
    expect(err(t, { cmd: "source.merge", keepId: "s1", mergeId: "s1" })).toMatch(/two different/);
    expect(err(t, { cmd: "source.merge", keepId: "s1", mergeId: "gone" })).toMatch(/source/);
  });
});
