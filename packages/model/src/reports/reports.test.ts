// Reports, on a small made-up family.
import { describe, expect, it } from "vitest";
import { balanced, bookHtml, buildIndex, calendarToFollow, livingPeople, type Book, type ChapterContent, emptyTree, makeReport, picturesOf, portraitsReport, topParts, readReportValues, reportHtml, reportKind, type Cell, type DateValue, type Event, type Family, type Person, type ReportDoc, type ReportLiving, type Sex, type Tree } from "../index";

const none = { noteIds: [], citationIds: [], mediaRefs: [] };
const date = (y: number): DateValue => ({ mod: "exact", start: { y }, text: String(y), sort: y * 10000 });
let n = 0;
const event = (t: Tree, type: Event["type"], y: number, extra: Partial<Event> = {}) => { const e: Event = { id: `e${++n}`, type, date: date(y), ...none, ...extra }; t.events.set(e.id, e); return e.id; };
function person(t: Tree, id: string, given: string, sex: Sex, born?: number, died?: number): Person {
  const p: Person = { id, sex, names: [{ given, surnames: [{ name: "Example" }] }], ...structuredClone(none), eventRefs: [] };
  if (born) p.eventRefs.push({ eventId: event(t, "birth", born), role: "primary" });
  if (died) p.eventRefs.push({ eventId: event(t, "death", died), role: "primary" });
  t.persons.set(id, p);
  return p;
}
function family(t: Tree, id: string, fatherId: string, motherId: string | undefined, kids: string[], married?: number): Family {
  const f: Family = { id, type: "married", fatherId, motherId, children: kids.map((personId) => ({ personId })), ...structuredClone(none), eventRefs: married ? [{ eventId: event(t, "marriage", married), role: "family" }] : [] };
  t.families.set(id, f);
  return f;
}
function sample() {
  const t = emptyTree("t");
  person(t, "gf", "Gunnar", "M", 1850, 1925); person(t, "gm", "Gro", "F", 1855, 1870); person(t, "gm2", "Guri", "F", 1860, 1900);
  const me = person(t, "me", "Magne", "M", 1880, 1950);
  person(t, "sis", "Signe", "F", 1882, 1960); person(t, "half", "Halvor", "M", 1890, 1970);
  person(t, "wife", "Wenche", "F", 1885, 1940); person(t, "son", "Steinar", "M", 1910, 1990);
  person(t, "late", "Lillian", "F", 1990); // living
  family(t, "f0", "gf", "gm", ["me", "sis"], 1878); family(t, "f00", "gf", "gm2", ["half"]); family(t, "f1", "me", "wife", ["son", "late"], 1908);
  t.sources.set("s1", { id: "s1", title: "Parish register", author: "A. Clerk", repositoryRefs: [], ...none });
  for (const [id, page] of [["c1", "p. 12"], ["c2", "p. 40"], ["c3", "p. 12"]] as const) t.citations.set(id, { id, sourceId: "s1", page, text: `Words of ${id === "c3" ? "c1" : id}`, ...none });
  t.events.get(me.eventRefs[0]!.eventId)!.citationIds = ["c1"];
  t.events.get(me.eventRefs[1]!.eventId)!.citationIds = ["c2", "c3"];
  t.notes.set("n1", { id: "n1", text: "<p>Kept <b>bees</p></div></table>" });
  me.noteIds = ["n1"];
  for (const id of ["m1", "m2"]) t.media.set(id, { id, path: `${id}.jpg`, originalPath: "x", mime: "image/jpeg", title: `Picture ${id}`, ...none });
  me.mediaRefs = [{ mediaId: "m2" }, { mediaId: "m1", region: [0, 0, 50, 50] }];
  t.persons.get("late")!.mediaRefs = [{ mediaId: "m2" }];
  return t;
}
const make = (t: Tree, id: string, personId: string, living: ReportLiving = "names", asked: Record<string, unknown> = {}, familyId?: string) => {
  const k = reportKind(id)!;
  return makeReport(k, t, buildIndex(t), { person: personId, family: familyId, values: readReportValues(k, asked) }, living, { year: 2026 });
};
const html = (d: ReportDoc) => reportHtml(d, { kind: "Report", made: "Made today." });
const text = (c: Cell) => c.map((l) => l.text).filter(Boolean).join(" / ");
const tables = (d: ReportDoc) => d.blocks.flatMap((b) => (b.kind === "table" ? [b.rows.map((r) => r.map(text))] : []));
const headings = (d: ReportDoc) => d.blocks.flatMap((b) => (b.kind === "heading" ? [b.text] : []));

