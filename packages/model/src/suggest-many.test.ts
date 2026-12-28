import { describe, expect, it } from "vitest";
import { applyOps } from "./edit";
import { exampleTree } from "./example";
import { graphFromTree, buildIndex } from "./index";
import { approveMany, type FileOf } from "./suggest-many";
import { readSuggestion, suggestionNow, type Suggestion } from "./suggest";

let n = 0;
const s = (personId: string, kind: string, x: object = {}, by = "Claude"): Suggestion => ({ ...readSuggestion({ personId, kind, ...x }), id: `s${++n}`, by: { id: by, name: by }, at: "2026-01-01", state: "open", ...("file" in x && { file: x.file as Suggestion["file"] }) });
const file = { name: "scan.png", ext: "png", mime: "image/png", id: "f1" };
const fileOf: FileOf = () => ({ mediaId: "scan-0001", file: { path: "sc/scan.png", name: "scan.png", mime: "image/png" } });
const go = (all: Suggestion[], t = exampleTree()) => ({ t, r: approveMany(t, buildIndex(t), graphFromTree(t), all, fileOf) });
const why = (all: Suggestion[]) => go(all).r.look.map((l) => l.why);

describe("many suggestions at once", () => {
  it("are one change, that can be taken back", () => {
    const source = { title: "Baptisms, Truro", page: "p. 9" };
    const all = [
      s("p2", "birth", { birthDate: "3 May 1871", birthPlace: "truro, England", source, file }), s("p2", "relative", { as: "parent", sex: "M", given: "Wilmot", surname: "Penrose", source, file }),
      s("p2", "relative", { as: "parent", sex: "F", given: "Jenifer", source, file }), s("p2", "relative", { as: "sibling", sex: "F", given: "Loveday", surname: "Penrose", birthDate: "1873", birthPlace: "Zennor, England" }),
      s("p1", "death", { deathDate: "9 Feb 1941", deathPlace: "Zennor, England" }, "Lo"), s("p1", "name", { given: "Edmund John", source }), s("p1", "source", { source: { title: "Family bible" } }),
    ];
    const { t, r } = go(all), before = structuredClone(t);
    expect(r.look).toEqual([]); expect(r.ready.map((x) => x.id)).toEqual(all.map((x) => x.id)); expect(r.change.label).toBe("Approved 7 suggestions by Claude and Lo");
    expect(r.ready.flatMap((x) => x.newPlaces)).toEqual(["Zennor, England"]); // made once
    applyOps(t, r.change.ops);
    expect(suggestionNow(t, "p2")).toMatchObject({ birthDate: "3 May 1871", birthPlace: "Truro, England" }); expect(suggestionNow(t, "p1")).toMatchObject({ given: "Edmund John", surname: "Hartwell", deathPlace: "Zennor, England" });
    const named = (g: string) => [...t.persons.values()].find((p) => p.names[0]!.given === g)!, f = [...t.families.values()].find((x) => x.children.some((c) => c.personId === "p2"))!;
    expect(f).toMatchObject({ fatherId: named("Wilmot").id, motherId: named("Jenifer").id }); expect(f.children.map((c) => c.personId)).toEqual(["p2", named("Loveday").id]);
    // the scan is one photo, for each of the three
    expect(t.media.size).toBe(before.media.size + 1);
    for (const p of [t.persons.get("p2")!, named("Wilmot"), named("Jenifer")]) expect(p.mediaRefs.at(-1)).toEqual({ mediaId: "scan-0001", paper: true });
    expect(named("Loveday").mediaRefs).toEqual([]);
    expect([...t.sources.values()].filter((x) => x.title === "Baptisms, Truro")).toHaveLength(1); expect([...t.places.values()].filter((x) => x.name === "Zennor")).toHaveLength(1);
    applyOps(t, r.change.ops, "undo"); expect(t).toEqual(before);
  });
  it("leave out what someone has to decide, and say why", () => {
    expect(why([s("p2", "other", { text: "x" })])[0]).toMatch(/by hand/);
    expect(why([s("nobody", "birth", { birthDate: "1871" })])[0]).toMatch(/no longer/);
    expect(why([s("p2", "birth", { birthDate: "long ago" })])[0]).toMatch(/can't be read/);
    expect(why([s("p1", "death", { deathDate: "1941" })])[0]).toMatch(/less exact/); expect(why([s("p2", "birth", { birthDate: "1871" }), s("p1", "death", { deathDate: "20 Nov 1941" })])).toEqual([]);
    expect(why([s("p2", "birth", { birthPlace: "Truro" })])[0]).toMatch(/longer name/);
    expect(why([s("p2", "birth", { birthPlace: "Aa, Bb, Cc" })])[0]).toMatch(/nor what it lies in/);
    expect(why([s("p2", "source", { fact: "gone", source: { title: "x" } })])[0]).toMatch(/fact/);
    expect(why([s("p2", "source", { source: { id: "gone" } })])[0]).toMatch(/source is no longer/);
    expect(why([s("p2", "photo")])[0]).toMatch(/photo is missing/);
    // relatives: which couple, and are they here already
    expect(why([s("p5", "relative", { as: "parent", sex: "F", given: "Zelda" })])[0]).toMatch(/such a parent/);
    expect(why([s("p5", "relative", { as: "partner", sex: "F", given: "Zelda" })])[0]).toMatch(/choose/);
    expect(why([s("p1", "relative", { as: "child", sex: "M", given: "Arthur", surname: "Hartwell", birthDate: "1896" })])[0]).toMatch(/Arthur Hartwell/);
    expect(why([s("p2", "relative", { as: "parent", sex: "F", given: "Zelda" }), s("p2", "relative", { as: "sibling", sex: "F", given: "Zelda" })])).toEqual([expect.stringMatching(/same name/)]);
    // two that disagree: the first goes in; two that agree both do
    expect(why([s("p2", "birth", { birthDate: "1871" }), s("p2", "birth", { birthDate: "1872" })])).toEqual([expect.stringMatching(/something else/)]);
    expect(why([s("p2", "birth", { birthDate: "1871", source: { title: "A" } }), s("p2", "birth", { birthDate: "1871", source: { title: "B" } })])).toEqual([]);
  });
  it("leave nothing behind of one that is left out", () => {
    const bad = s("p2", "relative", { as: "sibling", sex: "F", given: "Zelda", birthPlace: "Zennor, England", deathPlace: "Aa, Bb" }), good = s("p1", "death", { deathDate: "9 Feb 1941" });
    const { r } = go([bad, good]);
    expect(r.ready).toEqual([{ id: good.id, newPlaces: [] }]); expect(r.change.ops.map((o) => o.c)).toEqual(["events"]); expect(r.change.label).toBe("Approved 1 suggestion by Claude");
    expect(go([bad]).r).toMatchObject({ ready: [], change: { ops: [] } });
  });
});
