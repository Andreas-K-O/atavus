import { describe, expect, it } from "vitest";
import {
  applyOps, buildIndex, buildProfile, checkTree, emptyTree, mediaDetail, mediaSummaries, runCommand,
  type EditCommand, type Tree,
} from "./index";

// made-up: two people in a group photo (m1), one with a portrait (m2), a scanned letter (d1), a place
function sample(): Tree {
  const t = emptyTree("t");
  const blank = { noteIds: [], citationIds: [], mediaRefs: [] };
  t.media.set("m1", { id: "m1", path: "m1/m1.jpg", originalPath: "C:/photos/group.jpg", mime: "image/jpeg", title: "Wedding 1950", ...blank });
  t.media.set("m2", { id: "m2", path: "m2/m2.jpg", originalPath: "portrait.jpg", mime: "image/jpeg", ...blank });
  t.media.set("d1", { id: "d1", path: "d1/d1.pdf", originalPath: "letter.pdf", mime: "application/pdf", ...blank });
  t.persons.set("ann", { id: "ann", sex: "F", ...blank, names: [{ given: "Ann", surnames: [{ name: "Example" }] }], eventRefs: [], mediaRefs: [{ mediaId: "m1", region: [10, 10, 40, 50] }, { mediaId: "m2" }, { mediaId: "d1" }] });
  t.persons.set("bob", { id: "bob", sex: "M", ...blank, names: [{ given: "Bob", surnames: [{ name: "Sample" }] }], eventRefs: [], mediaRefs: [{ mediaId: "m1" }] });
  t.places.set("pl", { id: "pl", name: "Hill farm", enclosedBy: [], ...blank });
  return t;
}
function run(t: Tree, cmd: EditCommand) {
  const ch = runCommand(t, buildIndex(t), cmd);
  applyOps(t, ch.ops);
  expect(checkTree(t).filter((p) => p.severity === "error")).toEqual([]);
  return ch;
}
const err = (t: Tree, cmd: EditCommand) => { try { runCommand(t, buildIndex(t), cmd); return ""; } catch (e) { return (e as Error).message; } };
const snapshot = (t: Tree) => JSON.stringify(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v instanceof Map ? [...v].sort(([a], [b]) => (a < b ? -1 : 1)) : v])));

