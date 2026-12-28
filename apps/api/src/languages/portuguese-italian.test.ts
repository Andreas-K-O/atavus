// Italian and Brazilian Portuguese: the small words that change in Italian
// ("dello zio", "l’8 mar"), and the relatives with the right "of the".
import { afterEach, describe, expect, it } from "vitest";
import { ago, buildIndex, emptyTree, generationName, kinship, recordKind, recordTitle, setPack, t, type ChildRef, type Family, type Tree } from "@atavus/model";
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

describe("small words that change in Italian", () => {
  it("before a vowel, and the numbers that begin with one", () => {
    setPack(packs.get("it"));
    expect(["1850", "8 mar 1850", "11 set 1850", "1112"].map((date) => t("bef. {date}", { date }))).toEqual(["prima del 1850", "prima dell’8 mar 1850", "prima dell’11 set 1850", "prima del 1112"]);
    expect(["1850", "8 mar 1850"].map((date) => t("aft. {date}", { date }))).toEqual(["dopo il 1850", "dopo l’8 mar 1850"]);
  });
  it("'and' and 'to' before the same vowel only", () => {
    setPack(packs.get("it"));
    const both = (name: string, name2: string) => t("{name} and {name2} are already partners.", { name, name2 });
    expect([both("Bo", "Elena"), both("Bo", "Ada")]).toEqual(["Bo ed Elena sono già partner.", "Bo e Ada sono già partner."]);
    expect(recordTitle(recordKind("letter")!, { from: "Anna", to: "Ada" })).toBe("Lettera di Anna ad Ada");
    expect(["Changed sex of Ada", "Added a note to Ada (and 3 more)", "Added a note to Bo"].map(ago)).toEqual(["Modificato: sesso di Ada", "Aggiunto: una nota ad Ada (e altre 3)", "Aggiunto: una nota a Bo"]);
  });
});

describe("relatives", () => {
  it("in Italian", () => {
    setPack(packs.get("it"));
    expect(["a5", "a4", "a3", "a2", "a1"].map((x) => words("a6", x))).toEqual(["padre", "nonno paterno", "bisnonno", "trisnonno", "antenato di 5 generazioni fa"]);
    expect([words("a2", "B2"), words("a4", "b4"), words("a3", "h1"), words("B1", "W2"), words("b2", "a3"), words("W1", "g")]).toEqual(["cugina di primo grado", "cugino di terzo grado", "marito della prozia", "moglie del nipote", "figlio di cugino di primo grado", "suocero"]);
    const all = [...tr.persons.keys()].flatMap((a) => [...tr.persons.keys()].map((b) => words(a, b) ?? ""));
    expect(all).toContain("moglie dello zio del marito");
    expect(all.filter((x) => /\bdel (?:zio|antenat)/.test(x))).toEqual([]);
  });
  it("in Portuguese", () => {
    setPack(packs.get("pt-BR"));
    expect(["a5", "a3", "a2", "a1", "G"].map((x) => words("a6", x))).toEqual(["pai", "bisavô", "trisavô", "antepassado de 5 gerações atrás", "antepassada de 6 gerações atrás"]);
    expect([words("a2", "B2"), words("a4", "b4"), words("a3", "h1"), words("B1", "W2"), words("W1", "g")]).toEqual(["prima de primeiro grau", "primo de terceiro grau", "marido da tia-avó", "esposa do sobrinho", "sogro"]);
    expect(said("a2", "V")).toBe("esposa do primo de primeiro grau de a2");
    expect([generationName(4, "parents"), generationName(5, "children")]).toEqual(["Trisavós", "Descendentes a 5 gerações"]);
    expect(ago("Changed sex of Ada")).toBe("Alterado: sexo de Ada");
  });
});
