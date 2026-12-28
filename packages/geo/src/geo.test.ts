import { emptyTree, type Place } from "@atavus/model";
import { describe, expect, it } from "vitest";
import { fold, km, Matcher, matchPlaces, nearly, placeKey, placesOf, RegisterReader, shorter, wantedIn } from "./index";

// A made-up country. North is a state with two counties; Oldham was a county
// until it became part of Newshire, with the places it had.
let id = 0;
const line = (name: string, lat: number, long: number, code: string, codes = "", people = 0, alt = "") => { const [cls, f] = code.split("."), c = codes.split("."); return [++id, name, name, alt, lat, long, cls, f, "XX", "", c[0] ?? "", c[1] ?? "", c[2] ?? "", "", people, "", "", "", ""].join("\t"); };
const LINES = [
  line("State of North", 60, 10, "A.ADM1", "01", 900000, "Nord,Nörd,उत्तर"), line("South", 50, 10, "A.ADM1", "02"),
  line("Newshire", 60, 10, "A.ADM2", "01.11", 5000), line("Eastshire", 60, 12, "A.ADM2", "01.12"), line("Oldham", 60.3, 10, "A.ADM2H", "01.99"), line("Ancient", 60.02, 9.9, "A.ADM2H", "01.98"),
  line("Hill", 60.31, 10.02, "S.FRM", "01.11"), line("Hill", 60, 12.05, "S.FRM", "01.12"), line("Hill", 50, 10.4, "P.PPL", "02.21"),
  line("Twin", 60.05, 10, "S.FRM", "01.11"), line("Twin", 59.92, 10.1, "P.PPL", "01.11"), line("Lake End", 60.02, 10.05, "S.FRM", "01.11"), line("Lonely Tarn", 60.01, 10.02, "H.LK", "01.11"),
  line("Bridgeton", 60.1, 10.1, "P.PPL", "01.11", 40000, "Bridgetown Spa,सेतुपुर"), line("Bridgeton", 60.101, 10.102, "S.CH", "01.11"), line("Bridgeton", 60.09, 12.02, "P.PPL", "01.12", 90),
  // a landscape over the border of two counties and into the next state
  line("Dales", 60, 11.5, "L.RGN", "01"), line("Farside", 59.9, 11.4, "P.PPL", "02.21"), line("Nearside", 59.9, 11.5, "P.PPL", "01.12"),
  line("Edgeby", 60, 11.9, "P.PPL", "01.12"),
  // enough places to know where the areas are
  ...Array.from({ length: 400 }, (_, i) => line(`N${i}`, 59.9 + (i % 20) * 0.025, 9.8 + Math.floor(i / 20) * 0.02, "P.PPL", "01.11")), ...Array.from({ length: 400 }, (_, i) => line(`E${i}`, 59.9 + (i % 20) * 0.01, 11.85 + Math.floor(i / 20) * 0.02, "P.PPL", "01.12")),
];
const wanted = (names: string[]) => { const w = new Set<string>(); for (const n of names) { const { key } = placeKey(n), s = shorter(key); for (const k of [key, s.house ?? key, ...s.less]) w.add(k); } return w; };
const reg = (names: string[], country = "XX") => { const r = new RegisterReader(country, wanted(names)); for (const l of LINES) r.line(l); return r.done(); };
const match = (...names: string[]) => new Matcher(reg(names)).match(names);
const at = (...names: string[]) => { const m = match(...names); return [m.verdict, m.why, m.spot?.name, m.spot?.code]; };