describe("person report", () => {
  it("has the facts, the family, notes, photos and numbered sources", () => {
    const { doc, hidden } = make(sample(), "person-report", "me")!;
    expect([doc.title, doc.soft, hidden]).toEqual(["Magne Example", "1880–1950", false]);
    expect(headings(doc)).toEqual(["Facts", "Parents, brothers and sisters", "Family with Wenche Example", "Notes", "Photos"]);
    const [facts, parents, children] = tables(doc);
    expect(facts!.map((r) => r.slice(0, 2))).toEqual([["1880", "Birth"], ["1908", "Marriage"], ["1950", "Death"]]);
    expect(facts![1]![2]).toMatch(/^with Wenche Example/);
    expect(parents!.map((r) => r.slice(0, 4))).toEqual([["Father", "Gunnar Example", "1850", "1925"], ["Mother", "Gro Example", "1855", "1870"], ["Sister", "Signe Example", "1882", "1960"], ["Half-brother", "Halvor Example", "1890", "1970"]]);
    expect(children![0]).toEqual(["1", "Steinar Example", "1910", "1990"]);
    // two citations that say the same share a number
    expect(doc.sources.map((s) => s.rest)).toEqual(["p. 12", "p. 40"]);
    const f = doc.blocks.find((b) => b.kind === "table")!;
    expect(f.kind === "table" && f.rows.map((r) => r[1]![0]!.cites)).toEqual([[1], [], [1, 2]]);
  });

  it("leaves out the living: their facts, and photos they are in", () => {
    const t = sample();
    const { doc } = make(t, "person-report", "me")!;
    expect(html(doc)).toContain("Lillian Example");
    expect(html(doc)).not.toMatch(/1990<\/div><\/td><\/tr><\/tbody>.*1990/s);
    expect(tables(doc)[2]![1]).toEqual(["2", "Lillian Example", "not shown", ""]);
    expect(picturesOf(doc).map((p) => p.mediaId)).toEqual(["m1", "m1"]);
    expect(doc.leftOut).toEqual(["Of living people, only the names are shown.", "1 photo that also shows a living person is left out."]);
    const nameless = html(make(t, "person-report", "me", "none")!.doc);
    expect([nameless.includes("Lillian"), nameless.includes("Living person")]).toEqual([false, true]);
    const all = make(t, "person-report", "me", "all")!.doc;
    expect([tables(all)[2]![1]![2], all.leftOut, picturesOf(all).length]).toEqual(["1990", [], 3]);
    // about someone living: the name only
    const self = make(t, "person-report", "late")!;
    expect([self.hidden, self.doc.title, headings(self.doc)[0], html(self.doc).includes("Born 1990")]).toEqual([true, "Lillian Example", "Parents, brothers and sisters", false]);
  });

  it("treats private people and records like the living", () => {
    const t = sample();
    t.persons.get("sis")!.private = true;
    t.notes.get("n1")!.private = true;
    t.events.get(t.persons.get("me")!.eventRefs[1]!.eventId)!.private = true;
    const { doc } = make(t, "person-report", "me")!;
    expect(tables(doc)[1]![2]).toEqual(["Sister", "Signe Example", "not shown", ""]);
    expect([headings(doc).includes("Notes"), html(doc).includes("1950")]).toEqual([false, false]);
    expect(html(make(t, "person-report", "me", "none")!.doc)).toContain("Private person");
    expect(t.persons.get("sis")!.private).toBe(true);
  });

  it("does not use web addresses and file names as captions", () => {
    const t = sample();
    t.media.get("m1")!.title = "https://example.org/a/b_c.jpg"; t.media.get("m2")!.title = "scan 12.JPG";
    const b = make(t, "person-report", "me", "all")!.doc.blocks.find((x) => x.kind === "photos")!;
    expect(b.kind === "photos" && b.items.map((i) => i.caption)).toEqual(["", ""]);
  });

  it("leaves out what is not asked for", () => {
    const t = sample(), bare = make(t, "person-report", "me", "all", { photos: "0", notes: "0", sources: "0" })!.doc;
    expect([picturesOf(bare), bare.sources, headings(bare).includes("Notes")]).toEqual([[], [], false]);
    expect(html(bare)).not.toContain("<sup>");
    expect(make(t, "person-report", "me", "all", { sourceTexts: "1" })!.doc.sources[0]!.text).toBe("Words of c1");
  });
});

describe("family group sheet", () => {
  it("shows the couple, their parents and their children", () => {
    const t = sample();
    const { doc } = make(t, "family-sheet", "me")!;
    expect(doc.title).toBe("Magne Example and Wenche Example");
    expect(headings(doc)).toEqual(["The couple", "Magne Example", "Wenche Example", "Children"]);
    const [couple, me, , kids] = tables(doc);
    expect(couple).toEqual([["1908", "Marriage", ""]]);
    expect(me!.at(-1)).toEqual(["", "Parents", "Gunnar Example (1850–1925) / Gro Example (1855–1870)"]);
    expect(kids!.map((r) => r.slice(0, 2))).toEqual([["1 Son", "Steinar Example"], ["2 Daughter", "Lillian Example"]]);
    // the family asked for, with the other partner; and one the person is not in is not used
    const up = make(t, "family-sheet", "me", "names", {}, "f0")!.doc;
    expect(up.title).toBe("Gunnar Example and Gro Example");
    expect(tables(up)[1]!.at(-1)).toEqual(["", "Other partner", "Guri Example"]);
    expect(tables(up).at(-1)![0]![3]).toBe("Wenche Example / 1908");
    expect(make(t, "family-sheet", "me", "names", {}, "f00")!.doc.title).toBe(doc.title);
  });
  it("works for one parent, and for no family at all", () => {
    const t = sample();
    person(t, "solo", "Sverre", "M", 1800, 1850); person(t, "kid", "Knut", "M", 1830, 1900); person(t, "lone", "Lars", "M", 1800, 1850);
    family(t, "f9", "solo", undefined, ["kid"]);
    expect(make(t, "family-sheet", "kid")!.doc.title).toBe("Sverre Example");
    expect(make(t, "family-sheet", "lone")).toBeUndefined();
  });
});

describe("ancestor report", () => {
  const entries = (d: ReportDoc) => d.blocks.flatMap((b) => (b.kind === "entry" ? [[b.number, b.name, ...b.lines.map((l) => l.text + (l.link?.text ?? ""))]] : []));
  it("numbers fathers 2n and mothers 2n + 1, and stops where asked", () => {
    const t = sample(), { doc } = make(t, "ancestor-report", "son")!;
    expect(entries(doc)).toEqual([
      ["1", "Steinar Example", "Born 1910", "Died 1990, aged abt. 80"],
      ["2", "Magne Example", "Born 1880", "Died 1950, aged abt. 70", "Married 1908, to 3 Wenche Example"], ["3", "Wenche Example", "Born 1885", "Died 1940, aged abt. 55"],
      ["4", "Gunnar Example", "Born 1850", "Died 1925, aged abt. 75", "Married 1878, to 5 Gro Example"], ["5", "Gro Example", "Born 1855", "Died 1870, aged abt. 15"],
    ]);
    expect(headings(doc)).toEqual(["Parents", "Grandparents"]);
    family(t, "fx", "solo0", undefined, ["gf"]); person(t, "solo0", "Sverre", "M", 1820, 1880);
    const two = make(t, "ancestor-report", "son", "names", { generations: "2" })!.doc;
    expect([entries(two).length, two.leftOut[0]]).toEqual([5, "Earlier generations than these 2 are in the tree."]);
    expect(entries(make(t, "ancestor-report", "son", "names", { generations: "0" })!.doc).at(-1)!.slice(0, 2)).toEqual(["8", "Sverre Example"]);
  });
  it("gives a mother without a father known the mother's number, and writes someone met twice once", () => {
    const t = emptyTree("t");
    for (const [id, sex] of [["me", "M"], ["dad", "M"], ["mum", "F"], ["gma", "F"]] as const) person(t, id, id, sex, 1800, 1850);
    family(t, "a", "dad", "mum", ["me"]);
    for (const k of ["dad", "mum"]) { const f = family(t, `of-${k}`, "gma", undefined, [k]); f.motherId = "gma"; delete f.fatherId; }
    const { doc } = make(t, "ancestor-report", "me")!;
    expect(entries(doc).map((e) => e.slice(0, 2))).toEqual([["1", "me Example"], ["2", "dad Example"], ["3", "mum Example"], ["5", "gma Example"], ["7", "gma Example"]]);
    expect(entries(doc)[4]![2]).toBe("The same as 5 gma Example");
    expect(doc.lead[0]!.text).toMatch(/^3 ancestors in 2 generations/);
  });
  it("shows nothing of the living but the name, and every link leads somewhere", () => {
    const t = sample();
    for (const id of ["ancestor-report", "descendant-report"]) for (const living of ["names", "none"] as const) {
      const page = html(make(t, id, id[0] === "a" ? "late" : "gf", living, { every: "1", notes: "1", children: "1", generations: "0" })!.doc);
      expect([page.includes("Lillian"), /Born 1990|1990<\/small>/.test(page)]).toEqual([living === "names", false]);
      for (const [, to] of page.matchAll(/href="#([^"]+)"/g)) expect([to, page.includes(`id="${to}"`)]).toEqual([to, true]);
    }
  });
});

