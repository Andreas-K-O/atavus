import { describe, expect, it } from "vitest";
import {
  applyOps, buildIndex, emptyTree, kinship, linesKnown, livingPeople, parseDateInput, runCommand, worthKey, worthLooking, worthPage,
  type Event, type Id, type Tree, type WorthAsk, type WorthKind,
} from "./index";

const none = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] as { mediaId: string }[] });
type Facts = Partial<Record<Event["type"], string>>;
function make() {
  const t = emptyTree("Made up");
  const person = (id: Id, given: string, facts: Facts = {}) => {
    t.persons.set(id, { id, sex: "U", names: [{ given, surnames: [{ name: "Berg" }] }], eventRefs: [], ...none() });
    for (const [type, date] of Object.entries(facts)) { const e = `${id}-${type}`; t.events.set(e, { id: e, type: type as Event["type"], date: parseDateInput(date).value, ...none() }); t.persons.get(id)!.eventRefs.push({ eventId: e, role: "primary" }); }
  };
  const family = (id: Id, fatherId: Id | undefined, motherId: Id | undefined, ...children: Id[]) => t.families.set(id, { id, ...(fatherId && { fatherId }), ...(motherId && { motherId }), children: children.map((personId) => ({ personId })), eventRefs: [], ...none() } as never);
  return { t, person, family };
}
/** Home, with parents, a grandfather, his sister and her child, and a wife's father. */
function example(): Tree {
  const { t, person, family } = make();
  person("home", "Nils", { birth: "1950", death: "2010" });
  person("dad", "Ole", { birth: "1920", death: "1990" });
  person("mum", "Kari", { birth: "1922" , death: "1999" });
  person("grandad", "Per", { birth: "3 May 1890" });
  person("aunt", "Anna", { birth: "1893", death: "1970" });
  person("cousin", "Lise", { birth: "1915", death: "1980" });
  person("great", "Hans", { birth: "1860", death: "1930" });
  person("wife", "Eva", { birth: "1952", death: "2015" });
  person("nn", "NN");
  family("f1", "dad", "mum", "home"); family("f2", "grandad", "nn", "dad"); family("f3", "great", undefined, "grandad", "aunt"); family("f4", undefined, "aunt", "cousin"); family("f5", "home", "wife");
  t.meta.homePersonId = "home";
  return t;
}
const all = (t: Tree) => { const ix = buildIndex(t); return worthLooking(t, ix, livingPeople(t, ix, 2026)); };
const of = (t: Tree, kind: WorthKind) => all(t).all.filter((w) => w.kind === kind);
const page = (t: Tree, ask: Partial<WorthAsk> = {}, aside = {}) => worthPage(t, buildIndex(t), all(t), aside, { kind: "parents", view: "fresh", ...ask });

