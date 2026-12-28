import { describe, expect, it } from "vitest";
import {
  allSites, applyOps, badSiteUrl, buildIndex, emptyTree, hasRecord, livingPeople, lookedFor, parseDateInput, personSearch, recordUrl, siteName, readSiteChoice, runCommand, SEARCH_LOG, SEARCH_SITES, sitesFor, siteTakes, siteUrl,
  type EditCommand, type Event, type PersonName, type SearchFor, type Tree,
} from "./index";

const none = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] as { mediaId: string }[] });
function tree(names: PersonName[], ...events: [Event["type"], string, string[]?][]): Tree {
  const t = emptyTree("Made up");
  t.persons.set("a", { id: "a", sex: "U", names, eventRefs: [], ...none() });
  events.forEach(([type, date, chain = []], k) => {
    chain.forEach((name, i) => { const id = chain.slice(i).join("/"); if (!t.places.has(id)) t.places.set(id, { id, name, enclosedBy: i + 1 < chain.length ? [{ placeId: chain.slice(i + 1).join("/") }] : [], ...none() }); });
    t.events.set(`e${k}`, { id: `e${k}`, type, ...(date && { date: parseDateInput(date).value }), ...(chain.length && { placeId: chain.join("/") }), ...none() });
    t.persons.get("a")!.eventRefs.push({ eventId: `e${k}`, role: "primary" });
  });
  return t;
}
const look = (t: Tree, main = "") => { const ix = buildIndex(t); return personSearch(t, ix, "a", livingPeople(t, ix, 2026), main)!; };
const name = (given: string, ...surnames: string[]): PersonName => ({ given, surnames: surnames.map((n) => ({ name: n })) });
const site = (id: string) => SEARCH_SITES.find((s) => s.id === id)!.url;

describe("the address of a search", () => {
  const who: SearchFor = { given: "Åse Marie", surname: "Lien & Dahl", from: 1849, to: 1853, first: 1849, last: 1920, parish: "Østby", country: "Norway" };
  it("has what is looked for in it, whatever the letters", () => {
    const q = new URL(siteUrl(site("familysearch"), who)).searchParams;
    expect(Object.fromEntries(q)).toEqual({ "q.givenName": "Åse Marie", "q.surname": "Lien & Dahl", "q.birthLikeDate.from": "1849", "q.birthLikeDate.to": "1853", "q.birthLikePlace": "Østby, Norway" });
    expect(new URL(siteUrl(site("geneanet"), { given: "Иван", surname: "Пушкин" })).searchParams.get("nom")).toBe("Пушкин");
    expect(siteUrl(site("link-lives"), who)).toBe("https://link-lives.dk/#/results?firstName=%C3%85se%20Marie&lastName=Lien%20%26%20Dahl&birthYear=1851&birthPlace=%C3%98stby&index=pas,lifecourses");
  });
  it("leaves out what is not known", () => {
    const bare = { given: "", surname: "Dahl" };
    expect(siteUrl(site("digitalarkivet"), bare)).toBe("https://www.digitalarkivet.no/en/search/persons/advanced?lastname=Dahl");
    expect(siteUrl(site("openarchives"), bare)).toBe("https://www.openarchieven.nl/search.php?lang=en&name=Dahl");
    expect(siteUrl(site("openarchives"), { given: "Jan", surname: "", first: 1849, last: 1900 })).toMatch(/name=Jan%20*1849-1900$|name=Jan(%20)+1849-1900$/);
    expect(siteUrl(site("ancestry"), bare)).toBe("https://www.ancestry.com/search/?name=_Dahl");
    expect(siteUrl(site("myheritage"), bare)).toMatch(/qname=Name\+ln\.Dahl&qevents-event1=Event\+et\.birth$|qname=Name\+ln\.Dahl$/);
    expect(siteUrl("https://a.example/find/{surname}?x={given}", bare)).toBe("https://a.example/find/Dahl");
    expect(siteUrl(site("hiski"), who)).toBe(site("hiski"));
    const more = "https://a.example/?n={surname}[&y={year}][&p={parish}]#top";
    expect([siteUrl(more, bare), siteUrl(more, { ...bare, from: 1850, to: 1852 })]).toEqual(["https://a.example/?n=Dahl#top", "https://a.example/?n=Dahl&y=1851#top"]);
  });
  it("can't be led to another site by what is in a name", () => {
    for (const s of SEARCH_SITES) for (const bad of ["@evil.example/", "&x=1#y", "javascript:alert(1)", "../..", "[a] {from}"]) {
      const u = new URL(siteUrl(s.url, { given: bad, surname: bad, parish: bad }));
      expect([u.protocol, u.host]).toEqual(["https:", new URL(s.url.split("?")[0]!).host]);
      expect(u.searchParams.has("x")).toBe(false);
    }
  });
  it("says what the site is sent", () => {
    expect(siteTakes(site("familysearch"), who)).toEqual(["name", "years of birth", "place of birth"]);
    expect(siteTakes(site("familysearch"), { given: "A", surname: "" })).toEqual(["name"]);
    expect(siteTakes(site("hiski"), who)).toEqual([]);
  });
});