describe("photo and document edits", () => {
  it("adds an uploaded file to a person, with a title, date and crop", () => {
    const t = sample();
    const ch = run(t, { cmd: "media.add", mediaId: "new-photo-1", owner: { kind: "person", id: "bob" }, file: { path: "ne/new-photo-1.jpg", name: "bob 1960.jpg", mime: "image/jpeg" }, title: "Bob at the farm", date: "1960", region: [0, 0, 50.04, 50] });
    expect(ch.label).toBe("Added “Bob at the farm” to Bob Sample");
    expect(t.media.get("new-photo-1")).toMatchObject({ path: "ne/new-photo-1.jpg", originalPath: "bob 1960.jpg", mime: "image/jpeg", date: { text: "1960" } });
    expect(t.persons.get("bob")!.mediaRefs.at(-1)).toEqual({ mediaId: "new-photo-1", region: [0, 0, 50, 50] });
    run(t, { cmd: "media.add", mediaId: "new-photo-2", owner: { kind: "place", id: "pl" }, file: { path: "ne/new-photo-2.jpg", name: "farm.jpg", mime: "image/jpeg" } });
    expect(t.places.get("pl")!.mediaRefs).toEqual([{ mediaId: "new-photo-2" }]);
  });

  it("refuses bad files and ids", () => {
    const t = sample();
    const add = (o: object) => err(t, { cmd: "media.add", mediaId: "new-photo-1", owner: { kind: "person", id: "bob" }, file: { path: "ne/x.jpg", name: "x.jpg", mime: "image/jpeg" }, ...o } as EditCommand);
    expect(add({ mediaId: "m1-long-id-taken" })).toBe("");
    expect(add({ mediaId: "a/b" })).toBe("Bad photo id.");
    expect(add({ file: { path: "../etc/x", name: "x", mime: "" } })).toBe("Bad file path.");
    expect(add({ region: [50, 50, 10, 10] })).toBe("The crop is too small.");
    expect(add({ region: [0, 0, 200, 10] })).toBe("The crop must be four numbers from 0 to 100.");
  });

  it("tags someone in a photo with a crop, changes the crop, and takes them off", () => {
    const t = sample();
    expect(run(t, { cmd: "media.link", mediaId: "m2", owner: { kind: "person", id: "bob" }, region: [20, 0, 80, 60] }).label).toBe("Linked “portrait.jpg” to Bob Sample");
    expect(t.persons.get("bob")!.mediaRefs.at(-1)).toEqual({ mediaId: "m2", region: [20, 0, 80, 60] });
    expect(run(t, { cmd: "media.link", mediaId: "m1", owner: { kind: "person", id: "ann" }, region: null }).label).toBe("Changed the crop of “Wedding 1950” for Ann Example");
    expect(t.persons.get("ann")!.mediaRefs[0]).toEqual({ mediaId: "m1" });
    run(t, { cmd: "media.unlink", mediaId: "m1", owner: { kind: "person", id: "bob" } });
    expect(t.persons.get("bob")!.mediaRefs.map((r) => r.mediaId)).toEqual(["m2"]);
    expect(t.media.has("m1")).toBe(true); // still Ann's
    expect(err(t, { cmd: "media.unlink", mediaId: "m1", owner: { kind: "person", id: "bob" } })).toBe("That photo is not linked here any more: reload.");
  });

  it("chooses the profile photo (only a picture)", () => {
    const t = sample();
    expect(run(t, { cmd: "media.primary", personId: "ann", mediaId: "m2" }).label).toBe("Made “portrait.jpg” the profile photo of Ann Example");
    expect(t.persons.get("ann")!.mediaRefs.map((r) => r.mediaId)).toEqual(["m2", "m1", "d1"]);
    expect(err(t, { cmd: "media.primary", personId: "ann", mediaId: "d1" })).toBe("Only a picture can be the profile photo.");
    expect(err(t, { cmd: "media.primary", personId: "bob", mediaId: "m2" })).toBe("That photo is not linked to this person any more: reload.");
  });

  it("edits title and date, and removes a photo from everyone (undo brings it back)", () => {
    const t = sample();
    run(t, { cmd: "media.save", mediaId: "m1", title: "", date: "jun 1950" });
    expect(t.media.get("m1")!.title).toBeUndefined();
    expect(t.media.get("m1")!.date?.text).toBe("JUN 1950");
    const before = snapshot(t);
    const ch = run(t, { cmd: "media.remove", mediaId: "m1" });
    expect(ch.label).toBe("Removed “group.jpg” from 2 places it was used");
    expect(t.media.has("m1")).toBe(false);
    expect(t.persons.get("bob")!.mediaRefs).toEqual([]);
    applyOps(t, ch.ops, "undo");
    expect(snapshot(t)).toBe(before);
  });

  it("lists photos and says who is in one; the profile carries the crop", () => {
    const t = sample();
    const ix = buildIndex(t);
    expect(mediaSummaries(t, ix).find((m) => m.id === "m1")).toEqual({ id: "m1", title: "Wedding 1950", file: "group.jpg", mime: "image/jpeg", hasFile: true, people: 2, uses: 2 });
    const d = mediaDetail(t, ix, "m1")!;
    expect(d.uses).toEqual([
      { owner: { kind: "person", id: "ann" }, label: "Ann Example", personId: "ann", primary: true, region: [10, 10, 40, 50] },
      { owner: { kind: "person", id: "bob" }, label: "Bob Sample", personId: "bob", primary: true },
    ]);
    expect(mediaDetail(t, ix, "d1")).toMatchObject({ isImage: false, file: "letter.pdf" });
    expect(buildProfile(t, ix, "ann")!.media[0]).toMatchObject({ id: "m1", region: [10, 10, 40, 50] });
  });
});
