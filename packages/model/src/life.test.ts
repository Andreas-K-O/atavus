import { describe, expect, it } from "vitest";
import { buildIndex, countryCode, dateSpan, emptyTree, lifeOf, type DateValue, type Event, type Tree } from "./index";

const none = { noteIds: [], citationIds: [], mediaRefs: [] };
const D = (mod: DateValue["mod"], y: number, y2?: number, extra: Partial<DateValue> = {}): DateValue => ({ mod, start: { y }, ...(y2 && { end: { y: y2 } }), text: "", sort: y * 10000, ...extra });
let n = 0;
function add(t: Tree, id: string, events: [Event["type"], DateValue, string?][]) {
  const eventRefs = events.map(([type, date, placeId]) => { const e: Event = { id: `e${++n}`, type, date, ...(placeId && { placeId }), ...none }; t.events.set(e.id, e); return { eventId: e.id, role: "primary" as const }; });
  t.persons.set(id, { id, sex: "U", names: [{ given: id, surnames: [] }], ...structuredClone(none), eventRefs });
}

describe("when someone lived", () => {
  it("keeps what is uncertain a range", () => {
    expect(dateSpan(D("exact", 1850))).toEqual([1850, 1851]);
    expect(dateSpan({ ...D("exact", 1850), start: { y: 1850, m: 7, d: 1 } })).toEqual([1850.5, 1850.5]);
    expect(dateSpan(D("about", 1850))).toEqual([1848, 1853]);
    expect(dateSpan(D("exact", 1850, undefined, { quality: "estimated" }))).toEqual([1848, 1853]);
    expect(dateSpan(D("between", 1850, 1860))).toEqual([1850, 1861]);
    expect(dateSpan(D("before", 1850))).toEqual([1838, 1850]);
    expect(dateSpan(D("after", 1850))).toEqual([1850, 1862]);
    expect(dateSpan({ ...D("exact", 44), start: { y: 44, bc: true } })![0]).toBe(-44);
    expect(dateSpan({ mod: "text", text: "long ago", sort: 0 })).toBeUndefined();
    expect(dateSpan(undefined)).toBeUndefined();
  });

  it("reads a life, its weddings and children, and where it was", () => {
    const t = emptyTree("t");
    for (const [id, name, up] of [["no", "Norge"], ["us", "USA"], ["farm", "A farm", "no"], ["town", "A town", "us"]] as const) t.places.set(id, { id, name, enclosedBy: up ? [{ placeId: up }] : [], ...none } as never);
    add(t, "a", [["baptism", D("exact", 1850), "farm"], ["residence", D("exact", 1890), "town"], ["burial", D("exact", 1920), "town"]]);
    add(t, "b", []); add(t, "kid", [["birth", D("exact", 1880)]]);
    const wed: Event = { id: "w", type: "marriage", date: D("exact", 1875), placeId: "farm", ...none };
    t.events.set("w", wed);
    t.families.set("f", { id: "f", type: "married", fatherId: "a", motherId: "b", children: [{ personId: "kid" }], ...structuredClone(none), eventRefs: [{ eventId: "w", role: "family" }] });
    const ix = buildIndex(t), a = lifeOf(t, ix, "a", new Set()), b = lifeOf(t, ix, "b", new Set(["b"]));
    expect([a.birth, a.death, a.living]).toEqual([[1849, 1851], [1919, 1921], false]);
    expect(a.marks).toEqual([{ y: 1875.5, kind: "marriage", of: ["f", "b"] }, { y: 1880.5, kind: "child", of: ["kid"] }]);
    expect(a.countries).toEqual([{ code: "NO", from: 1850, to: 1876 }, { code: "US", from: 1890, to: 1921 }]);
    // someone without dates of their own is still seen at a wedding and a birth
    expect([b.birth, b.death, b.seen, b.living]).toEqual([undefined, undefined, [1875.5, 1880.5], true]);
  });
});

describe("countries", () => {
  it("knows them in many languages, and does not guess", () => {
    for (const [code, names] of Object.entries({
      NO: ["Norge", "Norway", "Norvège", "Noreg"], DE: ["Tyskland", "Germany", "Deutschland", "Allemagne", "Germania", "Preussen"], FR: ["Frankrike", "France", "Frankreich"], GB: ["England", "Skottland", "Wales", "United Kingdom", "Storbritannia"],
      US: ["USA", "U.S.A.", "De forente stater", "united states", "États-Unis"], DK: ["Danmark", "Denmark"], ES: ["España", "Spania"], TR: ["Tyrkia"], UA: ["Україна"], JP: ["Japan"], BR: ["Brasil"],
    })) for (const x of names) expect([x, countryCode(x)]).toEqual([x, code]);
    for (const x of ["Oslo", "A farm", "", undefined, "Hordaland"]) expect(countryCode(x)).toBeUndefined();
  });
});
