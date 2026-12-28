import { describe, expect, it } from "vitest";
import { applyOps, buildIndex, buildProfile, checkConsistency, checkTree, emptyTree, graphFromTree, hideLiving, makeReport, readReportValues, reportKind, runCommand, selectForExport, undeclaredLinks, type EditCommand, type EventRole, type Tree } from "./index";

// made up: Ada (baptised), her parents, a godmother (Vera), a neighbour (Nils)
function sample(): Tree {
  const t = emptyTree("t"), blank = () => ({ noteIds: [], citationIds: [], mediaRefs: [] });
  for (const [id, given, sex] of [["ada", "Ada", "F"], ["far", "Bert", "M"], ["mor", "Cora", "F"], ["vera", "Vera", "F"], ["nils", "Nils", "M"]] as const) {
    t.persons.set(id, { id, sex, living: false, names: [{ given, surnames: [{ name: "Example" }] }], eventRefs: [], ...blank() });
  }
  t.families.set("f", { id: "f", type: "married", fatherId: "far", motherId: "mor", children: [{ personId: "ada" }], eventRefs: [{ eventId: "wed", role: "family" }], ...blank() });
  t.events.set("wed", { id: "wed", type: "marriage", ...blank() });
  t.events.set("bap", { id: "bap", type: "baptism", ...blank() });
  t.persons.get("ada")!.eventRefs.push({ eventId: "bap", role: "primary" });
  return t;
}
const snapshot = (t: Tree) => JSON.stringify(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v instanceof Map ? [...v].sort(([a], [b]) => (a < b ? -1 : 1)) : v])));
/** Runs it, and checks that undo brings back exactly what was there. */
function run(t: Tree, cmd: EditCommand) {
  const before = snapshot(t), ch = runCommand(t, buildIndex(t), cmd);
  applyOps(t, ch.ops); applyOps(t, ch.ops, "undo");
  expect(snapshot(t)).toBe(before);
  applyOps(t, ch.ops);
  expect(checkTree(t).filter((p) => p.severity === "error")).toEqual([]);
  expect(undeclaredLinks(t)).toEqual([]);
  return ch;
}
const fails = (t: Tree, cmd: EditCommand) => () => runCommand(t, buildIndex(t), cmd);
const profile = (t: Tree, id: string) => buildProfile(t, buildIndex(t), id)!;
const baptism = (people: { personId?: string; name?: string; role: EventRole; customRole?: string }[]): EditCommand => ({ cmd: "event.save", owner: { kind: "person", id: "ada" }, eventId: "bap", type: "baptism", people });

