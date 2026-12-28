// A newer file from the same relative, on the made-up example family.
import { describe, expect, it } from "vitest";
import {
  asideView, asideWork, buildIndex, chooseAgain, exampleTree, findKeys, graphFromTree, noAnswers, parseDateInput, recallAside, rememberAside, sameRelative, withoutRecalled, withRecalled,
  type AsideAnswers, type AsideMemory, type Id, type Tree,
} from "./index";

/** The example family as a file: ids of its own, numbered from `first`. */
function file(mark: string, first = 1, change?: (t: Tree) => void): Tree {
  const t = exampleTree();
  change?.(t);
  const x = (id: Id) => `${mark}${id}`;
  let n = first;
  return {
    ...t, persons: new Map([...t.persons.values()].map((p) => [x(p.id), { ...p, id: x(p.id), uid: undefined, ref: `I${n++}` }])),
    families: new Map([...t.families.values()].map((f) => [x(f.id), { ...f, id: x(f.id), fatherId: f.fatherId && x(f.fatherId), motherId: f.motherId && x(f.motherId), children: f.children.map((c) => ({ ...c, personId: x(c.personId) })) }])),
  };
}
const work = (f: Tree, t: Tree, a: AsideAnswers = noAnswers()) => { const ix = buildIndex(f); return asideWork(f, ix, graphFromTree(f, ix), t, buildIndex(t), a); };
const about = { id: "one", file: "cousin.ged", at: "2026-01-02T03:04:05Z" };
const born = (t: Tree, id: Id, text: string) => { for (const r of t.persons.get(id)!.eventRefs) { const e = t.events.get(r.eventId)!; if (e.type === "birth") e.date = parseDateInput(text).value; } };
/** As when the newer file is opened. */
const opened = (m: AsideMemory, f: Tree, t: Tree) => {
  const since = recallAside(m, f, t), a = withRecalled(noAnswers(), since.answers), w = work(f, t, a);
  a.choices = chooseAgain(w, since);
  return { a, since, v: asideView(w, a, since) };
};

describe("a newer file from the same relative", () => {
  it("finds everyone again by number and name, also when they have been numbered afresh", () => {
    const old = file("a"), m = rememberAside(work(old, exampleTree()), exampleTree(), noAnswers(), about, true);
    expect(m.marks).toHaveLength(21);
    for (const next of [file("b"), file("b", 4)]) {
      const { to } = findKeys(next, m.marks);
      expect([...to].filter(([k, id]) => k.id.slice(1) === id.slice(1)).length).toBe(to.size);
      expect(to.size).toBeGreaterThan(18);
      expect(sameRelative(next, undefined, [m])).toBe(m);
    }
    // someone who got another name keeps their number
    const renamed = file("b", 1, (t) => { t.persons.get("p20")!.names[0]!.surnames = [{ name: "Quist" }]; });
    expect([...findKeys(renamed, m.marks).to.values()]).toContain("bp20");
    // another family, and another tree of this server, are not them
    const other = file("b", 1, (t) => { let i = 0; for (const p of t.persons.values()) p.names = [{ given: `Zeb${i++}`, surnames: [{ name: "Quist" }] }]; });
    expect(sameRelative(other, undefined, [m])).toBeUndefined();
    expect(sameRelative(file("b"), "t2", [m])).toBeUndefined();
    expect(sameRelative(other, "t2", [{ ...m, from: "t2" }])).toMatchObject({ from: "t2" });
  });

  it("lists only what is new since: people who stayed out and facts that were kept are set apart, until they say something else", () => {
    const t = exampleTree();
    for (const id of ["p20", "p21"]) t.persons.delete(id);
    for (const f of t.families.values()) f.children = f.children.filter((c) => c.personId !== "p20" && c.personId !== "p21");
    const wrong = (x: Tree) => { born(x, "p7", "3 MAR 1801"); born(x, "p19", "1 JAN 1701"); };
    const old = file("a", 1, wrong), said: AsideAnswers = { ...noAnswers(), same: [["ap7", "p7"], ["ap19", "p19"]], leave: ["ap20"] }, w = work(old, t, said), first = asideView(w, said);
    expect(first.fresh.map((p) => [p.id, p.comes])).toEqual([["ap20", false], ["ap21", expect.any(Boolean)]]);
    expect(first.differs.filter((r) => r.key === "birth").map((r) => r.b).sort()).toEqual(["p19", "p7"]);
    said.choices["ap19 birth"] = "theirs";
    const m = JSON.parse(JSON.stringify(rememberAside(w, t, said, about, true))) as AsideMemory;

    // the same again: nothing new, and what was chosen but not brought in is still chosen
    const again = opened(m, file("b", 1, wrong), t);
    expect(again.a).toMatchObject({ same: [["bp7", "p7"], ["bp19", "p19"]], leave: ["bp20"] });
    expect(again.v.fresh.find((p) => p.id === "bp20")).toMatchObject({ comes: false, before: true });
    expect(again.v.differs.filter((r) => r.key === "birth").map((r) => [r.b, r.choice, r.before]).sort()).toEqual([["p19", "theirs", undefined], ["p7", "mine", true]]);

    // they found something out: that is shown
    const more = opened(m, file("b", 1, (x) => { wrong(x); born(x, "p7", "4 MAR 1801"); }), t);
    expect(more.v.differs.find((r) => r.b === "p7" && r.key === "birth")).toMatchObject({ choice: "mine" });
    expect(more.v.differs.find((r) => r.b === "p7" && r.key === "birth")!.before).toBeUndefined();

    // not used after all: only what was said about this file is left
    expect(withoutRecalled({ ...again.a, not: [["bp1", "p2"]] }, { ...again.since.answers, choices: again.a.choices })).toEqual({ ...noAnswers(), not: [["bp1", "p2"]] });
  });

  it("knows those who were brought in under another name, and leaves out whoever was removed here since", () => {
    const t = exampleTree(), said: AsideAnswers = { ...noAnswers(), brought: [["ap20", "p20"], ["ap21", "p21"]] }, m = rememberAside(work(file("a"), t, said), t, said, about, true);
    t.persons.get("p20")!.names = [{ given: "Quite", surnames: [{ name: "Another" }] }];
    t.persons.delete("p21");
    for (const f of t.families.values()) f.children = f.children.filter((c) => c.personId !== "p21");
    const { v } = opened(m, file("b"), t);
    expect(v.here.some((p) => p.a.id === "bp20" && p.b === "p20")).toBe(true);
    expect(v.fresh).toMatchObject([{ id: "bp21", comes: false, before: true }]);
  });

  it("keeps what was not looked at as new, and those who are not in the next file", () => {
    const t = exampleTree(), f = file("a", 1, (x) => born(x, "p7", "3 MAR 1801")), said: AsideAnswers = { ...noAnswers(), same: [["ap7", "p7"]], not: [["ap1", "p2"]] }, w = work(f, t, said);
    expect(rememberAside(w, t, said, about, false).known.flatMap((k) => k.facts ?? [])).toEqual([]);
    const m = rememberAside(w, t, said, about, true), small = file("b", 1, (x) => { x.persons.delete("p1"); });
    const next = rememberAside(work(small, t), t, noAnswers(), { ...about, at: "later" }, true, m);
    expect(next.known.find((k) => k.id === "ap1")).toMatchObject({ not: ["p2"] });
    expect(next.at).toBe("later");
  });
});
