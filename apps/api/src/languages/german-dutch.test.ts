// Relatives in German and Dutch: German says "of the" in another way before a
// man than before a woman, and Dutch counts the generations further up.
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
const tr = tree("g+G>a1,B1,c1", "a1+W1>a2", "a2+W2>a3", "a3+W3>a4", "a4+W4>a5", "a5+W5>a6", "a6+W6>a7", "h1+B1>B2,b2", "h2+B2>B3", "h3+B3>b4", "g+G2>x1", "x1+X>x2", "s+S>W2,z", "a2+Q>q1", "b2+V>v1", "z+Z>z1");
const words = (a: string, b: string) => kinship(tr, buildIndex(tr), a, b).ways[0]?.words;
const said = (a: string, b: string) => kinship(tr, buildIndex(tr), a, b).ways[0]?.said;

afterEach(() => setPack(undefined));

describe("relatives in German", () => {
  it("up, down and beside", () => {
    setPack(packs.get("de"));
    expect(["a5", "a3", "a2", "a1", "g"].map((x) => words("a6", x))).toEqual(["Vater", "Urgroßvater", "Ururgroßvater", "3×Ur-Großvater", "4×Ur-Großvater"]);
    expect([words("a2", "B1"), words("a3", "B1"), words("B1", "a3"), words("a2", "B2"), words("a3", "B3"), words("a3", "b2")]).toEqual(["Tante", "Großtante", "Großneffe", "Cousine", "Cousine 2. Grades", "Cousin des Vaters"]);
    expect([generationName(4, "parents"), generationName(5, "parents")]).toEqual(["Ururgroßeltern", "3×Ur-Großeltern"]);
  });
  it("have the word for “of the” that goes with a man or a woman", () => {
    setPack(packs.get("de"));
    expect([words("b2", "a3"), words("a2", "B3"), words("a3", "h1"), words("B1", "W2"), words("g", "W2")]).toEqual(["Sohn vom Cousin", "Tochter von der Cousine", "Ehemann von der Großtante", "Ehefrau vom Neffen", "Ehefrau vom Enkel"]);
    expect(said("a2", "V")).toBe("Ehefrau vom Cousin von a2");
  });
  it("lines of the history begin with a capital, and keep those of the nouns", () => {
    setPack(packs.get("de"));
    expect(["Added Birth for Ada", "Added a note to Ada (and 3 more)", "Changed sex of Ada"].map(ago)).toEqual(["Geburt für Ada hinzugefügt", "Eine Notiz bei Ada hinzugefügt (und 3 weitere)", "Geschlecht von Ada geändert"]);
  });
});

describe("relatives in Dutch", () => {
  it("up, down, beside and by marriage", () => {
    setPack(packs.get("nl"));
    expect(["a5", "a3", "a2", "a1"].map((x) => words("a6", x))).toEqual(["vader", "overgrootvader", "betovergrootvader", "voorvader 5 generaties terug"]);
    expect([words("a3", "B1"), words("a2", "b2"), words("B1", "a2"), words("a3", "B3"), words("a4", "b4"), words("b2", "a3"), words("a2", "V"), words("a2", "z")]).toEqual(["oudtante", "neef", "neef (zoon van een broer)", "achternicht", "2× achterneef", "zoon van de neef", "echtgenote van de neef", "zwager"]);
    expect(ago("Changed sex of Ada")).toBe("Geslacht van Ada gewijzigd");
  });
});
