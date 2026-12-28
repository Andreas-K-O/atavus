import { afterEach, describe, expect, it } from "vitest";
import {
  applyOps, buildIndex, checkTree, dataProblems, DATE_FORMATS, dateText, emptyTree, findText, livingPeople, missingPlaces, parseDateInput, runCommand, setDateFormat, setTreeCountry, suggestDate, unreadDates,
  type DateFormat, type EditCommand, type Event, type Tree,
} from "./index";

const none = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] as { mediaId: string }[] });
const make = () => {
  const t = emptyTree("Made up");
  const event = (id: string, type: Event["type"], extra: Partial<Event> & { on?: string } = {}) => {
    const { on, ...rest } = extra;
    t.events.set(id, { id, type, ...none(), ...rest });
    if (on) (t.persons.get(on) ?? t.families.get(on))!.eventRefs.push({ eventId: id, role: t.persons.has(on) ? "primary" : "family" });
  };
  const person = (id: string, given = id, name = "Lien") => t.persons.set(id, { id, sex: "U", names: [{ given, surnames: [{ name }] }], eventRefs: [], ...none() });
  const place = (id: string, name: string, inside?: string) => t.places.set(id, { id, name, enclosedBy: inside ? [{ placeId: inside }] : [], ...none() });
  const family = (id: string, fatherId?: string, motherId?: string, ...kids: string[]) =>
    t.families.set(id, { id, type: "married", fatherId, motherId, children: kids.map((personId) => ({ personId })), eventRefs: [], ...none() });
  return { t, event, person, place, family };
};
/** Do it, check the tree, and check that undoing gives back the same tree. */
function run(t: Tree, cmd: EditCommand) {
  const all = () => JSON.stringify([t.persons, t.families, t.events, t.places, t.notes, t.citations, t.media, t.sources].map((m) => [...(m as Map<string, unknown>)].sort(([a], [b]) => a.localeCompare(b))));
  const before = all();
  const ch = runCommand(t, buildIndex(t), cmd);
  applyOps(t, ch.ops, "undo"); applyOps(t, ch.ops); applyOps(t, ch.ops, "undo");
  expect(all()).toBe(before);
  applyOps(t, ch.ops);
  return ch;
}
const date = (s: string) => parseDateInput(s).value!;
const text = (s: string) => ({ mod: "text" as const, text: s, sort: 0 });

describe("find and replace", () => {
  const sample = () => {
    const m = make();
    m.person("a", "Kari", "Haugen"); m.person("b", "Ola", "Haugenes");
    m.place("p", "Haugen");
    m.event("e", "occupation", { on: "a", description: "Farmer at haugen" });
    m.t.notes.set("html", { id: "html", text: '<p class="Haugen">S&oslash;r <b>Haugen</b> &amp; Haugen</p>' });
    m.t.notes.set("styled", { id: "styled", text: "At Haugen farm", styles: [{ name: "bold", ranges: [[3, 9]] }, { name: "italic", ranges: [[10, 14]] }] });
    m.t.persons.get("a")!.noteIds.push("html", "styled");
    return m.t;
  };
  const areas = ["names", "places", "facts", "sources", "notes", "media"] as const;
  it("finds in every kind of text, but not in tags", () => {
    const t = sample(), ix = buildIndex(t);
    const r = findText(t, ix, { find: "haugen", in: [...areas] });
    expect(r).toMatchObject({ fields: 6, times: 7, byArea: { names: 2, places: 1, facts: 1, notes: 2 } });
    expect(findText(t, ix, { find: "Haugen", matchCase: true, whole: true, in: ["names", "facts"] }).hits.map((h) => h.key)).toEqual(["persons:a:names.0.surnames.0"]);
    expect(r.hits.find((h) => h.key === "notes:html:text")).toMatchObject({ found: "Haugen", times: 2, on: { personId: "a" } });
    expect(findText(t, ix, { find: "sør", in: ["notes"] }).hits[0]).toMatchObject({ found: "Sør" });
    expect(findText(t, ix, { find: "oslash", in: ["notes"] }).fields).toBe(0);
    expect(findText(t, ix, { find: "r", whole: true, in: ["notes"] }).fields).toBe(0);
    expect(findText(t, ix, { find: "& H", in: ["notes"] }).fields).toBe(1);
  });
  it("replaces as one change, keeping tags and formatting, and leaves out what was unticked", () => {
    const t = sample();
    const ch = run(t, { cmd: "text.replace", find: "Haugen", replace: "Dal & Co", whole: true, in: [...areas], skip: ["places:p:name"] });
    expect(ch.label).toBe("Replaced “Haugen” with “Dal & Co” in 4 texts");
    expect(t.notes.get("html")!.text).toBe('<p class="Haugen">S&oslash;r <b>Dal &amp; Co</b> &amp; Dal &amp; Co</p>');
    expect(t.notes.get("styled")).toMatchObject({ text: "At Dal & Co farm", styles: [{ ranges: [[3, 11]] }, { ranges: [[12, 16]] }] });
    expect([t.places.get("p")!.name, t.persons.get("b")!.names[0]!.surnames[0]!.name]).toEqual(["Haugen", "Haugenes"]);
  });
  it("takes signs as they are, and won't empty a place", () => {
    const m = make(); m.place("p", "A.B (x)");
    run(m.t, { cmd: "text.replace", find: ".B (", replace: "$&", in: ["places"] });
    expect(m.t.places.get("p")!.name).toBe("A$&x)");
    expect(() => runCommand(m.t, buildIndex(m.t), { cmd: "text.replace", find: "A$&x)", replace: "", in: ["places"] })).toThrow(/empty/);
  });
});