describe("the list of sites", () => {
  it("is sound", () => {
    expect(new Set(SEARCH_SITES.map((s) => s.id)).size).toBe(SEARCH_SITES.length);
    for (const s of SEARCH_SITES) { expect([s.id, badSiteUrl(s.url)]).toEqual([s.id, undefined]); expect(s.id.startsWith("own-")).toBe(false); }
  });
  it("puts those that fit the person first", () => {
    const c = readSiteChoice({}), ids = (x: { id: string }[]) => x.map((s) => s.id);
    const dk = sitesFor(c, ["DK"], [1800, 1870]);
    expect(dk.fit[0]!.id).toBe("link-lives");
    expect(ids(dk.other)).toContain("digitalarkivet");
    expect(ids(sitesFor(c, ["SE"], [1700, 1760]).other)).toContain("riksarkivet-census"); // before the censuses
    expect(ids(sitesFor(c, []).fit)).not.toContain("hiski");
  });
  it("can be changed, with only what belongs in it", () => {
    const own = { id: "own-1", label: "Village site", about: "", url: "https://village.example/?n={surname}", countries: ["DK", "x"] };
    const c = readSiteChoice({ off: ["geni", "nope", 4], urls: { ancestry: "https://www.ancestry.example/?n={surname}", geni: "javascript:alert(1)" }, own: [own, own, { ...own, id: "geni" }, { ...own, id: "own-2", url: "ftp://a" }, null] });
    expect(c).toEqual({ off: ["geni"], urls: { ancestry: "https://www.ancestry.example/?n={surname}" }, own: [{ ...own, countries: ["DK"] }] });
    expect(allSites(c).find((s) => s.id === "ancestry")!.url).toContain("ancestry.example");
    expect(sitesFor(c, ["DK"]).fit.map((s) => s.id)).toEqual(expect.arrayContaining(["own-1"]));
    expect(sitesFor(c, []).fit.map((s) => s.id)).not.toContain("geni");
    for (const x of [null, 3, "a", { off: {}, urls: [], own: "x" }]) expect(readSiteChoice(x)).toEqual({ off: [], urls: {}, own: [] });
  });
  it("refuses addresses that can't be used", () => {
    for (const u of ["", "village", "ftp://a.example/{surname}", "javascript:alert('{surname}')", "https://{surname}.example/", "https://user:pw@a.example/", "https://a.example/?x={nick}"]) expect([u, typeof badSiteUrl(u)]).toEqual([u, "string"]);
    expect(badSiteUrl("http://a.example/#/find?n={given}[ {from}-{to}]")).toBeUndefined();
  });
});

