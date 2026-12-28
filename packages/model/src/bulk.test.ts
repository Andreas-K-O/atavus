import { describe, expect, it } from "vitest";
import {
  applyOps, branchOf, buildIndex, checkTree, cutOff, emptyTree, findSamePlaces, graphFromTree, leftAlone, peopleGroups, runCommand, summarizeChange,
  type EditCommand, type Tree,
} from "./index";

// made-up: gran + gramps → mum (+ dad) → a, b (+ inlaw) → c; and two loners in a group of their own
function sample(): Tree {
  const t = emptyTree("t");
  const blank = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] as { mediaId: string }[] });
  const person = (id: string, events: string[] = [], extra = {}) =>
    t.persons.set(id, { id, sex: "U", ...blank(), names: [{ given: id, surnames: [] }], eventRefs: events.map((eventId) => ({ eventId, role: "primary" as const })), ...extra });
  const fam = (id: string, partners: string[], kids: object[], events: string[] = []) =>
    t.families.set(id, { id, fatherId: partners[0], motherId: partners[1], type: "married", children: kids as never, eventRefs: events.map((eventId) => ({ eventId, role: "family" as const })), ...blank() });
  for (const id of ["eb", "ec", "shared", "wed"]) t.events.set(id, { id, type: "residence", ...blank() });
  t.events.get("eb")!.citationIds.push("c1"); t.events.get("ec")!.noteIds.push("n1");
  t.sources.set("s1", { id: "s1", title: "Church book", repositoryRefs: [], ...blank() } as never);
  for (const id of ["c1", "c2"]) t.citations.set(id, { id, sourceId: "s1", ...blank() });
  for (const id of ["n1", "n2"]) t.notes.set(id, { id, text: "A note" });
  t.media.set("m1", { id: "m1", path: "m1/m1.jpg", ...blank() } as never); t.media.set("m2", { id: "m2", path: "m2/m2.jpg", ...blank() } as never);
  for (const id of ["gran", "gramps", "mum", "dad", "inlaw", "x", "y"]) person(id);
  person("a", ["shared"], { noteIds: ["n2"], mediaRefs: [{ mediaId: "m1" }] });
  person("b", ["eb", "shared"], { mediaRefs: [{ mediaId: "m1" }, { mediaId: "m2" }], preferredParentFamilyId: "f2" });
  person("c", ["ec"], { noteIds: ["n2"] });
  fam("f1", ["gramps", "gran"], [{ personId: "mum" }]);
  fam("f2", ["dad", "mum"], [{ personId: "a" }, { personId: "b", citationIds: ["c2"] }]);
  fam("f3", ["b", "inlaw"], [{ personId: "c" }], ["wed"]);
  fam("f4", ["x", "y"], []);
  return t;
}
const snapshot = (t: Tree) => JSON.stringify(Object.values(t).map((v) => (v instanceof Map ? [...v].sort(([a], [b]) => (a < b ? -1 : 1)) : v)));
function run(t: Tree, cmd: EditCommand) {
  const ch = runCommand(t, buildIndex(t), cmd);
  applyOps(t, ch.ops);
  expect(checkTree(t).filter((p) => p.severity === "error")).toEqual([]);
  return ch;
}
const err = (t: Tree, cmd: EditCommand) => { try { runCommand(t, buildIndex(t), cmd); return ""; } catch (e) { return (e as Error).message; } };