describe("what is worth looking for", () => {
  it("lists who has no parents, the direct line first, then its brothers and sisters, and the rest", () => {
    expect(of(example(), "parents").map((w) => [w.id, w.group, w.missing])).toEqual([
      ["mum", "line", "No parents"], ["dad", "line", "No mother"], ["grandad", "line", "No mother"], ["great", "line", "No parents"],
      ["aunt", "siblings", "No mother"], ["cousin", "blood", "No father"], ["wife", "other", "No parents"],
    ]);
  });
  it("says what to try", () => {
    const t = example();
    expect(of(t, "death")).toMatchObject([{ id: "grandad", missing: "No date of death", hint: "Burial or death record, after 1890" }]);
    t.places.set("p", { id: "p", name: "Østby", enclosedBy: [], ...none() } as never); t.events.get("grandad-birth")!.placeId = "p";
    expect(of(t, "parents").find((w) => w.id === "grandad")!.hint).toBe("Baptism or birth record, 3 May 1890, Østby");
  });
  it("leaves out the living and those with no first name to search for", () => {
    const { t, person, family } = make();
    person("a", "Nils", { birth: "2000" }); person("b", "?", { death: "1900" }); person("c", "", { death: "1900" }); person("d", "Ola", { death: "1900" }); person("e", "Unnamed by dates");
    family("f", "b", "d", "a");
    expect(new Set(all(t).all.map((w) => w.id))).toEqual(new Set(["d"]));
    expect(all(t).all[0]!.group).toBe("other"); // no home person
  });
  it("counts a source on the person, a name or a fact", () => {
    const t = example();
    t.persons.get("dad")!.citationIds.push("c"); t.persons.get("mum")!.names[0]!.citationIds = ["c"]; t.events.get("great-death")!.citationIds.push("c");
    expect(of(t, "source").map((w) => w.id)).toEqual(["home", "grandad", "aunt", "cousin", "wife"]);
  });
  it("copes with someone who is their own ancestor, and cousins who married", () => {
    const t = example();
    t.families.set("loop", { id: "loop", fatherId: "home", children: [{ personId: "great" }], eventRefs: [], ...none() } as never);
    expect(new Set(all(t).all.map(worthKey)).size).toBe(all(t).all.length);
  });
  it("shows one list at a time, with what each holds", () => {
    const t = example(), a = page(t, { count: 2 });
    expect(a).toMatchObject({ home: "Nils", total: 7, old: 0, groups: { line: 4, siblings: 1, blood: 1, other: 1 }, views: { fresh: 7, searched: 0, aside: 0 } });
    expect(a.rows.map((r) => [r.id, r.words])).toEqual([["mum", "parent"], ["dad", "parent"]]);
    expect(page(t).rows.map((r) => r.words)).toEqual(["parent", "parent", "grandparent", "great-grandparent", expect.stringMatching(/aunt/), expect.stringMatching(/cousin/), expect.any(String)]);
    // the same words as How are we related?
    const ix = buildIndex(t);
    for (const r of page(t).rows) expect([r.id, r.words]).toEqual([r.id, kinship(t, ix, "home", r.id).ways[0]!.words]);
    expect(page(t, { group: "siblings" }).rows.map((r) => r.id)).toEqual(["aunt"]);
    const aside = { "parents:mum": "" };
    expect([page(t, {}, aside).total, page(t, { view: "aside" }, aside).rows[0]!.id, page(t, { kind: "source" }, aside).views.aside]).toEqual([6, "mum", 0]);
    applyOps(t, runCommand(t, buildIndex(t), { cmd: "search.log", personId: "dad", site: "Geni", outcome: "nothing", on: "2026-12-23" }).ops);
    expect(page(t, { view: "searched" })).toMatchObject({ total: 1, rows: [{ id: "dad", looked: { sites: 1, last: { site: "Geni", outcome: "nothing" } } }] });
    expect(page(t).views).toEqual({ fresh: 6, searched: 1, aside: 0 });
  });
  it("leaves out those from before there were records, until asked, also when only their family tells", () => {
    const { t, person, family } = make();
    person("kid", "Tor", { birth: "1580" }); person("dad", "Alv"); family("f", "dad", undefined, "kid");
    expect(page(t)).toMatchObject({ total: 0, old: 2 });
    expect(page(t, { old: true })).toMatchObject({ total: 2, old: 0 });
  });
});

describe("how complete the home person's lines are", () => {
  const known = (t: Tree) => linesKnown(t, buildIndex(t), all(t));
  it("counts who is known of those there could be, for each line", () => {
    const k = known(example()), line = (l: string) => k.lines.find((x) => x.line === l)!;
    expect(k.home).toBe("Nils Berg");
    // dad and mum; grandad (NN is not known); great
    expect(line("").rows.map((r) => [r.gen, r.known, r.could, r.people])).toEqual([[1, 2, 2, 2], [2, 1, 4, 1], [3, 1, 8, 1]]);
    expect(line("ff")).toMatchObject({ name: "Per Berg", known: 2, rows: [{ gen: 2, known: 1, could: 1 }, { gen: 3, known: 1, could: 2 }] });
    expect(["fm", "mf", "mm"].map((l) => [line(l).name, line(l).known])).toEqual([[undefined, 0], [undefined, 0], [undefined, 0]]);
  });
  it("misses the same as the list for that line and generation", () => {
    const t = example(), k = known(t);
    for (const l of k.lines) for (const r of l.rows) for (const kind of ["parents", "birth", "place", "death", "source"] as const) {
      expect(page(t, { kind, line: l.line, gen: r.gen, old: true }).total).toBe(r.missing[kind]);
    }
    expect(page(t, { kind: "death", line: "ff" }).rows.map((w) => w.id)).toEqual(["grandad"]);
    expect(page(t, { kind: "death", line: "mm" }).total).toBe(0);
  });
  it("counts someone who is an ancestor in two ways for each place they fill, and gets out of a loop", () => {
    const { t, person, family } = make();
    for (const id of ["home", "dad", "mum", "gf", "gm"]) person(id, id, { birth: "1800" });
    family("f1", "dad", "mum", "home"); family("f2", "gf", "gm", "dad", "mum");
    t.meta.homePersonId = "home";
    expect(known(t).lines[0]!.rows.map((r) => [r.known, r.different, r.people])).toEqual([[2, 2, 2], [4, 2, 2]]);
    expect(known(t).lines[0]!.known).toBe(4);
    family("f3", "home", undefined, "gf");
    expect(known(t).lines[0]!.rows.length).toBeLessThan(100);
  });
  it("has nothing to say without a home person", () => { const t = example(); t.meta.homePersonId = undefined; expect(known(t)).toEqual({ lines: [] }); });
});
