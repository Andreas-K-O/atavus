import { describe, expect, it } from "vitest";
import { applyOps, buildIndex, checkTree, emptyTree, runCommand, type EditCommand, type Family, type Tree } from "./index";

// a made-up family: Per and Anna with a son Ola; Ola's wife Kari (married, with a wedding)
function sample(): Tree {
  const t = emptyTree("t");
  const blank = { noteIds: [], citationIds: [], mediaRefs: [] };
  const person = (id: string, given: string, sex: "M" | "F") => t.persons.set(id, { id, sex, names: [{ given, surnames: [{ name: "Test" }] }], eventRefs: [], ...blank });
  person("per", "Per", "M"); person("anna", "Anna", "F"); person("ola", "Ola", "M"); person("kari", "Kari", "F");
  t.events.set("wed", { id: "wed", type: "marriage", ...blank, noteIds: ["nw"] });
  t.notes.set("nw", { id: "nw", text: "In the old church" });
  t.families.set("fp", { id: "fp", type: "married", fatherId: "per", motherId: "anna", children: [{ personId: "ola" }], eventRefs: [], ...blank });
  t.families.set("fo", { id: "fo", type: "married", fatherId: "ola", motherId: "kari", children: [], eventRefs: [{ eventId: "wed", role: "family" }], ...blank });
  return t;
}

function run(t: Tree, cmd: EditCommand) {
  const ch = runCommand(t, buildIndex(t), cmd);
  applyOps(t, ch.ops);
  expect(checkTree(t).filter((p) => p.severity === "error" || p.kind === "empty-family")).toEqual([]);
  return ch;
}
const fails = (t: Tree, cmd: EditCommand) => () => runCommand(t, buildIndex(t), cmd);
const snapshot = (t: Tree) => JSON.stringify(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v instanceof Map ? [...v].sort(([a], [b]) => (a < b ? -1 : 1)) : v])));
const familyOf = (t: Tree, who: string, as: "partner" | "child") => [...t.families.values()].filter((f) => as === "child" ? f.children.some((c) => c.personId === who) : f.fatherId === who || f.motherId === who);
const idOf = (t: Tree, given: string) => [...t.persons.values()].find((p) => p.names[0]!.given === given)!.id;

describe("adding relatives", () => {
  it("adds a child to the couple, with birth facts", () => {
    const t = sample();
    const ch = run(t, { cmd: "person.add", person: { given: "Liv", surname: "Test", sex: "F", birthDate: "1950", birthPlace: { name: "Bygda" }, living: true }, relative: { personId: "ola", as: "child" } });
    expect(ch.label).toBe("Added Liv Test as daughter of Ola Test");
    const liv = t.persons.get(idOf(t, "Liv"))!;
    expect(liv.living).toBe(true);
    expect(t.events.get(liv.eventRefs[0]!.eventId)).toMatchObject({ type: "birth", date: { text: "1950" } });
    expect(t.families.get("fo")!.children).toEqual([{ personId: liv.id }]);
  });

  it("fills an empty parent slot, or makes the parents' family", () => {
    const t = sample();
    run(t, { cmd: "person.add", person: { given: "Mor", sex: "F" }, relative: { personId: "kari", as: "mother" } });
    const [f] = familyOf(t, "kari", "child");
    expect(f).toMatchObject({ motherId: idOf(t, "Mor"), children: [{ personId: "kari" }] });
    expect(f!.fatherId).toBeUndefined();
    run(t, { cmd: "person.add", person: { given: "Far", sex: "M" }, relative: { personId: "kari", as: "father" } });
    expect(familyOf(t, "kari", "child")).toHaveLength(1);
    expect(familyOf(t, "kari", "child")[0]!.fatherId).toBe(idOf(t, "Far"));
    expect(fails(t, { cmd: "person.add", person: { given: "Two", sex: "M" }, relative: { personId: "kari", as: "father" } })).toThrow(/already has a father/);
    // other parents (adoptive): a second family
    run(t, { cmd: "person.add", person: { given: "Adopt", sex: "M" }, relative: { personId: "kari", as: "father", familyId: "new" } });
    expect(familyOf(t, "kari", "child")).toHaveLength(2);
  });

  it("adds partners in a new family, siblings to the parents, and asks which partner a child is with", () => {
    const t = sample();
    run(t, { cmd: "person.add", person: { given: "Second", sex: "F" }, relative: { personId: "ola", as: "partner" } });
    expect(familyOf(t, "ola", "partner")).toHaveLength(2);
    const f2 = familyOf(t, "ola", "partner").find((f) => f.id !== "fo")!;
    expect(f2).toMatchObject({ fatherId: "ola", motherId: idOf(t, "Second"), type: "unknown" });
    expect(fails(t, { cmd: "person.add", person: { given: "X", sex: "M" }, relative: { personId: "ola", as: "child" } })).toThrow(/which partner/);
    run(t, { cmd: "person.add", person: { given: "Bror", sex: "M" }, relative: { personId: "ola", as: "sibling" } });
    expect(t.families.get("fp")!.children.map((c) => c.personId)).toEqual(["ola", idOf(t, "Bror")]);
    // a woman added as partner of a woman: the one already there stays partner 1
    run(t, { cmd: "person.add", person: { given: "Wife2", sex: "F" }, relative: { personId: "kari", as: "partner" } });
    expect(familyOf(t, "kari", "partner").find((f) => f.id !== "fo")).toMatchObject({ fatherId: "kari", motherId: idOf(t, "Wife2") });
  });

  it("needs a name and a known sex", () => {
    const t = sample();
    expect(fails(t, { cmd: "person.add", person: { given: " ", sex: "M" } })).toThrow(/name/);
    expect(fails(t, { cmd: "person.add", person: { given: "A", sex: "Q" as never } })).toThrow(/sex/);
  });
});

