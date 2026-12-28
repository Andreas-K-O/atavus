import { describe, expect, it } from "vitest";
import {
  applyOps, buildIndex, checkTree, emptyTree, parseDateInput, placeChain, placeDetail, placeSummaries, runCommand,
  type EditCommand, type Place, type Tree,
} from "./index";

// made-up places: Northland (country) › Westshire (county) › Brook parish › Hill farm;
// a second "Northland" imported apart, with its own "Westshire" and "Hill farm" inside
function sample(): Tree {
  const t = emptyTree("t");
  const blank = { noteIds: [], citationIds: [], mediaRefs: [] };
  const place = (id: string, name: string, parent?: string, extra: Partial<Place> = {}) =>
    t.places.set(id, { id, name, enclosedBy: parent ? [{ placeId: parent }] : [], ...blank, ...extra });
  place("n1", "Northland", undefined, { type: "Country" });
  place("w1", "Westshire", "n1", { type: "County" });
  place("b1", "Brook", "w1", { type: "Parish" });
  place("h1", "Hill", "b1", { type: "Farm" });
  place("n2", "Northland", undefined, { type: "Country", lat: 60, long: 10 });
  place("w2", "Westshire", "n2", { type: "County" });
  place("x2", "Eastvale", "n2", { type: "County" });
  t.events.set("e1", { id: "e1", type: "birth", date: parseDateInput("1880").value, placeId: "h1", ...blank });
  t.events.set("e2", { id: "e2", type: "death", date: parseDateInput("1950").value, placeId: "w2", ...blank });
  t.persons.set("p1", { id: "p1", sex: "F", ...blank, names: [{ given: "Ada", surnames: [{ name: "Example" }] }], eventRefs: [{ eventId: "e1", role: "primary" }, { eventId: "e2", role: "primary" }] });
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

describe("place edits", () => {
  it("renames, sets kind, coordinates and other names", () => {
    const t = sample();
    const ch = run(t, { cmd: "place.save", placeId: "b1", name: "Brook parish", type: "Parish", lat: 61.123456789, long: 9.5, altNames: [{ name: "Bekk", lang: "no", date: "bef 1900" }, { name: " " }] });
    expect(ch.label).toBe("Renamed place “Brook” to “Brook parish”");
    expect(t.places.get("b1")).toMatchObject({ name: "Brook parish", lat: 61.123457, long: 9.5, altNames: [{ name: "Bekk", lang: "no", date: { text: "BEF 1900" } }] });
    expect(placeChain(t, "h1")).toEqual(["Hill", "Brook parish", "Westshire", "Northland"]);
    run(t, { cmd: "place.save", placeId: "b1", lat: null, long: null, altNames: [] });
    expect(t.places.get("b1")!.lat).toBeUndefined();
    expect(t.places.get("b1")!.altNames).toBeUndefined();
  });

  it("moves a place, with dated links, and refuses loops", () => {
    const t = sample();
    run(t, { cmd: "place.save", placeId: "b1", enclosedBy: [{ placeId: "w1", date: "bef 1964" }, { placeId: "x2", date: "aft 1964" }] });
    expect(t.places.get("b1")!.enclosedBy.map((l) => [l.placeId, l.date?.text])).toEqual([["w1", "BEF 1964"], ["x2", "AFT 1964"]]);
    expect(err(t, { cmd: "place.save", placeId: "w1", enclosedBy: [{ placeId: "h1" }] })).toBe("“Hill” lies inside “Westshire”, so “Westshire” can't lie inside it.");
    expect(err(t, { cmd: "place.save", placeId: "w1", enclosedBy: [{ placeId: "w1" }] })).toBe("A place can't lie inside itself.");
    expect(err(t, { cmd: "place.save", placeId: "w1", lat: 10 })).toBe("Give both latitude and longitude, or neither.");
    expect(err(t, { cmd: "place.save", placeId: "w1", lat: 100, long: 0 })).toBe("Latitude must be a number between −90 and 90.");
    expect(err(t, { cmd: "place.save", placeId: "w1", name: "" })).toBe("Give the place a name.");
  });

  it("merges a place: facts and inner places move, its name and coordinates are kept; undo restores", () => {
    const t = sample();
    const before = snapshot(t);
    const ch = run(t, { cmd: "place.merge", keepId: "n1", mergeId: "n2" });
    expect(ch.label).toBe("Merged place “Northland” into “Northland”");
    expect(t.places.has("n2")).toBe(false);
    expect(t.places.get("n1")).toMatchObject({ lat: 60, long: 10 });
    expect(t.places.get("n1")!.altNames).toBeUndefined(); // same name: nothing to keep
    expect(t.places.get("w2")!.enclosedBy).toEqual([{ placeId: "n1" }]);
    expect(t.events.get("e2")!.placeId).toBe("w2");
    applyOps(t, ch.ops, "undo");
    expect(snapshot(t)).toBe(before);
  });

  it("merges all the way down when asked: same-named places inside become one", () => {
    const t = sample();
    const ch = run(t, { cmd: "place.merge", keepId: "n1", mergeId: "n2", deep: true });
    expect(ch.label).toBe("Merged place “Northland” into “Northland” (and 1 place inside)");
    expect(t.places.has("w2")).toBe(false);
    expect(t.events.get("e2")!.placeId).toBe("w1");
    const ix = buildIndex(t);
    expect(placeDetail(t, ix, "n1")!.inside.map((x) => x.name)).toEqual(["Eastvale", "Westshire"]);
  });

  it("keeps a merged place's other name, and refuses merging a place with one inside it", () => {
    const t = sample();
    run(t, { cmd: "place.merge", keepId: "x2", mergeId: "w2" });
    expect(t.places.get("x2")!.altNames).toEqual([{ name: "Westshire" }]);
    expect(err(t, { cmd: "place.merge", keepId: "n1", mergeId: "h1" })).toBe("One of the places lies inside the other: they can't be merged.");
    expect(err(t, { cmd: "place.merge", keepId: "n1", mergeId: "n1" })).toBe("Choose two different places.");
  });

  it("removes an unused place, moving the places inside it up; refuses a used one", () => {
    const t = sample();
    expect(err(t, { cmd: "place.remove", placeId: "h1" })).toBe("“Hill” is used by 1 fact: merge it into another place instead.");
    const ch = run(t, { cmd: "place.remove", placeId: "b1" });
    expect(ch.label).toBe("Removed place “Brook” (1 place inside moved up)");
    expect(t.places.get("h1")!.enclosedBy).toEqual([{ placeId: "w1" }]);
  });

  it("lists places and describes one", () => {
    const t = sample();
    const ix = buildIndex(t);
    const rows = placeSummaries(t, ix);
    expect(rows.find((r) => r.id === "w1")).toEqual({ id: "w1", name: "Westshire", type: "County", parentId: "n1", events: 0, inside: 1 });
    expect(rows.find((r) => r.id === "n2")).toMatchObject({ geo: true, inside: 2 });
    const d = placeDetail(t, ix, "h1")!;
    expect(d).toMatchObject({ name: "Hill", chain: "Hill, Brook, Westshire, Northland", eventCount: 1, events: [{ label: "Birth of Ada Example", date: "1880", personId: "p1" }] });
    expect(d.enclosedBy).toEqual([{ placeId: "b1", chain: "Brook, Westshire, Northland", date: "" }]);
  });
  it("marks a rough position, until the place is put somewhere by hand or merged with one that is exact", () => {
    const t = sample();
    run(t, { cmd: "places.locate", sets: [{ placeId: "w1", lat: 60.5, long: 5.5, approx: true }, { placeId: "h1", lat: 60.6, long: 5.6 }] });
    expect(t.places.get("w1")).toMatchObject({ lat: 60.5, long: 5.5, approx: true });
    expect(placeDetail(t, buildIndex(t), "w1")!.approx).toBe(true);
    expect(t.places.get("h1")!.approx).toBeUndefined();
    run(t, { cmd: "place.save", placeId: "w1", name: "Westshire", lat: 60.5, long: 5.5 });
    expect(t.places.get("w1")!.approx).toBe(true);
    run(t, { cmd: "place.save", placeId: "w2", lat: 60.51, long: 5.51 });
    run(t, { cmd: "place.merge", keepId: "w1", mergeId: "w2" });
    expect(t.places.get("w1")).toMatchObject({ lat: 60.51, long: 5.51 });
    expect(t.places.get("w1")!.approx).toBeUndefined();
    expect(err(t, { cmd: "places.locate", sets: [{ placeId: "nope", lat: 1, long: 1 }] })).toMatch(/no longer exists/);
  });
});