describe("what to search for", () => {
  it("offers the names someone has, and other spellings of a father's name", () => {
    const t = tree([name("Kari", "Larsdatter", "Lien"), { ...name("Kari", "Dahl"), type: "married" }]);
    expect(look(t).names.map((n) => `${n.given}|${n.surname}`)).toEqual(["Kari|Larsdatter Lien", "Kari|Larsdatter", "Kari|Lien", "Kari|Dahl", "Kari|Larsdotter"]);
    expect(look(tree([name("Ole", "Larsson")])).names.map((n) => n.surname)).toEqual(["Larsson", "Larsen"]);
    expect(look(tree([name("Ann", "Nilsen")])).names.map((n) => n.surname)).toEqual(["Nilsen", "Nilsson"]);
    expect(look(tree([name("Ann", "Owen")])).names).toHaveLength(1);
    expect(look(tree([])).names).toEqual([]);
  });
  it("gives a few years around the birth, more when it is vague", () => {
    const born = (...e: [Event["type"], string][]) => look(tree([name("A", "B")], ...e)).born;
    expect([born(["birth", "12 Mar 1850"]), born(["birth", "abt. 1850"]), born(["birth", "bet. 1840 and 1850"]), born(["baptism", "1850"]), born(["birth", "unknown"]), born(["census", "1865"])])
      .toEqual([[1848, 1852], [1848, 1852], [1840, 1850], [1848, 1852], undefined, undefined]);
    expect(look(tree([name("A", "B")], ["census", "1865"], ["death", "1870"])).lived).toEqual([1865, 1870]);
  });
  it("splits the birthplace from its country", () => {
    const t = tree([name("A", "B")], ["birth", "1850", ["Lien", "Østby", "Norge"]], ["residence", "1880", ["Chicago", "USA"]]);
    expect(look(t)).toMatchObject({ places: ["Lien", "Østby"], country: "Norway", countries: ["NO", "US"], living: false });
    expect(look(tree([name("A", "B")], ["birth", "1850", ["Lien"]]), "DK")).toMatchObject({ places: ["Lien"], countries: ["DK"] });
  });
  it("says who may be living", () => { expect([look(tree([name("A", "B")], ["birth", "1990"])).living, look(tree([name("A", "B")], ["birth", "1790"])).living]).toEqual([true, false]); });
});

describe("what was looked for", () => {
  const log = (t: Tree, more: Partial<Extract<EditCommand, { cmd: "search.log" }>> = {}) => {
    const before = JSON.stringify([[...t.persons], [...t.notes]]), ch = runCommand(t, buildIndex(t), { cmd: "search.log", personId: "a", site: "Geni", outcome: "nothing", what: "A B, born 1848–1852", on: "2026-01-02", ...more });
    applyOps(t, ch.ops); applyOps(t, ch.ops, "undo");
    expect(JSON.stringify([[...t.persons], [...t.notes]])).toBe(before);
    applyOps(t, ch.ops);
    return ch.label;
  };
  it("is kept in one note, the newest shown first", () => {
    const t = tree([name("A", "B")]);
    expect(log(t)).toBe("Noted a search for A B: Geni");
    log(t, { site: "Site · with\na dot", outcome: "found", what: undefined, on: "2026-01-03" });
    expect(t.notes.size).toBe(1);
    expect([...t.notes.values()][0]).toMatchObject({ type: SEARCH_LOG, text: "Searched on other sites\n2026-01-02 · Geni · Nothing there · A B, born 1848–1852\n2026-01-03 · Site - with a dot · Found something" });
    expect(lookedFor(t, t.persons.get("a")!)).toEqual([{ on: "2026-01-03", site: "Site - with a dot", outcome: "found", what: "" }, { on: "2026-01-02", site: "Geni", outcome: "nothing", what: "A B, born 1848–1852" }]);
  });
  it("is still read after the note was edited with formatting, or lost its type on the way through another program", () => {
    const t = tree([name("A", "B")]);
    log(t);
    const n = [...t.notes.values()][0]!;
    n.format = "html"; n.text = `<p>${n.text.replace("\n", "</p><p>")}</p><p>My own words</p>`; delete n.type;
    log(t, { site: "A & <b>", on: "2026-01-04" });
    expect(t.notes.size).toBe(1);
    expect(lookedFor(t, t.persons.get("a")!).map((l) => [l.on, l.site])).toEqual([["2026-01-04", "A & <b>"], ["2026-01-02", "Geni"]]);
  });
  it("refuses what makes no sense", () => {
    const t = tree([name("A", "B")]);
    for (const bad of [{ site: " " }, { outcome: "toString" as never }, { on: "yesterday" }, { on: "2026-13-01" }, { personId: "x" }]) expect(() => log(t, bad)).toThrow();
  });
});