describe("connecting people already in the tree", () => {
  it("links an existing person, and refuses loops and doubles", () => {
    const t = sample();
    const ch = run(t, { cmd: "relation.add", personId: "per", as: "child", relativeId: "kari" });
    expect(ch.label).toBe("Linked Kari Test as daughter of Per Test");
    expect(fails(t, { cmd: "relation.add", personId: "ola", as: "father", relativeId: "ola" })).toThrow(/own relative/);
    expect(fails(t, { cmd: "relation.add", personId: "ola", as: "child", relativeId: "per" })).toThrow(/own ancestor/);
    expect(fails(t, { cmd: "relation.add", personId: "per", as: "parent", relativeId: "ola" })).toThrow(/own ancestor/);
    expect(fails(t, { cmd: "relation.add", personId: "ola", as: "partner", relativeId: "kari" })).toThrow(/already partners/);
    expect(fails(t, { cmd: "relation.add", personId: "ola", as: "sibling", relativeId: "per" })).toThrow(/already in that family|own ancestor/);
  });
});

describe("taking links away", () => {
  it("removes a child from its parents; the person stays", () => {
    const t = sample();
    run(t, { cmd: "person.add", person: { given: "Bror", sex: "M" }, relative: { personId: "ola", as: "sibling" } });
    const ch = run(t, { cmd: "relation.remove", familyId: "fp", personId: "ola" });
    expect(ch.label).toBe("Removed Ola Test as child of Per Test and Anna Test");
    expect(t.persons.has("ola")).toBe(true);
    expect(t.families.get("fp")!.children).toHaveLength(1);
  });

  it("drops a family left with one person, with its own events and notes, and undo brings it all back", () => {
    const t = sample();
    const before = snapshot(t);
    const ch = run(t, { cmd: "relation.remove", familyId: "fo", personId: "kari" });
    expect(ch.label).toBe("Unlinked partners Kari Test and Ola Test");
    expect(t.families.has("fo")).toBe(false);
    expect(t.events.has("wed")).toBe(false);
    expect(t.notes.has("nw")).toBe(false);
    applyOps(t, ch.ops, "undo");
    expect(snapshot(t)).toBe(before);
  });

  it("clears ordering hints that point at a family the person left", () => {
    const t = sample();
    t.persons.get("ola")!.preferredParentFamilyId = "fp";
    t.persons.get("ola")!.familyOrder = ["fo"];
    run(t, { cmd: "relation.add", personId: "per", as: "child", relativeId: "kari" }); // keeps fp at 2+ people after Ola leaves
    run(t, { cmd: "relation.remove", familyId: "fp", personId: "ola" });
    run(t, { cmd: "relation.remove", familyId: "fo", personId: "ola" });
    expect(t.persons.get("ola")!.preferredParentFamilyId).toBeUndefined();
    expect(t.persons.get("ola")!.familyOrder).toBeUndefined();
  });

  it("changes how a child is related, and moves a child to another couple", () => {
    const t = sample();
    run(t, { cmd: "child.set", familyId: "fp", personId: "ola", fatherRel: "adopted", motherRel: "birth" });
    expect(t.families.get("fp")!.children[0]).toEqual({ personId: "ola", fatherRel: "adopted" });
    run(t, { cmd: "person.add", person: { given: "Liv", sex: "F" }, relative: { personId: "per", as: "child" } });
    // Liv was put with Per and Anna; she is really Ola and Kari's
    const liv = idOf(t, "Liv");
    run(t, { cmd: "child.move", personId: liv, fromFamilyId: "fp", toFamilyId: "fo" });
    expect(t.families.get("fo")!.children.map((c) => c.personId)).toEqual([liv]);
    expect(fails(t, { cmd: "child.move", personId: "ola", fromFamilyId: "fp", toFamilyId: "fo" })).toThrow(/already in that family|own/);
    run(t, { cmd: "family.update", familyId: "fo", type: "unmarried" });
    expect(t.families.get("fo")!.type).toBe("unmarried");
  });
});

