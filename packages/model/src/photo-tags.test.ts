import { describe, expect, it } from "vitest";
import { applyOps, buildIndex, emptyTree, IMPORT_NOTE, largerRows, photoTagFacts, runCommand, tagRows, type EditCommand, type FacesIn, type Tree } from "./index";

// made-up: Ann's box shows a portrait cut out of a photo that Bob is in too
const line = (n: number, what: string) => `Linje utelatt                             Linje ${String(n).padStart(6)}: 2 ${what}`;
const NOTE = ["Noe tekst først", line(10, "_FILESIZE 111"), line(12, "_CUTOUT Y"), line(13, "_PARENTRIN MH:P1"), line(14, "_PHOTO_RIN MH:P2"), line(20, "_FILESIZE 222"), line(22, "_PRIM_CUTOUT Y"), line(23, "_POSITION 400 200 600 400"), line(24, "_PHOTO_RIN MH:P1")].join("\n");
const bytes: Record<string, number> = { small: 111, large: 222, other: 333 };
function sample(): Tree {
  const t = emptyTree("t"), blank = () => ({ noteIds: [] as string[], citationIds: [], mediaRefs: [] });
  for (const id of ["small", "large", "other"]) t.media.set(id, { id, path: `x/${id}.jpg`, originalPath: `${id}.jpg`, mime: "image/jpeg", ...blank() });
  for (const [id, given, photos] of [["ann", "Ann", ["small", "large"]], ["bob", "Bob", ["other", "large"]]] as const) {
    t.persons.set(id, { id, sex: "U", ...blank(), names: [{ given, surnames: [{ name: "Example" }] }], eventRefs: [], mediaRefs: photos.map((mediaId) => ({ mediaId })) });
  }
  t.notes.set("log", { id: "log", type: IMPORT_NOTE, text: NOTE });
  t.persons.get("ann")!.noteIds.push("log");
  return t;
}
const run = (t: Tree, cmd: EditCommand) => { const c = runCommand(t, buildIndex(t), cmd); applyOps(t, c.ops); return c; };
const facts = (t: Tree) => photoTagFacts(t, (m) => bytes[m.id]);
const size = () => ({ w: 1000, h: 1000 }), none = () => undefined;
const rows = (t: Tree, known: (p: string) => FacesIn | undefined = none, s: Parameters<typeof tagRows>[2] = size, no = {}) => tagRows(t, facts(t), s, known, no);
const bring = (t: Tree) => run(t, { cmd: "media.tags", tags: rows(t).map(({ mediaId, personId, mark, cut }) => ({ mediaId, personId, mark, cut })) });

describe("the note Gramps leaves", () => {
  it("gives the place and the cut-out, whatever the language", () => {
    expect(facts(sample())).toEqual([{ personId: "ann", mediaId: "large", px: [400, 200, 600, 400], cut: "small" }]);
  });
  it("finds the photo by the size of its file when they were moved about, and nothing when it is another file", () => {
    const t = sample(), p = t.persons.get("ann")!;
    p.mediaRefs = [{ mediaId: "other" }, { mediaId: "large" }, { mediaId: "small" }];
    expect(facts(t).map((f) => [f.mediaId, f.cut])).toEqual([["large", "small"]]);
    p.mediaRefs = [{ mediaId: "small" }, { mediaId: "other" }];
    expect(facts(t)).toEqual([]);
  });
});

describe("places to bring in", () => {
  it("are in percent, and follow a photo that was turned since", () => {
    const t = sample();
    expect(rows(t)).toEqual([{ mediaId: "large", personId: "ann", mark: [40, 20, 60, 40], cut: "small" }]);
    run(t, { cmd: "media.turn", turns: [{ mediaId: "large", turn: 90 }] });
    expect(rows(t)[0]).toMatchObject({ mark: [60, 40, 80, 60], v: "90" });
  });
  it("say when they are doubtful, and leave out what tells nothing", () => {
    const t = sample(), face = (x: number): FacesIn => ({ w: 1000, h: 1000, faces: [[x, 25, 8, 10, 95]] });
    expect(rows(t, () => face(46))[0]!.doubt).toBeUndefined();
    expect(rows(t, () => face(5))[0]!.doubt).toBe("noFace");
    expect(rows(t, () => ({ ...face(46), turn: 90 }))[0]!.doubt).toBe("side");
    expect(rows(t, none, () => ({ w: 1000, h: 1000, side: true }))[0]!.doubt).toBe("side");
    expect(rows(t, none, () => ({ w: 500, h: 500 }))[0]).toMatchObject({ doubt: "outside", mark: [80, 40, 100, 80] });
    expect(rows(t, none, () => ({ w: 10, h: 10 }))).toEqual([]);
    expect(rows(t, none, none)).toEqual([]);
    expect(rows(t, none, size, { "tag:large:ann": "" })).toEqual([]);
    t.persons.get("ann")!.mediaRefs[1]!.mark = [5, 5];
    expect(rows(t)).toEqual([]);
  });
  it("come in as one change, with the box left as it was", () => {
    const t = sample(), c = bring(t);
    expect(c.label).toBe("Marked Ann Example in a photo, as in MyHeritage");
    expect(t.persons.get("ann")!.mediaRefs).toEqual([{ mediaId: "small", cut: "out" }, { mediaId: "large", mark: [40, 20, 60, 40], cut: "from" }]);
    expect(rows(t)).toEqual([]);
    applyOps(t, c.ops, "undo");
    expect(t.persons.get("ann")!.mediaRefs).toEqual([{ mediaId: "small" }, { mediaId: "large" }]);
  });
});

