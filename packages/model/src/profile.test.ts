import { describe, expect, it } from "vitest";
import { buildIndex, buildProfile, emptyTree, type DateValue, type Event, type Family, type Person, type Sex, type Tree } from "./index";

const date = (y: number, m?: number, d?: number): DateValue =>
  ({ mod: "exact", start: { y, m, d }, text: "", sort: y * 10000 + (m ?? 0) * 100 + (d ?? 0) });

let n = 0;
function event(t: Tree, type: Event["type"], d?: DateValue, extra: Partial<Event> = {}): Event {
  const e: Event = { id: `e${++n}`, type, noteIds: [], citationIds: [], mediaRefs: [], ...extra };
  if (d) e.date = d;
  t.events.set(e.id, e);
  return e;
}
function person(t: Tree, id: string, given: string, sex: Sex, birth?: DateValue, death?: DateValue): Person {
  const p: Person = { id, sex, names: [{ given, surnames: [{ name: "Example" }] }], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] };
  if (birth) p.eventRefs.push({ eventId: event(t, "birth", birth).id, role: "primary" });
  if (death) p.eventRefs.push({ eventId: event(t, "death", death).id, role: "primary" });
  t.persons.set(id, p);
  return p;
}
function family(t: Tree, id: string, fatherId: string, motherId: string, kids: string[]): Family {
  const f: Family = { id, type: "married", fatherId, motherId, children: kids.map((personId) => ({ personId })), eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] };
  t.families.set(id, f);
  return f;
}

function sample() {
  const t = emptyTree("t");
  person(t, "gf", "Grandad", "M", date(1850), date(1925, 3, 1));
  person(t, "gm", "Grandma", "F", date(1855), date(1870));
  const me = person(t, "me", "Main", "M", date(1880, 5, 10), date(1950));
  person(t, "sis", "Sister", "F", date(1882));
  person(t, "wife", "Wife", "F", date(1885), date(1940, 1, 1));
  person(t, "son", "Son", "M", date(1910, 2, 2));
  family(t, "f0", "gf", "gm", ["me", "sis"]);
  const f1 = family(t, "f1", "me", "wife", ["son"]);
  f1.eventRefs.push({ eventId: event(t, "marriage", date(1908, 6, 1)).id, role: "family" });
  // sources: one on the person, one on an occupation, shared with the name
  t.sources.set("s1", { id: "s1", title: "Parish register", repositoryRefs: [], noteIds: [], citationIds: [], mediaRefs: [] });
  t.citations.set("c1", { id: "c1", sourceId: "s1", page: "p. 12", confidence: 4, noteIds: ["n3"], citationIds: [], mediaRefs: [] });
  t.citations.set("c2", { id: "c2", sourceId: "s1", page: "p. 40", noteIds: [], citationIds: [], mediaRefs: [] });
  me.citationIds.push("c1");
  me.names[0]!.citationIds = ["c2"];
  me.eventRefs.push({ eventId: event(t, "occupation", date(1905), { description: "Farmer", citationIds: ["c2"] }).id, role: "primary" });
  // MyHeritage bookkeeping
  me.eventRefs.push({ eventId: event(t, "custom", date(2010), { customType: "_UPD" }).id, role: "primary" });
  me.attributes = [{ type: "RIN", value: "MH:I1" }, { type: "Description", value: "Tall" }];
  t.notes.set("n1", { id: "n1", text: "<p>Hello <b>there</b></p><script>x()</script>", type: "Person Note" });
  t.notes.set("n2", { id: "n2", text: "Imported", type: "GEDCOM import" });
  t.notes.set("n3", { id: "n3", text: "Copied from the book", type: "Source text" });
  me.noteIds.push("n1", "n2");
  me.ref = "I0001";
  return t;
}

describe("buildProfile", () => {
  const t = sample();
  const p = buildProfile(t, buildIndex(t), "me")!;

  it("summarises the person", () => {
    expect(p.person).toMatchObject({ id: "me", name: "Main Example", years: "1880–1950" });
    expect(p.living).toBe(false);
    expect(p.birth?.date).toBe("10 May 1880");
  });

  it("builds a timeline with family and relatives' events in their lifetime", () => {
    // ages from the birth, 10 May 1880; "abt." when a date has no month
    expect(p.events.map((e) => [e.label, e.kind, e.age ?? ""])).toEqual([
      ["Birth", "own", ""],
      ["Occupation", "own", "abt. 25"],
      ["Marriage", "family", "28"],
      ["Birth of son", "relative", "29"],
      ["Death of father", "relative", "44"],
      ["Death of wife", "relative", "59"],
      ["Death", "own", "abt. 70"],
    ]);
    // the mother died (1870) before the person was born: left out
    expect(p.events.find((e) => e.label === "Death of mother")).toBeUndefined();
    expect(p.events.find((e) => e.label === "Marriage")!.relative?.relation).toBe("wife");
  });

  it("numbers sources in order of first use and points facts at them", () => {
    expect(p.cites).toEqual([1]);
    expect(p.names[0]!.cites).toEqual([2]);
    expect(p.events.find((e) => e.label === "Occupation")).toMatchObject({ description: "Farmer", cites: [2] });
    expect(p.sources.map((s) => [s.n, s.title, s.page, s.confidence ?? ""])).toEqual([[1, "Parish register", "p. 12", "Very high"], [2, "Parish register", "p. 40", ""]]);
    expect(p.sources[0]!.notes[0]!.html).toBe("<p>Copied from the book</p>");
  });

  it("lists family", () => {
    expect(p.parents[0]).toMatchObject({ father: { id: "gf" }, mother: { id: "gm" }, siblings: [{ id: "sis" }] });
    expect(p.families[0]).toMatchObject({ type: "Married", partner: { id: "wife" }, children: [{ id: "son" }] });
  });

  it("keeps notes safe and import logs apart", () => {
    expect(p.notes.map((x) => x.html)).toEqual(["<p>Hello <b>there</b></p>"]);
    expect(p.importNotes).toHaveLength(1);
  });

  it("moves bookkeeping out of the facts", () => {
    expect(p.attributes.map((a) => a.type)).toEqual(["Description"]);
    expect(p.technical.map((x) => x.label)).toEqual(["Gramps ID", "_UPD", "RIN"]);
    expect(p.events.some((e) => e.label === "_UPD")).toBe(false);
  });
});
