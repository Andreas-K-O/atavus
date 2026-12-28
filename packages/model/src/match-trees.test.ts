// Holding a relative's file against the tree, on the made-up example family.
import { describe, expect, it } from "vitest";
import { answerAside, asideCompare, asideView, asideWork, buildIndex, dateFit, noAnswers, placeFit, exampleTree, graphFromTree, matchTrees, parseDateInput, type AsideAnswer, type AsideAnswers, type Id, type Person, type Tree } from "./index";

/** The same family as someone else would have it: other ids, no marks. */
function relative(t = exampleTree()): Tree {
  const x = (id: Id) => `x${id}`, persons = new Map([...t.persons.values()].map((p) => [x(p.id), { ...p, id: x(p.id), uid: undefined }]));
  const families = new Map([...t.families.values()].map((f) => [x(f.id), { ...f, id: x(f.id), fatherId: f.fatherId && x(f.fatherId), motherId: f.motherId && x(f.motherId), children: f.children.map((c) => ({ ...c, personId: x(c.personId) })) }]));
  return { ...t, persons, families };
}
const match = (a: Tree, b: Tree) => matchTrees(a, buildIndex(a), b, buildIndex(b));
const work = (a: Tree, b: Tree, answers: AsideAnswers = noAnswers()) => { const ix = buildIndex(a); return asideWork(a, ix, graphFromTree(a, ix), b, buildIndex(b), answers); };
const right = (l: { a: Id; b: Id }[]) => l.filter((p) => p.a === `x${p.b}`).length;
const person = (t: Tree, id: Id) => t.persons.get(id)!;
const setDate = (t: Tree, p: Person, type: string, text: string | undefined) => { for (const r of p.eventRefs) { const e = t.events.get(r.eventId)!; if (e.type === type) { if (text) e.date = parseDateInput(text).value; else delete e.date; } } };
const rest = () => ({ noteIds: [] as Id[], citationIds: [] as Id[], mediaRefs: [] });