describe("descendant report", () => {
  const rows = (d: ReportDoc) => d.blocks.flatMap((b) => (b.kind === "table" ? b.rows.map((r) => [r[0]!.map((l) => l.text + (l.link?.text ?? "")).join(), r[1]![0]!.text]) : []));
  it("numbers by line or counting on, with families under each", () => {
    const t = sample(), { doc } = make(t, "descendant-report", "gf")!;
    expect(rows(doc)).toEqual([["1.1", "Magne Example"], ["1.2", "Signe Example"], ["1.3", "Halvor Example"], ["1.1.1", "Steinar Example"], ["1.1.2", "Lillian Example"]]);
    // only those with a family or more to tell get a part of their own
    expect(doc.blocks.flatMap((b) => (b.kind === "entry" ? [b.number] : []))).toEqual(["1", "1.1"]);
    expect([headings(doc), doc.lead[0]!.text.slice(0, 31)]).toEqual([["Children"], "5 descendants in 2 generations."]);
    expect(html(doc)).toContain("Wenche Example: born 1885; died 1940");
    expect(rows(make(t, "descendant-report", "gf", "names", { numbers: "1" })!.doc).map((r) => r[0])).toEqual(["2", "3", "4", "5", "6"]);
    family(t, "f5", "son", undefined, ["late2"]); person(t, "late2", "Lars", "M", 1935, 1999);
    expect(make(t, "descendant-report", "gf", "names", { generations: "2" })!.doc.leftOut[0]).toBe("Later generations than these 2 are in the tree.");
  });
  it("writes children of cousins once", () => {
    const t = emptyTree("t");
    for (const [id, sex] of [["root", "M"], ["a", "M"], ["b", "F"], ["kid", "M"]] as const) person(t, id, id, sex, 1800, 1850);
    family(t, "f", "root", undefined, ["a", "b"]); family(t, "g", "a", "b", ["kid"]);
    expect(rows(make(t, "descendant-report", "root")!.doc)).toEqual([["1.1", "a Example"], ["1.2", "b Example"], ["1.1.1", "kid Example"], ["see 1.1.1", "kid Example"]]);
  });
});

describe("birthdays and anniversaries", () => {
  const full = (y: number, m: number, d: number): DateValue => ({ mod: "exact", start: { y, m, d }, text: "", sort: y * 10000 + m * 100 + d });
  function days() {
    const t = sample(), set = (id: string, i: number, d: DateValue) => { t.events.get(t.persons.get(id)!.eventRefs[i]!.eventId)!.date = d; };
    set("late", 0, full(1996, 2, 29)); set("me", 0, full(1880, 2, 3)); set("me", 1, full(1950, 7, 1));
    set("wife", 0, { ...full(1885, 5, 5), mod: "about" });
    person(t, "man", "Mads; Jr", "M").eventRefs.push({ eventId: event(t, "birth", 1995), role: "primary" }); // only the year
    const f = family(t, "f7", "man", "late", [], 2001); t.events.get(f.eventRefs[0]!.eventId)!.date = full(2001, 2, 29 - 1);
    const old = family(t, "f8", "sis", "half", [], 1900); t.events.get(old.eventRefs[0]!.eventId)!.date = full(1900, 2, 1);
    return t;
  }
  const list = (d: ReportDoc) => tables(d).flat().map((r) => r.join(" | "));
  it("lists the living, and the dead when asked for", () => {
    const t = days(), { doc } = make(t, "calendar", "me", "all")!;
    expect([doc.title, headings(doc)]).toEqual(["2026", ["February"]]);
    expect(list(doc)).toEqual(["28 | Mads; Jr Example and Lillian Example | 2001 | 25 years married", "29 | Lillian Example | 1996 | turns 30"]);
    const all = make(t, "calendar", "me", "all", { everyone: "1", deaths: "1", year: "1" })!.doc;
    expect(list(all)).toEqual(["1 | Signe Example and Halvor Example | 1900 | 127 years since the wedding", "3 | Magne Example | 1880 | born 147 years ago", "28 | Mads; Jr Example and Lillian Example | 2001 | 26 years married", "29 | Lillian Example | 1996 | turns 31", "1 | Magne Example | 1950 | died 77 years ago"]);
    expect(list(make(t, "calendar", "me", "all", { everyone: "1", deaths: "1", month: "7" })!.doc)).toHaveLength(1);
    // no divorced couples; the family of someone from the outside is empty
    t.families.get("f7")!.eventRefs.push({ eventId: event(t, "divorce", 2010), role: "family" });
    expect(list(make(t, "calendar", "me", "all")!.doc)).toHaveLength(1);
    person(t, "lone", "Lars", "M", 1960);
    expect(list(make(t, "calendar", "lone", "all", { who: "2" })!.doc)).toEqual([]);
    expect(list(make(t, "calendar", "me", "all", { who: "2" })!.doc)).toHaveLength(1);
  });
  it("leaves the living out, page and file, unless asked for", () => {
    const t = days();
    t.persons.get("me")!.private = true;
    for (const l of ["names", "none"] as const) {
      const r = make(t, "calendar", "me", l, { everyone: "1", deaths: "1" })!;
      expect([html(r.doc), r.ics].join()).not.toMatch(/Lillian|Mads|Magne/);
      expect(r.ics).toContain("Signe Example and Halvor Example");
    }
  });
  it("makes one to follow, with how old the living are on each day", () => {
    const t = days(), kind = reportKind("calendar")!, ix = buildIndex(t), follow = (values: Record<string, string>, all = true) => calendarToFollow(t, ix, { person: "me", values: readReportValues(kind, values), living: livingPeople(t, ix, 2026), all, names: all, year: 2026 }, "Birthdays, ours");
    const ics = follow({ everyone: "1", month: "7", year: "1" }), said = ics.split("\r\n").filter((l) => l.startsWith("SUMMARY:")).map((l) => l.slice(8));
    // the month and the year chosen for the page don't matter here
    expect(said.filter((s) => s.startsWith("Lillian"))).toEqual(["Lillian Example turns 29", "Lillian Example turns 30", "Lillian Example turns 31"]);
    expect(said).toContain("Mads\\; Jr Example and Lillian Example\\, 25 years married");
    expect(said.filter((s) => s.startsWith("Magne"))).toEqual(["Magne Example\\, born 1880"]);
    expect(ics).toContain("X-WR-CALNAME:Birthdays\\, ours\r\n");
    expect(ics.match(/DTSTART;VALUE=DATE:202[567]0228/g)).toHaveLength(6); // 29 February when there is none, and the wedding
    const uids = ics.match(/UID:.*/g)!;
    expect(new Set(uids).size).toBe(uids.length);
    expect(ics.split("BEGIN:VEVENT").filter((e) => /Lillian/.test(e) && /RRULE/.test(e))).toEqual([]);
    expect(follow({ everyone: "1" }, false)).not.toMatch(/Lillian|Mads/);
  });
  it("makes a calendar file that comes back every year", () => {
    const { ics } = make(days(), "calendar", "me", "all", { everyone: "1" })!, lines = ics!.split("\r\n");
    expect([lines[0], lines.at(-2), lines.at(-1)]).toEqual(["BEGIN:VCALENDAR", "END:VCALENDAR", ""]);
    // a birthday on 29 February is on the last day of February
    const bday = ics!.slice(ics!.lastIndexOf("BEGIN:VEVENT"));
    expect(bday).toMatch(/DTSTART;VALUE=DATE:20260228\r\nDTEND;VALUE=DATE:20260301\r\nRRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1\r\nSUMMARY:Lillian Example\\, born 1996/);
    expect(ics).toContain("SUMMARY:Mads\\; Jr Example and Lillian Example\\, married 2001");
    expect(Math.max(...lines.map((l) => new TextEncoder().encode(l).length))).toBeLessThanOrEqual(75);
    const uids = lines.filter((l) => l.startsWith("UID:"));
    expect([new Set(uids).size, uids.some((u) => /late|f7/.test(u))]).toEqual([uids.length, false]);
  });
});

