import { describe, expect, it } from "vitest";
import { buildIndex, emptyTree, mapFacts, parseDateInput, type Event, type Place, type Tree } from "./index";

const blank = { noteIds: [], citationIds: [], mediaRefs: [] };
function sample(): Tree {
  const t = emptyTree("t"), place = (id: string, name: string, parent?: string, more: Partial<Place> = {}) => t.places.set(id, { id, name, enclosedBy: parent ? [{ placeId: parent }] : [], ...blank, ...more });
  place("no", "Norway", undefined, { lat: 65, long: 13 }); place("shire", "Testshire", "no", { lat: 61, long: 7 }); place("par", "Brook", "shire", { lat: 60.5, long: 5.5 });
  place("farm", "Hill", "par", { lat: 60.51, long: 5.52 }); place("lost", "Dale", "par"); place("lost2", "Westbrook", "shire"); place("near", "Mill", "par", { lat: 60.4, long: 5.4, approx: true });
  const event = (id: string, type: Event["type"], placeId: string | undefined, date?: string) => t.events.set(id, { id, type, ...(placeId && { placeId }), ...(date && { date: parseDateInput(date).value }), ...blank } as Event);
  event("e1", "birth", "farm", "4 May 1880"); event("e2", "residence", "lost", "1900-1910"); event("e3", "death", "lost2", "1950"); event("e4", "burial", "near"); event("e5", "birth", undefined, "1881"); event("e6", "census", "no", "about 1900");
  t.persons.set("ada", { id: "ada", sex: "F", ...blank, names: [{ given: "Ada", surnames: [{ name: "Example" }] }], eventRefs: ["e1", "e2", "e3", "e4", "e5", "e6"].map((eventId) => ({ eventId, role: "primary" as const })) });
  return t;
}
const run = (t: Tree) => { const m = mapFacts(t, buildIndex(t)); return { ...m, by: (label: string) => m.facts.flatMap((f) => (m.labels[f.l] === label ? [{ ...f, place: m.places[f.p]! }] : [])) }; };

describe("facts for the map", () => {
  it("have their own position, years and people", () => {
    const m = run(sample());
    expect(m.by("Birth")).toMatchObject([{ k: "birth", y: [1880, 1880], s: 18800504, who: [0], place: { id: "farm", chain: "Hill, Brook, Testshire, Norway", lat: 60.51 } }]);
    expect(m.by("Birth")[0]!.place.rough).toBeUndefined();
    expect(m.people).toEqual(["ada"]);
  });
  it("are roughly where the place around theirs is, but not in the middle of a whole county", () => {
    const m = run(sample());
    expect(m.by("Residence")).toMatchObject([{ k: "home", y: [1900, 1910], place: { id: "lost", lat: 60.5, rough: true } }]);
    expect(m.by("Death")).toEqual([]);
    expect(m.missing).toBe(1); // the death; a fact without any place is not counted
    expect(m.by("Burial")).toMatchObject([{ place: { rough: true } }]);
    expect(m.by("Burial")[0]!.y).toBeUndefined();
  });
  it("in a country are shown when the country itself has a position", () => { expect(run(sample()).by("Census")).toMatchObject([{ place: { lat: 65 }, y: [1898, 1902] }]); });
});