describe("bulk removal", () => {
  it("removes people with what only they used, and undoes in one step", () => {
    const t = sample(), before = snapshot(t);
    const cmd: EditCommand = { cmd: "bulk.remove", people: ["b", "c", "inlaw"], what: "a branch" };
    const sum = summarizeChange(t, buildIndex(t), runCommand(t, buildIndex(t), cmd));
    expect(sum).toEqual({ label: "Removed 3 people (a branch)", removed: { persons: 3, families: 1, events: 3, citations: 2, notes: 1 }, photosLeft: 1 });
    const ch = run(t, cmd);
    expect([...t.events.keys()]).toEqual(["shared"]); // a still has it
    expect([...t.notes.keys()]).toEqual(["n2"]);
    expect(t.families.get("f2")!.children.map((c) => c.personId)).toEqual(["a"]);
    expect([t.sources.size, t.media.size]).toEqual([1, 2]);
    applyOps(t, ch.ops, "undo");
    expect(snapshot(t)).toBe(before);
  });

  it("removes families, and the people stay without them", () => {
    const t = sample(), before = snapshot(t), cmd: EditCommand = { cmd: "bulk.remove", families: ["f2", "f3"] };
    expect(summarizeChange(t, buildIndex(t), runCommand(t, buildIndex(t), cmd))).toEqual({ label: "Removed 2 families", removed: { families: 2, events: 1, citations: 1 }, photosLeft: 0 });
    const ch = run(t, cmd);
    expect([t.persons.size, [...t.families.keys()], t.events.has("wed"), t.citations.has("c2")]).toEqual([sample().persons.size, ["f1", "f4"], false, false]);
    expect(t.persons.get("b")!.preferredParentFamilyId).toBeUndefined();
    applyOps(t, ch.ops, "undo"); expect(snapshot(t)).toBe(before);
    // a, seen from the grandparents, hangs on the family that goes: so do b, dad, inlaw and c
    expect(cutOff(graphFromTree(t), new Set(), "gran", new Set(["f2"]))).toBe(5);
  });

  it("removes facts from everyone who has them, with their own notes and sources", () => {
    const t = sample(), before = snapshot(t);
    t.persons.get("a")!.eventRefs[0]!.noteIds = ["own"]; t.notes.set("own", { id: "own", text: "On a's part in it" }); const with_ = snapshot(t);
    const ch = run(t, { cmd: "bulk.remove", facts: ["shared", "eb", "wed"] });
    expect(ch.label).toBe("Removed 3 facts");
    expect([[...t.events.keys()], t.persons.get("a")!.eventRefs, t.persons.get("b")!.eventRefs, t.families.get("f3")!.eventRefs]).toEqual([["ec"], [], [], []]);
    expect([t.citations.has("c1"), t.notes.has("own"), t.families.size, t.sources.size]).toEqual([false, false, 4, 1]);
    applyOps(t, ch.ops, "undo"); expect(snapshot(t)).toBe(with_); expect(with_).not.toBe(before);
    for (const c of [{ facts: ["gone"] }, { families: ["gone"] }]) expect(err(t, { cmd: "bulk.remove", ...c })).toContain("no longer exists");
  });

  it("does the same as removing them one at a time", () => {
    const one = sample(), many = sample();
    for (const personId of ["mum", "dad", "a"]) run(one, { cmd: "person.remove", personId });
    run(many, { cmd: "bulk.remove", people: ["mum", "dad", "a"] });
    expect(snapshot(many)).toBe(snapshot(one));
    expect(many.persons.get("b")!.preferredParentFamilyId).toBeUndefined(); // that family went
  });

  it("removes leftovers, but nothing that is in use", () => {
    const t = sample();
    const blank = { noteIds: ["n9"], citationIds: [], mediaRefs: [] };
    t.notes.set("n9", { id: "n9", text: "Only on the unused fact" });
    t.events.set("e9", { id: "e9", type: "census", ...blank });
    t.families.set("f9", { id: "f9", fatherId: "x", type: "unknown", children: [], eventRefs: [], ...blank, noteIds: [] });
    expect(run(t, { cmd: "bulk.remove", records: [{ c: "events", id: "e9" }, { c: "families", id: "f9" }] }).label).toBe("Removed 2 leftover records");
    expect([t.events.has("e9"), t.notes.has("n9"), t.families.has("f9"), t.persons.has("x")]).toEqual([false, false, false, true]);
    for (const r of [{ c: "sources", id: "s1" }, { c: "families", id: "f1" }, { c: "persons", id: "x" }] as const) {
      expect(err(t, { cmd: "bulk.remove", records: [r] })).toContain("in use");
    }
    expect(err(t, { cmd: "bulk.remove", people: ["nobody"] })).toContain("no longer exists");
    expect(err(t, { cmd: "bulk.remove" })).toBe("Nothing to remove.");
  });
});