describe("statistics", () => {
  const barsAfter = (d: ReportDoc, title: string) => { const i = d.blocks.findIndex((b) => b.kind === "heading" && b.text === title), b = d.blocks.slice(i).find((x) => x.kind === "bars"); return b?.kind === "bars" ? b.rows.map((r) => `${r.label} ${r.text}`) : []; };
  const under = (d: ReportDoc, title: string) => { const i = d.blocks.findIndex((b) => b.kind === "heading" && b.text === title), b = d.blocks[i + 1]; return i >= 0 && b?.kind === "table" ? b.rows.map((r) => r.map(text).join(" | ")) : []; };
  it("counts people, names, ages and how much is known", () => {
    const t = sample(), { doc } = make(t, "statistics", "son")!;
    expect(under(doc, "At a glance").slice(0, 3)).toEqual(["People | 9: 4 men, 5 women", "Counted as living | 1", "Families | 3, 3 with children (1.7 on average)"]);
    expect(barsAfter(doc, "How complete it is")).toEqual(["Birth or baptism date 100%", "Birth or baptism place 0%", "Both parents 56%", "A photo 22%", "A source 11%"]);
    expect(barsAfter(doc, "Known ancestors of Steinar Example")).toEqual(["Parents 2 of 2", "Grandparents 2 of 4"]);
    expect(under(doc, "Lives through time").map((r) => r.split(" | ").slice(0, 4).join())).toEqual(["1800–1899,7,59.0,59.0", "1900–1999,2,80.0,80.0"]);
    expect(under(doc, "Oldest").slice(0, 2)).toEqual(["80 years | Halvor Example (1890–1970)", "80 years | Steinar Example (1910–1990)"]);
    expect(under(doc, "Longest marriages")[0]).toBe("32 years | Magne Example and Wenche Example");
    expect(under(make(t, "statistics", "son", "names", { scope: "1" })!.doc, "At a glance")[0]).toBe("People | 5: 3 men, 2 women");
    expect(under(make(t, "statistics", "gf", "names", { scope: "2" })!.doc, "At a glance")[0]).toMatch(/^People \| 9/);
  });
  it("does not count NN as a name", () => {
    const t = sample();
    for (const g of ["NN", "N.N.", "Ukjent", "?"]) person(t, `u${g}`, g, "F", 1700, 1750);
    expect(html(make(t, "statistics", "son")!.doc)).not.toMatch(/<td>(NN|N\.?N|Ukjent|\?)<\/td>/);
  });
  it("does not name the living", () => {
    const t = sample();
    person(t, "man", "Mads", "M", 1988); family(t, "f7", "man", "late", ["x1", "x2", "x3", "x4"], 2010);
    for (const id of ["x1", "x2", "x3", "x4"]) person(t, id, id, "F", 2012);
    expect(html(make(t, "statistics", "late", "all")!.doc)).toContain("Mads Example and Lillian Example");
    const page = html(make(t, "statistics", "late")!.doc);
    expect([page.includes("Mads Example"), page.includes("Known ancestors of Lillian Example")]).toEqual([false, true]);
    expect(html(make(t, "statistics", "late", "none")!.doc)).not.toContain("Lillian Example");
  });
});

describe("the page", () => {
  it("keeps notes in their place, and text as text", () => {
    expect(balanced("<p>a <b>b</p></div><br><ul><li>c")).toBe("<p>a <b>b</b></p><br><ul><li>c</li></ul>");
    const t = sample();
    t.persons.get("me")!.names[0]!.given = "<img src=x> & Co";
    const page = html(make(t, "person-report", "me")!.doc);
    expect(page).toContain("&lt;img src=x&gt; &amp; Co");
    expect(page).not.toMatch(/<img|<script/);
    expect(page).toContain('<sup><a href="#s1">1</a></sup>');
    expect(page).toContain('<li id="s1">A. Clerk. <i>Parish register</i>. p. 12</li>');
    // no ids of the tree
    expect(page).not.toMatch(/"(me|f1|c1|m1)"/);
  });
});

