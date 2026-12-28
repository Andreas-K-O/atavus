import { describe, expect, it } from "vitest";
import {
  applyOps, buildIndex, buildProfile, emptyTree, parseDateInput, runCommand, checkTree,
  type EditCommand, type Event, type Person, type Tree,
} from "./index";

// a made-up family: Main Example (with a birth event, a cited name and a note), his wife, a shared census
function sample(): Tree {
  const t = emptyTree("t");
  const blank = { noteIds: [], citationIds: [], mediaRefs: [] };
  t.places.set("pl1", { id: "pl1", name: "Haugen", enclosedBy: [{ placeId: "pl2" }], ...blank });
  t.places.set("pl2", { id: "pl2", name: "Sunndal", enclosedBy: [], ...blank });
  t.events.set("eb", { id: "eb", type: "birth", date: parseDateInput("12 Mar 1880").value, placeId: "pl1", ...blank, noteIds: ["nev"] });
  t.events.set("ec", { id: "ec", type: "census", date: parseDateInput("1900").value, ...blank });
  t.notes.set("nev", { id: "nev", text: "Born at home" });
  t.notes.set("n1", { id: "n1", text: "A plain note", type: "Person Note" });
  t.citations.set("c1", { id: "c1", page: "p. 4", ...blank });
  t.persons.set("me", {
    id: "me", sex: "M", ...blank, noteIds: ["n1"],
    names: [{ given: "Main", surnames: [{ name: "Example" }], citationIds: ["c1"], raw: [{ tag: "_X", value: "kept", children: [] }] }],
    eventRefs: [{ eventId: "eb", role: "primary" }, { eventId: "ec", role: "primary" }],
    attributes: [{ type: "RIN", value: "MH:I1" }, { type: "Description", value: "Tall" }],
  });
  t.persons.set("wife", { id: "wife", sex: "F", ...blank, names: [{ given: "Wife", surnames: [] }], eventRefs: [{ eventId: "ec", role: "primary" }] });
  t.families.set("f1", { id: "f1", type: "married", fatherId: "me", motherId: "wife", children: [], eventRefs: [], ...blank });
  return t;
}

/** Run a command, apply it, and check the tree stays consistent. */
function run(t: Tree, cmd: EditCommand) {
  const ch = runCommand(t, buildIndex(t), cmd);
  applyOps(t, ch.ops);
  expect(checkTree(t).filter((p) => p.severity === "error")).toEqual([]);
  return ch;
}
// record order in a collection means nothing (an undone delete puts the record back at the end)
const snapshot = (t: Tree) => JSON.stringify(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v instanceof Map ? [...v].sort(([a], [b]) => (a < b ? -1 : 1)) : v])));

describe("parseDateInput", () => {
  const txt = (s: string) => parseDateInput(s).value?.text;
  it("reads the usual ways of writing a date", () => {
    expect(txt("12 Mar 1850")).toBe("12 MAR 1850");
    expect(txt("12 mars 1850")).toBe("12 MAR 1850");
    expect(txt("12.03.1850")).toBe("12 MAR 1850");
    expect(txt("1850-03-12")).toBe("12 MAR 1850");
    expect(txt("March 12, 1850")).toBe("12 MAR 1850");
    expect(txt("des. 1850")).toBe("DEC 1850");
    expect(txt("1850")).toBe("1850");
    expect(txt("1750/51")).toBe("1750/51");
  });
  it("reads modifiers and ranges, in English and Norwegian", () => {
    expect(txt("abt 1850")).toBe("ABT 1850");
    expect(txt("ca. 1850")).toBe("ABT 1850");
    expect(txt("~1850")).toBe("ABT 1850");
    expect(txt("før 1900")).toBe("BEF 1900");
    expect(txt("aft. 1 jan 1900")).toBe("AFT 1 JAN 1900");
    expect(txt("bet. 1850 and 1855")).toBe("BET 1850 AND 1855");
    expect(txt("mellom 1850 og 1855")).toBe("BET 1850 AND 1855");
    expect(txt("1850–1855")).toBe("BET 1850 AND 1855");
    expect(txt("fra 1850 til 1855")).toBe("FROM 1850 TO 1855");
    expect(txt("est. 1850")).toBe("EST 1850");
  });
  it("reads back what the app shows", () => {
    for (const shown of ["abt. 12 Mar 1850", "bet. 1850 and 1860", "from 1850 to 1860", "calc. 1850", "bef. Mar 1850"]) {
      expect(parseDateInput(shown).understood).toBe(true);
    }
  });
  it("keeps what it can't read as text, and rejects impossible dates", () => {
    expect(parseDateInput("the winter after the flood")).toMatchObject({ understood: false, value: { mod: "text" } });
    expect(parseDateInput("31 Feb 1850").understood).toBe(false);
    expect(parseDateInput("1860–1850").understood).toBe(false);
    expect(parseDateInput("  ")).toEqual({ understood: true });
    expect(parseDateInput("12 Mar 1850").value?.sort).toBe(18500312);
  });
});