describe("who took part in a fact", () => {
  it("shows on the fact, and on the profile of who took part", () => {
    const t = sample();
    run(t, baptism([{ name: "Someone Else", role: "witness" }, { personId: "vera", role: "godparent" }, { name: "Little One", role: "custom", customRole: "Candle bearer" }]));
    expect(t.events.get("bap")!.attributes).toEqual([{ type: "Witness", value: "Someone Else" }, { type: "Took part", value: "Little One (Candle bearer)" }]);
    const [e] = profile(t, "ada").events;
    expect(e).toMatchObject({ kind: "own", attributes: [], edit: { shared: 0 } });
    expect(e!.people!.map((p) => [p.label, p.name, p.person?.id])).toEqual([["Witness", "Someone Else", undefined], ["Godparent", "Vera Example", "vera"], ["Candle bearer", "Little One", undefined]]);
    const v = profile(t, "vera");
    expect(v.events).toHaveLength(1);
    expect(v.events[0]).toMatchObject({ kind: "part", role: "Godparent", whose: [{ id: "ada" }] });
    expect(v.birth).toBeUndefined(); // it isn't her baptism
  });

  it("changes roles and takes people off, and leaves what isn't sent alone", () => {
    const t = sample();
    run(t, baptism([{ personId: "vera", role: "godparent" }, { personId: "nils", role: "witness" }, { name: "X", role: "witness" }]));
    t.persons.get("vera")!.eventRefs[0]!.age = "30y";
    run(t, { cmd: "event.save", owner: { kind: "person", id: "ada" }, eventId: "bap", type: "baptism", description: "At home" });
    expect(profile(t, "ada").events[0]!.people).toHaveLength(3);
    run(t, baptism([{ personId: "vera", role: "witness" }]));
    expect(t.persons.get("vera")!.eventRefs).toEqual([{ eventId: "bap", role: "witness", age: "30y" }]);
    expect(t.persons.get("nils")!.eventRefs).toEqual([]);
    expect(t.events.get("bap")!.attributes).toBeUndefined();
    run(t, baptism([{ personId: "vera", role: "witness" }, { personId: "vera", role: "godparent" }])); // both
    expect(t.persons.get("vera")!.eventRefs.map((r) => r.role)).toEqual(["witness", "godparent"]);
  });

  it("goes with a new fact, also a wedding, and refuses what makes no sense", () => {
    const t = sample();
    run(t, { cmd: "event.save", owner: { kind: "family", id: "f" }, eventId: "wed", type: "marriage", people: [{ personId: "nils", role: "witness" }] });
    expect(profile(t, "nils").events[0]!.whose!.map((x) => x.id)).toEqual(["far", "mor"]);
    run(t, { cmd: "event.save", owner: { kind: "person", id: "far" }, type: "burial", people: [{ personId: "nils", role: "clergy" }] });
    expect(profile(t, "far").events.find((e) => e.type === "burial")!.people).toHaveLength(1);
    expect(fails(t, { cmd: "event.save", owner: { kind: "family", id: "f" }, eventId: "wed", type: "marriage", people: [{ personId: "mor", role: "witness" }] })).toThrow(/whose fact it is/);
    expect(fails(t, baptism([{ personId: "vera", role: "primary" }]))).toThrow(/Unknown role/);
    expect(fails(t, baptism([{ personId: "vera", role: "custom" }]))).toThrow(/what part/);
    expect(fails(t, baptism([{ name: " ", role: "witness" }]))).toThrow(/Give the name/);
    expect(fails(t, baptism([{ personId: "vera", role: "witness" }, { personId: "vera", role: "witness" }]))).toThrow(/twice/);
  });

  it("goes when whose it was goes, and stays when a witness does", () => {
    for (const gone of ["event", "person", "bulk"] as const) {
      const t = sample();
      run(t, baptism([{ personId: "vera", role: "godparent" }]));
      run(t, gone === "event" ? { cmd: "event.remove", owner: { kind: "person", id: "ada" }, eventId: "bap" } : gone === "person" ? { cmd: "person.remove", personId: "ada" } : { cmd: "bulk.remove", people: ["ada"] });
      expect(t.events.has("bap")).toBe(false);
      expect(t.persons.get("vera")!.eventRefs).toEqual([]);
    }
    const t = sample();
    run(t, baptism([{ personId: "vera", role: "godparent" }]));
    run(t, { cmd: "event.remove", owner: { kind: "person", id: "vera" }, eventId: "bap" });
    expect(t.events.has("bap")).toBe(true);
    run(t, baptism([{ personId: "vera", role: "godparent" }]));
    run(t, { cmd: "person.remove", personId: "vera" });
    expect(t.events.has("bap")).toBe(true);
  });

  it("merging keeps twins' baptisms apart, and a person's own part before a witness's", () => {
    const t = sample();
    t.persons.set("twin", { ...structuredClone(t.persons.get("ada")!), id: "twin", eventRefs: [{ eventId: "bap2", role: "primary" }] });
    t.events.set("bap2", { ...structuredClone(t.events.get("bap")!), id: "bap2" });
    t.persons.get("vera")!.eventRefs.push({ eventId: "bap", role: "godparent" });
    t.persons.get("nils")!.eventRefs.push({ eventId: "bap2", role: "godparent" });
    run(t, { cmd: "person.merge", keepId: "vera", mergeId: "nils" });
    expect(t.persons.get("vera")!.eventRefs.map((r) => r.eventId)).toEqual(["bap", "bap2"]);
    run(t, { cmd: "person.merge", keepId: "vera", mergeId: "twin" });
    expect(t.persons.get("vera")!.eventRefs.find((r) => r.eventId === "bap2")!.role).toBe("primary");
  });
});