describe("family book", () => {
  const book = (living: ReportLiving): Book => ({ id: "b", title: "A <book>", subtitle: "", author: "", paper: "a4", bound: false, living, chapters: [] });
  const parts = (t: Tree, living: ReportLiving, sources = true): (ChapterContent | undefined)[] => [
    { is: "cover", title: "Cover" }, { is: "contents", title: "Contents" }, undefined,
    { is: "report", title: "Person", doc: make(t, "person-report", "me", living)!.doc, parts: false },
    { is: "report", title: "Ancestors", doc: make(t, "ancestor-report", "me", living, { index: 0 })!.doc, parts: true },
    { is: "report", title: "Descendants", doc: make(t, "descendant-report", "gf", living, { index: 0 })!.doc, parts: true },
    ...(sources ? [{ is: "sources", title: "Sources" } as const] : []), { is: "index", title: "Names" },
  ];
  const write = (living: ReportLiving, sources = true) => bookHtml(book(living), parts(sample(), living, sources), { made: "Made today." });
  const ids = (h: string) => [...h.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]!);

  it("has every name once, and every page number and link points at one", () => {
    const h = write("names"), all = ids(h);
    expect(new Set(all).size).toBe(all.length);
    const to = [...h.matchAll(/data-to="([^"]*)"/g)].flatMap((m) => m[1]!.split(" ")), links = [...h.matchAll(/href="#([^"]*)"/g)].map((m) => m[1]!);
    expect(to.length).toBeGreaterThan(15);
    expect([...to, ...links].filter((x) => !all.includes(x))).toEqual([]);
    expect(h).toContain("A &lt;book&gt;");
  });

  it("numbers the sources through the whole book, or not at all without a list", () => {
    const h = write("names"), list = h.slice(h.indexOf('<ol class="sources">'));
    expect(list.match(/<li id="s\d+"/g)).toHaveLength(2); // the same two in three chapters
    expect(h).toContain('href="#s2"');
    expect(write("names", false)).not.toMatch(/href="#s\d/);
  });

  it("has each person once in the index, with all their places", () => {
    const h = write("names"), index = h.slice(h.indexOf('<div class="index">'));
    expect(index.match(/>Magne /g)).toHaveLength(1);
    expect(/>Magne .*?data-to="([^"]*)"/.exec(index)![1]!.split(" ")).toEqual(expect.arrayContaining(["c3", "c4-p1", "c5-p1.1"]));
    // partners are in it too, though they have no number of their own
    expect(index).toContain(">Wenche ");
  });

  it("does not name the living when they may not be", () => {
    expect(write("names")).toContain("Lillian");
    const h = write("none");
    expect(h).not.toContain("Lillian");
    expect(h.slice(h.indexOf('<div class="index">'))).not.toContain("Living person");
    expect(write("names")).toContain('>Lillian, <span class="pg"'); // no years
  });

  const portraits = (people: string[], living: ReportLiving, v = { every: true, photos: 6, apart: true }) => { const t = sample(); return portraitsReport(t, buildIndex(t), people, living, { photos: true, notes: true, sources: true, sourceTexts: false }, v, undefined, 2026); };
  const one = (c: ChapterContent) => { const h = bookHtml(book("names"), [{ is: "contents", title: "Contents" }, c, { is: "index", title: "Names" }], { made: "Made today.", pictures: new Map([["m1  whole", "data:1"], ["m2  whole", "data:2"]]) }); return h.slice(h.indexOf("</style>")); };

  it("writes a portrait of each one picked, with links from the contents and the index", () => {
    const d = portraits(["me", "gone", "gf"], "names"), kinds = d.blocks.filter((b) => b.kind === "portrait");
    expect(kinds.map((b) => b.kind === "portrait" && [b.name, !!b.photo, !!b.apart])).toEqual([["Magne Example", true, false], ["Gunnar Example", false, true]]);
    const said = JSON.stringify(d.blocks);
    for (const x of ["Son of ", "Kept <b>bees", "Children with Wenche Example", "Steinar"]) expect(said).toContain(x);
    const h = one({ is: "report", title: "Portraits", doc: d, parts: true }), all = ids(h);
    expect(new Set(all).size).toBe(all.length);
    const to = [...h.matchAll(/data-to="([^"]*)"/g)].flatMap((m) => m[1]!.split(" "));
    expect(to.filter((x) => !all.includes(x))).toEqual([]);
    expect(h).toMatch(/class="toc".*Magne Example.*Gunnar Example/s);
  });

  it("keeps the details of the living out of portraits", () => {
    const names = JSON.stringify(portraits(["late"], "names")), no = JSON.stringify(portraits(["late"], "none"));
    expect([/Lillian/.test(names), /1990/.test(names), /m2/.test(names)]).toEqual([true, false, false]);
    expect(no).not.toMatch(/Lillian|1990|m2|Magne|Wenche/); // nor known by the family
    expect(JSON.stringify(portraits(["me"], "none"))).not.toMatch(/Lillian/);
  });

  it("puts photos through a text, never straight after a heading, and no word gets lost", () => {
    const parts = topParts("start<p>One <b>two</b></p><h3>Head</h3><p>three<br>four</p><ul><li><p>five</p></li></ul>end");
    expect(parts).toEqual(["start", "<p>One <b>two</b></p>", "<h3>Head</h3>", "<p>three<br>four</p>", "<ul><li><p>five</p></li></ul>", "end"]);
    const photo = (mediaId: string) => ({ mediaId, caption: "A <caption>", people: [{ id: "me", given: "Magne", surname: "Example", years: "" }] });
    const text = (where: number, html = "<p>First.</p><h3>Head</h3><p>Second.</p>", across = 1) => one({ is: "text", title: "Foreword", html, photos: [photo("m1")], where, across });
    expect(text(0)).toMatch(/First.*Head<\/h3><p>Second.*<figure id="c1-f0"/s);
    expect(text(1)).toMatch(/<figure.*First/s);
    expect(text(2)).toMatch(/Second.*<figure/s);
    expect(text(0, "")).toContain("<figure");
    expect(text(0)).toContain("A &lt;caption&gt;");
    expect(text(0)).toMatch(/class="index".*Magne.*data-to="c1-f0"/s);
    // what is written can not break out of its place or run
    expect(text(0, "<p>x</div></section><script>bad()</script>")).not.toContain("bad()");
  });

  it("puts one to six photos on a page, each once", () => {
    const photos = Array.from({ length: 7 }, (_, i) => ({ mediaId: i % 2 ? "m1" : "m2", caption: "", people: [] }));
    for (const [per, pages] of [[1, 7], [2, 4], [4, 2], [6, 2]] as const) {
      const h = one({ is: "photos", title: "Photos", photos, per });
      expect([h.match(/class="onepage album"/g)!.length, h.match(/<figure /g)!.length]).toEqual([pages, 7]);
    }
  });
});

