// Filters on people, on the made-up example family.
import { describe, expect, it } from "vitest";
import { buildIndex, exampleTree, FILTER_FIELDS, FILTER_IDEAS, filterPeople, filterSays, readFilter, readSavedFilter, ruleSays, type FilterRule, type PeopleFilter, type Tree } from "./index";

const t = exampleTree();
const ids = (f: PeopleFilter, o: Parameters<typeof filterPeople>[3] = {}, tree: Tree = t) => filterPeople(tree, buildIndex(tree), f, { home: "p20", year: 2026, ...o });
const by = (...rules: FilterRule[]) => ids({ rules });
const everyone = [...t.persons.keys()];
const own = (id: string, type: string) => t.persons.get(id)!.eventRefs.map((r) => t.events.get(r.eventId)!).find((e) => e.type === type);
const parents = (id: string) => [...t.families.values()].filter((f) => f.children.some((c) => c.personId === id)).flatMap((f) => [f.fatherId!, f.motherId!]);

describe("a filter on people", () => {
  it("finds by name, sex and living", () => {
    const { given, surnames } = t.persons.get("p11")!.names[0]!;
    expect(by({ field: "name", text: `${given} ${surnames[0]!.name}` })).toContain("p11");
    expect(by({ field: "given", text: given })).toContain("p11");
    expect(by({ field: "surname", text: given })).not.toContain("p11");
    expect(by({ field: "sex", value: "F" })).toEqual(everyone.filter((id) => t.persons.get(id)!.sex === "F"));
    expect(by({ field: "living", value: "yes" })).toContain("p20");
    expect(by({ field: "living", value: "no" })).not.toContain("p20");
  });
  it("finds by when and where something was", () => {
    const y = own("p11", "birth")!.date!.start!.y!;
    expect(by({ field: "birth", from: y, to: y })).toEqual(everyone.filter((id) => own(id, "birth")?.date?.start?.y === y));
    expect(by({ field: "birth", to: y - 1 })).not.toContain("p11");
    // what a place lies in counts too
    const york = by({ field: "birth", place: "york" });
    expect(york.length).toBeGreaterThan(0); expect(york.length).toBeLessThan(everyone.length);
    expect(by({ field: "birth", place: "nowhere at all" })).toEqual([]);
    expect(by({ field: "fact", kind: "occupation" })).toEqual(everyone.filter((id) => own(id, "occupation")));
    const job = everyone.find((id) => own(id, "occupation"))!;
    expect(by({ field: "fact", kind: "occupation", text: own(job, "occupation")!.description! })).toContain(job);
    expect(by({ field: "death" }).sort()).toEqual(everyone.filter((id) => own(id, "death")).sort());
  });
  it("counts a stretch of years when any of it fits", () => {
    const x = exampleTree(), e = x.events.get(x.persons.get("p1")!.eventRefs[0]!.eventId)!;
    e.date = { mod: "between", start: { y: 1700 }, end: { y: 1710 }, text: "", sort: 17000000 } as never;
    expect(ids({ rules: [{ field: "birth", from: 1708, to: 1720 }] }, {}, x)).toEqual(["p1"]);
    expect(ids({ rules: [{ field: "birth", from: 1711, to: 1720 }] }, {}, x)).toEqual([]);
  });
  it("finds relatives, of the home person when nobody is named", () => {
    expect(by({ field: "ancestor", to: 1 }).sort()).toEqual(parents("p20").sort());
    expect(by({ field: "ancestor", from: 2, to: 2 }).sort()).toEqual(parents("p20").flatMap(parents).sort());
    expect(by({ field: "descendant", person: parents("p20")[0]! })).toContain("p20");
    expect(by({ field: "blood" })).toEqual(expect.arrayContaining(["p20", ...parents("p20")]));
    expect(ids({ rules: [{ field: "ancestor" }] }, { home: undefined })).toEqual([]);
    expect(by({ field: "ancestor", person: "gone" })).toEqual([]);
  });
  it("leaves the adopted out of the blood", () => {
    const x = exampleTree(), dad = parents("p20")[0]!, f = [...x.families.values()].find((q) => q.children.some((c) => c.personId === "p20"))!;
    f.children.find((c) => c.personId === "p20")!.fatherRel = "adopted";
    expect(ids({ rules: [{ field: "blood" }] }, {}, x)).not.toContain(dad);
  });
  it("finds what is missing, tagged, private or to do", () => {
    const x = exampleTree();
    x.persons.get("p1")!.tags = ["Ask"]; x.persons.get("p2")!.private = true;
    x.notes.set("td", { id: "td", type: "To Do", text: "To do: look" }); x.persons.get("p11")!.noteIds.push("td");
    const of = (r: FilterRule) => ids({ rules: [r] }, {}, x);
    expect([of({ field: "tag", value: "ask" }), of({ field: "private" }), of({ field: "todo" })]).toEqual([["p1"], ["p2"], ["p11"]]);
    expect(of({ field: "tag", value: "ask", not: true })).toHaveLength(x.persons.size - 1);
    expect(of({ field: "words", text: "made up" })).toEqual(["p16"]);
    expect(by({ field: "missing", value: "parents" })).toEqual(everyone.filter((id) => !parents(id).length));
    expect(by({ field: "sources", to: 0 })).toEqual(everyone);
  });
  it("puts conditions together: all of them, or one of them, and turned round", () => {
    const f = by({ field: "sex", value: "F" }), dead = by({ field: "death" });
    expect(by({ field: "sex", value: "F" }, { field: "death" })).toEqual(f.filter((id) => dead.includes(id)));
    expect(ids({ any: true, rules: [{ field: "sex", value: "F" }, { field: "death" }] })).toEqual(everyone.filter((id) => f.includes(id) || dead.includes(id)));
    expect(by({ field: "sex", value: "F", not: true })).toEqual(everyone.filter((id) => !f.includes(id)));
    // one that isn't filled in yet asks nothing
    expect(by({ field: "name" }, { field: "sex", value: "F" })).toEqual(f);
    expect(by()).toEqual(everyone);
  });
  it("can ask for another filter, but not for itself", () => {
    const saved = [{ id: "a", name: "A", rules: [{ field: "sex", value: "F" }] }, { id: "b", name: "B", rules: [{ field: "filter", value: "c" }] }, { id: "c", name: "C", rules: [{ field: "filter", value: "b" }] }];
    expect(ids({ rules: [{ field: "filter", value: "a" }] }, { saved })).toEqual(by({ field: "sex", value: "F" }));
    for (const value of ["b", "gone"]) expect(ids({ rules: [{ field: "filter", value }] }, { saved })).toEqual([]);
  });
  it("runs every condition there is, however little is filled in", () => {
    for (const f of FILTER_FIELDS) for (const r of [{ field: f.id }, { field: f.id, value: f.choices?.[0]?.value ?? "x", text: "a", place: "a", kind: "birth", from: 1, to: 2 }] as FilterRule[]) expect(by(r).length, f.id).toBeLessThanOrEqual(everyone.length);
    expect(new Set(FILTER_FIELDS.map((f) => f.id)).size).toBe(FILTER_FIELDS.length);
    for (const x of FILTER_IDEAS) { expect(readFilter(x.filter)).toEqual(x.filter); expect(x.filter.rules.every(ruleSays)).toBe(true); }
  });
  it("is read with nothing in it but what belongs there", () => {
    expect(readFilter({ any: "yes", x: 1, rules: [{ field: "birth", from: 1800, text: "no", not: 1 }] })).toEqual({ rules: [{ field: "birth", from: 1800 }] });
    for (const bad of [null, {}, { rules: [{ field: "nope" }] }, { rules: [{ field: "sex", value: "Q" }] }, { rules: [{ field: "birth", from: "1800" }] }, { rules: [{ field: "name", text: "x".repeat(201) }] }, { rules: Array(31).fill({ field: "todo" }) }]) expect(readFilter(bad)).toBeUndefined();
    expect(readSavedFilter({ id: "a", name: " Mine ", rules: [] })).toEqual({ id: "a", name: "Mine", rules: [] });
    for (const bad of [{ id: "a/b", name: "x", rules: [] }, { id: "a", name: " ", rules: [] }]) expect(readSavedFilter(bad)).toBeUndefined();
  });
});

it("says a filter in words", () => {
  const says = (f: PeopleFilter) => filterSays(f, { who: (id) => id ?? "home", saved: [{ id: "k", name: "Kept", rules: [] }] });
  expect(says({ rules: [{ field: "birth", from: 1800, to: 1850, place: "Dale" }, { field: "sex", value: "M", not: true }, { field: "sex", value: "F" }, { field: "name" }] })).toEqual(["Birth or baptism: is recorded, 1800–1850, Dale", "Sex: is not male", "Sex: female"]);
  expect(says({ any: true, rules: [{ field: "ancestor", to: 4 }, { field: "age", from: 90 }, { field: "filter", value: "k" }, { field: "tag", value: "seen" }, { field: "missing", value: "photo" }] }))
    .toEqual(["People who fit at least one of these:", "Ancestor of: home, at most 4 generations", "Age at death: was at least 90 years", "Another filter: fits Kept", "Tag: seen", "Something missing: lacks a photo"]);
  for (const f of FILTER_IDEAS) expect(says(f.filter).join("")).toMatch(/\w: /);
});
