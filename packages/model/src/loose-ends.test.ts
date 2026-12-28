import { describe, expect, it } from "vitest";
import {
  applyOps, buildIndex, buildProfile, buildSearchIndex, checkTree, dataProblems, emptyTree, graphFromTree, mediaDetail, noteDetail, personPlaces, placeDetail, runCommand, searchNames, withPlaces,
  type EditCommand, type Person, type Tree,
} from "./index";

// made-up people: Nils, Anna and Per Sample; the farm Lillevik; a photo; notes
const blank = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] });
function sample(): Tree {
  const t = emptyTree("t");
  const add = (id: string, given: string, surname: string, sex: Person["sex"]) => t.persons.set(id, { id, sex, ...blank(), names: [{ given, surnames: [{ name: surname }] }], eventRefs: [] });
  add("nils", "Nils", "Sample", "M"); add("anna", "Anna", "Tester", "F"); add("per", "Per", "Lillevik", "M"); add("kid", "Karl", "Sample", "M");
  t.sources.set("s1", { id: "s1", title: "Book", repositoryRefs: [], ...blank() });
  t.citations.set("c1", { id: "c1", sourceId: "s1", page: "p. 1", ...blank() });
  t.places.set("farm", { id: "farm", name: "Lillevik", altNames: [{ name: "Litlevik" }], enclosedBy: [{ placeId: "land" }], ...blank() });
  t.places.set("land", { id: "land", name: "Someland", enclosedBy: [], ...blank() });
  t.events.set("res", { id: "res", type: "residence", placeId: "farm", ...blank() });
  t.persons.get("nils")!.eventRefs.push({ eventId: "res", role: "primary" });
  t.persons.get("nils")!.attributes = [{ type: "RIN", value: "77" }, { type: "Height", value: "180", citationIds: ["c1"] }, { type: "Secret", value: "x", private: true }];
  t.media.set("m", { id: "m", title: "At home", originalPath: "a.jpg", ...blank() } as never);
  t.notes.set("n", { id: "n", text: "First words" });
  t.places.get("farm")!.noteIds.push("n"); t.persons.get("anna")!.noteIds.push("n");
  return t;
}
function run(t: Tree, cmd: EditCommand) {
  const ch = runCommand(t, buildIndex(t), cmd);
  applyOps(t, ch.ops);
  expect(checkTree(t).filter((p) => p.severity === "error")).toEqual([]);
  return ch;
}

describe("sources on details, photos and places", () => {
  it("adds one, shows it, and takes it off", () => {
    const t = sample(), ix = () => buildIndex(t);
    for (const [target, label] of [[{ kind: "media", id: "m" }, "“At home”"], [{ kind: "place", id: "farm" }, "Lillevik"], [{ kind: "person", id: "nils", attributeIndex: 1 }, "Height of Nils Sample"]] as const)
      expect(run(t, { cmd: "citation.save", target, source: { id: "s1" }, page: "p. 2" }).label).toBe(`Added “Book” as a source for ${label}`);
    const media = mediaDetail(t, ix(), "m")!, place = placeDetail(t, ix(), "farm")!, height = buildProfile(t, ix(), "nils")!;
    expect(media.sources).toMatchObject([{ title: "Book", page: "p. 2", on: [{ target: { kind: "media", id: "m" } }] }]);
    expect(place.sources).toHaveLength(1);
    expect(height.attributes).toEqual([{ type: "Height", value: "180", cites: [1, 2], index: 1 }, { type: "Secret", value: "x", private: true, cites: [], index: 2 }]);
    expect(height.sources[0]!.on[0]!.target).toEqual({ kind: "person", id: "nils", attributeIndex: 1 });
    for (const s of [media.sources[0]!, place.sources[0]!, height.sources[0]!, height.sources[1]!]) run(t, { cmd: "citation.remove", target: s.on[0]!.target, citationId: s.citationId });
    expect(t.citations.size).toBe(0);
    expect(t.media.get("m")!.citationIds).toEqual([]);
    expect("citationIds" in t.persons.get("nils")!.attributes![1]!).toBe(false);
  });
  it("keeps what isn't shown when the details are edited", () => {
    const t = sample();
    run(t, { cmd: "attributes.set", owner: { kind: "person", id: "nils" }, attributes: buildProfile(t, buildIndex(t), "nils")!.attributes.map(({ type, index }) => ({ type, value: "181", index })) });
    expect(t.persons.get("nils")!.attributes).toEqual([{ type: "Height", value: "181", citationIds: ["c1"] }, { type: "Secret", value: "181", private: true }, { type: "RIN", value: "77" }]);
  });
});

