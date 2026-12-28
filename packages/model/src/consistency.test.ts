import { describe, expect, it } from "vitest";
import { buildIndex, checkConsistency, dateRange, DEFAULT_LIMITS, emptyTree, isMarked, parseDateInput, type EventType, type Tree } from "./index";

const blank = () => ({ noteIds: [], citationIds: [], mediaRefs: [] });
const date = (s: string) => parseDateInput(s).value;
/** Made-up people: facts as [type, date]. */
function build() {
  const t = emptyTree("t");
  let n = 0;
  const ev = (type: EventType, d: string) => { const id = `e${++n}`; t.events.set(id, { id, type, date: date(d), ...blank() }); return id; };
  return {
    t,
    person: (id: string, sex: "M" | "F", facts: [EventType, string][] = [], extra = {}) =>
      t.persons.set(id, { id, sex, names: [{ given: id, surnames: [{ name: "Example" }] }], eventRefs: facts.map(([a, b]) => ({ eventId: ev(a, b), role: "primary" as const })), ...blank(), ...extra }),
    family: (id: string, fatherId: string | undefined, motherId: string | undefined, kids: (string | object)[], facts: [EventType, string][] = []) =>
      t.families.set(id, { id, fatherId, motherId, type: "married", children: kids.map((k) => (typeof k === "string" ? { personId: k } : k)) as never, eventRefs: facts.map(([a, b]) => ({ eventId: ev(a, b), role: "family" as const })), ...blank() }),
  };
}
const kinds = (t: Tree, limits = DEFAULT_LIMITS) => checkConsistency(t, buildIndex(t), limits, new Date("2026-01-01")).map((f) => `${f.kind} ${f.people.join("+")}`.trim()).sort();

