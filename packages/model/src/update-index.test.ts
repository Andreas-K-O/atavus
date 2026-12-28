import { describe, expect, it } from "vitest";
import { applyOps, buildIndex, emptyTree, exampleTree, graphFromTree, graphPatch, joinPatches, patchGraph, runCommand, updateIndex, type Change, type Changed, type EditCommand, type GraphPatch, type Tree, type TreeIndex } from "./index";

// what is worked out in part after a change has to be exactly what working out everything gives
const lists = <T>(m: Map<string, T>) => Object.fromEntries(m);
const plain = (ix: TreeIndex) => ({ parents: lists(ix.parentFamilies), partners: lists(ix.partnerFamilies), used: lists(ix.usedBy), places: lists(ix.placeChildren) });
let seed = 7;
const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return Math.floor((seed / 2147483647) * n); };
const one = <T>(m: Map<string, T>) => [...m.keys()][rnd(m.size)]!;
const some = <T>(l: readonly T[]) => l[rnd(l.length)]!;

/** Something a person could do, whether or not it is possible just now. */
function anything(t: Tree): EditCommand {
  const p = one(t.persons), q = one(t.persons), f = one(t.families);
  const all: (() => EditCommand)[] = [
    () => ({ cmd: "person.update", personId: p, sex: some(["M", "F", "U"] as const), living: some([true, false, null]) }),
    () => ({ cmd: "person.add", person: { given: "New", surname: "Example", sex: some(["M", "F"] as const) } as never, relative: { personId: p, as: some(["child", "partner", "father", "mother", "sibling"]) as never } }),
    () => ({ cmd: "person.remove", personId: p }),
    () => ({ cmd: "person.merge", keepId: p, mergeId: q } as never),
    () => ({ cmd: "event.save", owner: { kind: "person", id: p }, type: some(["birth", "death", "baptism", "residence"]), date: `${1800 + rnd(200)}`, place: rnd(3) ? { id: one(t.places) } : undefined, eventId: rnd(2) ? t.persons.get(p)!.eventRefs[0]?.eventId : undefined } as never),
    () => ({ cmd: "event.remove", owner: { kind: "person", id: p }, eventId: t.persons.get(p)!.eventRefs[0]?.eventId ?? "none" }),
    () => ({ cmd: "note.save", owner: { kind: "person", id: p }, type: "General", text: "Something", format: "plain" }),
    () => ({ cmd: "citation.save", target: { kind: "person", id: p }, source: t.sources.size && rnd(4) ? { id: one(t.sources) } : { title: `Book ${rnd(99)}` }, page: `${rnd(99)}` } as never),
    () => ({ cmd: "place.save", placeId: one(t.places), name: `Farm ${rnd(99)}`, enclosedBy: rnd(2) ? [{ placeId: one(t.places) }] : [] } as never),
    () => ({ cmd: "place.merge", keepId: one(t.places), mergeId: one(t.places) }),
    () => ({ cmd: "source.merge", keepId: one(t.sources), mergeId: one(t.sources) } as never),
    () => ({ cmd: "bulk.remove", people: [p, q, one(t.persons)] } as never),
    () => ({ cmd: "parents.prefer", personId: p, familyId: f }),
    () => ({ cmd: "relation.remove", familyId: f, personId: some([t.families.get(f)!.fatherId, t.families.get(f)!.motherId, ...t.families.get(f)!.children.map((c) => c.personId), p].filter((x) => !!x)) as string }),
    () => ({ cmd: "child.set", familyId: f, personId: t.families.get(f)!.children[0]?.personId ?? p, fatherRel: some(["birth", "adopted", "foster"]) as never }),
    () => ({ cmd: "child.move", personId: t.families.get(f)!.children[0]?.personId ?? p, fromFamilyId: f, toFamilyId: one(t.families) }),
  ];
  return some(all)();
}

describe("after a change, only what it touches is worked out again", () => {
  it("and it is the same as working out everything, for whatever is done, undone and done again", () => {
    const did = new Set<string>();
    let done = 0;
    for (let round = 0; round < 8; round++) {
    const t = { ...emptyTree("t"), ...exampleTree() };
    let ix = buildIndex(t), graph = graphFromTree(t, ix), start = graph, kept: GraphPatch[] = [];
    const past: Change[] = [], undone: Change[] = [];
    const go = (c: Change, direction: "do" | "undo") => {
      applyOps(t, c.ops, direction);
      const changes = (direction === "do" ? c.ops : [...c.ops].reverse()).map((o): Changed => ({ c: o.c, id: o.id, was: direction === "do" ? o.before : o.after, is: direction === "do" ? o.after : o.before }));
      ix = updateIndex(t, ix, changes);
      const patch = graphPatch(t, ix, changes);
      graph = patchGraph(graph, patch); kept.push(patch);
      expect(plain(ix)).toEqual(plain(buildIndex(t)));
      const all = graphFromTree(t, buildIndex(t));
      expect([...graph.persons.values()]).toEqual([...all.persons.values()]);
      expect([...graph.families.values()]).toEqual([...all.families.values()]);
      done++;
    };
    for (let i = 0; i < 250; i++) {
      const what = rnd(10);
      if (what < 2 && past.length) { const c = past.pop()!; go(c, "undo"); undone.push(c); }
      else if (what === 2 && undone.length) { const c = undone.pop()!; go(c, "do"); past.push(c); }
      else {
        const cmd = anything(t);
        let c: Change;
        try { c = runCommand(t, ix, cmd); } catch { continue; } // not possible
        if (!c.ops.length || (/remove|merge/.test(cmd.cmd) && (t.persons.size < 12 || t.places.size < 4))) continue;
        go(c, "do"); past.push(c); undone.length = 0; did.add(cmd.cmd);
      }
      if (i % 25 === 24) { // someone who looks now and then gets several at once
        const joined = patchGraph(start, joinPatches(kept));
        expect(lists(joined.persons)).toEqual(lists(graph.persons));
        expect([...joined.persons.keys()]).toEqual([...graph.persons.keys()]);
        expect(lists(joined.families)).toEqual(lists(graph.families));
        start = graph; kept = [];
      }
    }
    }
    expect(done).toBeGreaterThan(1000);
    expect([...did].sort()).toEqual(["bulk.remove", "child.move", "child.set", "citation.save", "event.remove", "event.save", "note.save", "parents.prefer", "person.add", "person.merge", "person.remove", "person.update", "place.merge", "place.save", "relation.remove", "source.merge"]);
  }, 60_000);
});