const about = (t: Tree, id: string, more: Partial<Parameters<typeof makeReport>[3]>, living: ReportLiving = "names", asked: Record<string, unknown> = {}) => { const k = reportKind(id)!; return makeReport(k, t, buildIndex(t), { person: "me", values: readReportValues(k, asked), ...more }, living, { year: 2026 }); };

describe("a list of people", () => {
  const who = { ids: ["me", "half", "gf", "late"], name: "Kept", said: ["Sex: male"] };
  const names = (d: ReportDoc) => tables(d)[0]!.map((r) => r[0]);
  it("has the columns and the order asked for", () => {
    const { doc, hidden } = about(sample(), "people-list", { people: who }, "names", { children: 1, sex: 1, age: 1 })!, b = doc.blocks[0]!;
    expect([doc.title, doc.lead.map((l) => l.text), doc.side, hidden]).toEqual(["Kept", ["Sex: male", "4 people"], true, false]);
    expect(b.kind === "table" && b.head).toEqual(["Name", "Sex", "Born", "Died", "Age", "Parents", "Partners", "Children"]);
    expect(tables(doc)[0]![0]).toEqual(["Example, Gunnar", "Man", "1850", "1925", expect.stringMatching(/7[45]/), "", "Gro Example / Guri Example", "3"]);
    // of the living, the name
    expect(tables(doc)[0]![2]).toEqual(["Example, Lillian", "Woman", "not shown", "", "", "Magne Example and Wenche Example", "", ""]);
    expect(names(about(sample(), "people-list", { people: who }, "all", { sort: 2 })!.doc)).toEqual(["Gunnar Example", "Magne Example", "Halvor Example", "Lillian Example"]);
  });
  it("takes a title, leaves out the living altogether, and is everyone when nothing is asked", () => {
    const { doc } = about(sample(), "people-list", { people: who, title: " Mine " }, "none")!;
    expect([doc.title, names(doc).length, html(doc).includes("Lillian"), doc.leftOut]).toEqual(["Mine", 3, false, ["Living people are left out."]]);
    expect(names(about(sample(), "people-list", {})!.doc)).toHaveLength(9);
    expect(html(about(sample(), "people-list", { people: { ids: [] } })!.doc)).toContain("No one fits.");
  });
});

describe("a place report", () => {
  const placed = () => {
    const t = sample(), place = (id: string, name: string, inside?: string) => t.places.set(id, { id, name, enclosedBy: inside ? [{ placeId: inside }] : [], ...structuredClone(none) });
    place("vale", "Vale"); place("farm", "Hill", "vale"); place("far", "Elsewhere");
    const at = (id: string, i: number, placeId: string) => { t.events.get(t.persons.get(id)!.eventRefs[i]!.eventId)!.placeId = placeId; };
    at("gf", 1, "vale"); at("me", 0, "farm"); at("late", 0, "farm"); at("sis", 0, "far");
    t.events.get(t.families.get("f1")!.eventRefs[0]!.eventId)!.placeId = "vale";
    t.persons.get("me")!.eventRefs.push({ eventId: event(t, "residence", 1900, { placeId: "farm", description: "Tenant", date: undefined }), role: "primary" });
    return t;
  };
  it("has what happened there and in the places inside, by year", () => {
    const { doc } = about(placed(), "place", { place: "vale" })!;
    expect([doc.title, doc.soft, headings(doc)]).toEqual(["Vale", "1880–1925", ["1800–1899", "1900–1999", "Without a date"]]);
    expect(tables(doc).flat().map((r) => r.join(" | "))).toEqual([
      "1880 | Birth | Magne Example / Son of Gunnar Example and Gro Example / Hill",
      "1908 | Marriage | Magne Example (1880–1950) and Wenche Example (1885–1940)",
      expect.stringMatching(/^1925 \| Death \| Gunnar Example \(1850–1925\) \/ aged /),
      " | Residence | Magne Example (1880–1950) / Tenant / Hill",
    ]);
    expect(html(doc)).not.toMatch(/Lillian|1990/);
    expect(doc.leftOut).toEqual(["Facts about living people are left out."]);
    expect(html(about(placed(), "place", { place: "vale" }, "all")!.doc)).toContain("Lillian");
  });
  it("says nothing of someone private, also when they died long ago", () => {
    const t = placed(), old = person(t, "old", "Oline", "F", 1701, 1767);
    t.events.get(old.eventRefs[0]!.eventId)!.placeId = "vale";
    old.eventRefs.push({ eventId: event(t, "occupation", 1730, { description: "Weaver" }), role: "primary" });
    const all = () => ["place", "people-list"].map((k) => html(about(t, k, { place: "vale" }, "names", { age: 1, work: 1 })!.doc)).join();
    for (const known of ["Birth</b></div></td><td><div><b>Oline", "Weaver", "abt. 66"]) expect(all()).toContain(known);
    old.private = true;
    expect(all()).toContain("Oline");
    expect(all()).not.toMatch(/Birth<\/b><\/div><\/td><td><div><b>Oline|Weaver|abt\. 66|1701|1767/);
  });
  it("can go place by place, without what is not asked for", () => {
    expect(headings(about(placed(), "place", { place: "vale" }, "names", { by: 1 })!.doc)).toEqual(["Vale", "Hill"]);
    expect(tables(about(placed(), "place", { place: "vale" }, "names", { inside: 0, weddings: 0 })!.doc).flat()).toHaveLength(1);
    expect(html(about(placed(), "place", { place: "far" }, "names", { births: 0 })!.doc)).toContain("Elsewhere");
    expect(about(placed(), "place", { place: "gone" })).toBeUndefined();
  });
});