describe("a note from the list", () => {
  it("is changed wherever it is used, and removed from all of it", () => {
    const t = sample();
    expect(noteDetail(t, buildIndex(t), "n")).toMatchObject({ text: "First words", uses: 2 });
    expect(run(t, { cmd: "note.save", noteId: "n", type: "Research", text: "Other words", format: "plain" }).label).toMatch(/^Changed note of /);
    expect(t.notes.get("n")).toEqual({ id: "n", type: "Research", text: "Other words" });
    run(t, { cmd: "note.remove", noteId: "n" });
    expect([t.notes.size, t.places.get("farm")!.noteIds, t.persons.get("anna")!.noteIds]).toEqual([0, [], []]);
    expect(() => run(t, { cmd: "note.save", text: "x", format: "plain" })).toThrow("Say what the note is about");
  });
});

describe("searching by farm", () => {
  it("finds who lived there, after those with the name", () => {
    const t = sample(), ix = withPlaces(buildSearchIndex(graphFromTree(t)), personPlaces(t));
    const found = (q: string) => searchNames(ix, q).map((h) => [h.id, h.place]);
    expect(found("lillevik")).toEqual([["per", undefined], ["nils", "Lillevik"]]);
    expect(found("Nils Lillevik")).toEqual([["nils", "Lillevik"]]);
    expect(found("litlevik")).toEqual([["nils", "Lillevik"]]);
    expect(found("Anna Lillevik")).toEqual([]);
    expect(found("Someland")).toEqual([]);
    expect(found("nils")).toEqual([["nils", undefined]]);
    // also when the list is full of people with the name
    for (let i = 0; i < 9; i++) t.persons.set(`l${i}`, { ...t.persons.get("per")!, id: `l${i}`, eventRefs: [] });
    const full = searchNames(withPlaces(buildSearchIndex(graphFromTree(t)), personPlaces(t)), "lillevik", 6);
    expect([full.length, full.at(-1)!.id, full.filter((h) => h.place).length]).toEqual([6, "nils", 1]);
  });
  it("says where the place is when another has the same name", () => {
    const t = sample();
    t.places.set("land2", { id: "land2", name: "Otherland", enclosedBy: [], citationIds: [], noteIds: [], mediaRefs: [] });
    t.places.set("farm2", { id: "farm2", name: "Lillevik", enclosedBy: [{ placeId: "land2" }], citationIds: [], noteIds: [], mediaRefs: [] });
    t.events.set("e2", { id: "e2", type: "residence", placeId: "farm2", citationIds: [], noteIds: [], mediaRefs: [] });
    t.persons.get("anna")!.eventRefs.push({ eventId: "e2", role: "primary" });
    const ix = withPlaces(buildSearchIndex(graphFromTree(t)), personPlaces(t));
    expect(searchNames(ix, "lillevik").flatMap((h) => h.place ?? []).sort()).toEqual(["Lillevik, Otherland", "Lillevik, Someland"]);
  });
});

describe("lost letters", () => {
  const texts = (t: Tree, ...s: string[]) => s.forEach((text, i) => t.notes.set(`x${i}`, { id: `x${i}`, text }));
  it("are put back where the word is written in full elsewhere", () => {
    const t = sample();
    texts(t, "Søren kom til gården. Søren!", "S\ufffdren og B\ufffd\ufffdt", "Båt. ZQ\ufffdX", "S\ufffdREN, \ufffdrsta by");
    t.places.get("land")!.name = "Ørsta";
    const p = dataProblems(t, buildIndex(t)).filter((x) => x.kind === "lost-letters");
    expect(p.map((x) => [x.id, x.byHand ?? false, x.detail])).toEqual([
      ["x1", false, "Note: S\ufffdren → Søren, B\ufffd\ufffdt → Båt"], ["x2", true, expect.stringContaining("ZQ\ufffdX")], ["x3", false, "Note: S\ufffdREN → SØREN, \ufffdrsta → Ørsta"],
    ]);
    run(t, { cmd: "data.fix", kind: "lost-letters" });
    expect(["x1", "x2", "x3"].map((id) => t.notes.get(id)!.text)).toEqual(["Søren og Båt", "Båt. ZQ\ufffdX", "SØREN, Ørsta by"]);
    expect(() => run(t, { cmd: "data.fix", kind: "lost-letters" })).toThrow("Nothing to fix");
  });
  it("are left alone when two words fit", () => {
    const t = sample();
    texts(t, "bær og bår", "b\ufffdr");
    expect(dataProblems(t, buildIndex(t)).find((x) => x.kind === "lost-letters")).toMatchObject({ byHand: true });
  });
});
