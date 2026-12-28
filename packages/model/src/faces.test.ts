import { describe, expect, it } from "vitest";
import { applyOps, buildIndex, emptyTree, faceCrop, faceOfCrop, faceOfPlace, faceRows, mediaDetail, buildProfile, runCommand, turnedPath, type EditCommand, type FaceBox, type FacesIn, type Tree } from "./index";

// made-up: Ann alone in a photo, Bob alone in two, both in a third
function sample(): Tree {
  const t = emptyTree("t"), blank = { noteIds: [], citationIds: [], mediaRefs: [] };
  for (const id of ["ann1", "bob1", "bob2", "both"]) t.media.set(id, { id, path: `${id.slice(0, 2)}/${id}.jpg`, originalPath: `${id}.jpg`, mime: "image/jpeg", ...blank });
  const person = (id: string, given: string, photos: string[]) => t.persons.set(id, { id, sex: "U", ...blank, names: [{ given, surnames: [{ name: "Example" }] }], eventRefs: [], mediaRefs: photos.map((mediaId) => ({ mediaId })) });
  person("ann", "Ann", ["ann1", "both"]); person("bob", "Bob", ["bob1", "bob2", "both"]);
  return t;
}
const face = (x: number, y: number, h = 15, sure = 95): FaceBox => [x, y, h * 0.75, h, sure];
const pic = (...faces: FaceBox[]): FacesIn => ({ w: 1000, h: 1000, faces });
const rows = (t: Tree, known: Record<string, FacesIn>, no = {}) => faceRows(t, buildIndex(t), (p) => known[p], "normal", no);
const run = (t: Tree, cmd: EditCommand) => { const c = runCommand(t, buildIndex(t), cmd); applyOps(t, c.ops); return c; };

describe("the crop around a face", () => {
  it("is a square with room around the face, the face in the middle", () => {
    const f: FaceBox = [40, 30, 15, 10, 95], p = { w: 800, h: 1200 }, [l, t, r, b] = faceCrop(f, p);
    expect(((r - l) / 100) * p.w).toBeCloseTo(((b - t) / 100) * p.h, -0.5);
    expect((l + r) / 2).toBeCloseTo(47.5, 0);
    const down = (35 - t) / (b - t); // a little below the middle
    expect(down).toBeGreaterThan(0.51); expect(down).toBeLessThan(0.54);
    expect((b - t) / 10).toBeGreaterThan(2);
    expect(t).toBeLessThan(26); expect(b).toBeGreaterThan(45);
  });
  it("is wider or closer as asked", () => {
    const side = (room: "close" | "normal" | "wide") => { const c = faceCrop(face(45, 40), { w: 1000, h: 1000 }, room); return c[2] - c[0]; };
    expect(side("close")).toBeLessThan(side("normal")); expect(side("normal")).toBeLessThan(side("wide"));
  });
  it("stays inside the picture, and near the edge moves rather than getting tight", () => {
    for (const f of [face(0, 0), face(88, 85), face(0, 85), face(5, 5, 80)]) for (const p of [{ w: 1000, h: 1000 }, { w: 600, h: 1400 }, { w: 1400, h: 600 }]) {
      const [l, t, r, b] = faceCrop(f, p);
      expect(Math.min(l, t)).toBeGreaterThanOrEqual(0); expect(Math.max(r, b)).toBeLessThanOrEqual(100);
      expect(r - l).toBeGreaterThan(5);
    }
    // near the top there is still a difference between the three
    const top = (["close", "normal", "wide"] as const).map((r) => { const c = faceCrop(face(45, 8), { w: 1000, h: 1000 }, r); return c[2] - c[0]; });
    expect(top[1]! / top[0]!).toBeGreaterThan(1.1); expect(top[2]! / top[1]!).toBeGreaterThan(1.1);
    const c = faceCrop(face(0, 40), { w: 1000, h: 1000 });
    expect(c[0]).toBe(0); expect(c[2] - c[0]).toBeGreaterThan(15 * 2.2);
  });
  it("knows whose face a crop is about", () => {
    const faces = [face(10, 10), face(60, 10)];
    expect(faceOfCrop(faceCrop(faces[1]!, { w: 1000, h: 1000 }), faces)).toBe(1);
    expect(faceOfCrop([0, 60, 30, 90], faces)).toBe(-1);
    expect(faceOfCrop([0, 0, 100, 100], faces)).toBe(-1); // the whole picture is about nobody
  });
});