describe("questions for a relative", () => {
  it("has what is known, and room for the rest", () => {
    const { doc } = about(sample(), "questions", {}, "all")!, forms = tables(doc);
    expect(headings(doc)).toEqual(["Father", "Mother", "The parents' wedding", "Brothers and sisters", "Partner", "Children", "Father's father", "Father's mother", "Mother's father", "Mother's mother", "What you remember"]);
    expect(forms[0]).toEqual([["Name", "Magne Example", "Called", ""], ["Born", "1880", "Where", ""], ["Died", "1950", "Where", ""], ["Occupation", "", "Lived at", ""]]);
    expect(forms[4]!.map((r) => r[0])).toEqual(["Signe Example", "Halvor Example", "", ""]);
    expect(html(doc).match(/<div class="write">/g)).toHaveLength(7);
    expect(headings(about(sample(), "questions", {}, "all", { siblings: 0, partners: 0, grandparents: 0, stories: 0 })!.doc)).toHaveLength(3);
  });
  it("never has what is private, and says when something known is not shown", () => {
    const t = sample();
    t.persons.get("sis")!.private = true;
    t.events.get(t.persons.get("me")!.eventRefs[0]!.eventId)!.private = true;
    t.families.get("f1")!.private = true;
    const all = html(about(t, "questions", {}, "all")!.doc);
    expect(all).not.toMatch(/Signe|1880|Wenche|Steinar/);
    expect(all).toContain("Halvor");
    const late = tables(about(sample(), "questions", { person: "late" })!.doc)[0];
    expect(late).toEqual([["Name", "Lillian Example", "Born", "not shown"]]);
  });
});

describe("relatives", () => {
  const names = (d: ReportDoc) => tables(d).map((rows) => rows.map((r) => `${r[0]}: ${r[1]}`));
  it("has everyone, by how they are related", () => {
    const { doc } = about(sample(), "relatives", {})!;
    expect(headings(doc)).toEqual(["Partners", "Descendants", "Ancestors", "Brothers and sisters, and their descendants"]);
    expect(names(doc)).toEqual([["Wife: Wenche Example"], ["Son: Steinar Example", "Daughter: Lillian Example"], ["Father: Gunnar Example", "Mother: Gro Example"], ["Sister: Signe Example", "Half-brother: Halvor Example"]]);
    expect(tables(doc)[1]![1]!.slice(2)).toEqual(["not shown", ""]);
    expect(html(doc)).not.toContain("1990 ");
  });
  it("has the partner's family, and goes no further than asked", () => {
    const t = sample();
    person(t, "wf", "Birger", "M", 1850, 1910); person(t, "ws", "Aslaug", "F", 1888, 1960);
    family(t, "fw", "wf", undefined, ["wife", "ws"]);
    expect(names(about(t, "relatives", {})!.doc).at(-1)).toEqual(["Father-in-law: Birger Example", "Sister-in-law: Aslaug Example"]);
    expect(html(about(t, "relatives", {}, "names", { inlaws: 0 })!.doc)).not.toContain("Birger");
    const from = (v: Record<string, unknown>) => names(about(t, "relatives", { person: "son" }, "names", v)!.doc).flat();
    expect(from({ up: 1 }).join()).not.toMatch(/Gunnar|Halvor/);
    expect(from({ up: 2 }).join()).toMatch(/Gunnar.*Signe/);
  });
});

describe("how two are related", () => {
  it("has the two lines beside each other", () => {
    const { doc } = about(sample(), "related", { person: "son", other: "sis" })!;
    expect([doc.title, doc.lead[0]!.text]).toEqual(["Steinar Example and Signe Example", "Signe Example is Steinar's aunt."]);
    expect(headings(doc)).toEqual(["Both descend from"]);
    const [top, lines] = tables(doc);
    expect(top![0]!.map((c) => c.split(" / ")[0])).toEqual(["Gunnar Example", "Gro Example"]);
    expect(lines!.map((r) => r.map((c) => c.split(" / ")[0]))).toEqual([["Magne Example", "Signe Example"], ["Steinar Example", ""]]);
    expect(html(doc)).toContain("Born 1880");
    expect(doc.sources).toHaveLength(2);
  });
  it("goes step by step when one comes from the other, or through a marriage", () => {
    expect(tables(about(sample(), "related", { person: "son", other: "gf" })!.doc)[0]!.map((r) => r[1])).toEqual(["Steinar Example", "Magne Example", "Gunnar Example"]);
    expect(tables(about(sample(), "related", { person: "wife", other: "gf" })!.doc)[0]!.map((r) => r[1])).toEqual(["Wenche Example", "Magne Example", "Gunnar Example"]);
  });
  it("says so when there is no way, and never goes through what is private", () => {
    const t = sample();
    person(t, "stranger", "Birger", "M", 1850, 1910);
    expect(about(t, "related", { person: "me", other: "stranger" })!.doc.lead[0]!.text).toBe("No way from Magne Example to Birger Example is known that can be shown here.");
    t.families.get("f0")!.private = true;
    expect(html(about(t, "related", { person: "me", other: "sis" })!.doc)).not.toMatch(/sister|Gunnar/);
    expect(about(t, "related", { person: "me" })).toBeUndefined();
  });
});

describe("the timeline of a family", () => {
  it("has what happened to all of them, in order", () => {
    const { doc } = about(sample(), "family-timeline", { family: "f1" })!;
    expect([doc.title, doc.soft]).toEqual(["Magne Example and Wenche Example", "1880–1990"]);
    expect(tables(doc)[0]!.map((r) => r.join(" | "))).toEqual([
      "1880 | Birth | Magne Example", "1885 | Birth | Wenche Example", "1908 | Marriage | Magne Example and Wenche Example", "1910 | Birth | Steinar Example",
      expect.stringMatching(/^1940 \| Death \| Wenche Example \/ aged /), expect.stringMatching(/^1950 \| Death \| Magne Example/), expect.stringMatching(/^1990 \| Death \| Steinar Example/),
    ]);
    expect(html(about(sample(), "family-timeline", { family: "f1" }, "all")!.doc)).toContain("Lillian");
    const t = sample(); t.families.get("f1")!.eventRefs[0]!.role = "primary"; // as some programs write it
    expect(html(about(t, "family-timeline", { family: "f1" })!.doc)).toContain("1908");
    expect(tables(about(sample(), "family-timeline", { person: "gf", family: "f0" }, "names", { down: 2, births: 0, deaths: 0 })!.doc)[0]!.map((r) => r[0])).toEqual(["1878", "1908"]);
  });
});