describe("who in a file is who in the tree", () => {
  it("finds everyone when it is the same family", () => {
    const m = match(relative(), exampleTree());
    expect([right(m.here), m.here.length, m.look, m.fresh, m.loose]).toEqual([21, 21, [], [], []]);
    expect(m.here.find((p) => p.b === "p11")!.reasons).toEqual(["same name", "born the same day", "died the same day", "same parents", "same partner", "same child", "same siblings"]);
  });

  it("finds them under a married name, in another spelling, and without dates", () => {
    const f = relative();
    person(f, "xp8").names = [{ given: "Hélene", surnames: [{ name: "Hartwell" }] }]; // Hélène Laurier
    person(f, "xp4").names = [{ given: "Odette", surnames: [] }];
    person(f, "xp12").names = [{ given: "Julian Edmund", surnames: [{ name: "Hartwel" }] }];
    for (const id of ["xp8", "xp4", "xp9", "xp12"]) for (const type of ["birth", "death"]) setDate(f, person(f, id), type, undefined);
    const m = match(f, exampleTree()); // f shares its facts with nothing else: exampleTree makes them anew
    expect([right(m.here), m.here.length + m.look.length, m.fresh.length]).toEqual([21 - m.look.length, 21, 0]);
    expect(right(m.look)).toBe(m.look.length);
  });

  it("knows someone by their id in a copy of the tree, unless they are someone else by now", () => {
    const id = "0b5d1f6e-1111-4222-8333-444455556666", alone = (given: string): Person => ({ id, sex: "M", names: [{ given, surnames: [{ name: "Sale" }] }], eventRefs: [], attributes: [], ...rest() } as unknown as Person);
    const both = (a: string, b: string) => { const f = relative(), t = exampleTree(); f.persons.set(id, alone(a)); t.persons.set(id, alone(b)); return match(f, t).here.some((p) => p.a === id && p.b === id); };
    expect([both("Otto", "Otto"), both("Otto", "Benjamin")]).toEqual([true, false]);
  });

  it("tells a child from the one it was named after", () => {
    const f = relative(), p = person(f, "xp7"); // Frederick, 1902, died a week old
    setDate(f, p, "birth", "20 May 1905"); setDate(f, p, "death", "1970");
    const m = match(f, exampleTree());
    expect([m.fresh, m.here.length]).toEqual([["xp7"], 20]);
  });

  it("asks when only the first name says so", () => {
    const f = relative(), t = exampleTree();
    // there by first name and one parent only, with another surname
    person(f, "xp9").names = [{ given: "Marcel", surnames: [{ name: "Duval" }] }];
    setDate(f, person(f, "xp9"), "birth", undefined); setDate(f, person(f, "xp9"), "death", undefined);
    f.families.get("xf1")!.fatherId = undefined;
    for (const [x, id] of [[f, "xf1"], [t, "f1"]] as const) x.families.get(id)!.children = x.families.get(id)!.children.filter((c) => c.personId.endsWith("p9"));
    const m = match(f, t);
    expect(m.look).toEqual([{ a: "xp9", b: "p9", reasons: ["similar name", "same parent"] }]);
  });

  it("asks about another first name in the same place of the family", () => {
    const f = relative();
    person(f, "xp10").names = [{ given: "Sam", surnames: [{ name: "Whitlock" }] }]; // the husband of p6
    person(f, "xp17").names = [{ given: "Pip", surnames: [{ name: "Hartwell" }] }]; // born the same day to the same parents
    const m = match(f, exampleTree());
    expect(m.look).toEqual([
      { a: "xp10", b: "p10", reasons: ["another first name", "born the same year", "died the same year", "same partner"] },
      { a: "xp17", b: "p17", reasons: ["another first name", "born the same day", "same parents", "same sibling"] },
    ]);
    expect(m.fresh).toEqual([]);
  });

  it("knows who is new, whom they belong to, and who belongs to nobody here", () => {
    const f = relative(), t = exampleTree();
    for (const id of ["p20", "p21"]) t.persons.delete(id);
    t.families.get("f6")!.children = [];
    f.persons.set("xz", { id: "xz", sex: "F", names: [{ given: "Wilma", surnames: [{ name: "Stranger" }] }], eventRefs: [], ...rest() });
    const m = match(f, t);
    expect([m.fresh, m.loose]).toEqual([["xp20", "xp21"], ["xz"]]);
    const v = asideView(work(f, t), noAnswers());
    expect(v.people).toBe(22);
    expect(v.fresh[0]).toEqual({ id: "xp20", name: "Maya Castell", years: "1990", sex: "F", of: "daughter of Leo Castell", known: true, comes: true });
    expect(v.fresh[2]).toEqual({ id: "xz", name: "Wilma Stranger", years: "", sex: "F", comes: false, loose: 1 });
  });

  it("goes by the mark of the record, unless it is someone else by now", () => {
    const f = relative(), t = exampleTree();
    person(f, "xp10").uid = person(t, "p10").uid = "U10";
    person(f, "xp10").names = [{ given: "Samuel", surnames: [{ name: "Whitlocke-Jones" }] }];
    person(f, "xp18").uid = person(t, "p17").uid = "U17"; // David is not Philip
    const m = match(f, t);
    expect(m.here.find((p) => p.a === "xp10")!.b).toBe("p10");
    expect(m.here.find((p) => p.a === "xp18")!.b).toBe("p18");
  });

  it("puts nobody in two places, and takes someone without a name for the only one it can be", () => {
    const f = relative();
    person(f, "xp4").names = [{ given: "NN", surnames: [] }];
    setDate(f, person(f, "xp4"), "birth", undefined); setDate(f, person(f, "xp4"), "death", undefined);
    const m = match(f, exampleTree()), all = [...m.here, ...m.look];
    expect(all.find((p) => p.a === "xp4")).toMatchObject({ b: "p4", reasons: ["one has no name", "same partner", "same children in common"].map((r) => r.replace("same children", "2 children")) });
    expect(new Set(m.here.map((p) => p.b)).size).toBe(m.here.length);
  });

  it("changes neither tree", () => {
    const f = relative(), t = exampleTree(), was = JSON.stringify([[...f.persons], [...t.persons], [...f.families], [...t.families]]);
    match(f, t);
    expect(JSON.stringify([[...f.persons], [...t.persons], [...f.families], [...t.families]])).toBe(was);
    expect(match({ ...f, persons: new Map(), families: new Map() }, t)).toEqual({ here: [], look: [], fresh: [], loose: [] });
  });
});

