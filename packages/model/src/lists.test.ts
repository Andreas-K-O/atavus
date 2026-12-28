import { describe, expect, it } from "vitest";
import {
  buildIndex, buildSearchIndex, emptyTree, eventRows, familyRows, graphFromTree, nameMatcher, noteDetail, notePlain, noteRows, parseDateInput, peopleRows, searchNames, searchNotes,
  selectForExport, type Event, type Tree,
} from "./index";

const none = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] as { mediaId: string }[] });
function sample(): Tree {
  const t = emptyTree("Made up");
  const date = (s: string) => (parseDateInput(s) as { value?: Event["date"] }).value ?? (parseDateInput(s) as unknown as Event["date"]);
  const ev = (id: string, type: Event["type"], extra: Partial<Event> = {}) => t.events.set(id, { id, type, ...none(), ...extra });
  const person = (id: string, given: string, sur: string, events: [string, "primary" | "witness"][] = []) =>
    t.persons.set(id, { id, sex: "U", names: [{ given, surnames: [{ name: sur }] }], eventRefs: events.map(([eventId, role]) => ({ eventId, role })), ...none() });
  t.places.set("no", { id: "no", name: "Norway", enclosedBy: [], ...none() });
  t.places.set("dal", { id: "dal", name: "Dale", enclosedBy: [{ placeId: "no" }], ...none() });
  ev("b1", "baptism", { date: date("12 Mar 1850"), placeId: "dal", citationIds: ["c1"] });
  ev("m1", "marriage", { date: date("1875"), placeId: "no" });
  ev("d1", "divorce", { date: date("1880") });
  ev("r1", "residence", { date: { mod: "text", text: "last winter", sort: 0 }, description: "Farm hand" });
  person("a", "Kari", "Olsdatter", [["b1", "primary"], ["r1", "primary"]]);
  person("b", "Christian", "Olsen", [["r1", "witness"]]);
  person("c", "Åse", "Lien");
  t.persons.get("a")!.names.push({ given: "Kari", surnames: [{ name: "Lien" }], type: "married", citationIds: ["c1", "c2"] });
  t.families.set("f", { id: "f", type: "married", fatherId: "b", motherId: "a", children: [{ personId: "c" }], eventRefs: [{ eventId: "m1", role: "family" }, { eventId: "d1", role: "family" }], ...none() });
  t.sources.set("s", { id: "s", title: "Church book", repositoryRefs: [], ...none() });
  for (const id of ["c1", "c2"]) t.citations.set(id, { id, sourceId: "s", ...none() });
  t.notes.set("n1", { id: "n1", text: "<p>She moved to <b>D</b>ale &amp; stayed.</p><p>Second part</p>", type: "Life" });
  t.notes.set("n2", { id: "n2", text: `${"word ".repeat(100)}needle at the end` });
  t.persons.get("a")!.noteIds.push("n1");
  t.citations.get("c1")!.noteIds.push("n1");
  return t;
}

describe("names as Norwegian records spell them", () => {
  const as = (q: string, name: string, similar = true) => nameMatcher(q, similar)(name);
  it("grades the match", () => {
    expect([as("ol", "Kari Olsen"), as("sen", "Kari Olsen"), as("kristian", "Christian Olsen"), as("olsen", "Kari Olsdatter")]).toEqual([0, 1, 2, 3]);
    expect([as("åse", "Aase Lien"), as("bjorn", "Bjørn Lien"), as("Olsdatter", "Kari Olsdtr"), as("hansdatter", "Ola Hansen"), as("johannessen", "Kari Johannesdatter")]).toEqual([2, 2, 2, 3, 3]);
  });
  it("needs every word, and keeps different names apart", () => {
    expect(as("kristian olsen", "Christian Olsdatter")).toBe(3);
    expect([as("kari nilsen", "Kari Olsen"), as("larsen", "Lars Lien"), as("olsen", "Ole Lien"), as("hansen", "Hans Jensen")]).toEqual([undefined, undefined, undefined, undefined]);
    expect(as("kristian", "Christian", false)).toBeUndefined();
    expect(as("", "Anyone")).toBe(0);
  });
  it("puts names written as typed first", () => {
    const ix = buildSearchIndex(graphFromTree(sample()));
    expect(searchNames(ix, "olsen")).toEqual([{ id: "b", match: 0 }, { id: "a", match: 3 }]);
    expect(searchNames(ix, "kristian")).toEqual([{ id: "b", match: 2 }]);
    expect(searchNames(ix, " ")).toEqual([]);
  });
});

describe("list rows", () => {
  const t = sample(), ix = buildIndex(t);
  it("people: baptism when there is no birth, other names, sources counted once", () => {
    const { places, rows } = peopleRows(t, ix);
    const a = rows.find((r) => r.id === "a")!;
    expect(a).toMatchObject({ other: "Kari Lien", born: { date: "bapt. 12 Mar 1850", sort: 18500312 }, sources: 2, facts: 2, notes: 1, photos: 0, living: false });
    expect(places[a.born!.place!]).toBe("Dale, Norway");
    expect(rows.find((r) => r.id === "c")!.born).toBeUndefined();
  });
  it("families and events: when, where, who", () => {
    const f = familyRows(t);
    expect(f.rows).toEqual([{ id: "f", type: "Married", married: { date: "1875", sort: 18750000, place: 0 }, ended: "Divorce 1880", sources: 0 }]);
    const e = new Map(eventRows(t, ix).rows.map((r) => [r.id, r]));
    expect(e.get("m1")).toMatchObject({ kind: "Marriage", who: ["b", "a"], others: 0 });
    expect(e.get("r1")).toMatchObject({ kind: "Residence", date: "last winter", unread: true, who: ["a"], others: 1, text: "Farm hand" });
    expect(e.get("r1")!.sort).toBeUndefined();
  });
  it("notes: plain text, where they are used, and searching all of it", () => {
    expect(notePlain("a < b & c\n\nd")).toBe("a < b & c d");
    expect(notePlain("S&oslash;r&Oslash;st&#229;s &amp; &unknown; <b>&aelig;</b>")).toBe("SørØstås & &unknown; æ");
    const [n1, n2] = noteRows(t, ix);
    expect(n1).toMatchObject({ start: "She moved to Dale & stayed. Second part", type: "Life", uses: 2 });
    expect(n1!.on).toEqual([{ label: "Kari Olsdatter", personId: "a" }, { label: "Source for Kari Olsdatter", personId: "a" }]);
    expect([n2!.uses, n2!.start.length]).toEqual([0, 201]);
    expect(searchNotes(t, "DALE second").map((h) => h.id)).toEqual(["n1"]);
    expect(searchNotes(t, "needle")[0]!.hit).toMatch(/^….*needle at the end$/);
    expect(searchNotes(t, "")).toEqual([]);
    expect(noteDetail(t, ix, "n1")!.html).toContain("<b>D</b>ale");
  });
  it("exports exactly the people chosen", () => {
    const r = selectForExport(t, { scope: { kind: "people", ids: ["a", "b", "nobody"] } });
    expect([[...r.tree.persons.keys()].sort(), r.tree.families.get("f")!.children]).toEqual([["a", "b"], []]);
  });
});
