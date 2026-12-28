// Bringing a relative's file into the tree, on the made-up example family.
import { describe, expect, it } from "vitest";
import { answerAside, applyOps, asideView, asideWork, bringIn, buildIndex, checkTree, exampleTree, graphFromTree, noAnswers, parseDateInput, type AsideAnswer, type AsideAnswers, type Id, type Media, type Tree } from "./index";

/** The same family as someone else has it: every record has another id. */
function relative(t = exampleTree()): Tree {
  let s = JSON.stringify(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v instanceof Map ? [...v] : v])));
  for (const m of Object.values(t)) if (m instanceof Map) for (const id of m.keys()) s = s.replaceAll(`"${id}"`, `"x${id}"`);
  const o = JSON.parse(s) as Record<string, unknown>, out = Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? new Map(v as [Id, unknown][]) : v])) as unknown as Tree;
  for (const m of [out.persons, out.families]) for (const x of m.values()) delete x.uid;
  return out;
}
const same = (t: Tree) => JSON.stringify(Object.entries(t).map(([k, v]) => [k, v instanceof Map ? [...v].sort((a, b) => (a[0] < b[0] ? -1 : 1)) : v]));
const work = (f: Tree, t: Tree, n: AsideAnswers = noAnswers(), photos?: Map<Id, Id>) => { const ix = buildIndex(f); return asideWork(f, ix, graphFromTree(f, ix), t, buildIndex(t), n, photos); };
const say = (f: Tree, t: Tree, ...all: AsideAnswer[]) => all.reduce((n, x) => answerAside(work(f, t, n), t, n, x), noAnswers());
const bring = (f: Tree, t: Tree, n = noAnswers(), source: string | undefined = "Cousin's tree") => {
  const b = bringIn(work(f, t, n), t, buildIndex(t), n, { file: "cousins.ged", source, date: parseDateInput("24 Dec 2026").value });
  applyOps(t, b.change.ops);
  return { ...b, next: { ...n, brought: [...n.brought, ...b.pairs] } };
};
const problems = (t: Tree) => checkTree(t, buildIndex(t));
/** Here without the wife, children and grandchildren of Julian. */
const without = () => {
  const t = exampleTree();
  for (const id of ["p14", "p16", "p17", "p19", "p20", "p21"]) t.persons.delete(id);
  for (const id of ["f5", "f6"]) t.families.delete(id);
  return t;
};
const family = (t: Tree, a: string, b: string) => [...t.families.values()].filter((f) => [f.fatherId, f.motherId].sort().join() === [a, b].sort().join());
const event = (t: Tree, id: Id, type: string) => (t.persons.get(id) ?? t.families.get(id))!.eventRefs.map((r) => t.events.get(r.eventId)!).find((e) => e.type === type)!;