describe("what the user says about a file", () => {
  const say = (f: Tree, t: Tree, ...all: AsideAnswer[]) => all.reduce((n, x) => answerAside(work(f, t, n), t, n, x), noAnswers());
  const come = (f: Tree, t: Tree, n: AsideAnswers) => asideView(work(f, t, n), n).fresh.filter((p) => p.comes).map((p) => p.id);
  /** Here without the whole family of Julian: his wife, children and grandchildren are new. */
  const without = () => {
    const t = exampleTree();
    for (const id of ["p14", "p16", "p17", "p19", "p20", "p21"]) t.persons.delete(id);
    for (const id of ["f5", "f6"]) t.families.delete(id);
    return t;
  };

  it("settles their relatives too, and can be taken back", () => {
    const f = relative(), t = exampleTree();
    // nothing in common but the family: other names altogether
    for (const [id, given] of [["xp1", "Aa"], ["xp2", "Bb"]] as const) { person(f, id).names = [{ given, surnames: [{ name: "Cc" }] }]; for (const type of ["birth", "death"]) setDate(f, person(f, id), type, undefined); }
    for (const id of ["xp5", "xp6", "xp7"]) f.persons.delete(id);
    f.families.get("xf0")!.children = [];
    expect(work(f, t).match.loose).toEqual(["xp1", "xp2"]);
    person(f, "xp2").names[0]!.given = "Clara";
    let n = say(f, t, { do: "same", a: "xp1", b: "p1" });
    const { here } = work(f, t, n).match;
    expect(here.find((p) => p.a === "xp1")).toEqual({ a: "xp1", b: "p1", reasons: ["you said so"], said: true });
    expect([...work(f, t, n).match.here, ...work(f, t, n).match.look].find((p) => p.a === "xp2")!.b).toBe("p2"); // his wife with him
    n = answerAside(work(f, t, n), t, n, { do: "forget", a: "xp1", b: "p1" });
    expect(n).toEqual(noAnswers());
  });

  it("keeps two apart who are not the same", () => {
    const f = relative(), t = exampleTree(), n = say(f, t, { do: "not", a: "xp10", b: "p10" }), w = work(f, t, n);
    expect(w.match.fresh).toEqual(["xp10"]);
    expect(asideView(w, n).said.map((s) => [s.a.name, s.b, s.same])).toEqual([["Samuel Whitlock", "p10", false]]);
    // and the other way after all
    const m = answerAside(w, t, n, { do: "same", a: "xp10", b: "p10" });
    expect([m.same, m.not]).toEqual([[["xp10", "p10"]], []]);
    expect(() => answerAside(w, t, m, { do: "same", a: "xp15", b: "p10" })).toThrow("You said that this is Samuel Whitlock in the file");
    expect(() => answerAside(w, t, m, { do: "same", a: "nobody", b: "p10" })).toThrow("not in the file");
  });

  it("leaves people out with those who are connected only through them, and brings them back", () => {
    const f = relative(), t = without(), all = ["xp14", "xp16", "xp17", "xp19", "xp20", "xp21"];
    expect(come(f, t, noAnswers())).toEqual(all);
    let n = say(f, t, { do: "tick", ids: ["xp16"], on: false });
    expect(come(f, t, n)).toEqual(["xp14", "xp17"]);
    expect(asideView(work(f, t, n), n).fresh.find((p) => p.id === "xp20")).toMatchObject({ comes: false, through: "Nora Hartwell" });
    n = answerAside(work(f, t, n), t, n, { do: "tick", ids: ["xp20"], on: true }); // she comes with her mother, who links her
    expect(come(f, t, n)).toContain("xp20");
    expect(come(f, t, n).some((id) => id === "xp16" || id === "xp19")).toBe(true);
    n = say(f, t, { do: "tick", ids: all, on: false }, { do: "tick", ids: all, on: true });
    expect(come(f, t, n)).toEqual(all);
  });

  it("takes those connected to nobody here only when told, with whom they belong to", () => {
    const f = relative(), t = exampleTree(), z = (id: string) => f.persons.set(id, { id, sex: "U", names: [{ given: id, surnames: [] }], eventRefs: [], ...rest() });
    z("z1"); z("z2"); z("z3");
    f.families.set("zf", { id: "zf", type: "unknown", fatherId: "z1", children: [{ personId: "z2" }], eventRefs: [], ...rest() });
    expect(come(f, t, noAnswers())).toEqual([]);
    let n = say(f, t, { do: "tick", ids: ["z2"], on: true });
    expect(come(f, t, n)).toEqual(["z1", "z2"]);
    n = answerAside(work(f, t, n), t, n, { do: "tick", ids: ["z1"], on: false });
    expect(come(f, t, n)).toEqual(["z2"]);
  });
});