describe("edit commands", () => {
  it("changes names but keeps their sources and import data", () => {
    const t = sample();
    const ch = run(t, { cmd: "person.update", personId: "me", names: [
      { index: 0, given: "Main Olav", surnames: [{ name: "Olsen", origin: "patronymic" }, { name: "Haugen", origin: "location", primary: true }] },
      { type: "married", given: "Main", surnames: [{ name: "Wed" }], date: "1905" },
    ] });
    const p = t.persons.get("me")!;
    expect(ch.label).toBe("Changed names of Main Olav Olsen Haugen");
    expect(p.names[0]).toMatchObject({ given: "Main Olav", citationIds: ["c1"], raw: [{ tag: "_X" }] });
    expect(p.names[1]).toMatchObject({ type: "married", date: { text: "1905" } });
    expect(() => runCommand(t, buildIndex(t), { cmd: "person.update", personId: "me", names: [] })).toThrow(/at least one name/);
  });

  it("adds, changes and removes an event, with a new place", () => {
    const t = sample();
    const add = run(t, { cmd: "event.save", owner: { kind: "person", id: "me" }, type: "occupation", description: "Farmer", date: "abt 1905",
      place: { name: "Nordgard", parentId: "pl2" } });
    expect(add.label).toBe("Added Occupation for Main Example");
    const ref = t.persons.get("me")!.eventRefs.at(-1)!;
    const ev = t.events.get(ref.eventId)!;
    expect(ev).toMatchObject({ type: "occupation", description: "Farmer", date: { mod: "about" } });
    expect(t.places.get(ev.placeId!)).toMatchObject({ name: "Nordgard", enclosedBy: [{ placeId: "pl2" }] });

    run(t, { cmd: "event.save", owner: { kind: "person", id: "me" }, eventId: ev.id, type: "occupation", description: "Smith", place: { id: "pl1" }, age: "25" });
    expect(t.events.get(ev.id)).toMatchObject({ description: "Smith", placeId: "pl1", date: { mod: "about" } }); // date untouched
    expect(t.persons.get("me")!.eventRefs.at(-1)!.age).toBe("25");

    const rm = run(t, { cmd: "event.remove", owner: { kind: "person", id: "me" }, eventId: ev.id });
    expect(rm.label).toBe("Removed Occupation from Main Example");
    expect(t.events.has(ev.id)).toBe(false);
  });

  it("removes an event's notes with it, but keeps an event someone else shares", () => {
    const t = sample();
    run(t, { cmd: "event.remove", owner: { kind: "person", id: "me" }, eventId: "eb" });
    expect(t.events.has("eb")).toBe(false);
    expect(t.notes.has("nev")).toBe(false);
    expect(t.places.has("pl1")).toBe(true); // places are shared records: kept
    run(t, { cmd: "event.remove", owner: { kind: "person", id: "me" }, eventId: "ec" });
    expect(t.events.has("ec")).toBe(true); // the wife is in the census too
  });

  it("edits details but keeps other programs' ids", () => {
    const t = sample();
    run(t, { cmd: "attributes.set", owner: { kind: "person", id: "me" }, attributes: [{ type: "Hair", value: "Red" }] });
    expect(t.persons.get("me")!.attributes).toEqual([{ type: "Hair", value: "Red" }, { type: "RIN", value: "MH:I1" }]);
  });

  it("writes a biography, made safe, and removes it when emptied", () => {
    const t = sample();
    const ch = run(t, { cmd: "note.save", owner: { kind: "person", id: "me" }, type: "Biography", format: "html",
      text: "<p>Grew up <b>here</b>.<script>bad()</script></p>" });
    expect(ch.label).toBe("Added biography to Main Example");
    const p = buildProfile(t, buildIndex(t), "me")!;
    expect(p.biography?.html).toBe("<p>Grew up <b>here</b>.</p>");
    expect(p.notes.map((n) => n.id)).toEqual(["n1"]);
    const rm = run(t, { cmd: "note.save", owner: { kind: "person", id: "me" }, noteId: p.biography!.id, format: "html", text: " " });
    expect(rm.label).toBe("Removed biography from Main Example");
    expect(t.notes.has(p.biography!.id)).toBe(false);
  });

  it("is undone exactly by applying it backwards", () => {
    const t = sample();
    const before = snapshot(t);
    const changes = [
      run(t, { cmd: "event.save", owner: { kind: "family", id: "f1" }, type: "marriage", date: "1905", place: { name: "Kirke" } }),
      run(t, { cmd: "person.update", personId: "me", sex: "U", names: [{ index: 0, given: "X", surnames: [] }] }),
      run(t, { cmd: "event.remove", owner: { kind: "person", id: "me" }, eventId: "eb" }),
      run(t, { cmd: "note.remove", owner: { kind: "person", id: "me" }, noteId: "n1" }),
    ];
    for (const ch of changes.reverse()) applyOps(t, ch.ops, "undo");
    expect(snapshot(t)).toBe(before);
  });

  it("refuses edits to things that are gone or not linked", () => {
    const t = sample();
    expect(() => runCommand(t, buildIndex(t), { cmd: "event.remove", owner: { kind: "person", id: "wife" }, eventId: "eb" })).toThrow(/not linked/);
    expect(() => runCommand(t, buildIndex(t), { cmd: "person.update", personId: "nobody", sex: "M" })).toThrow(/no longer exists/);
    expect(() => runCommand(t, buildIndex(t), { cmd: "event.save", owner: { kind: "person", id: "me" }, type: "custom" })).toThrow(/kind of fact/);
  });

  it("runs several commands as one change, undone in one step", () => {
    const t = sample();
    const before = snapshot(t);
    const ch = run(t, { cmd: "batch", commands: [
      { cmd: "person.update", personId: "me", names: [{ index: 0, given: "Main Q", surnames: [{ name: "Example" }] }] },
      { cmd: "event.save", owner: { kind: "person", id: "me" }, eventId: "eb", type: "birth", date: "13 Mar 1880" },
      { cmd: "event.save", owner: { kind: "person", id: "me" }, type: "death", date: "1950", place: { name: "Oslo" } },
    ] });
    expect(ch.label).toBe("Changed name of Main Q Example (and 2 more)");
    expect(t.events.get("eb")!.date?.text).toBe("13 MAR 1880");
    applyOps(t, ch.ops, "undo");
    expect(snapshot(t)).toBe(before);
    expect(() => runCommand(t, buildIndex(t), { cmd: "batch", commands: [{ cmd: "batch", commands: [] } as never] })).toThrow(/nested/);
    expect(() => runCommand(t, buildIndex(t), { cmd: "nonsense" } as never)).toThrow(/Unknown command/);
  });

  it("makes no change when nothing differs", () => {
    const t = sample();
    expect(runCommand(t, buildIndex(t), { cmd: "person.update", personId: "me", sex: "M" }).ops).toEqual([]);
  });
});

describe("profile stats", () => {
  it("counts family and lists what is missing", () => {
    const t = sample();
    const p = buildProfile(t, buildIndex(t), "me")!;
    expect(p.stats).toMatchObject({ partners: 1, children: 0, descendants: 0, ancestors: 0, facts: 2, missing: ["deathDate", "parents", "photo"], sources: 1 });
    expect(p.stats.places).toEqual([{ name: "Haugen, Sunndal", count: 1 }]);
    const census = p.events.find((e) => e.type === "census")!;
    expect(census.edit).toMatchObject({ owner: { kind: "person", id: "me" }, date: "1900", shared: 1 });
    expect(p.names[0]!.input).toEqual({ given: "Main", surnames: [{ name: "Example" }] });
    void (t.events.get("eb") as Event); void (t.persons.get("me") as Person);
  });
});