describe("bringing in a file", () => {
  it("adds nothing when all of it is here", () => {
    const t = exampleTree(), b = bring(relative(), t);
    expect(b.change.ops).toEqual([]);
    expect(b.report).toEqual({ people: 0, families: 0, linked: 0, facts: 0, changed: 0, notes: 0, photos: 0, sources: 0, places: 0, waiting: 0, left: 0, noPhoto: 0, not: [] });
  });

  it("adds the new people with their families, facts and places; again adds nothing; undone it is as it was", () => {
    const t = without(), f = relative(), was = same(t), before = problems(t).length, b = bring(f, t);
    expect(b.change.label).toBe("Brought in 6 people from cousins.ged");
    expect(b.report).toMatchObject({ people: 6, families: 2, linked: 1, waiting: 0, left: 0, not: [] });
    expect(problems(t).length).toBeLessThanOrEqual(before);
    const [fam] = family(t, "p12", "xp14");
    expect(fam!.children.map((c) => c.personId).sort()).toEqual(f.families.get("xf5")!.children.map((c) => c.personId).sort());
    // the same as the whole example, but for ids and the source
    expect(asideView(work(relative(), t), noAnswers()).here).toHaveLength(21);
    const nora = t.persons.get("xp16")!, src = [...t.sources.values()].find((s) => s.title === "Cousin's tree")!;
    expect(t.citations.get(nora.citationIds.at(-1)!)).toMatchObject({ sourceId: src.id, date: { text: "24 DEC 2026" } });
    expect([...t.places.values()].filter((p) => p.id.startsWith("x") && [...t.places.values()].some((q) => q !== p && q.name === p.name && !q.enclosedBy.length && !p.enclosedBy.length))).toEqual([]);
    const again = bring(f, t, b.next);
    expect([again.change.ops, again.report.people, asideView(work(f, t, b.next), b.next).brought.length]).toEqual([[], 0, 6]);
    expect(bring(f, t).change.ops).toEqual([]); // also when nobody remembers
    applyOps(t, b.change.ops, "undo");
    expect(same(t)).toBe(was);
    expect(asideView(work(f, t, b.next), b.next)).toMatchObject({ brought: [], fresh: { length: 6 } });
    expect(bring(f, t, b.next).pairs).toEqual(b.pairs); // the same records again
  });

  it("puts no source on it when that is turned off", () => {
    const t = without(), n = t.sources.size;
    bringIn(work(relative(), t), t, buildIndex(t), noAnswers(), { file: "a.ged" }).change.ops.forEach((o) => { if (o.c === "sources") throw new Error("a source"); });
    expect(t.sources.size).toBe(n);
  });

  it("leaves out who was left out, and who has not been answered, with those who hang on them", () => {
    const t = without(), had = problems(t).length, f = relative(), n = say(f, t, { do: "tick", ids: ["xp16"], on: false }), b = bring(f, t, n);
    expect(b.pairs.map((p) => p[0]).sort()).toEqual(["xp14", "xp17"]);
    expect([b.report.left, t.persons.has("xp19"), problems(t).length <= had]).toEqual([4, false, true]);
    // Rose's husband may be here: his new brother waits for him
    const u = exampleTree(), g = relative();
    g.persons.get("xp10")!.names = [{ given: "Sam", surnames: [{ name: "Whitlock" }] }];
    g.persons.set("xb", { id: "xb", sex: "M", names: [{ given: "Bert", surnames: [{ name: "Whitlock" }] }], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] });
    g.families.set("xg", { id: "xg", type: "unknown", children: [{ personId: "xp10" }, { personId: "xb" }], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] });
    expect(asideView(work(g, u), noAnswers()).fresh).toMatchObject([{ id: "xb", comes: false, through: "Sam Whitlock", why: "look" }]);
    expect(() => say(g, u, { do: "tick", ids: ["xb"], on: true })).toThrow("only through Sam Whitlock, who may be here already");
    expect(bring(g, u).report).toMatchObject({ people: 0, waiting: 1, left: 1 });
    // his new daughter as well, though her mother is known: else she would have one parent only
    const k = structuredClone(g), v = exampleTree(), pair = [...k.families.values()].find((x) => x.fatherId === "xp10")!;
    k.persons.set("xc", { id: "xc", sex: "F", names: [{ given: "Agnes", surnames: [{ name: "Whitlock" }] }], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] });
    pair.children.push({ personId: "xc" });
    expect(bring(k, v).report).toMatchObject({ people: 0, waiting: 1, left: 2 });
    const then = bring(k, v, say(k, v, { do: "same", a: "xp10", b: "p10" }));
    expect([then.report.people, v.families.get(pair.id.slice(1))!.children.map((c) => c.personId)]).toEqual([2, ["xc"]]);
    const yes = bring(g, u, say(g, u, { do: "same", a: "xp10", b: "p10" }));
    expect(yes.pairs).toEqual([["xb", "xb"]]);
    expect(u.families.get("xg")!.children.map((c) => c.personId)).toEqual(["p10", "xb"]);
  });

  it("adds what is missing, and changes only what was chosen", () => {
    const t = exampleTree(), f = relative(), birth = event(t, "p1", "birth"), place = birth.placeId, cites = [...birth.citationIds];
    birth.date = parseDateInput("1868").value;
    event(f, "xp1", "birth").placeId = undefined;
    event(t, "p3", "death").date = parseDateInput("1933").value;
    const job = event(t, "p5", "occupation");
    t.persons.get("p5")!.eventRefs = t.persons.get("p5")!.eventRefs.filter((r) => r.eventId !== job.id);
    f.persons.get("xp4")!.names = [{ given: "Odette", surnames: [{ name: "Duval" }] }];
    f.persons.get("xp8")!.names.push({ type: "aka", given: "Lena", surnames: [{ name: "Laurier" }] });
    f.notes.set("n9", { id: "n9", text: "She kept bees." });
    f.persons.get("xp8")!.noteIds.push("n9");
    const u = structuredClone(t), mine = bring(f, u);
    expect(mine.report).toMatchObject({ people: 0, facts: 2, changed: 0, notes: 1 });
    expect(mine.change.label).toBe("Brought in facts from cousins.ged");
    expect([event(u, "p1", "birth"), event(u, "p3", "death").date!.text, event(u, "p5", "occupation").description]).toEqual([birth, "1933", job.description]);
    expect(u.persons.get("p8")!.names.map((n) => n.given)).toContain("Lena");
    expect(bring(f, u).change.ops).toEqual([]);

    const n = say(f, t, { do: "choose", ids: ["xp1 birth"], as: "theirs" }, { do: "choose", ids: ["xp3 death", "xp4 name"], as: "both" }), was = same(t), b = bring(f, t, n);
    expect(b.report).toMatchObject({ changed: 1, facts: 4 });
    const now = event(t, "p1", "birth");
    expect([now.id, now.date!.text, now.placeId, now.citationIds.slice(0, cites.length)]).toEqual([birth.id, "3 FEB 1868", place, cites]); // the place is ours: theirs has none
    expect(t.persons.get("p3")!.eventRefs.filter((r) => t.events.get(r.eventId)!.type === "death")).toHaveLength(2);
    expect(t.persons.get("p4")!.names.map((x) => [x.type, x.surnames[0]!.name]).slice(-1)).toEqual([["aka", "Duval"]]);
    expect(bring(f, t, n).change.ops).toEqual([]);
    applyOps(t, b.change.ops, "undo");
    expect(same(t)).toBe(was);
  });

  it("fills in a parent who is missing, on whichever side", () => {
    const t = exampleTree(), f = relative(), fam = t.families.get("f4")!;
    const { fatherId, motherId } = fam;
    t.persons.delete(fatherId!);
    for (const x of t.families.values()) { if (x !== fam && x.fatherId === fatherId) delete x.fatherId; x.children = x.children.filter((c) => c.personId !== fatherId); }
    fam.fatherId = motherId; delete fam.motherId; // she stands first here
    const n = t.families.size, b = bring(f, t);
    expect([b.report.people, b.report.families, t.families.size]).toEqual([1, 0, n]);
    expect([t.families.get("f4")!.fatherId, t.families.get("f4")!.motherId]).toEqual([motherId, `x${fatherId}`]);
  });

  it("keeps the parents here, and adds others only when told", () => {
    const f = relative(), make = () => exampleTree();
    f.persons.set("xh", { id: "xh", sex: "M", names: [{ given: "Hector", surnames: [{ name: "Bly" }] }], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] });
    f.families.get("xf4")!.fatherId = "xh"; // the father of David and his siblings is someone else there
    const kids = f.families.get("xf4")!.children.map((c) => c.personId), t = make();
    expect(asideView(work(f, t), noAnswers()).fresh).toMatchObject([{ id: "xh", comes: false, through: "Hector Bly", why: "parent" }]);
    expect(() => say(f, t, { do: "tick", ids: ["xh"], on: true })).toThrow("Choose Both under Differs");
    expect(bring(f, t).change.ops).toEqual([]);
    const n = say(f, t, { do: "choose", ids: [`${kids[0]} fatherId`], as: "both" }), b = bring(f, t, n), child = kids[0]!.slice(1), up = [...t.families.values()].filter((x) => x.children.some((c) => c.personId === child));
    expect([b.report.people, b.report.families, up.length, up[1]!.fatherId, up[1]!.children.length]).toEqual([1, 1, 2, "xh", 1]);
    expect(t.persons.get(child)!.preferredParentFamilyId).toBe(up[0]!.id);
    expect(bring(f, t, b.next).change.ops).toEqual([]);
  });

  it("brings photos that came with the file, and uses one that is here again", () => {
    const t = without(), f = relative(), photo = (id: string, path?: string): Media => ({ id, originalPath: `C:/pics/${id}.jpg`, ...(path && { path }), noteIds: [], citationIds: [], mediaRefs: [] });
    for (const m of [photo("m1", "m1/m1.jpg"), photo("m2", "m2/m2.jpg"), photo("m3")]) f.media.set(m.id, m);
    t.media.set("ours", photo("ours", "ou/ours.jpg"));
    f.persons.get("xp16")!.mediaRefs = ["m1", "m2", "m3"].map((mediaId) => ({ mediaId }));
    f.persons.get("xp12")!.mediaRefs = [{ mediaId: "m2" }];
    const photos = new Map([["m2", "ours"]]), b = bringIn(work(f, t, noAnswers(), photos), t, buildIndex(t), noAnswers(), { file: "a" });
    applyOps(t, b.change.ops);
    expect([b.media, b.report.photos, b.report.noPhoto]).toEqual([[{ from: "m1/m1.jpg", to: "m1/m1.jpg" }], 1, 1]);
    expect([t.persons.get("xp16")!.mediaRefs.map((m) => m.mediaId), t.persons.get("p12")!.mediaRefs.some((m) => m.mediaId === "ours"), t.media.has("m3")]).toEqual([["m1", "ours"], true, false]);
  });

  it("takes a file from a copy of this tree, where the ids are the same", () => {
    const t = without(), had = problems(t).length, f = exampleTree(), was = same(t), b = bring(f, t);
    expect([b.report.people, problems(t).length < had]).toEqual([6, true]);
    applyOps(t, b.change.ops, "undo");
    expect(same(t)).toBe(was);
    // someone else by now under the same id gets one of their own
    const u = exampleTree(), g = exampleTree();
    g.persons.get("p20")!.names = [{ given: "Wilhelmina", surnames: [{ name: "Otherwise" }] }];
    delete g.persons.get("p20")!.uid;
    for (const r of g.persons.get("p20")!.eventRefs) g.events.get(r.eventId)!.date = parseDateInput("1 Jan 1970").value;
    const w = bring(g, u, say(g, u, { do: "not", a: "p20", b: "p20" }));
    expect([w.report.people, w.pairs[0]![1] === "p20", problems(u).length]).toEqual([1, false, 0]);
  });

  it("never makes someone their own ancestor", () => {
    const t = exampleTree(), f = relative(), top = "xp1", low = [...f.persons.keys()].find((id) => id === "xp20")!;
    f.families.set("xz", { id: "xz", type: "unknown", motherId: low, children: [{ personId: top }], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] });
    const b = bring(f, t);
    expect([b.change.ops, b.report.not]).toEqual([[], [expect.stringContaining("own ancestor")]]);
  });
});