describe("what differs", () => {
  const d = (s: string) => parseDateInput(s).value, dates = (a: string, b: string) => dateFit(d(a), d(b));
  it("tells a more exact date from another one", () => {
    expect([dates("12 Mar 1850", "1850"), dates("1850", "12 Mar 1850"), dates("Mar 1850", "Mar 1850"), dates("1851", "1850"), dates("13 Mar 1850", "12 Mar 1850"), dates("1852", "about 1850"), dates("about 1850", "4 May 1852"), dates("1870", "about 1850"), dates("1860", "before 1870"), dates("1880", "before 1870"), dates("1855", "between 1850 and 1860"), dateFit(undefined, d("1850")), dateFit(d("1850"), undefined)])
      .toEqual(["finer", "coarser", "same", "differs", "differs", "finer", "coarser", "differs", "finer", "differs", "finer", "ours", "theirs"]);
  });
  it("takes a place written shorter or longer for the same", () => {
    expect([placeFit(["York"], ["York", "England"]), placeFit(["York, Yorkshire, England"], ["York", "England"]), placeFit(["Hill farm", "York"], ["York", "England"]), placeFit(["England"], ["York", "England"]), placeFit(["Leeds", "England"], ["York", "England"]), placeFit([], ["York"])])
      .toEqual(["same", "same", "finer", "coarser", "differs", "ours"]);
  });

  it("lists what is missing here, what is more exact, and what differs", () => {
    const f = relative(), t = exampleTree();
    const mine = (id: Id, type: string, text?: string) => setDate(t, person(t, id), type, text);
    f.events = exampleTree().events; f.places = exampleTree().places;
    mine("p1", "birth", "1868"); mine("p3", "death", "1933");
    t.persons.get("p5")!.eventRefs = t.persons.get("p5")!.eventRefs.filter((r) => t.events.get(r.eventId)!.type !== "occupation");
    person(f, "xp8").names = [{ given: "Hélène Marie", surnames: [{ name: "Laurier" }] }];
    person(f, "xp4").names = [{ given: "Odette", surnames: [{ name: "Duval" }] }];
    person(f, "xp2").names = [{ given: "Clara", surnames: [{ name: "Hartwell" }] }]; // under her husband's name: no difference
    setDate(f, { eventRefs: f.families.get("xf4")!.eventRefs } as Person, "marriage", "4 Aug 1950");
    const w = work(f, t), v = asideView(w, noAnswers()), rows = v.differs.map((x) => [x.b, x.what, x.theirs, x.mine, x.state, x.choice]);
    expect(v.look).toEqual([]);
    expect(rows).toEqual([
      ["p1", "Birth", "3 Feb 1868, Whitby, England", "1868, Whitby, England", "better", "mine"],
      ["p8", "Name", "Hélène Marie Laurier", "Hélène Laurier", "better", "mine"],
      ["p3", "Death", "4 Oct 1932, Lyon, France", "1933, Lyon, France", "differs", "mine"],
      ["p4", "Name", "Odette Duval", "Odette Marchand", "differs", "mine"],
      ["p15", "Marriage with Rose Hartwell", "4 Aug 1950, Bristol, England", "4 Aug 1949, Bristol, England", "differs", "mine"],
    ]);
    expect(v.here.find((p) => p.b === "p5")!.adds).toBe(1);
    expect(v.here.filter((p) => p.adds).length).toBe(1);
    const { id } = v.differs[0]!, n = answerAside(w, t, noAnswers(), { do: "choose", ids: [id], as: "theirs" });
    expect(asideView(w, n).differs[0]!.choice).toBe("theirs");
    expect(answerAside(w, t, n, { do: "choose", ids: [id], as: "mine" }).choices).toEqual({});
  });

  it("keeps another father, and shows two people side by side", () => {
    const f = relative(), t = exampleTree();
    person(f, "xp10").names = [{ given: "Hector", surnames: [{ name: "Bly" }] }];
    f.families.get("xf4")!.fatherId = "xp10"; // David's father is someone else there
    f.families.get("xf3")!.fatherId = undefined;
    const w = work(f, t), c = asideCompare(w, t, buildIndex(t), graphFromTree(t), "xp18", "p18")!;
    expect(c.facts.filter((r) => r.state !== "same")).toEqual([{ key: "fatherId", what: "Father", theirs: "Hector Bly", mine: "Thomas Averill", state: "differs", can: ["mine", "both"] }]);
    expect(c.kin[0]).toMatchObject({ what: "Parents", theirs: [{ name: "Hector Bly" }, { name: "Rose Hartwell", both: true }], mine: [{ name: "Thomas Averill" }, { name: "Rose Hartwell", both: true }] });
    const alone = asideCompare(w, t, buildIndex(t), graphFromTree(t), "xp10")!;
    expect([alone.b, alone.facts.map((r) => [r.what, r.theirs, r.mine])]).toEqual([undefined, [["Birth", "1893, Bristol, England", ""], ["Death", "bet. 1960 and 1965, Bristol, England", ""]]]);
    expect(asideCompare(w, t, buildIndex(t), graphFromTree(t), "nobody")).toBeUndefined();
  });
});
