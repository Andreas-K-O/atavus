// French and Spanish: the small words that change before what comes after them
// ("d’Anna", "Bo e Inés"), and the relatives with the right "of the".
import { afterEach, describe, expect, it } from "vitest";
import { ago, buildIndex, eitherOf, emptyTree, generationName, kinship, listOf, recordKind, recordTitle, setPack, t, type ChildRef, type Family, type Tree } from "@atavus/model";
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

describe("small words that change", () => {
  it("in French, before a vowel and an h that isn’t heard", () => {
    setPack(packs.get("fr"));
    expect(["Anna", "Élise", "Hélène", "Yves", "Hans", "Bo"].map((name) => t("Profile of {name}", { name }))).toEqual(["Profil d’Anna", "Profil d’Élise", "Profil d’Hélène", "Profil d’Yves", "Profil de Hans", "Profil de Bo"]);
    expect(t("Someone {name} knew", { name: "Ada" })).toBe("Quelqu’un qu’Ada connaissait");
    expect(recordTitle(recordKind("letter")!, { from: "Anna", to: "Bo" })).toBe("Lettre d’Anna à Bo");
    expect(["Changed sex of Ada", "Changed sex of Bo", "Added a note to Ada (and 3 more)"].map((x) => ago(x).replace(/\u00a0/g, " "))).toEqual(["Modification : sexe d’Ada", "Modification : sexe de Bo", "Ajout : une note à Ada (et 3 autres)"]);
  });
  it("in Spanish, before the same sound", () => {
    setPack(packs.get("es"));
    const both = (name: string, name2: string) => t("{name} and {name2} are already partners.", { name, name2 });
    expect([both("Bo", "Inés"), both("Bo", "Hilda"), both("Bo", "Ada")]).toEqual(["Bo e Inés ya son pareja.", "Bo e Hilda ya son pareja.", "Bo y Ada ya son pareja."]);
    expect([listOf(["Bo", "Inés"]), eitherOf(["7", "8"])]).toEqual(["Bo e Inés", "7 u 8"]);
    expect(ago("Removed Ada as child of Eli and Ina")).toBe("Quitado: Ada como hijo o hija de Eli e Ina");
  });
  it("in no other language", () => {
    expect(t("Profile of {name}", { name: "Anna" })).toBe("Profile of Anna");
    setPack(packs.get("nl"));
    expect(t("Profile of {name}", { name: "Anna" })).toContain("van Anna");
  });
});

describe("relatives", () => {
  it("in French", () => {
    setPack(packs.get("fr"));
    expect(["a5", "a4", "a3", "a2", "a1"].map((x) => words("a6", x))).toEqual(["père", "grand-père paternel", "arrière-grand-père", "arrière-arrière-grand-père", "3× arrière-grand-père"]);
    expect([words("a2", "B2"), words("a4", "b4"), words("a3", "h1"), words("B1", "W2"), words("g", "W4"), words("b2", "a3"), words("x2", "a2")]).toEqual(["cousine germaine", "cousin au 3e degré", "mari de la grand-tante", "épouse du neveu", "épouse de l’arrière-arrière-petit-fils", "fils de cousin germain", "demi-cousin germain"]);
    expect(said("a2", "V")).toBe("épouse du cousin germain d’a2");
  });
  it("in Spanish", () => {
    setPack(packs.get("es"));
    expect(["a5", "a3", "a2", "a1", "G"].map((x) => words("a6", x))).toEqual(["padre", "bisabuelo", "tatarabuelo", "antepasado de hace 5 generaciones", "antepasada de hace 6 generaciones"]);
    expect([words("a2", "B2"), words("a4", "b4"), words("a3", "h1"), words("B1", "W2"), words("a2", "B3"), words("W1", "g")]).toEqual(["prima hermana", "primo tercero", "marido de la tía abuela", "esposa del sobrino", "hija de prima hermana", "suegro"]);
    expect([generationName(4, "parents"), generationName(5, "parents")]).toEqual(["Tatarabuelos", "Antepasados de hace 5 generaciones"]);
  });
});