describe("consistency checker", () => {
  it("finds nothing wrong with an ordinary family", () => {
    const { t, person, family } = build();
    person("dad", "M", [["birth", "1850"], ["death", "3 Mar 1890"], ["burial", "10 Mar 1890"], ["probate", "1891"]]);
    person("mum", "F", [["birth", "abt. 1855"], ["death", "1930"]]);
    person("a", "M", [["birth", "1 Jan 1880"], ["baptism", "1 Jan 1880"]]);
    person("b", "F", [["birth", "2 Jan 1880"]]); // twins over midnight
    person("c", "F", [["birth", "Oct 1890"]]); // born after the father died, in time
    family("f", "dad", "mum", ["a", "b", "c"], [["marriage", "1875"]]);
    expect(kinds(t)).toEqual([]);
  });

  it("finds what can't be right in one life", () => {
    const { t, person, family } = build();
    person("p1", "M", [["birth", "1850"], ["death", "1840"], ["residence", "1845"]]); // one finding, not two
    person("p2", "M", [["birth", "1850"], ["death", "1900"], ["burial", "1899"], ["residence", "1905"], ["census", "1845"], ["probate", "1901"]]);
    person("p3", "F", [["birth", "1850"], ["death", "1970"]]);
    person("p4", "F", [["birth", "1900"]], { living: true });
    person("p5", "F", [["birth", "1850"], ["birth", "1853"]]);
    family("f1", "p1", "p3", []); family("f2", "p2", "p5", [], [["marriage", "1860"]]); family("f3", undefined, "p4", ["p1"]);
    expect(kinds(t).filter((k) => !k.startsWith("born-") && !k.startsWith("parent"))).toEqual([
      "buried-before-death p2", "died-before-born p1", "event-after-death p2", "event-before-birth p2", "living-old p4", "married-young p2", "married-young p5", "two-dates p5", "very-old p3",
    ]);
  });

  it("checks children against their birth parents only", () => {
    const { t, person, family } = build();
    person("dad", "M", [["birth", "1800"], ["death", "1870"]]);
    person("mum", "F", [["birth", "1840"], ["death", "1865"]]);
    person("early", "M", [["birth", "1830"]]); person("young", "M", [["birth", "1850"]]); person("late", "F", [["birth", "1875"]]);
    person("adopted", "F", [["birth", "1890"]]);
    family("f", "dad", "mum", ["early", "young", "late", { personId: "adopted", fatherRel: "adopted", motherRel: "adopted" }]);
    expect(kinds(t)).toEqual(["born-after-father-died late+dad", "born-after-mother-died late+mum", "born-before-parent early+mum", "parent-young young+mum", "siblings-span early+late"]);
  });

  it("does the sum for the reader", () => {
    const { t, person, family } = build();
    person("mum", "F", [["birth", "5 Jun 1800"], ["death", "1 Mar 1872"]]); person("dad", "M", [["birth", "bef. 1760"]]); person("vague", "F", [["birth", "abt. 1700"]]);
    person("eve", "F", [["birth", "4 Jun 1860"]]); person("day", "F", [["birth", "5 Jun 1860"]]); person("year", "M", [["birth", "1861"]]);
    person("kid", "F", [["birth", "1770"]]); person("months", "M", [["birth", "1 Jun 1872"]]); person("old", "M", [["birth", "1800"], ["death", "1915"]]);
    family("f1", "dad", "mum", ["eve", "day", "year"]); family("f2", undefined, "vague", ["kid"]); family("f3", undefined, "mum", ["months"]);
    const why = (kind: string, id: string) => checkConsistency(t, buildIndex(t)).find((f) => f.kind === kind && f.people[0] === id && (kind !== "parent-old" || f.people[1] !== "dad"))?.why;
    expect(["eve", "day", "year"].map((id) => why("parent-old", id))).toEqual(["59", "60", "60 or 61"].map((x) => `The mother would be ${x} at the birth; the limit is 55`));
    expect(why("parent-old", "kid")).toBe("The mother would be 64 to 75 at the birth; the limit is 55");
    expect(checkConsistency(t, buildIndex(t)).find((f) => f.people.join() === "day,dad")?.why).toBe("The father would be at least 99 at the birth; the limit is 80");
    expect(why("born-after-mother-died", "months")).toBe("Born about 3 months after the mother died");
    expect(why("very-old", "old")).toBe("114 or 115 years old; the limit is 110");
  });

  it("finds odd couples, and siblings born too close", () => {
    const { t, person, family } = build();
    person("mum", "F", [["birth", "1800"]]); person("old", "M", [["birth", "1750"]]);
    person("a", "M", [["birth", "1 Jan 1830"]]); person("b", "F", [["birth", "1 May 1830"]]);
    family("f1", "old", "mum", ["a"]); family("f2", undefined, "mum", ["b"]); family("f3", "a", "b", []);
    expect(kinds(t)).toEqual(["partner-gap old+mum", "partner-relative a+b", "siblings-close a+b"]);
    expect(kinds(t, { ...DEFAULT_LIMITS, maxPartnerGap: 60 })).not.toContain("partner-gap old+mum");
  });

  it("gives vague dates the benefit of the doubt", () => {
    const { t, person } = build();
    expect(dateRange(date("bef. 1850"))!.lo).toBe(-Infinity);
    expect(dateRange(date("aft. 1850"))!.hi).toBe(Infinity);
    person("x", "M", [["birth", "abt. 1850"], ["death", "1847"]]);
    person("y", "M", [["birth", "1850"], ["death", "bef. 1900"]]);
    person("z", "M", [["birth", "aft. 1850"], ["death", "1849"]]);
    expect(kinds(t)).toEqual(["died-before-born z", "no-family x", "no-family y", "no-family z"]);
  });

  it("lists leftovers, and a mark holds only while the dates stay the same", () => {
    const { t, person, family } = build();
    person("x", "M", [["birth", "1850"], ["death", "1840"]]);
    family("f", "x", undefined, []);
    t.places.set("pl", { id: "pl", name: "Hill farm", enclosedBy: [], ...blank() });
    expect(kinds(t)).toEqual(["died-before-born x", "empty-family x", "unused"]);
    const find = () => checkConsistency(t, buildIndex(t)).find((f) => f.kind === "died-before-born")!;
    const marks = { [find().key]: find().detail };
    expect(find().detail).toBe("Born 1850; died 1840");
    expect(isMarked(find(), marks)).toBe(true);
    t.events.get("e2")!.date = date("1830");
    expect(isMarked(find(), marks)).toBe(false);
  });
});