describe("what is suggested", () => {
  it("a portrait for one person with one sure face, and who is who for the rest", () => {
    const t = sample(), r = rows(t, { "an/ann1.jpg": pic(face(70, 60)), "bo/bob2.jpg": pic(face(10, 60), face(80, 5, 8, 65)), "bo/both.jpg": pic(face(10, 10), face(60, 10)) });
    expect(r.portraits.map((p) => [p.mediaId, p.personId, !!p.shown])).toEqual([["ann1", "ann", true], ["bob2", "bob", false]]);
    expect(r.several).toEqual([{ mediaId: "both", faces: 2, people: ["ann", "bob"] }]);
  });
  it("nothing where it is right already, too small, not sure, cropped by hand, or refused", () => {
    const one = (f: FacesIn, no = {}, t = sample()) => rows(t, { "an/ann1.jpg": f }, no).portraits.length;
    expect(one(pic(face(70, 60)))).toBe(1);
    expect(one(pic(face(30, 20, 60)))).toBe(0);
    expect(one({ ...pic(face(70, 60)), w: 100, h: 100 })).toBe(0);
    expect(one(pic(face(38, 25, 30)))).toBe(0); // in the middle, with room around it
    expect(one(pic(face(60, 25, 30)))).toBe(1); // to one side
    expect(one(pic(face(70, 60, 15, 70)))).toBe(0);
    expect(one(pic(face(70, 60)), { "crop:ann1": "" })).toBe(0);
    const t = sample(); t.persons.get("ann")!.mediaRefs[0]!.region = [0, 0, 50, 50];
    expect(one(pic(face(70, 60)), {}, t)).toBe(0);
  });
  it("a photo on its side is to be turned first", () => {
    const k = { "an/ann1.jpg": { ...pic(face(70, 60)), turn: 270 as const } };
    expect(rows(sample(), k)).toEqual({ portraits: [], several: [], turned: [{ mediaId: "ann1", turn: 270 }] });
    expect(rows(sample(), k, { "turn:ann1": "" }).turned).toEqual([]);
  });
});

