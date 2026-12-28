import { describe, expect, it } from "vitest";
import { applyOps, buildIndex, buildProfile, placeChain, placeDetail, selectForExport, sourceDetail, checkTree, emptyTree, hasPrivate, hideLiving, markedRows, LEFT_OUT, runCommand, type DateValue, type EditCommand, type Tree } from "./index";

const rest = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] as { mediaId: string; private?: boolean }[] });
/** Families as father, mother, children ("" = not known); everyone is long dead. */
function tree(ids: string[], families: [string, string, string[]][]): Tree {
  const t = emptyTree("t");
  for (const id of ids) t.persons.set(id, { id, sex: "U", living: false, names: [{ given: id, surnames: [{ name: "Example" }] }], eventRefs: [], ...rest() });
  families.forEach(([a, b, kids], i) => t.families.set(`f${i}`, { id: `f${i}`, type: "married", ...(a && { fatherId: a }), ...(b && { motherId: b }), children: kids.map((personId) => ({ personId })), eventRefs: [], ...rest() }));
  return t;
}
const run = (t: Tree, c: EditCommand) => { const ch = runCommand(t, buildIndex(t), c); applyOps(t, ch.ops, "do"); return ch; };
const seen = (t: Tree, showLiving = true) => hideLiving(t, buildIndex(t), { year: 2026, showLiving }).tree;
const hide = (t: Tree, ...ids: string[]) => { for (const id of ids) t.persons.get(id)!.private = true; const s = seen(t); expect(checkTree(s)).toEqual([]); return { people: [...s.persons.keys()], families: s.families.size, s }; };

describe("someone private", () => {
  const family = () => tree(["gf", "gm", "a", "b", "c", "d"], [["gf", "gm", ["a", "d"]], ["a", "b", ["c"]]]);
  it("is gone when nobody loses a relative by it", () => {
    expect(hide(family(), "c")).toMatchObject({ people: ["gf", "gm", "a", "b", "d"], families: 2 });
    expect(hide(family(), "d").people).not.toContain("d");
    expect(hide(family(), "gf")).toMatchObject({ people: ["gm", "a", "b", "c", "d"], families: 2 });
    // a partner without parents or children
    expect(hide(tree(["a", "b"], [["a", "b", []]]), "b")).toMatchObject({ people: ["a"], families: 0 });
  });
  it("stays as someone unknown when the family hangs together by them", () => {
    const { people, s } = hide(family(), "a");
    expect(people).toContain("a");
    expect(s.persons.get("a")).toMatchObject({ names: [{ given: "", surnames: [] }] });
    expect(JSON.stringify(s.persons.get("a"))).not.toMatch(/private|living|Example/);
    // children of two marriages are half-siblings by them
    expect(hide(tree(["a", "b", "c", "d", "e"], [["a", "b", ["c"]], ["a", "d", ["e"]]]), "a").people).toContain("a");
    // children who would no longer be siblings
    expect(hide(tree(["a", "c", "e"], [["a", "", ["c", "e"]]]), "a").people).toContain("a");
  });
  it("is gone with a whole private branch", () => {
    expect(hide(family(), "a", "b", "c")).toMatchObject({ people: ["gf", "gm", "d"], families: 1 });
  });
  it("is taken out of what is written about others without a word", () => {
    const t = family();
    t.notes.set("n", { id: "n", text: "<p>Before.</p><p>With <b>c</b> Example.</p><p>After.</p>", format: "html" }); t.persons.get("b")!.noteIds.push("n");
    t.notes.set("only", { id: "only", text: "About c Example" }); t.persons.get("b")!.noteIds.push("only");
    const { s } = hide(t, "c");
    expect(s.notes.get("n")!.text).toBe("<p>Before.</p><p>After.</p>");
    expect(s.notes.has("only")).toBe(false);
    expect(JSON.stringify([...s.notes.values()])).not.toContain(LEFT_OUT);
  });
  it("who is living is only living to who may not see them", () => {
    const t = family(); Object.assign(t.persons.get("c")!, { living: true, private: true });
    expect(seen(t, false).persons.get("c")!.names[0]!.given).toBe("Living");
    expect(JSON.stringify(seen(t, false).persons.get("c"))).not.toContain("private");
    expect(seen(t).persons.has("c")).toBe(false);
  });
});