describe("a mark that is moved by hand", () => {
  const move = (t: Tree, mark: number[]) => run(t, { cmd: "media.link", mediaId: "large", owner: { kind: "person", id: "ann" }, mark });
  const ref = (t: Tree) => t.persons.get("ann")!.mediaRefs[1]!;
  it("leaves the photo whole, stays tied to the portrait, and the larger photo follows it", () => {
    const t = sample(); bring(t);
    const c = move(t, [10, 60, 30, 80]);
    expect(c.label).toBe("Moved the mark of Ann Example in “large.jpg”");
    expect(ref(t)).toEqual({ mediaId: "large", mark: [10, 60, 30, 80], cut: "from" });
    const [r] = largerRows(t, size, none, "normal");
    expect((r!.region[0] + r!.region[2]) / 2).toBeCloseTo(20, 0);
    applyOps(t, c.ops, "undo");
    expect(ref(t).mark).toEqual([40, 20, 60, 40]);
  });
  it("keeps a crop that still has them in it, and makes a new one when they are outside", () => {
    const t = sample(); bring(t);
    ref(t).region = [30, 10, 70, 50];
    move(t, [42, 22, 60, 40]);
    expect(ref(t).region).toEqual([30, 10, 70, 50]);
    move(t, [80, 80, 90, 90]);
    expect(ref(t).region![0]).toBeGreaterThan(70);
  });
});

describe("the larger photo in the box", () => {
  const larger = (t: Tree, known = none as (p: string) => FacesIn | undefined, no = {}) => largerRows(t, size, known, "normal", no);
  it("is suggested where it has more room around the face", () => {
    const t = sample();
    expect(larger(t)).toEqual([]);
    bring(t);
    const [r] = larger(t), [l, , right] = r!.region;
    expect(r).toMatchObject({ mediaId: "large", personId: "ann", now: "small" });
    expect(right - l).toBeGreaterThan(24); expect((l + right) / 2).toBeCloseTo(50, 0);
    // by the face itself when it is known
    expect(larger(t, () => ({ w: 1000, h: 1000, faces: [[52, 24, 6, 8, 95]] }))).toEqual([]);
    expect(larger(t, () => ({ w: 1000, h: 1000, faces: [[45, 24, 11, 15, 95]] }))[0]!.region[2]).toBeGreaterThan(70);
    expect(larger(t, none, { "box:large:ann": "" })).toEqual([]);
    const c = run(t, { cmd: "media.boxes", boxes: [{ mediaId: "large", personId: "ann", region: r!.region }] });
    expect(c.label).toBe("Made the larger photo the profile photo of Ann Example");
    expect(t.persons.get("ann")!.mediaRefs.map((x) => [x.mediaId, x.region])).toEqual([["large", r!.region], ["small", undefined]]);
    expect(larger(t)).toEqual([]);
    applyOps(t, c.ops, "undo");
    expect(larger(t)).toHaveLength(1);
  });
  it("not where they chose another photo, or cropped it themselves", () => {
    const t = sample(); bring(t);
    const p = t.persons.get("ann")!;
    p.mediaRefs[0]!.region = [0, 0, 50, 50];
    expect(larger(t)).toEqual([]);
    p.mediaRefs = [{ mediaId: "other" }, ...p.mediaRefs.map(({ region: _, ...r }) => r)];
    expect(larger(t)).toEqual([]);
  });
  it("refuses what is not there", () => {
    const t = sample();
    expect(() => run(t, { cmd: "media.boxes", boxes: [{ mediaId: "other", personId: "ann", region: [0, 0, 50, 50] }] })).toThrow(/not linked/);
    expect(() => run(t, { cmd: "media.tags", tags: [{ mediaId: "other", personId: "ann", mark: [0, 0, 50, 50] }] })).toThrow(/not linked/);
    expect(() => run(t, { cmd: "media.tags", tags: [] })).toThrow();
  });
});
