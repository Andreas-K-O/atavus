import { describe, expect, it } from "vitest";
import { buildIndex, buildProfile, emptyTree, lifeInShort, type DateValue, type Event, type Person, type Sex, type Tree } from "./index";

const date = (y: number): DateValue => ({ mod: "exact", start: { y }, text: "", sort: y * 10000 });
let n = 0;
function event(t: Tree, type: Event["type"], y?: number, extra: Partial<Event> = {}) {
  const e: Event = { id: `e${++n}`, type, noteIds: [], citationIds: [], mediaRefs: [], ...(y ? { date: date(y) } : {}), ...extra };
  t.events.set(e.id, e);
  return e.id;
}
function person(t: Tree, id: string, sex: Sex, ...events: string[]) {
  const p: Person = { id, sex, names: [{ given: id, surnames: [{ name: "Example" }] }], eventRefs: events.map((eventId) => ({ eventId, role: "primary" as const })), noteIds: [], citationIds: [], mediaRefs: [] };
  t.persons.set(id, p);
}
const family = (t: Tree, id: string, fatherId: string | undefined, motherId: string | undefined, kids: string[], ...events: string[]) =>
  t.families.set(id, { id, type: "unknown", fatherId, motherId, children: kids.map((personId) => ({ personId })), eventRefs: events.map((eventId) => ({ eventId, role: "family" as const })), noteIds: [], citationIds: [], mediaRefs: [] });
const life = (t: Tree, id: string) => lifeInShort(buildProfile(t, buildIndex(t), id)!).map((l) => [l.label, l.text, l.date, l.people.map((x) => x.id).join("+"), l.age].map((x) => x ?? "").join("|"));

describe("a life in short", () => {
  it("tells it in order, each marriage with its children", () => {
    const t = emptyTree("t");
    person(t, "Pa", "M"); person(t, "Ma", "F"); person(t, "Ann", "F"); person(t, "Bea", "F");
    person(t, "Kit", "M"); person(t, "Lou", "F"); person(t, "Max", "M");
    person(t, "Joe", "M", event(t, "birth", 1850), event(t, "occupation", 1875, { description: "Farmer" }), event(t, "occupation", 1890, { description: "Farmer" }), event(t, "occupation", undefined, { description: "Smith" }), event(t, "death", 1920, { cause: "Old age" }));
    family(t, "f0", "Pa", "Ma", ["Joe"]);
    family(t, "f1", "Joe", "Ann", ["Kit", "Lou"], event(t, "marriage", 1874));
    family(t, "f2", "Joe", "Bea", ["Max"]);
    expect(life(t, "Joe")).toEqual(["Born||1850|Pa+Ma|", "Married||1874|Ann|abt. 24", "2 children|||Kit+Lou|", "Partner|||Bea|", "Child|||Max|", expect.stringMatching(/^Work\|(Farmer 1875–1890 · Smith|Smith · Farmer 1875–1890)\|/), "Died|Old age|1920||abt. 70"]);
  });
  it("uses the christening and the burial when that is all there is, and leaves out what isn't known", () => {
    const t = emptyTree("t");
    person(t, "Ida", "F", event(t, "christening", 1801), event(t, "burial", 1860)); person(t, "Nobody", "U");
    family(t, "f1", undefined, "Ida", []);
    expect(life(t, "Ida").map((l) => l.split("|")[0])).toEqual(["Christened", "Buried"]);
    expect(life(t, "Nobody")).toEqual([]);
  });
});
