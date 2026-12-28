import { describe, expect, it } from "vitest";
import { applyOps, buildIndex, checkTree, emptyTree, duplicateSteps, findDuplicates, pairKey, nameWord, runCommand, type EditCommand, type Tree } from "./index";

// made-up: Per Example was entered twice (once as "Peder"), each time with his parents and his wife
function sample(): Tree {
  const t = emptyTree("t");
  const blank = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] as { mediaId: string }[] });
  const person = (id: string, given: string, sex: "M" | "F", events: string[] = [], extra = {}) =>
    t.persons.set(id, { id, sex, ...blank(), names: [{ given, surnames: [{ name: "Example" }] }], eventRefs: events.map((eventId) => ({ eventId, role: "primary" as const })), ...extra });
  const event = (id: string, type: "birth" | "death", year: number, placeId?: string) =>
    t.events.set(id, { id, type, date: { mod: "exact", start: { y: year }, text: String(year), sort: year * 10000 }, placeId, ...blank() });
  t.places.set("pl", { id: "pl", name: "Hill farm", enclosedBy: [], ...blank() });
  event("b1", "birth", 1900, "pl"); event("b2", "birth", 1900, "pl"); event("d2", "death", 1970);
  event("bs", "birth", 1903); event("bt", "birth", 1880);
  t.notes.set("n1", { id: "n1", text: "A note", ...blank() } as never);
  person("dad", "Arne", "M"); person("mum", "Berit", "F"); person("wife", "Gerd", "F"); person("kid", "Ola", "M");
  person("p1", "Per", "M", ["b1"], { uid: "U1" });
  person("p2", "Peder", "M", ["b2", "d2"], { uid: "U2", noteIds: ["n1"] });
  person("sis", "Per", "M", ["bs"]); // a brother given the same name, born later
  person("uncle", "Per", "M", ["bt"]);
  const fam = (id: string, fatherId: string | undefined, motherId: string | undefined, children: string[]) =>
    t.families.set(id, { id, fatherId, motherId, type: "married", children: children.map((personId) => ({ personId })), eventRefs: [], ...blank() });
  fam("f1", "dad", "mum", ["p1", "sis"]);
  fam("f2", "dad", "mum", ["p2"]);
  fam("f3", "p1", "wife", []);
  fam("f4", "p2", "wife", ["kid"]);
  return t;
}
function run(t: Tree, cmd: EditCommand) {
  const ch = runCommand(t, buildIndex(t), cmd);
  applyOps(t, ch.ops);
  expect(checkTree(t).filter((p) => p.severity === "error")).toEqual([]);
  return ch;
}
const err = (t: Tree, cmd: EditCommand) => { try { runCommand(t, buildIndex(t), cmd); return ""; } catch (e) { return (e as Error).message; } };
const snapshot = (t: Tree) => JSON.stringify(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v instanceof Map ? [...v].sort(([a], [b]) => (a < b ? -1 : 1)) : v])));

describe("merging people", () => {
  it("moves everything onto the person kept, merges the doubled families and facts, and undoes", () => {
    const t = sample();
    const before = snapshot(t);
    const ch = run(t, { cmd: "person.merge", keepId: "p1", mergeId: "p2" });
    expect(ch.label).toBe("Merged “Peder Example” into “Per Example”");
    expect(t.persons.has("p2")).toBe(false);
    const p = t.persons.get("p1")!;
    expect(p.names.map((n) => n.given)).toEqual(["Per", "Peder"]);
    expect(p.noteIds).toEqual(["n1"]);
    expect(p.raw).toEqual([{ tag: "_UID", value: "U2", children: [] }]);
    // the two identical births are one; the death came along
    expect(p.eventRefs.map((r) => r.eventId)).toEqual(["b1", "d2"]);
    expect(t.events.has("b2")).toBe(false);
    // one set of parents, one marriage with the child
    expect([...t.families.keys()].sort()).toEqual(["f1", "f3"]);
    expect(t.families.get("f1")!.children.map((c) => c.personId)).toEqual(["p1", "sis"]);
    expect(t.families.get("f3")!.children.map((c) => c.personId)).toEqual(["kid"]);
    applyOps(t, ch.ops, "undo");
    expect(snapshot(t)).toBe(before);
  });

  it("can keep the other name as the main one and leave out a wrong fact", () => {
    const t = sample();
    run(t, { cmd: "person.merge", keepId: "p1", mergeId: "p2", name: "merge", dropEventIds: ["d2"] });
    const p = t.persons.get("p1")!;
    expect(p.names.map((n) => n.given)).toEqual(["Peder", "Per"]);
    expect(p.eventRefs.map((r) => r.eventId)).toEqual(["b1"]);
    expect(t.events.has("d2")).toBe(false);
  });

  it("refuses a couple, a parent and child, or the same person", () => {
    const t = sample();
    expect(err(t, { cmd: "person.merge", keepId: "p1", mergeId: "wife" })).toContain("partners of each other");
    expect(err(t, { cmd: "person.merge", keepId: "dad", mergeId: "p1" })).toContain("parent");
    expect(err(t, { cmd: "person.merge", keepId: "p1", mergeId: "p1" })).toBe("Choose two different people.");
  });
});