describe("what to look for", () => {
  const todo = (t: Tree, id: string, text: string) => { t.notes.set(`t-${id}`, { id: `t-${id}`, type: "To Do", text: `To do: ${text}` }); t.persons.get(id)!.noteIds.push(`t-${id}`); };
  it("says where the lines stop, what is missing, and what there is to do", () => {
    const t = sample();
    todo(t, "gf", "Ask the archive"); todo(t, "half", "Find his ship"); todo(t, "late", "Ask her");
    const { doc } = about(t, "look-for", { person: "son" })!, stops = tables(doc)[0]!, todos = tables(doc).at(-1)!;
    expect(headings(doc)[0]).toBe("Where the lines stop"); expect(headings(doc).at(-1)).toBe("To do");
    expect(stops.map((r) => r[0]!.split(" / ")[0])).toEqual(["Wenche Example", "Gunnar Example", "Gro Example"]);
    expect(stops[1]![1]).toMatch(/Baptism or birth record, 1850.*No parents/);
    expect(todos.map((r) => r[1])).toEqual(["Ask the archive", "Find his ship"]);
    expect(html(about(t, "look-for", { person: "son" }, "names", { todos: 1 })!.doc)).not.toContain("his ship");
    expect(html(about(t, "look-for", { person: "son", aside: { "parents:gf": "", "place:gf": "" } })!.doc)).not.toContain("Baptism or birth record, 1850");
  });
  it("doesn't take what may not be shown for missing", () => {
    const t = sample();
    t.events.get(t.persons.get("gf")!.eventRefs[1]!.eventId)!.private = true;
    const { doc } = about(t, "look-for", { person: "son" }, "names", { parents: 0, birth: 0, place: 0 })!;
    expect(tables(doc)).toEqual([]);
    t.persons.get("gm")!.eventRefs.pop();
    expect(tables(about(t, "look-for", { person: "son" }, "names", { parents: 0, birth: 0, place: 0 })!.doc)[0]!.map((r) => r[0]!.split(" / ")[0])).toEqual(["Gro Example"]);
  });
  it("can go place by place", () => {
    const t = sample();
    for (const [id, name, up] of [["land", "Northland", ""], ["par", "Vale", "land"], ["farm", "Hill", "par"]] as const) t.places.set(id, { id, name, enclosedBy: up ? [{ placeId: up }] : [], ...structuredClone(none) });
    t.events.get(t.persons.get("gf")!.eventRefs[0]!.eventId)!.placeId = "farm";
    expect(headings(about(t, "look-for", { person: "son" }, "names", { by: 1 })!.doc)).toEqual(["Vale, Northland", "No place known"]);
  });
});

describe("what the sources say", () => {
  it("has each source with what is known from it", () => {
    const { doc } = about(sample(), "source-report", {}, "names", { texts: 1 })!;
    expect([doc.title, headings(doc)]).toEqual(["The whole tree", ["Parish register"]]);
    expect(tables(doc)[0]).toEqual([["p. 12 / Words of c1", "Birth of Magne Example, 1880 / Death of Magne Example, 1950"], ["p. 40 / Words of c2", "Death of Magne Example, 1950"]]);
    const one = about(sample(), "source-report", { source: "s1" }, "names", { facts: 0 })!.doc;
    expect([one.title, tables(one), one.lead[0]!.text]).toEqual(["Parish register", [], "3 facts"]);
    expect(about(sample(), "source-report", { source: "gone" })).toBeUndefined();
  });
  it("can be about one person or their ancestors, and says nothing of the living", () => {
    const facts = (id: string, who: number) => tables(about(sample(), "source-report", { person: id }, "names", { who })!.doc).flat().length;
    expect([facts("me", 1), facts("son", 1), facts("son", 2)]).toEqual([2, 0, 2]);
    const t = sample();
    t.sources.set("s2", { id: "s2", title: "Her own papers", repositoryRefs: [], ...structuredClone(none) }); t.citations.set("c9", { id: "c9", sourceId: "s2", ...structuredClone(none) });
    t.events.get(t.persons.get("late")!.eventRefs[0]!.eventId)!.citationIds = ["c9"];
    for (const source of [undefined, "s2"]) expect(html(about(t, "source-report", { source })!.doc)).not.toContain("Her own papers");
    expect(html(about(t, "source-report", { source: "s2" }, "all")!.doc)).toContain("Birth of Lillian Example, 1990");
  });
});

describe("a surname", () => {
  const named = () => {
    const t = sample();
    for (const id of ["wife", "half"]) t.persons.get(id)!.names[0]!.surnames = [{ name: "Østby" }];
    t.persons.get("half")!.names[0]!.surnames = [{ name: "Oestbye" }];
    t.persons.get("wife")!.names.push({ given: "Wenche", surnames: [{ name: "Example" }] });
    return t;
  };
  it("has everyone with it, family by family", () => {
    const { doc } = about(named(), "surname", { surname: "example" })!;
    expect(headings(doc)).toEqual(["When they were born", "The family of Gunnar Example"]);
    expect(tables(doc)[0]!.map((r) => r[0])).toEqual(["Gunnar Example", "Gro Example", "Guri Example", "Magne Example", "Signe Example", "Wenche Østby", "Steinar Example", "Lillian Example"]);
    expect(html(about(named(), "surname", { surname: "Example" }, "names", { other: 0 })!.doc)).toContain("7 people");
  });
  it("finds other spellings when asked, and several names at once", () => {
    const n = (surname: string, v = {}) => about(named(), "surname", { surname }, "names", { by: 1, ...v })!.doc.lead[0]!.text;
    expect([n("Østby", { similar: 0 }), n("Østby, Oestbye", { similar: 0 }), n("Ostb")]).toEqual(["1 person", "2 people", "0 people"]);
    expect(html(about(named(), "surname", { surname: "Nobody" })!.doc)).toContain("No one with that name can be shown.");
  });
  it("leaves out the living altogether when they may not be named", () => {
    const d = about(named(), "surname", { surname: "Example" }, "none")!.doc;
    expect([html(d).includes("Lillian"), html(d).includes("Living person")]).toEqual([false, false]);
  });
});