describe("names", () => {
  it("are the same however they are typed", () => {
    expect(["Møre", "MORE", "Möre"].map(fold)).toEqual(["more", "more", "more"]);
    expect(fold("Aarhus")).toBe(fold("Århus"));
    expect(fold("पुणे")).toBe("पुणे"); // vowel signs are letters, not accents
    expect(fold("St. Mary-at-Hill")).toBe("st mary at hill");
  });
  it("lose the word for an area, in many languages, but never all of it", () => {
    for (const n of ["Kheda District", "District of Kheda", "Landkreis Kheda", "Kheda kommune", "Département de Kheda", "Kheda län"]) expect(placeKey(n)).toEqual({ key: "kheda", part: false });
    expect(placeKey("County").key).toBe("county");
    expect(placeKey("Stadt").key).toBe("stadt");
  });
  it("lose the number of a holding or house", () => {
    for (const n of ["Hill bn2", "Hill 37", "Hill nr. 4", "Hill #155", "Hill bn13/14", "Hill 50a", "Hill Lot 7"]) expect(placeKey(n)).toEqual({ key: "hill", part: true });
    expect(placeKey("1901").key).toBe("1901");
  });
  it("may be a letter off", () => {
    for (const [a, b, yes] of [["hindenes", "hindnes", true], ["fosso", "fosse", true], ["amritsr", "amritsar", true], ["ab", "ba", true], ["fosso", "fassa", false], ["hill", "hillside", false]] as const) expect([a, b, nearly(a, b)]).toEqual([a, b, yes]);
  });
  it("tell what a church or castle is called after", () => {
    expect([shorter("hill kirke").house, shorter("castle of hill").house, shorter("hill mandir").house, shorter("hill").house]).toEqual(["hill", "hill", "hill", undefined]);
  });
});

describe("matching", () => {
  it("is clear when the name and what it lies in fit, and there is one", () => {
    expect(at("Hill", "Eastshire", "North")).toEqual(["clear", undefined, "Hill", "FRM"]);
    expect(at("Bridgeton", "Newshire", "Nord")).toEqual(["clear", undefined, "Bridgeton", "PPL"]); // a town and its church are one place
    expect(at("सेतुपुर", "उत्तर")).toEqual(["clear", undefined, "Bridgeton", "PPL"]);
    expect(match("Hill bn2", "Eastshire", "North")).toMatchObject({ verdict: "clear", part: true });
    expect(at("South")).toEqual(["clear", undefined, "South", "ADM1"]);
  });
  it("knows areas that are no more by where they were", () => {
    expect(at("Oldham", "North")).toEqual(["clear", undefined, "Oldham", "ADM2H"]);
    const m = match("Hill", "Oldham", "North");
    expect([m.verdict, m.spot?.lat]).toEqual(["clear", 60.31]);
    // Twin is nearer to the other old county: not said to be clear
    expect(match("Twin", "Oldham", "North").verdict).not.toBe("clear");
  });
  it("keeps to the larger area when the smaller has no known border", () => {
    expect(at("Nearside", "Dales", "North")).toEqual(["clear", undefined, "Nearside", "PPL"]);
    expect(match("Farside", "Dales", "North").verdict).not.toBe("clear");
  });
  it("does not choose between places that both fit", () => {
    const m = match("Twin", "Newshire", "North");
    expect([m.verdict, m.others?.length]).toEqual(["several", 1]);
    expect(at("Hill").slice(0, 1)).toEqual(["several"]);
  });
  it("says why when something is less certain", () => {
    expect(at("Bridgton", "Newshire", "North").slice(0, 3)).toEqual(["check", "spelling", "Bridgeton"]);
    expect(at("Hill", "Nowhere", "Eastshire", "North").slice(0, 2)).toEqual(["check", "unknown area"]);
    expect(at("Lonely Tarn", "Newshire", "North").slice(0, 2)).toEqual(["check", "nature"]);
    expect(at("Upper Lake End", "Newshire", "North").slice(0, 3)).toEqual(["check", "shorter name", "Lake End"]);
  });
  it("gives a rough place, or nothing, rather than a wrong one", () => {
    expect(at("Vanished Farm", "Newshire", "North")).toEqual(["around", undefined, "Newshire", "ADM2"]);
    expect(match("Lake End church", "Newshire", "North")).toMatchObject({ verdict: "around", part: true, spot: { name: "Lake End" } });
    expect(at("Vanished Farm", "North")[0]).toBe("none"); // a whole state is no position for a farm
    expect(at("Vanished Farm")[0]).toBe("none");
    expect(match().verdict).toBe("none");
  });
  it("does not take a town for a state when it has only towns", () => {
    const r = new RegisterReader("XX", wanted(["Nord", "Bridgetown Spa", "Bridgeton"]), true);
    for (const l of LINES) if (l.includes("\tP\t")) r.line(l);
    const m = new Matcher(r.done());
    expect([m.match(["Bridgetown Spa"]).verdict, m.match(["Bridgeton"]).verdict, m.match(["Nord"]).verdict]).toEqual(["check", "several", "none"]);
  });
  it("skips lines of other countries and broken ones", () => {
    const r = new RegisterReader("YY", wanted(["Hill"]));
    for (const l of [...LINES, "", "x\ty", line("Hill", NaN, 1, "P.PPL")]) r.line(l);
    expect(r.done().find("hill")).toEqual([]);
  });
  it("measures over the date line too", () => { expect(km({ lat: 0, long: 179.9 }, { lat: 0, long: -179.9 })).toBeCloseTo(22.2, 0); });
});

