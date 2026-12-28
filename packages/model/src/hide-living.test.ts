import { describe, expect, it } from "vitest";
import { buildIndex, emptyTree, hideLiving, LEFT_OUT, livingPeople, parseDateInput, type Tree } from "./index";

/** Families as father, mother, children; people as id: birth ("" = none, "!" = marked living). */
function tree(people: Record<string, string>, families: [string, string, string[]][]): Tree {
  const t = emptyTree("t"), rest = () => ({ noteIds: [], citationIds: [], mediaRefs: [] });
  for (const [id, b] of Object.entries(people)) {
    const born = b.replace("!", "");
    if (born) t.events.set(`b${id}`, { id: `b${id}`, type: "birth", date: parseDateInput(born).value, ...rest() });
    t.persons.set(id, { id, sex: "U", names: [{ given: id, surnames: [{ name: "Example" }] }], eventRefs: born ? [{ eventId: `b${id}`, role: "primary" }] : [], ...(b.includes("!") && { living: true }), ...rest() });
  }
  families.forEach(([fatherId, motherId, children], i) => t.families.set(`f${i}`, { id: `f${i}`, type: "married", fatherId, motherId, children: children.map((personId) => ({ personId })), eventRefs: [], ...rest() }));
  return t;
}
const alive = (t: Tree) => [...livingPeople(t, buildIndex(t), 2026)].sort();

describe("who can't have been alive after 1900", () => {
  it("is not living, whatever a mark says", () => {
    expect(alive(tree({ a: "1020!", b: "!", c: "1050!", d: "1789!", e: "1850!", f: "1985!" }, [["a", "b", ["c"]]]))).toEqual(["e", "f"]);
    expect([...hideLiving(tree({ a: "1020!" }, []), buildIndex(tree({ a: "1020!" }, []))).hidden]).toEqual([]);
  });
  it("is found by the family when a date is mistyped", () => {
    expect(alive(tree({ a: "1985", b: "1025", c: "1050", d: "1052" }, [["a", "b", ["c", "d"]]]))).toEqual([]);
  });
  it("is not decided by one wrong date in a living family", () => {
    // a child of 2015 typed as 1015; and someone marked living whose own year is mistyped
    expect(alive(tree({ a: "1985", b: "1987", c: "1015" }, [["a", "b", ["c"]]]))).toEqual(["a", "b"]);
    expect(alive(tree({ a: "1985", c: "1015" }, [["a", "", ["c"]]]))).toEqual(["a"]);
    expect(alive(tree({ a: "1950", b: "1952", c: "1084!" }, [["a", "b", ["c"]]]))).toEqual(["a", "b", "c"]);
  });
  it("is found by parents or children when someone has no date", () => {
    expect(alive(tree({ a: "1000", b: "!", c: "", d: "1000", e: "" }, [["a", "", ["b"]], ["c", "", ["d"]], ["b", "e", []]]))).toEqual([]);
    // generations without dates after someone from the year 1000: until they could be recent
    const people: Record<string, string> = { y0: "1000" }, fams: [string, string, string[]][] = [];
    for (let i = 1; i < 14; i++) { people[`y${i}`] = ""; fams.push([`y${i - 1}`, "", [`y${i}`]]); }
    expect(alive(tree(people, fams))).toEqual(["y10", "y11", "y12", "y13"]);
    // the family of someone living says more than one old date
    expect(alive(tree({ a: "1000", b: "", c: "1990" }, [["a", "", ["b"]], ["b", "", ["c"]]]))).toEqual(["b", "c"]);
  });
  it("goes up through ancestors without dates, and leaves the unknown hidden", () => {
    const people: Record<string, string> = { x0: "1400" }, fams: [string, string, string[]][] = [];
    for (let i = 1; i < 12; i++) { people[`x${i}`] = i % 3 ? "" : "!"; fams.push([`x${i}`, "", [`x${i - 1}`]]); }
    expect(alive(tree({ ...people, nobody: "" }, fams))).toEqual(["nobody"]);
  });
});

describe("what is written about the living with the dead", () => {
  it("is left out line by line, also when formatting is in between", () => {
    const t = tree({ old: "1850", Ada: "1990", Same: "1991", Same2: "1840" }, []), ix = () => buildIndex(t), read = { found: new WeakMap() };
    t.persons.get("Same2")!.names[0]!.given = "Same";
    t.notes.set("n", { id: "n", text: "<p>Kept, by Same Example.</p><p>To <b>Ada</b>&nbsp;Example, born 1990</p><p>Also kept.</p>", format: "html" });
    t.persons.get("old")!.noteIds.push("n");
    const text = () => hideLiving(t, ix(), { year: 2026, read }).tree.notes.get("n")!.text;
    expect(text()).toBe(`<p>Kept, by Same Example.</p>${LEFT_OUT}</p><p>Also kept.</p>`);
    expect(text()).toBe(text()); // read once
    t.persons.set("Ada", { ...t.persons.get("Ada")!, living: false }); // now someone to be shown
    expect(text()).toContain("<b>Ada</b>");
    t.persons.set("new", { ...t.persons.get("Ada")!, id: "new", living: true, names: [{ given: "Also", surnames: [{ name: "Kept" }] }] });
    expect(text()).not.toContain("Also kept");
  });
});