describe("setting and removing the mark", () => {
  const sample = () => {
    const t = tree(["a", "b"], []);
    t.events.set("e", { id: "e", type: "occupation", description: "Spy", ...rest() });
    t.persons.get("a")!.eventRefs.push({ eventId: "e", role: "primary" }); t.persons.get("b")!.eventRefs.push({ eventId: "e", role: "witness" });
    t.places.set("town", { id: "town", name: "Town", enclosedBy: [], ...rest() }); t.places.set("house", { id: "house", name: "House", enclosedBy: [{ placeId: "town" }], ...rest() }); t.events.get("e")!.placeId = "house";
    t.repositories.set("r", { id: "r", name: "Attic", ...rest() }); t.sources.set("s", { id: "s", title: "Letter", repositoryRefs: [{ repositoryId: "r" }], ...rest() });
    t.citations.set("c", { id: "c", sourceId: "s", page: "7", ...rest() }); t.persons.get("a")!.citationIds.push("c");
    t.persons.get("a")!.attributes = [{ type: "Eyes", value: "Blue" }];
    t.notes.set("n", { id: "n", text: "Text" }); t.persons.get("a")!.noteIds.push("n");
    t.media.set("m-0000001", { id: "m-0000001", originalPath: "x.jpg", ...rest() }); t.persons.get("a")!.mediaRefs.push({ mediaId: "m-0000001" });
    return t;
  };
  const cmds: [string, (on: boolean) => EditCommand, (t: Tree) => boolean][] = [
    ["a person", (on) => ({ cmd: "person.update", personId: "a", private: on }), (s) => s.persons.has("a")],
    ["a fact", (on) => ({ cmd: "event.save", owner: { kind: "person", id: "a" }, eventId: "e", type: "occupation", private: on }), (s) => s.events.has("e") && s.persons.get("b")!.eventRefs.length > 0],
    ["a note", (on) => ({ cmd: "note.save", owner: { kind: "person", id: "a" }, noteId: "n", text: "Text", format: "plain", private: on }), (s) => s.notes.has("n")],
    ["a detail", (on) => ({ cmd: "attributes.set", owner: { kind: "person", id: "a" }, attributes: [{ index: 0, type: "Eyes", value: "Blue", private: on }] }), (s) => !!s.persons.get("a")!.attributes?.length],
    ["a source", (on) => ({ cmd: "source.save", sourceId: "s", title: "Letter", private: on }), (s) => s.sources.has("s") && s.citations.has("c") && s.persons.get("a")!.citationIds.length > 0],
    ["an archive", (on) => ({ cmd: "repository.save", repositoryId: "r", name: "Attic", private: on }), (s) => s.repositories.has("r")],
    ["a place", (on) => ({ cmd: "place.save", placeId: "house", private: on }), (s) => s.places.has("house") && s.events.get("e")!.placeId === "house"],
    ["a photo", (on) => ({ cmd: "media.save", mediaId: "m-0000001", private: on }), (s) => s.media.has("m-0000001")],
  ];
  it.each(cmds)("on %s hides it, and off or undone shows it", (_, cmd, there) => {
    const t = sample();
    expect(hasPrivate(t)).toBe(false); expect(there(seen(t))).toBe(true);
    const change = run(t, cmd(true));
    expect(hasPrivate(t)).toBe(true); expect(there(seen(t))).toBe(false);
    applyOps(t, change.ops, "undo"); expect(there(seen(t))).toBe(true);
    run(t, cmd(true)); run(t, cmd(false));
    expect(hasPrivate(t)).toBe(false); expect(there(seen(t))).toBe(true);
  });
  it("everything marked is on the list, and nothing is private when all of it is taken off there", () => {
    const t = sample(), list = () => markedRows(t, buildIndex(t));
    expect(list()).toEqual([]);
    for (const [, cmd] of cmds) run(t, cmd(true));
    // only one use of them, or a part of a use, as Gramps has them
    const b = t.persons.get("b")!; b.eventRefs[0]!.private = true; b.eventRefs[0]!.attributes = [{ type: "Role", value: "Cook", private: true }];
    b.links = [{ personId: "a", relation: "Friend", private: true }]; t.citations.get("c")!.private = true; t.events.get("e")!.attributes = [{ type: "Pay", value: "5", private: true }];
    const rows = list();
    expect(rows.map((r) => [r.kind, r.what, r.on, r.personId])).toEqual([
      ["persons", "a Example", undefined, "a"], ["details", "Eyes: Blue", "a Example", "a"], ["links", "Friend: a Example", "b Example", "b"], ["events", "Occupation", "a Example", "a"], ["details", "Role: Cook", "b Example", "b"],
      ["details", "Pay: 5", "Occupation of a Example", "a"], ["places", "House, Town", undefined, undefined], ["sources", "Letter", undefined, undefined], ["citations", "Letter, 7", "a Example", "a"], ["repositories", "Attic", undefined, undefined], ["notes", "Text", "a Example", "a"], ["media", "x.jpg", "a Example", "a"],
    ]);
    const before = JSON.stringify([...t.persons]);
    expect(run(t, { cmd: "private.off", marks: [rows[1]!.id] }).label).toBe("Eyes of a Example is no longer private");
    // it says something else now: a mark that was on something is not taken off something else
    expect(() => run(t, { cmd: "private.off", marks: [rows[1]!.id] })).toThrow("changed");
    const ch = run(t, { cmd: "private.off", marks: list().map((r) => r.id) });
    expect(ch.label).toBe("11 things are no longer private"); expect([list(), hasPrivate(t)]).toEqual([[], false]);
    applyOps(t, ch.ops, "undo"); expect(list()).toHaveLength(11); expect(before).toContain('"private":true');
  });
  it("off also takes off a mark on one use of it, as Gramps has them", () => {
    const t = sample();
    t.persons.get("a")!.eventRefs[0]!.private = true; t.persons.get("a")!.mediaRefs[0]!.private = true;
    run(t, cmds[1]![1](false)); run(t, cmds.at(-1)![1](false));
    expect(hasPrivate(t)).toBe(false);
  });
  it("is left alone by an edit that says nothing about it", () => {
    const t = sample(); run(t, cmds[1]![1](true));
    run(t, { cmd: "event.save", owner: { kind: "person", id: "a" }, eventId: "e", type: "occupation", description: "Baker" });
    expect(t.events.get("e")).toMatchObject({ description: "Baker", private: true });
    for (const [, cmd] of cmds.slice(3, 7)) run(t, cmd(true));
    run(t, { cmd: "source.save", sourceId: "s", title: "Letters" }); run(t, { cmd: "place.save", placeId: "house", name: "The house" });
    run(t, { cmd: "attributes.set", owner: { kind: "person", id: "a" }, attributes: [{ index: 0, type: "Eyes", value: "Green" }] });
    expect(t.sources.get("s")).toMatchObject({ title: "Letters", private: true });
    expect(t.persons.get("a")!.attributes).toEqual([{ type: "Eyes", value: "Green", private: true }]);
  });
  it("shows on the pages of those who edit, and a private detail can be removed", () => {
    const t = sample(); for (const [, cmd] of cmds) run(t, cmd(true));
    const ix = buildIndex(t), a = buildProfile(t, ix, "a")!;
    expect(a.attributes).toMatchObject([{ value: "Blue", private: true }]); expect(a.sources[0]!.private).toBe(true);
    expect(sourceDetail(t, ix, "s")!.private).toBe(true); expect(placeDetail(t, ix, "house")).toMatchObject({ private: true, around: "Town" });
    run(t, { cmd: "attributes.set", owner: { kind: "person", id: "a" }, attributes: [] });
    expect(t.persons.get("a")!.attributes).toBeUndefined();
  });
});