describe("finding duplicates", () => {
  it("finds the parents doubled by merging their child, and merging them leaves one family", () => {
    const t = sample(), blank = { noteIds: [], citationIds: [], mediaRefs: [] };
    // the second record's parents were entered again too, with no dates at all
    for (const [id, given, sex] of [["dad2", "Arne", "M"], ["mum2", "Berit", "F"]] as const) t.persons.set(id, { id, sex, ...blank, names: [{ given, surnames: [{ name: "Example" }] }], eventRefs: [] });
    Object.assign(t.families.get("f2")!, { fatherId: "dad2", motherId: "mum2" });
    const about = () => findDuplicates(t, buildIndex(t)).filter((x) => /dad|mum/.test(x.a)).map((x) => [x.a, x.b, x.reasons.join()]);
    expect(about()).toEqual([]);
    run(t, { cmd: "person.merge", keepId: "p1", mergeId: "p2" });
    expect(buildIndex(t).parentFamilies.get("p1")).toHaveLength(2);
    expect(about()).toEqual([["dad", "dad2", "same name,a child in common"], ["mum", "mum2", "same name,a child in common"]]);
    run(t, { cmd: "person.merge", keepId: "dad", mergeId: "dad2" });
    run(t, { cmd: "person.merge", keepId: "mum", mergeId: "mum2" });
    expect(buildIndex(t).parentFamilies.get("p1")).toEqual(["f1"]);
    expect(t.families.get("f1")!.children.map((c) => c.personId).sort()).toEqual(["p1", "sis"]);
    expect(checkTree(t)).toEqual([]);
  });
  it("reads names past spelling habits", () => {
    expect(nameWord("Christian")).toBe(nameWord("Kristian"));
    expect(nameWord("Olsdatter")).toBe(nameWord("Olsdtr"));
    expect(nameWord("Aase")).toBe(nameWord("Åse"));
    expect(nameWord("Bjørn")).toBe(nameWord("Bjorn"));
    expect(nameWord("Pedersen")).toBe(nameWord("Pederson"));
  });

  it("finds the same ones when many share a first name, and only the likely ones are held together", () => {
    const t = emptyTree("t"), blank = () => ({ noteIds: [], citationIds: [], mediaRefs: [] });
    let seed = 11;
    const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return Math.floor((seed / 2147483647) * n); };
    for (let i = 0; i < 400; i++) {
      const eventRefs = [];
      for (const type of ["birth", "death"]) if (rnd(3)) { const y = (type === "birth" ? 1800 : 1860) + rnd(40), id = `${type}${i}`; t.events.set(id, { id, type, date: { mod: "exact", start: { y }, text: `${y}`, sort: y * 10000 }, ...blank() } as never); eventRefs.push({ eventId: id, role: "primary" }); }
      t.persons.set(`p${i}`, { id: `p${i}`, sex: ["M", "M", "U"][rnd(3)], names: [{ given: rnd(4) ? "Ole" : "Ole Per", surnames: rnd(6) ? [{ name: `Name${rnd(5)}` }] : [] }], eventRefs, ...blank() } as never);
    }
    for (let i = 0; i < 90; i++) t.families.set(`f${i}`, { id: `f${i}`, type: "married", fatherId: `p${rnd(400)}`, motherId: `p${rnd(400)}`, children: [0, 1, 2].map(() => ({ personId: `p${rnd(400)}` })), eventRefs: [], ...blank() } as never);
    const run = (few: number) => { const s = duplicateSteps(t, buildIndex(t), 1e9, undefined, few); for (;;) { const x = s.next(); if (x.done) return x.value; } };
    const all = run(Infinity);
    expect(all.length).toBeGreaterThan(200);
    expect(run(0)).toEqual(all);
  });

  it("finds the same person entered twice, not a brother with the same name", () => {
    const t = sample();
    t.persons.get("p2")!.names[0]!.given = "Per"; // same first name: they share a block
    const pairs = findDuplicates(t, buildIndex(t));
    expect(findDuplicates(t, buildIndex(t), 1000, new Set([pairs[0]!.b]))).toEqual(pairs.filter((p) => p.a === pairs[0]!.b || p.b === pairs[0]!.b));
    expect(findDuplicates(t, buildIndex(t), 1000, new Set())).toEqual([]);
    expect(pairs.map((x) => [x.a, x.b].sort().join("+"))).toEqual(["p1+p2"]);
    expect(pairs[0]!.reasons).toEqual(["same name", "born the same year", "same parents", "same partner", "born in the same place"]);
    // dated to the day, months apart: a brother named after one who died, not the same person
    t.events.get("b1")!.date = { mod: "exact", start: { y: 1900, m: 1, d: 5 }, text: "5 Jan 1900", sort: 19000105 };
    t.events.get("b2")!.date = { mod: "exact", start: { y: 1900, m: 12, d: 20 }, text: "20 Dec 1900", sort: 19001220 };
    expect(findDuplicates(t, buildIndex(t))).toEqual([]);
    expect(pairKey({ a: "x", b: "c" })).toBe(pairKey({ a: "c", b: "x" }));
  });
});