describe("removing a person", () => {
  it("takes the person and their own records; relatives, shared events and places stay", () => {
    const t = sample();
    run(t, { cmd: "person.add", person: { given: "Liv", sex: "F", birthDate: "1950", birthPlace: { name: "Bygda" } }, relative: { personId: "ola", as: "child" } });
    const liv = idOf(t, "Liv");
    const places = t.places.size;
    const before = snapshot(t);
    const ch = run(t, { cmd: "person.remove", personId: liv });
    expect(ch.label).toBe("Removed Liv from the tree");
    expect(t.persons.has(liv)).toBe(false);
    expect(t.events.size).toBe(1); // her birth went; the wedding stays
    expect(t.places.size).toBe(places);
    expect(t.families.get("fo")!.children).toEqual([]);
    applyOps(t, ch.ops, "undo");
    expect(snapshot(t)).toBe(before);

    // Ola: his parents' family keeps Per and Anna; his marriage family is left with Kari alone and goes
    run(t, { cmd: "person.remove", personId: "ola" });
    expect(t.families.get("fp")!.children).toEqual([]);
    expect((t.families.get("fp") as Family).fatherId).toBe("per");
    expect(t.families.has("fo")).toBe(true); // Liv is still Kari's child
    expect(t.families.get("fo")!.fatherId).toBeUndefined();
  });
});