describe("a tree", () => {
  it("is matched country by country, and changed in nothing", () => {
    const t = emptyTree("t"), add = (pid: string, name: string, up?: string) => t.places.set(pid, { id: pid, name, enclosedBy: up ? [{ placeId: up }] : [], noteIds: [], citationIds: [], mediaRefs: [] } as Place);
    add("in", "India"); add("in2", "भारत", "in"); add("n", "North", "in2"); add("b", "Bridgeton", "n"); add("n2", "North"); add("b2", "Bridgeton", "n2"); add("no", "Norge"); add("x", "Hill", "no"); add("story", "He went to sea");
    const before = JSON.stringify([...t.places]), places = placesOf(t);
    expect(places.map((p) => [p.id, p.names.length, p.country, p.holds])).toEqual([["n", 1, "IN", true], ["b", 2, "IN", false], ["n2", 1, undefined, true], ["b2", 2, undefined, false], ["x", 1, "NO", false], ["story", 1, undefined, false]]);
    const r = new RegisterReader("IN", wantedIn(places, "IN"));
    for (const l of LINES) r.line(l.replace("\tXX\t", "\tIN\t"));
    const m = matchPlaces(places, [r.done()]);
    expect([m.get("b")?.verdict, m.get("b2")?.verdict, m.get("b2")?.why, m.get("x")?.verdict, m.get("story")?.verdict]).toEqual(["clear", "check", "country guessed", "none", "none"]);
    expect(JSON.stringify([...t.places])).toBe(before);
  });
  it("asks about a place in a region that is no more, when another old region is nearer", () => {
    const names = ["Corner", "Old North"], r = new RegisterReader("XX", wanted(names));
    for (const l of [...LINES, line("Old North", 60.2, 10, "A.ADM1H", "77"), line("Old Mid", 59.9, 11.9, "A.ADM1H", "78"), line("Corner", 59.95, 11.9, "P.PPL", "01.12"), line("Corner", 50, 10, "P.PPL", "02.21")]) r.line(l);
    expect(new Matcher(r.done()).match(names)).toMatchObject({ verdict: "check", why: "just outside", spot: { lat: 59.95 } });
  });
  it("looks through the countries of today for one that is no more, and is never sure", () => {
    const t = emptyTree("t"), place = (pid: string, name: string, parent?: string) => t.places.set(pid, { id: pid, name, enclosedBy: parent ? [{ placeId: parent }] : [], noteIds: [], citationIds: [], mediaRefs: [] } as Place);
    place("cs", "Tschechoslowakei"); place("a", "Oneford", "cs"); place("b", "Twoford", "cs"); place("n", "Nowhere", "cs");
    const places = placesOf(t);
    expect(places.map((p) => [p.id, p.names, p.maybe])).toEqual([["a", ["Oneford"], ["CZ", "SK"]], ["b", ["Twoford"], ["CZ", "SK"]], ["n", ["Nowhere"], ["CZ", "SK"]]]);
    const read = (c: string, names: string[]) => { const r = new RegisterReader(c, wantedIn(places, c)); for (const n of names) r.line(line(n, 49, 15, "P.PPL", "01", 5000).replace("\tXX\t", `\t${c}\t`)); return r.done(); };
    const m = matchPlaces(places, [read("CZ", ["Oneford", "Twoford"]), read("SK", ["Twoford"]), read("PL", ["Nowhere"])]);
    expect(m.get("a")).toMatchObject({ verdict: "check", why: "country guessed", country: "CZ" });
    expect(m.get("b")).toMatchObject({ verdict: "several", others: [{ name: "Twoford" }] });
    expect(m.get("n")!.verdict).toBe("none");
  });
});
