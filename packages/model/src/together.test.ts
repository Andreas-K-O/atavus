import { describe, expect, it } from "vitest";
import { applyOps, buildIndex, ChangedSince, exampleTree, meet, refit, runCommand, same, type EditCommand, type Op, type Tree } from "./index";

const act = (t: Tree, cmd: EditCommand): Op[] => { const { ops } = runCommand(t, buildIndex(t), cmd); applyOps(t, ops); return ops; };
const undo = (t: Tree, ops: Op[]) => applyOps(t, refit(t, buildIndex(t), ops, "undo", false));
const redo = (t: Tree, ops: Op[]) => applyOps(t, refit(t, buildIndex(t), ops, "do", false));
const all = (t: Tree) => JSON.stringify([...t.persons.values(), ...t.families.values(), ...t.events.values(), ...t.notes.values()].sort((a, b) => a.id.localeCompare(b.id)));
const given = (g: string): EditCommand => ({ cmd: "person.update", personId: "p1", names: [{ index: 0, given: g, surnames: [{ name: "Hartwell" }] }] });
const fact = (type: "residence" | "census", description: string): EditCommand => ({ cmd: "event.save", owner: { kind: "person", id: "p1" }, type, description });

describe("undoing a change that is not the last", () => {
  it("takes back only what it did", () => {
    const t = exampleTree(), a = act(t, given("Edwin")), b = act(t, { cmd: "person.update", personId: "p1", sex: "X" }), c = act(t, fact("residence", "One")), d = act(t, fact("census", "Two"));
    undo(t, a);
    expect([t.persons.get("p1")!.names[0]!.given, t.persons.get("p1")!.sex]).toEqual(["Edmund", "X"]);
    undo(t, c);
    expect([...t.events.values()].filter((e) => e.description === "One" || e.description === "Two").map((e) => e.description)).toEqual(["Two"]);
    redo(t, c); redo(t, a); undo(t, d); undo(t, c); undo(t, b); undo(t, a);
    expect(same(JSON.parse(all(t)), JSON.parse(all(exampleTree())))).toBe(true); // in whatever order: back to the start
  });
  it("says so when the same thing was changed again, and touches nothing", () => {
    const t = exampleTree(), a = act(t, given("Edwin")); act(t, given("Edgar"));
    const was = all(t);
    expect(() => undo(t, a)).toThrow(ChangedSince);
    expect(all(t)).toBe(was);
  });
  it("leaves no links to nothing", () => {
    const t = exampleTree(), add = act(t, { cmd: "person.add", person: { given: "New", surname: "Hartwell", sex: "U" } as never, relative: { personId: "p7", as: "child" as never } });
    const id = add.find((o) => o.c === "persons" && !o.before)!.id;
    act(t, { cmd: "relation.add", personId: "p6", as: "child" as never, relativeId: id, familyId: "new" });
    expect(() => undo(t, add)).toThrow(ChangedSince); // someone else made them a child of another family
    const gone = act(t, { cmd: "person.remove", personId: "p9" }), fams = t.families.get("f1");
    expect(fams!.children.map((c) => c.personId)).toEqual(["p8"]);
    act(t, { cmd: "person.update", personId: "p8", sex: "X" });
    undo(t, gone);
    expect(t.families.get("f1")!.children.map((c) => c.personId)).toEqual(["p8", "p9"]);
  });
});

describe("saving after someone else", () => {
  const birth = (t: Tree) => t.persons.get("p1")!.eventRefs[0]!.eventId;
  const save = (t: Tree, date: string, description: string): EditCommand => ({ cmd: "event.save", owner: { kind: "person", id: "p1" }, eventId: birth(t), type: "birth", date, description, place: { id: "whitby" } });
  it("keeps what each of them changed", () => {
    const t = exampleTree(), theirs = act(t, save(t, "4 Feb 1868", ""));
    // a form from before, in which only the description was filled in
    const m = meet(t, runCommand(t, buildIndex(t), save(t, "3 Feb 1868", "At home")), [theirs]);
    expect(m.both).toEqual([]);
    applyOps(t, m.change.ops);
    expect([t.events.get(birth(t))!.date!.sort, t.events.get(birth(t))!.description]).toEqual([18680204, "At home"]);
  });
  it("tells what both changed", () => {
    const t = exampleTree(), theirs = act(t, save(t, "4 Feb 1868", ""));
    expect(meet(t, runCommand(t, buildIndex(t), save(t, "5 Feb 1868", "")), [theirs]).both).toEqual([{ id: birth(t), rows: [{ what: "Date", theirs: "4 Feb 1868", mine: "5 Feb 1868" }] }]);
    expect(meet(t, runCommand(t, buildIndex(t), { cmd: "event.remove", owner: { kind: "person", id: "p1" }, eventId: birth(t) }), [theirs]).both).toMatchObject([{ removed: "mine" }]);
  });
  it("lets two people add things to the same person", () => {
    const t = exampleTree(), theirs = act(t, fact("census", "Theirs"));
    expect(meet(t, runCommand(t, buildIndex(t), fact("residence", "Mine")), [theirs]).both).toEqual([]);
  });
});