describe("dates that can't be read", () => {
  it("suggests a reading", () => {
    const s = (x: string) => { const r = suggestDate(x); return r && (r.loses ? `${r.date} *` : r.date); };
    expect(["", " ? ", "1850?", "(1850)", "18/3-1850", "00.03.1850", "1850-00-00", "1850s", "1850-årene", "1850-55", "1850 eller 1851", "1850 ca."].map(s))
      .toEqual(["", "", "abt. 1850", "1850", "18 Mar 1850", "Mar 1850", "1850", "bet. 1850 and 1859", "bet. 1850 and 1859", "bet. 1850 and 1855", "bet. 1850 and 1851", "abt. 1850"]);
    expect(["FROM ABT 1850 TO 9 DEC 1860", "winter of 1850", "long ago"].map(s)).toEqual(["from 1850 to 9 Dec 1860 *", "abt. 1850 *", undefined]);
  });
  it("fixes and removes them together, and refuses what it can't read", () => {
    const m = make(); m.person("a");
    m.event("e", "birth", { on: "a", date: text("18/3-1850") }); m.event("f", "death", { on: "a", date: text("") });
    m.t.persons.get("a")!.names[0]!.date = text("1870?");
    expect(unreadDates(m.t, buildIndex(m.t)).map((d) => [d.c, d.suggestion?.date])).toEqual([["events", "18 Mar 1850"], ["events", ""], ["persons", "abt. 1870"]]);
    expect(() => runCommand(m.t, buildIndex(m.t), { cmd: "dates.fix", fixes: [{ c: "events", id: "e", date: "sometime" }] })).toThrow(/can't be read/);
    run(m.t, { cmd: "dates.fix", fixes: [{ c: "events", id: "e", date: "18 Mar 1850" }, { c: "events", id: "f", date: "" }, { c: "persons", id: "a", name: 0, date: "abt. 1870" }] });
    expect([m.t.events.get("e")!.date!.sort, m.t.events.get("f")!.date]).toEqual([18500318, undefined]);
    expect(unreadDates(m.t, buildIndex(m.t))).toEqual([]);
    expect(() => runCommand(m.t, buildIndex(m.t), { cmd: "dates.fix", fixes: [{ c: "events", id: "e", date: "" }] })).toThrow(/changed meanwhile/);
  });
});

describe("facts without a place", () => {
  const sample = () => {
    const m = make();
    m.place("no", "Norway"); m.place("dal", "Dale", "no"); m.place("vik", "Vik");
    for (const id of ["a", "b", "c", "d"]) m.person(id);
    m.family("f", undefined, "d", "a", "b", "c");
    m.event("a1", "birth", { on: "a", placeId: "dal" }); m.event("b1", "birth", { on: "b", placeId: "dal" }); m.event("c1", "birth", { on: "c" });
    m.event("a2", "death", { on: "a", placeId: "vik", date: date("1900") }); m.event("a3", "burial", { on: "a", date: date("1900") });
    m.event("b2", "residence", { on: "b", description: "Vik" }); m.event("b3", "education", { on: "b", description: "The school" });
    m.event("c3", "education", { on: "c", description: "the school ", placeId: "vik" });
    m.event("a4", "education", { on: "a", description: "The School", placeId: "vik" });
    m.event("d1", "death", { on: "d" }); m.event("d2", "custom", { on: "d", customType: "_UPD", description: "x" }); m.event("d3", "occupation", { on: "d", description: "Smith" });
    return m.t;
  };
  it("suggests a place with a reason, and leaves out what can't have one", () => {
    const t = sample(), r = missingPlaces(t, buildIndex(t));
    expect(Object.fromEntries(r.rows.map((x) => [x.id, x.hint && `${x.hint.why}: ${r.places[x.hint.place]!.chain}`])))
      .toEqual({ c1: "siblings: Dale, Norway", a3: "burial: Vik", b2: "text-is-place: Vik", b3: "same-text: Vik", d3: undefined });
    expect([r.bare, r.technical]).toEqual([1, 1]);
  });
  it("fills in several at once", () => {
    const t = sample();
    expect(run(t, { cmd: "places.fill", sets: [{ place: { id: "dal" }, eventIds: ["c1"] }, { place: { name: "New farm", parentId: "no" }, eventIds: ["a3", "d3"] }] }).label).toBe("Gave 3 facts a place");
    expect(t.places.get(t.events.get("d3")!.placeId!)).toMatchObject({ name: "New farm", enclosedBy: [{ placeId: "no" }] });
    expect(() => runCommand(t, buildIndex(t), { cmd: "places.fill", sets: [{ place: { id: "dal" }, eventIds: ["a1"] }] })).toThrow(/has a place now/);
  });
});

describe("data checker", () => {
  it("removes dead links and nothing else", () => {
    const m = make(); m.person("a"); m.person("b"); m.family("f", "a", "gone", "b", "gone2");
    const a = m.t.persons.get("a")!;
    a.noteIds.push("nope"); a.eventRefs.push({ eventId: "nope", role: "primary" }); a.mediaRefs.push({ mediaId: "nope" }); a.preferredParentFamilyId = "nope";
    m.event("e", "birth", { on: "b", placeId: "nope", description: "stays" });
    run(m.t, { cmd: "data.fix", kind: "broken-link" });
    expect(checkTree(m.t).filter((p) => p.severity === "error")).toEqual([]);
    expect(m.t.families.get("f")).toMatchObject({ fatherId: "a", children: [{ personId: "b" }] });
    expect(m.t.events.get("e")).toMatchObject({ description: "stays" });
  });
  it("tidies text: spaces and garbled letters, with formatting", () => {
    const m = make(); m.person("a", " Kari  Anne ", "BjÃ¸rn"); m.place("p", "Ã…s"); m.place("q", "São Paulo Âge");
    m.t.notes.set("n", { id: "n", text: "PÃ¥ gÃ¥rden", styles: [{ name: "bold", ranges: [[4, 11]] }] }); m.t.persons.get("a")!.noteIds.push("n");
    const kinds = () => dataProblems(m.t, buildIndex(m.t)).map((p) => `${p.kind} ${p.c}`).sort();
    expect(kinds()).toEqual(["garbled notes", "garbled persons", "garbled places", "spaces persons"]);
    run(m.t, { cmd: "data.fix", kind: "garbled" }); run(m.t, { cmd: "data.fix", kind: "spaces", ids: ["a"] });
    expect(m.t.persons.get("a")!.names[0]).toMatchObject({ given: "Kari Anne", surnames: [{ name: "Bjørn" }] });
    expect([m.t.places.get("p")!.name, m.t.notes.get("n")]).toEqual(["Ås", { id: "n", text: "På gården", styles: [{ name: "bold", ranges: [[3, 9]] }] }]);
    expect(kinds()).toEqual([]);
  });
  it("makes the same fact twice one, with the sources of both", () => {
    const m = make(); m.person("a"); m.person("b");
    m.t.sources.set("s", { id: "s", title: "Book", repositoryRefs: [], ...none() });
    for (const c of ["c1", "c2"]) m.t.citations.set(c, { id: c, sourceId: "s", ...none() });
    m.event("e1", "birth", { on: "a", date: date("1850"), citationIds: ["c1"] }); m.event("e2", "birth", { on: "a", date: date("1850"), citationIds: ["c2"] });
    m.event("e3", "birth", { on: "a", date: date("1851") });
    run(m.t, { cmd: "data.fix", kind: "same-fact" });
    expect([[...m.t.events.keys()], m.t.events.get("e1")!.citationIds, m.t.citations.size]).toEqual([["e1", "e3"], ["c1", "c2"], 2]);
  });
  it("removes empty notes and children listed twice; leaves loops to the user", () => {
    const m = make(); for (const id of ["a", "b"]) m.person(id);
    m.family("f", "a", undefined, "b", "b"); m.family("g", "b", undefined, "a");
    m.t.notes.set("n", { id: "n", text: "<p>&nbsp;</p>" }); m.t.persons.get("a")!.noteIds.push("n");
    run(m.t, { cmd: "data.fix", kind: "empty-note" }); run(m.t, { cmd: "data.fix", kind: "duplicate-child" });
    expect([m.t.notes.size, m.t.persons.get("a")!.noteIds, m.t.families.get("f")!.children.length]).toEqual([0, [], 1]);
    expect(dataProblems(m.t, buildIndex(m.t)).map((p) => p.kind)).toContain("own-ancestor");
    expect(dataProblems(m.t, buildIndex(m.t)).filter((p) => p.kind === "own-ancestor").map((p) => p.detail)).toEqual([expect.stringMatching(/^Child → parent: (.+) → (?!\1).+ → \1$/)]);
    expect(() => runCommand(m.t, buildIndex(m.t), { cmd: "data.fix", kind: "own-ancestor" })).toThrow(/by hand/);
  });
});

describe("tree settings", () => {
  afterEach(() => setDateFormat("short"));
  it("writes dates in every format so that they can be typed back", () => {
    const dates = ["12 Mar 1850", "Mar 1850", "1850", "abt 12 Mar 1850", "between 3 Jan 1850 and Feb 1851", "from 1850 to 4 May 1860", "bef 2 Feb 1750/51"].map(date);
    const shown: Record<string, string> = {};
    for (const f of Object.keys(DATE_FORMATS) as DateFormat[]) {
      setDateFormat(f);
      shown[f] = dateText(dates[4]);
      for (const d of dates) expect(parseDateInput(dateText(d)).value).toEqual(d);
    }
    expect(shown).toEqual({ short: "bet. 3 Jan 1850 and Feb 1851", long: "bet. 3 January 1850 and February 1851", dotted: "bet. 03.01.1850 and 02.1851", iso: "bet. 1850-01-03 and 1851-02",
      monthShort: "bet. Jan 3, 1850 and Feb 1851", monthLong: "bet. January 3, 1850 and February 1851", slashed: "bet. 03/01/1850 and 02/1851", monthSlashed: "bet. 01/03/1850 and 02/1851" });
    // written with slashes, they are read the same way, whatever the country
    const read = (f: DateFormat, country: string) => { setDateFormat(f); setTreeCountry(country); const m = parseDateInput("3/4/1850").value?.start?.m; setTreeCountry(""); return m; };
    expect([read("short", ""), read("short", "US"), read("slashed", "US"), read("monthSlashed", "GB")]).toEqual([4, 3, 4, 3]);
  });
  it("counts as living by the age that is set", () => {
    const m = make(); m.person("a"); m.event("e", "birth", { on: "a", date: date("1920") });
    expect([livingPeople(m.t, undefined, 2026).size, livingPeople(m.t, undefined, 2026, 100).size]).toEqual([1, 0]);
  });
});
