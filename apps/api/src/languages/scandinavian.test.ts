// Relatives in Swedish and Danish: Swedish has words that tell a father's from
// a mother's, and none for a great-grandfather, so it counts the generations.
import { afterEach, describe, expect, it } from "vitest";
import { ago, buildIndex, emptyTree, generationName, kinship, setPack, type ChildRef, type Family, type Tree } from "@atavus/model";
import { Packs } from "./packs";

const packs = new Packs(), none = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] as { mediaId: string }[] });
/** "f+M>c,D" is a family; women are in capitals. */
function tree(...families: string[]): Tree {
  const tr = emptyTree("Made up");
  const person = (id: string) => { if (!tr.persons.has(id)) tr.persons.set(id, { id, sex: id === id.toUpperCase() ? "F" : "M", names: [{ given: id, surnames: [] }], eventRefs: [], ...none() }); return id; };
  families.forEach((s, i) => {
    const [pair, kids = ""] = s.split(">"), [x, y] = pair!.split("+"), f: Family = { id: `f${i}`, type: "married", children: [], eventRefs: [], ...none() };
    if (x) f.fatherId = person(x);
    if (y) f.motherId = person(y);
    f.children = kids.split(",").filter(Boolean).map((k): ChildRef => ({ personId: person(k) }));
    tr.families.set(f.id, f);
  });
  return tr;
}
const tr = tree("g+G>a1,B1,c1", "a1+W1>a2", "a2+W2>a3", "a3+W3>a4", "a4+W4>a5", "a5+W5>a6", "a6+W6>a7", "h1+B1>B2,b2", "h2+B2>B3", "h3+B3>b4", "g+G2>x1", "x1+X>x2", "s+S>W2,z");
const words = (a: string, b: string) => kinship(tr, buildIndex(tr), a, b).ways[0]?.words;
const said = (a: string, b: string) => kinship(tr, buildIndex(tr), a, b).ways[0]?.said;

afterEach(() => setPack(undefined));

describe("relatives in Swedish", () => {
  it("count the generations where there is no word", () => {
    setPack(packs.get("sv"));
    expect(["a5", "a4", "W4", "a3", "a2", "a1", "g"].map((x) => words("a6", x))).toEqual(["far", "farfar", "farmor", "förfader 3 generationer bakåt", "förfader 4 generationer bakåt", "förfader 5 generationer bakåt", "förfader 6 generationer bakåt"]);
    expect(["a2", "a3", "a4", "a5"].map((x) => words("g", x))).toEqual(["sonson", "barnbarnsbarn", "barnbarns barnbarn", "ättling 5 generationer framåt"]);
    expect(["a2", "a3", "a4", "a5", "a6"].map((x) => words(x, "B1"))).toEqual(["faster", "far- eller morförälders syster", "syster till förfader 3 generationer bakåt", "syster till förfader 4 generationer bakåt", "syster till förfader 5 generationer bakåt"]);
    expect(["a2", "a3", "a4", "a5", "a6"].map((x) => words("B1", x))).toEqual(["brorson", "syskons barnbarn", "syskons barnbarnsbarn", "syskons barnbarns barnbarn", "syskons ättling 5 generationer framåt"]);
    expect([generationName(3, "parents"), generationName(5, "parents"), generationName(6, "children")]).toEqual(["Förfäder 3 generationer bakåt", "Förfäder 5 generationer bakåt", "Ättlingar 6 generationer framåt"]);
  });
  it("beside, by marriage and whose it is", () => {
    setPack(packs.get("sv"));
    expect([words("a2", "b2"), words("a3", "B3"), words("a4", "b4"), words("a2", "x2"), words("a3", "b2"), words("b2", "a3"), words("a7", "b2")]).toEqual(["kusin", "syssling", "fyrmänning", "halvkusin", "fars kusin", "kusins son", "kusin till förfader 5 generationer bakåt"]);
    expect([words("a2", "z"), words("W1", "B1"), words("W1", "g"), words("G", "W1"), words("a2", "W2")]).toEqual(["svåger", "svägerska", "svärfar", "svärdotter", "maka"]);
    expect(said("a3", "b2")).toBe("a3s fars kusin");
    expect(ago("Added Birth for Ada")).toBe("Lade till födelse för Ada");
  });
});

describe("relatives in Danish", () => {
  it("have their own words up, down and beside", () => {
    setPack(packs.get("da"));
    expect(["a5", "a4", "a3", "a2", "a1", "g"].map((x) => words("a6", x))).toEqual(["far", "farfar", "oldefar", "tipoldefar", "2× tipoldefar", "3× tipoldefar"]);
    expect([words("a2", "B1"), words("B3", "b2"), words("a3", "B1"), words("a4", "B1"), words("a6", "B1")]).toEqual(["faster", "morbror", "grandtante", "oldeforælders søster", "2× tipoldeforælders søster"]);
    expect([words("a2", "b2"), words("a2", "B2"), words("a3", "B3"), words("a4", "b4"), words("a2", "x2"), words("a2", "z")]).toEqual(["fætter", "kusine", "grandkusine", "firmenning", "halvfætter", "svoger"]);
    expect([generationName(4, "parents"), generationName(5, "parents")]).toEqual(["Tipoldeforældre", "2× tipoldeforældre"]);
    expect(ago("Added Birth for Ada")).toBe("Tilføjede fødsel for Ada");
  });
});