describe("links to people who aren't family", () => {
  const add = (over: object = {}): EditCommand => ({ cmd: "link.save", personId: "ada", otherId: "nils", relation: "Neighbour", note: "The farm next door", ...over });

  it("shows on both profiles, and can be changed and removed", () => {
    const t = sample();
    expect(run(t, add({ cites: [{ source: { title: "Letters" } }] })).label).toBe("Added Nils Example as neighbour of Ada Example");
    expect(profile(t, "ada").links).toMatchObject([{ person: { id: "nils" }, relation: "Neighbour", notes: [{ text: "The farm next door" }], cites: [1] }]);
    expect(profile(t, "nils").links).toMatchObject([{ person: { id: "ada" }, relation: "Neighbour", of: true }]);
    run(t, add({ was: "Neighbour", relation: "Friend", note: "" }));
    expect(t.persons.get("ada")!.links).toMatchObject([{ personId: "nils", relation: "Friend" }]);
    expect(t.notes.size).toBe(0);
    run(t, { cmd: "link.remove", personId: "ada", otherId: "nils", relation: "Friend" });
    expect(t.persons.get("ada")!.links).toBeUndefined();
    expect(t.citations.size).toBe(0);
  });

  it("is never part of the tree or a chart", () => {
    const t = sample(), before = JSON.stringify([...graphFromTree(t).persons]);
    run(t, add());
    run(t, baptism([{ personId: "vera", role: "godparent" }]));
    const g = graphFromTree(t);
    expect(JSON.stringify([...g.persons])).toBe(before);
    expect(g.families.size).toBe(1);
  });

  it("can be to someone new, who is then not a leftover", () => {
    const t = sample();
    run(t, { cmd: "link.save", personId: "ada", person: { given: "Otto", surname: "Smith", sex: "M" }, relation: "Employer" });
    const otto = [...t.persons.values()].find((p) => p.names[0]!.given === "Otto")!;
    const alone = checkConsistency(t, buildIndex(t)).filter((p) => p.kind === "no-family").flatMap((p) => p.people);
    expect(alone).not.toContain(otto.id);
    expect(alone).toContain("nils");
  });

  it("refuses oneself, doubles and links that are gone", () => {
    const t = sample();
    run(t, add());
    expect(fails(t, add())).toThrow(/already/);
    expect(fails(t, add({ otherId: "ada" }))).toThrow(/someone else/);
    expect(fails(t, add({ relation: " " }))).toThrow(/what they are/);
    expect(fails(t, add({ was: "Friend" }))).toThrow(/not there any more/);
    expect(fails(t, { cmd: "link.remove", personId: "ada", otherId: "vera", relation: "Neighbour" })).toThrow(/not there any more/);
  });

  it("goes with the person, and follows a merge without doubles or a link to oneself", () => {
    for (const cmd of [{ cmd: "person.remove", personId: "nils" }, { cmd: "bulk.remove", people: ["nils"] }] as EditCommand[]) {
      const t = sample();
      run(t, add()); run(t, cmd);
      expect(t.persons.get("ada")!.links).toBeUndefined();
      expect(t.notes.size).toBe(0);
    }
    const t = sample();
    run(t, add());
    run(t, { cmd: "link.save", personId: "ada", otherId: "vera", relation: "Neighbour" });
    run(t, { cmd: "link.save", personId: "vera", otherId: "nils", relation: "Friend" });
    run(t, { cmd: "person.merge", keepId: "nils", mergeId: "vera" });
    expect(t.persons.get("ada")!.links).toMatchObject([{ personId: "nils", relation: "Neighbour" }]);
    expect(t.persons.get("nils")!.links).toBeUndefined();
  });
});

describe("the living", () => {
  it("a living child's baptism doesn't come out with the godparent, nor a link to someone living", () => {
    const t = sample();
    run(t, baptism([{ personId: "vera", role: "godparent" }]));
    run(t, { cmd: "link.save", personId: "vera", otherId: "ada", relation: "Neighbour", note: "Moved in later" });
    t.persons.get("ada")!.living = true;
    for (const living of ["name", "exclude"] as const) {
      const out = selectForExport(t, { living }).tree;
      expect(out.events.has("bap")).toBe(false);
      expect(out.notes.size).toBe(0);
      expect(out.persons.get("vera")!.eventRefs).toEqual([]);
      expect(out.persons.get("vera")!.links ?? []).toEqual([]);
      expect(undeclaredLinks(out)).toEqual([]);
    }
    expect(selectForExport(t, {}).tree.persons.get("vera")!.links).toHaveLength(1);
    const shown = hideLiving(t, buildIndex(t)).tree;
    expect(shown.events.has("bap")).toBe(false);
    expect(shown.notes.size).toBe(0);
    expect(buildProfile(shown, buildIndex(shown), "vera")!.links).toEqual([]);
  });

  it("a living guest at the wedding of the dead doesn't hide the wedding", () => {
    const t = sample();
    run(t, { cmd: "event.save", owner: { kind: "family", id: "f" }, eventId: "wed", type: "marriage", people: [{ personId: "nils", role: "custom", customRole: "Page boy" }] });
    t.persons.get("nils")!.living = true;
    const { tree } = hideLiving(t, buildIndex(t));
    expect(buildProfile(tree, buildIndex(tree), "far")!.events.find((e) => e.type === "marriage")!.people).toBeUndefined();
  });
});

describe("the person report", () => {
  it("names who took part and who else they knew, without saying more of the living than asked", () => {
    const t = sample();
    run(t, baptism([{ personId: "vera", role: "godparent" }, { personId: "nils", role: "godparent" }]));
    run(t, { cmd: "link.save", personId: "ada", otherId: "nils", relation: "Neighbour", note: "Next door" });
    t.persons.get("nils")!.living = true;
    const k = reportKind("person-report")!;
    const text = (living: "all" | "names" | "none", person = "ada") => JSON.stringify(makeReport(k, t, buildIndex(t), { person, values: readReportValues(k, {}) }, living, { year: 2026 })!.doc.blocks);
    expect(text("all")).toContain("Godparents: Vera Example, Nils Example");
    expect(text("all")).toContain("Next door");
    expect(text("none")).toContain("Godparent: Vera Example");
    expect(text("none")).not.toMatch(/Nils|Next door/);
    expect(text("all", "vera")).toContain("of Ada Example");
  });
});