describe("a private place", () => {
  const world = () => {
    const t = tree(["a"], []), place = (id: string, name: string, up: { placeId: string; date?: DateValue }[], priv?: true) => t.places.set(id, { id, name, enclosedBy: up, ...(priv && { private: true }), ...rest() });
    place("land", "Land", []); place("town", "Town", [{ placeId: "land" }]); place("street", "Street", [{ placeId: "town" }], true); place("flat", "Flat 2", [{ placeId: "street" }], true); place("shop", "Shop", [{ placeId: "street" }]);
    for (const at of ["flat", "shop", "land"]) { t.events.set(`e-${at}`, { id: `e-${at}`, type: "residence", placeId: at, ...rest() }); t.persons.get("a")!.eventRefs.push({ eventId: `e-${at}`, role: "primary" }); }
    return t;
  };
  const chains = (t: Tree) => ["flat", "shop", "land"].map((id) => placeChain(t, t.events.get(`e-${id}`)!.placeId).join(", "));
  it("is shown to others as the nearest place around it, and what lies in it moves up", () => {
    const t = world(), before = JSON.stringify([...t.places, ...t.events]);
    for (const s of [seen(t), selectForExport(t, { privateRecords: false }).tree]) {
      expect(chains(s)).toEqual(["Town, Land", "Shop, Town, Land", "Land"]);
      expect(JSON.stringify([...s.places.values()])).not.toMatch(/Street|Flat|private/); expect(checkTree(s)).toEqual([]);
    }
    expect(chains(selectForExport(t).tree)[0]).toBe("Flat 2, Street, Town, Land");
    expect(placeChain(t, "flat", true)).toEqual(["Town", "Land"]);
    expect(JSON.stringify([...t.places, ...t.events])).toBe(before);
  });
  it("without anything around it is no place at all", () => {
    const t = world(); t.places.get("town")!.private = true; t.places.get("land")!.private = true;
    expect(chains(seen(t))).toEqual(["", "Shop", ""]); expect(placeDetail(t, buildIndex(t), "flat")!.around).toBe("");
  });
  it("keeps when something lay there, and is not followed in circles", () => {
    const t = world(), date = { mod: "before", start: { y: 1900 }, text: "BEF 1900", sort: 19000000 } as DateValue;
    t.places.get("shop")!.enclosedBy = [{ placeId: "street", date }];
    expect(seen(t).places.get("shop")!.enclosedBy).toEqual([{ placeId: "town", date }]);
    t.places.get("town")!.private = true; t.places.get("town")!.enclosedBy = [{ placeId: "street" }];
    expect(chains(seen(t))[1]).toBe("Shop");
  });
  it("merged into another keeps the mark", () => {
    const t = world(); t.places.set("same", { id: "same", name: "Flat 2", enclosedBy: [{ placeId: "town" }], ...rest() });
    run(t, { cmd: "place.merge", keepId: "same", mergeId: "flat" }); expect(t.places.get("same")!.private).toBe(true);
  });
});