describe("using it", () => {
  it("crops many as one change, that can be undone", () => {
    const t = sample(), c = run(t, { cmd: "media.crops", crops: [{ mediaId: "ann1", personId: "ann", region: [10, 10, 40, 40] }, { mediaId: "bob1", personId: "bob", region: [0, 0, 30, 30] }] });
    expect(c.label).toBe("Cropped 2 photos around the face");
    expect(t.persons.get("ann")!.mediaRefs[0]).toEqual({ mediaId: "ann1", region: [10, 10, 40, 40] });
    applyOps(t, c.ops, "undo");
    expect(t.persons.get("ann")!.mediaRefs[0]).toEqual({ mediaId: "ann1" });
    expect(() => run(t, { cmd: "media.crops", crops: [{ mediaId: "ann1", personId: "bob", region: [0, 0, 30, 30] }] })).toThrow(/not linked/);
  });
  it("marks people with a square or a dot, and the crop follows only where it has to", () => {
    const t = sample(), ref = () => t.persons.get("ann")!.mediaRefs.find((r) => r.mediaId === "both")!;
    const link = (more: object, id = "ann", mediaId = "both") => run(t, { cmd: "media.link", mediaId, owner: { kind: "person", id }, ...more });
    const c = link({ mark: [20, 20, 30, 30] });
    expect(c.label).toBe("Marked Ann Example in “both.jpg”");
    expect(ref()).toEqual({ mediaId: "both", mark: [20, 20, 30, 30], region: [17, 17, 33, 33] });
    link({ mark: [25, 22.22] }); // in the crop they have: it stays
    expect(ref()).toEqual({ mediaId: "both", mark: [25, 22.2], region: [17, 17, 33, 33] });
    link({ mark: [80, 50] }); // somewhere else: the crop showed another
    expect(ref()).toEqual({ mediaId: "both", mark: [80, 50] });
    link({ mark: [0, 90, 10, 100] });
    expect(ref().region).toEqual([0, 84, 16, 100]);
    link({ mark: [10, 10, 20, 20], region: [5, 5, 30, 30] });
    expect(ref().region).toEqual([5, 5, 30, 30]);
    expect(link({ mark: null, region: null }).label).toBe("Took the mark of Ann Example off “both.jpg”");
    expect(ref()).toEqual({ mediaId: "both" });
    // someone who was not in it yet
    link({ mark: [40, 40] }, "bob", "ann1");
    expect(t.persons.get("bob")!.mediaRefs.at(-1)).toEqual({ mediaId: "ann1", mark: [40, 40] });
    for (const mark of [[1], [1, 2, 3], [0, 0, 0, 0], [-1, 5], [5, 101], ["a", 1], [NaN, 1]]) expect(() => link({ mark })).toThrow();
    applyOps(t, c.ops, "undo");
  });
  it("tells where everyone is: the mark, else the crop", () => {
    const t = sample();
    run(t, { cmd: "media.link", mediaId: "both", owner: { kind: "person", id: "ann" }, mark: [20, 30] });
    run(t, { cmd: "media.link", mediaId: "both", owner: { kind: "person", id: "bob" }, region: [50, 0, 90, 40] });
    const m = buildProfile(t, buildIndex(t), "ann")!.media.find((x) => x.id === "both")!;
    expect(m.at).toEqual([20, 30]); expect(m.people.map((p) => [p.id, p.at])).toEqual([["bob", [50, 0, 90, 40]]]);
    expect(mediaDetail(t, buildIndex(t), "both")!.uses.map((u) => u.mark ?? u.region)).toEqual([[20, 30], [50, 0, 90, 40]]);
    // both are placed: nobody is asked about any more
    expect(rows(t, { "bo/both.jpg": pic(face(10, 10), face(60, 10)) }).several).toEqual([]);
    run(t, { cmd: "media.turn", turns: [{ mediaId: "both", turn: 90 }] });
    expect(t.persons.get("ann")!.mediaRefs[1]!.mark).toEqual([70, 20]);
  });
  it("a dot belongs to the face it is on", () => {
    const faces = [face(10, 10), face(60, 10)];
    expect(faceOfPlace([65, 18], faces)).toBe(1); expect(faceOfPlace([40, 70], faces)).toBe(-1); expect(faceOfPlace([8, 8, 24, 26], faces)).toBe(0);
  });
  it("turns a picture with the crops of everyone in it, always from the file as it came", () => {
    const t = sample(); t.persons.get("ann")!.mediaRefs[1]!.region = [10, 20, 30, 50];
    const turn = (n: 90 | 180 | 270) => run(t, { cmd: "media.turn", turns: [{ mediaId: "both", turn: n }] }), at = () => [t.media.get("both")!.path, t.persons.get("ann")!.mediaRefs[1]!.region];
    const c = turn(90);
    expect(at()).toEqual(["bo/both-t90.jpg", [50, 10, 80, 30]]);
    expect(mediaDetail(t, buildIndex(t), "both")!.v).toBe("90");
    turn(180); expect(at()).toEqual(["bo/both-t270.jpg", [20, 70, 50, 90]]);
    turn(90); expect(at()).toEqual(["bo/both.jpg", [10, 20, 30, 50]]);
    expect(c.label).toBe("Turned “both.jpg”");
    expect(turnedPath("a/x-t90.jpg", 270)).toEqual({ first: "a/x.jpg", path: "a/x.jpg", turn: 0 });
  });
});