describe("every case: other parents, adoption, step, pairing, main parents", () => {
  // a person outside the couple, to be another parent: Ola's child with Eli (not his wife)
  const withEli = () => {
    const t = sample();
    t.persons.set("eli", { id: "eli", sex: "F", names: [{ given: "Eli", surnames: [] }], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] });
    return t;
  };

  it("adds a child with someone else in the tree as the other parent: a half-sibling line of its own", () => {
    const t = withEli();
    const before = snapshot(t);
    const ch = run(t, { cmd: "person.add", person: { given: "Half", sex: "M" }, relative: { personId: "ola", as: "child", otherParentId: "eli" } });
    const fams = familyOf(t, "ola", "partner");
    expect(fams).toHaveLength(2);
    const f = fams.find((x) => x.id !== "fo")!;
    expect(f).toMatchObject({ fatherId: "ola", motherId: "eli", children: [{ personId: idOf(t, "Half") }] });
    expect(t.families.get("fo")!.children).toEqual([]); // the wife's family is untouched
    // a second child with Eli goes into the same family
    run(t, { cmd: "person.add", person: { given: "Half2", sex: "F" }, relative: { personId: "ola", as: "child", otherParentId: "eli" } });
    expect(familyOf(t, "ola", "partner")).toHaveLength(2);
    // and with the wife, by naming her, into their family
    run(t, { cmd: "person.add", person: { given: "Full", sex: "F" }, relative: { personId: "ola", as: "child", otherParentId: "kari" } });
    expect(t.families.get("fo")!.children).toEqual([{ personId: idOf(t, "Full") }]);
    // undo of the first is exact
    const t2 = withEli();
    applyOps(t2, run(t2, { cmd: "person.add", person: { given: "Half", sex: "M" }, relative: { personId: "ola", as: "child", otherParentId: "eli" } }).ops, "undo");
    expect(snapshot(t2)).toBe(before);
    expect(ch.label).toBe("Added Half as son of Ola Test");
  });

  it("links someone already in the tree as a child with another parent, adopted", () => {
    const t = withEli();
    const ch = run(t, { cmd: "relation.add", personId: "kari", as: "child", relativeId: "per", otherParentId: "eli", rel: "adopted" });
    expect(ch.label).toBe("Linked Per Test as adopted son of Kari Test");
    const f = familyOf(t, "kari", "partner").find((x) => x.id !== "fo")!;
    expect(f.children).toEqual([{ personId: "per", fatherRel: "adopted", motherRel: "adopted" }]);
  });

  it("adds an adopted child to a couple: adopted by both", () => {
    const t = sample();
    run(t, { cmd: "person.add", person: { given: "Adopted", sex: "F" }, relative: { personId: "ola", as: "child", familyId: "fo", rel: "adopted" } });
    expect(t.families.get("fo")!.children).toEqual([{ personId: idOf(t, "Adopted"), fatherRel: "adopted", motherRel: "adopted" }]);
  });

  it("adds adoptive parents as a second set, beside the birth parents; birth stays the one shown", () => {
    const t = sample();
    run(t, { cmd: "person.add", person: { given: "AdoptDad", sex: "M" }, relative: { personId: "ola", as: "father", familyId: "new", rel: "adopted" } });
    const adoptive = familyOf(t, "ola", "child").find((f) => f.id !== "fp")!;
    expect(adoptive.children).toEqual([{ personId: "ola", fatherRel: "adopted" }]);
    // the mother joins the same set, paired with the adoptive father
    run(t, { cmd: "person.add", person: { given: "AdoptMum", sex: "F" }, relative: { personId: "ola", as: "mother", familyId: adoptive.id, rel: "adopted" } });
    expect(t.families.get(adoptive.id)).toMatchObject({ fatherId: idOf(t, "AdoptDad"), motherId: idOf(t, "AdoptMum"), children: [{ personId: "ola", fatherRel: "adopted", motherRel: "adopted" }] });
    expect(buildIndex(t).parentFamilies.get("ola")).toEqual(["fp", adoptive.id]); // birth parents first
  });

  it("makes another set the main parents, and undo puts it back", () => {
    const t = sample();
    run(t, { cmd: "person.add", person: { given: "AdoptDad", sex: "M" }, relative: { personId: "ola", as: "father", familyId: "new", rel: "adopted" } });
    const adoptive = familyOf(t, "ola", "child").find((f) => f.id !== "fp")!.id;
    const ch = run(t, { cmd: "parents.prefer", personId: "ola", familyId: adoptive });
    expect(ch.label).toBe("Made AdoptDad the main parents of Ola Test");
    expect(t.persons.get("ola")!.preferredParentFamilyId).toBe(adoptive);
    expect(buildIndex(t).parentFamilies.get("ola")![0]).toBe(adoptive);
    applyOps(t, ch.ops, "undo");
    expect(t.persons.get("ola")!.preferredParentFamilyId).toBeUndefined();
    expect(fails(t, { cmd: "parents.prefer", personId: "kari", familyId: "fp" })).toThrow(/changed meanwhile/);
  });

  it("step and foster children, and an adopted sibling", () => {
    const t = sample();
    run(t, { cmd: "person.add", person: { given: "Step", sex: "M" }, relative: { personId: "ola", as: "child", familyId: "fo", rel: "step" } });
    expect(t.families.get("fo")!.children[0]).toMatchObject({ fatherRel: "step", motherRel: "step" });
    const ch = run(t, { cmd: "person.add", person: { given: "Sib", sex: "F" }, relative: { personId: "ola", as: "sibling", rel: "adopted" } });
    expect(ch.label).toBe("Added Sib as adopted sister of Ola Test");
    expect(t.families.get("fp")!.children.at(-1)).toEqual({ personId: idOf(t, "Sib"), fatherRel: "adopted", motherRel: "adopted" });
  });

  it("refuses what can't be", () => {
    const t = withEli();
    const add = (relative: Extract<EditCommand, { cmd: "person.add" }>["relative"]) => fails(t, { cmd: "person.add", person: { given: "X", sex: "M" }, relative });
    expect(add({ personId: "ola", as: "child", otherParentId: "per" })).toThrow(/descend one from the other/); // his own father
    expect(add({ personId: "ola", as: "child", otherParentId: "ola" })).toThrow(/someone else/);
    expect(add({ personId: "ola", as: "father", otherParentId: "eli" })).toThrow(/Only a child/);
    expect(add({ personId: "ola", as: "child", otherParentId: "eli", familyId: "fo" })).toThrow(/not both/);
    expect(add({ personId: "ola", as: "child", otherParentId: "nobody" })).toThrow();
    expect(add({ personId: "ola", as: "partner", rel: "adopted" })).toThrow(/no child relation/);
    expect(add({ personId: "ola", as: "child", familyId: "fo", rel: "cousin" as never })).toThrow(/Unknown kind/);
    // linking: the child can't be the other parent, nor the child's own ancestor
    expect(fails(t, { cmd: "relation.add", personId: "ola", as: "child", relativeId: "eli", otherParentId: "eli" })).toThrow(/someone else/);
    expect(fails(t, { cmd: "relation.add", personId: "eli", as: "child", relativeId: "per", otherParentId: "ola" })).toThrow(/own ancestor/);
  });
});