describe("bringing back a record", () => {
  const URL1 = "https://www.digitalarkivet.no/en/census/person/pf001";
  const start = () => tree([name("Anna", "Berg")], ["birth", "1850"], ["death", "1920"]);
  const add = (t: Tree, more: object = {}) => {
    const r = runCommand(t, buildIndex(t), { cmd: "record.add", personId: "a", targets: [{ kind: "event", id: "e0" }, { kind: "person", id: "a", nameIndex: 0 }], url: URL1, site: "Digitalarkivet", source: { title: "Digitalarkivet" }, what: "Census 1900, no. 12", date: "1900", text: "Anna Berg, born 1850", on: "2026-12-23", ...more } as EditCommand);
    applyOps(t, r.ops);
    return r.label;
  };
  it("finds the address in what was pasted, and names the site", () => {
    expect(recordUrl(` see ${URL1}?utm_source=x&id=5&fbclid=1#top now`)).toBe(`${URL1}?id=5#top`);
    expect(recordUrl("https://a.example/x?a=%20b&b")).toBe("https://a.example/x?a=%20b&b");
    for (const bad of ["", "digitalarkivet.no/x", "javascript:alert(1)", "https://u:p@a.example/", "https://localhost/x"]) expect(recordUrl(bad)).toBeUndefined();
    expect(siteName(URL1, SEARCH_SITES)).toBe("Digitalarkivet");
    expect(siteName("https://gw.geneanet.org/x", SEARCH_SITES)).toBe("Geneanet");
    expect(siteName("https://www.records.example/x", SEARCH_SITES)).toBe("records.example");
    expect(siteName("https://notgeni.com/x", SEARCH_SITES)).toBe("notgeni.com");
    expect(siteName("https://b.co.uk/x", [{ ...SEARCH_SITES[0]!, url: "https://a.co.uk/{given}" }])).toBe("b.co.uk");
  });
  it("makes a source at its site, one citation for all it proves, and a line in the search log", () => {
    const t = start();
    expect(add(t)).toBe("Added a record on Digitalarkivet as a source for Anna Berg");
    const [c] = [...t.citations.values()], [s] = [...t.sources.values()], [r] = [...t.repositories.values()];
    expect(c).toMatchObject({ sourceId: s!.id, page: `Census 1900, no. 12, ${URL1} (seen 23 Dec 2026)`, text: "Anna Berg, born 1850" });
    expect([t.citations.size, t.events.get("e0")!.citationIds, t.persons.get("a")!.names[0]!.citationIds, t.events.get("e1")!.citationIds]).toEqual([1, [c!.id], [c!.id], []]);
    expect(s!.repositoryRefs).toEqual([{ repositoryId: r!.id }]);
    expect(r).toMatchObject({ name: "Digitalarkivet", type: "Website", urls: ["https://www.digitalarkivet.no"] });
    expect(lookedFor(t, t.persons.get("a")!)).toEqual([{ on: "2026-12-23", site: "Digitalarkivet", outcome: "found", what: "Census 1900, no. 12" }]);
    expect(hasRecord([c!], URL1)).toBe(true);
    // the next one uses what is there
    add(t, { url: `${URL1}2`, targets: [{ kind: "event", id: "e1" }], source: { title: "digitalarkivet" } });
    expect([t.citations.size, t.sources.size, t.repositories.size, lookedFor(t, t.persons.get("a")!).length]).toEqual([2, 1, 1, 1]);
  });
  it("changes nothing when something is missing", () => {
    const t = start();
    for (const bad of [{ url: "nothing" }, { targets: [] }, { source: { title: " " } }, { on: "today" }, { site: "" }, { personId: "x" }, { targets: [{ kind: "event", id: "gone" }] }, { confidence: 9 }]) expect(() => add(t, bad)).toThrow();
    expect([t.sources.size, t.repositories.size, t.citations.size]).toEqual([0, 0, 0]);
  });
});
