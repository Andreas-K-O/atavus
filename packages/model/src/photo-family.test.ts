import { describe, expect, it } from "vitest";
import { emptyGraph, likelyInPhoto, yearsOfDate, type FamilyGraph, type GraphSex } from "./index";

// Tom and Ada have Ben and Cat; Tom also has Dan with Eve; Ben and Fay have Gus. Una is Tom's mother
function sample(): FamilyGraph {
  const g = emptyGraph();
  const person = (id: string, sex: GraphSex, birth = "", death = "") => g.persons.set(id, { id, given: id, surname: "Example", sex, birth, death, deceased: !!death, childOf: [], partnerIn: [] });
  const family = (id: string, partners: string[], children: string[]) => {
    g.families.set(id, { id, partners, children });
    for (const p of partners) g.persons.get(p)!.partnerIn.push(id);
    for (const c of children) g.persons.get(c)!.childOf.push(id);
  };
  person("Una", "F", "1850", "1901"); person("Tom", "M", "1880", "1950"); person("Ada", "F", "1882", "1960"); person("Eve", "F", "1890", "1970");
  person("Ben", "M", "1905", "1980"); person("Cat", "F", "abt. 1908"); person("Dan", "M", "1925"); person("Fay", "F"); person("Gus", "U", "1935"); person("Zed", "M", "1900");
  family("f0", ["Una"], ["Tom"]); family("f1", ["Tom", "Ada"], ["Ben", "Cat"]); family("f2", ["Tom", "Eve"], ["Dan"]); family("f3", ["Ben", "Fay"], ["Gus"]);
  return g;
}
const ids = (here: string[], o?: Parameters<typeof likelyInPhoto>[2]) => likelyInPhoto(sample(), here, o).map((x) => x.id);

describe("who else may be in a photo", () => {
  it("puts those who are close to several first, and says what they are", () => {
    const l = likelyInPhoto(sample(), ["Tom", "Ada"]);
    expect(l.slice(0, 2)).toEqual([{ id: "Ben", as: "Son of Tom and Ada" }, { id: "Cat", as: "Daughter of Tom and Ada" }]);
    expect(l).toContainEqual({ id: "Eve", as: "Partner of Tom" }); expect(l).toContainEqual({ id: "Una", as: "Mother of Tom" });
    expect(l).toContainEqual({ id: "Fay", as: "Daughter-in-law of Tom and Ada" }); expect(l).toContainEqual({ id: "Gus", as: "Grandchild of Tom and Ada" });
    expect(likelyInPhoto(sample(), ["Ben"])).toContainEqual({ id: "Dan", as: "Half-brother of Ben" });
    expect(l.map((x) => x.id)).not.toContain("Tom"); expect(l.map((x) => x.id)).not.toContain("Zed");
  });
  it("leaves out who wasn't born yet or was dead when it was taken", () => {
    expect(ids(["Tom"], { date: "12 June 1907" }).sort()).toEqual(["Ada", "Ben", "Cat", "Eve", "Fay"]); // Cat: about 1908 may be 1907
    expect(ids(["Tom"], { date: "1904" })).not.toContain("Eve"); // 14 then
    expect(ids(["Tom"], { date: "1900" })).toContain("Una"); expect(ids(["Tom"], { date: "after 1940" })).not.toContain("Una");
    expect(ids(["Tom"], { date: "about 1895" })).toContain("Una"); expect(ids(["Tom"], { date: "in the summer" })).toContain("Dan");
  });
  it("without a date, leaves out who never lived at the same time as those in it", () => {
    expect(ids(["Tom", "Ben"])).not.toContain("Una"); // dead before Ben
    expect(ids(["Tom"])).toContain("Una");
    // two who can't have met: a date is wrong, and then it doesn't count
    expect(ids(["Una", "Ben"])).toContain("Tom");
  });
  it("offers whom the photo is about, and nobody when nobody is known", () => {
    expect(likelyInPhoto(sample(), [], { about: ["Tom", "Ada"] }).slice(0, 2)).toEqual([{ id: "Tom", as: "" }, { id: "Ada", as: "" }]);
    expect(ids([])).toEqual([]); expect(ids(["gone"])).toEqual([]);
  });
  it("reads the years in a date", () => {
    expect([yearsOfDate("1900"), yearsOfDate("bet. 1900–1910"), yearsOfDate("bef. 1900"), yearsOfDate("aft. 1900"), yearsOfDate("abt. 1900"), yearsOfDate(""), yearsOfDate("long ago")])
      .toEqual([[1900, 1900], [1900, 1910], [-Infinity, 1900], [1900, Infinity], [1890, 1910], undefined, undefined]);
  });
});