describe("odd cases, one test each", () => {
  it("two mothers: a second woman fills the other parent's place", () => {
    const t = sample();
    run(t, { cmd: "person.add", person: { given: "Mum1", sex: "F" }, relative: { personId: "kari", as: "parent" } });
    run(t, { cmd: "person.add", person: { given: "Mum2", sex: "F" }, relative: { personId: "kari", as: "parent" } });
    const [f] = familyOf(t, "kari", "child");
    expect([f!.motherId, f!.fatherId].sort()).toEqual([idOf(t, "Mum1"), idOf(t, "Mum2")].sort());
    expect(fails(t, { cmd: "person.add", person: { given: "Third", sex: "F" }, relative: { personId: "kari", as: "parent" } })).toThrow(/already has two parents/);
  });

  it("two fathers as partners, and a child of theirs", () => {
    const t = sample();
    run(t, { cmd: "person.add", person: { given: "Jon", sex: "M" }, relative: { personId: "per", as: "partner" } });
    const f = familyOf(t, "per", "partner").find((x) => x.id !== "fp")!;
    expect([f.fatherId, f.motherId]).toEqual(["per", idOf(t, "Jon")]);
    run(t, { cmd: "person.add", person: { given: "Kid", sex: "U" }, relative: { personId: "per", as: "child", familyId: f.id } });
    expect(t.families.get(f.id)!.children).toHaveLength(1);
  });

  it("unknown sex: a parent goes into the first free place", () => {
    const t = sample();
    run(t, { cmd: "person.add", person: { given: "Who", sex: "U" }, relative: { personId: "kari", as: "parent" } });
    expect(familyOf(t, "kari", "child")[0]!.fatherId).toBe(idOf(t, "Who"));
    run(t, { cmd: "person.add", person: { given: "Who2", sex: "U" }, relative: { personId: "kari", as: "parent" } });
    expect(familyOf(t, "kari", "child")[0]!.motherId).toBe(idOf(t, "Who2"));
  });

  it("a parent with no partner: a family of one parent, and its later partner fills it", () => {
    const t = sample();
    run(t, { cmd: "person.add", person: { given: "Solo", sex: "F" }, relative: { personId: "kari", as: "child", familyId: "new" } });
    const solo = familyOf(t, "kari", "partner").find((f) => f.id !== "fo")!;
    expect(solo.fatherId).toBeUndefined();
    expect(solo.motherId).toBe("kari");
    run(t, { cmd: "relation.add", personId: "kari", as: "partner", relativeId: "per", familyId: solo.id });
    expect(t.families.get(solo.id)!.fatherId).toBe("per");
  });

  it("a child in three families: birth, adoptive and foster parents", () => {
    const t = sample();
    run(t, { cmd: "person.add", person: { given: "AdoptMum", sex: "F" }, relative: { personId: "ola", as: "parent", familyId: "new", rel: "adopted" } });
    run(t, { cmd: "person.add", person: { given: "FosterMum", sex: "F" }, relative: { personId: "ola", as: "parent", familyId: "new", rel: "foster" } });
    const fams = familyOf(t, "ola", "child");
    expect(fams).toHaveLength(3);
    expect(fams.map((f) => f.children.find((c) => c.personId === "ola")!.motherRel ?? "birth").sort()).toEqual(["adopted", "birth", "foster"]);
    expect(buildIndex(t).parentFamilies.get("ola")![0]).toBe("fp"); // birth parents stay the ones shown
  });

  it("the same couple twice is refused: one family holds both marriages (and a divorce)", () => {
    const t = sample();
    expect(fails(t, { cmd: "relation.add", personId: "ola", as: "partner", relativeId: "kari" })).toThrow(/already partners/);
  });

  it("someone linked twice the same way is refused; as child and partner of the same family too", () => {
    const t = sample();
    expect(fails(t, { cmd: "relation.add", personId: "per", as: "child", relativeId: "ola", familyId: "fp" })).toThrow(/already in that family/);
    expect(fails(t, { cmd: "relation.add", personId: "ola", as: "sibling", relativeId: "per" })).toThrow(/already in that family|own ancestor/);
    expect(fails(t, { cmd: "relation.add", personId: "ola", as: "parent", relativeId: "kari", familyId: "fp" })).toThrow(/already has two parents/);
  });
});