describe("groups and branches", () => {
  it("finds groups, branches, and who a removal leaves behind", () => {
    const g = graphFromTree(sample());
    expect(peopleGroups(g).map((x) => x.length)).toEqual([8, 2]);
    expect([...branchOf(g, "mum", "descendants")].sort()).toEqual(["a", "b", "c"]);
    expect([...branchOf(g, "c", "ancestors")].sort()).toEqual(["b", "dad", "gramps", "gran", "inlaw", "mum"]);
    expect([...branchOf(g, "x", "group")]).toEqual(["y"]);
    expect(leftAlone(g, new Set(["b", "c"]))).toEqual(["inlaw"]);
    expect(leftAlone(g, new Set(["b"]))).toEqual([]);
    expect(cutOff(g, new Set(["mum"]), "a")).toBe(2); // the grandparents
    expect(cutOff(g, new Set(["b"]), "a")).toBe(2); // inlaw and c
  });
});

describe("places that are the same", () => {
  it("merges only the same name and kind in the same place, with the places inside", () => {
    const t = emptyTree("t");
    const blank = () => ({ noteIds: [], citationIds: [], mediaRefs: [] });
    const place = (id: string, name: string, parent?: string, extra = {}) => t.places.set(id, { id, name, type: "Farm", enclosedBy: parent ? [{ placeId: parent }] : [], ...blank(), ...extra });
    place("p1", "Dale"); place("p2", "dale "); place("p3", "Dale", undefined, { type: "Parish" });
    place("h1", "Hill", "p1"); place("h2", "Hill", "p2"); // the same once Dale is one place
    place("k1", "Lake", "p1", { lat: 60, long: 5 }); place("k2", "Lake", "p1", { lat: 62, long: 5 }); // two spots on the map
    t.events.set("e", { id: "e", type: "residence", placeId: "h2", ...blank() });
    t.persons.set("a", { id: "a", sex: "U", names: [{ given: "A", surnames: [] }], eventRefs: [{ eventId: "e", role: "primary" }], ...blank() });
    const same = findSamePlaces(t, buildIndex(t));
    expect(same.filter((x) => x.sure).map((x) => x.places.map((p) => p.id))).toEqual([["p1", "p2"]]);
    const before = snapshot(t);
    const ch = run(t, { cmd: "places.mergeSame", groups: [{ keepId: "p1", mergeIds: ["p2"] }] });
    expect(ch.label).toBe("Merged 2 places into others that are the same");
    expect([...t.places.keys()]).toEqual(["p1", "p3", "h1", "k1", "k2"]);
    expect(t.events.get("e")!.placeId).toBe("h1");
    applyOps(t, ch.ops, "undo");
    expect(snapshot(t)).toBe(before);
  });

  it("suggests a place written with fewer levels, only when it fits one, and keeps the exact one", () => {
    const t = emptyTree("t");
    const place = (id: string, name: string, parent?: string) => t.places.set(id, { id, name, enclosedBy: parent ? [{ placeId: parent }] : [], noteIds: [], citationIds: [], mediaRefs: [] });
    place("no", "Norway"); place("co", "Shire", "no"); place("pa", "Dale", "co"); place("pb", "Moor", "co");
    place("h1", "Hill", "pa"); place("h2", "Hill", "co"); // Hill, Shire: the one in Dale
    place("l1", "Lake", "pa"); place("l2", "Lake", "pb"); place("l3", "Lake", "co"); // could be either
    place("m1", "Moor", "pb"); // the farm Moor in the parish Moor: not the same
    place("s2", "Shire county");
    const same = findSamePlaces(t, buildIndex(t));
    expect(same.map((x) => [x.sure, ...x.places.map((p) => p.chain)])).toEqual([[false, "Hill, Dale, Shire, Norway", "Hill, Shire, Norway"], [false, "Shire, Norway", "Shire county"]]);
    run(t, { cmd: "places.mergeSame", groups: [{ keepId: "h1", mergeIds: ["h2"] }] });
    expect(t.places.get("h1")!.enclosedBy).toEqual([{ placeId: "pa" }]);
    expect(t.places.has("h2")).toBe(false);
  });
});
