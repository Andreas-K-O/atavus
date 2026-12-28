// The Norwegian names of relatives, which are not built as the English ones
// are, and that nothing but English is ever stored.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { ago, buildIndex, did, displayName, eitherOf, emptyTree, kinship, listOf, runCommand, setPack, t, type ChildRef, type Family, type Sex, type Tree } from "@atavus/model";
import { packFrom } from "./packs";

const nb = packFrom(readFileSync(join(import.meta.dirname, "../../../../languages/nb.po"), "utf8"), "nb.po");
beforeAll(() => setPack(nb));
afterAll(() => setPack(undefined));

const none = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] as { mediaId: string }[] });
/** "f+M>c,D" is a family; women are in capitals. */
function tree(...families: string[]): Tree {
  const tr = emptyTree("Made up");
  const person = (id: string) => {
    const sex: Sex = id.startsWith("?") ? "U" : id === id.toUpperCase() ? "F" : "M";
    if (!tr.persons.has(id)) tr.persons.set(id, { id, sex, names: [{ given: id, surnames: [] }], eventRefs: [], ...none() });
    return id;
  };
  families.forEach((s, i) => {
    const [pair, kids = ""] = s.split(">"), [x, y] = pair!.split("+"), f: Family = { id: `f${i}`, type: "married", children: [], eventRefs: [], ...none() };
    if (x) f.fatherId = person(x);
    if (y) f.motherId = person(y);
    f.children = kids.split(",").filter(Boolean).map((k): ChildRef => ({ personId: person(k) }));
    tr.families.set(f.id, f);
  });
  return tr;
}
const words = (tr: Tree, a: string, b: string) => kinship(tr, buildIndex(tr), a, b).ways[0]?.words;

describe("relatives in Norwegian", () => {
  const tr = tree("g+G>a1,B1,c1", "a1+W1>a2", "a2+W2>a3", "a3+W3>a4", "a4+W4>a5", "a5+W5>a6", "h1+B1>B2,b2", "h2+B2>B3", "h3+B3>b4", "g+G2>x1", "x1+X>x2", "k+W1>q", "s+S>W2,z");
  it("have their own words up and down", () => {
    expect(["a5", "a4", "W4", "W3", "a3", "a2", "a1", "g"].map((x) => words(tr, "a6", x))).toEqual(["far", "farfar", "farmor", "oldemor", "oldefar", "tippoldefar", "2× tippoldefar", "3× tippoldefar"]);
    expect([words(tr, "B3", "b2"), words(tr, "B3", "h1"), words(tr, "B3", "B1")]).toEqual(["onkel", "morfar", "mormor"]);
    expect(["a2", "a3", "a4", "a5"].map((x) => words(tr, "g", x))).toEqual(["barnebarn", "oldebarn", "tippoldebarn", "2× tippoldebarn"]);
  });
  it("beside, and further out", () => {
    expect([words(tr, "a2", "b2"), words(tr, "a2", "B2"), words(tr, "a3", "B3"), words(tr, "a4", "b4"), words(tr, "a1", "x1"), words(tr, "a2", "x2")]).toEqual(["fetter", "kusine", "tremenning", "firmenning", "halvbror", "halvfetter"]);
    expect([words(tr, "a3", "B1"), words(tr, "a4", "B1"), words(tr, "a5", "B1")]).toEqual(["grandtante", "oldeforelders søster", "tippoldeforelders søster"]);
    expect([words(tr, "B1", "a2"), words(tr, "B1", "a3"), words(tr, "B1", "a4")]).toEqual(["nevø", "grandnevø", "søskens oldebarn"]);
    expect([words(tr, "a3", "b2"), words(tr, "a4", "b2"), words(tr, "b2", "a3"), words(tr, "b2", "a4")]).toEqual(["fars fetter", "besteforelders fetter", "fetters sønn", "fetters barnebarn"]);
  });
  it("by marriage", () => {
    expect([words(tr, "a2", "z"), words(tr, "W1", "B1"), words(tr, "W1", "g"), words(tr, "G", "W1"), words(tr, "a2", "h1"), words(tr, "a2", "W2")]).toEqual(["svoger", "svigerinne", "svigerfar", "svigerdatter", "inngiftet onkel", "kone"]);
  });
  it("whose it is", () => {
    const said = (a: string, b: string) => kinship(tr, buildIndex(tr), a, b).ways[0]!.said;
    expect(said("a3", "B1")).toBe("a3s grandtante");
    tr.persons.get("a3")!.names[0]!.given = "Jonas";
    expect(said("a3", "B1")).toBe("Jonas’ grandtante");
  });
});

describe("what is stored while someone reads in Norwegian", () => {
  it("is in English, and shown in Norwegian", () => {
    const tr = tree("a+B>c");
    const change = runCommand(tr, buildIndex(tr), { cmd: "event.save", owner: { kind: "person", id: "a" }, type: "birth", date: "12 mars 1850" });
    expect(change.label).toBe("Added Birth for a");
    expect(ago(change.label)).toBe("La til fødsel for a");
    expect(JSON.stringify([...tr.events.values()])).not.toMatch(/ødsel/);
  });
  it("has the small words small, but not in a name or first in the line", () => {
    expect(ago("Added Bo as son of Ada Birth")).toBe("La til Bo som sønn til Ada Birth");
    expect(ago("Changed sex and name of Ada")).toBe("Endret kjønn og navn for Ada");
    expect(ago("Tagged Ada Berg “Ask York”")).toBe("Satte “Ask York” på Ada Berg");
    expect(ago("Added Marriage for Ada and Bo")).toBe("La til vielse for Ada og Bo");
    expect([listOf(["Ada", "Bo", "Cy"]), eitherOf(["1850", "1851"])]).toEqual(["Ada, Bo og Cy", "1850 eller 1851"]);
    expect(ago("Birth of Ada")).toBe("Fødsel for Ada");
    expect(ago("Added Rosemaling for Ada")).toBe("La til Rosemaling for Ada"); // a kind of their own
  });
  it("leaves names alone, also one that is a word of the program", () => {
    expect(ago(did("Removed {name} from the tree", { name: "Birth Example" }))).toBe("Fjernet Birth Example fra treet");
    expect(ago("Something written before this")).toBe("Something written before this");
    expect(t("Birth")).toBe("Fødsel");
    expect(displayName({ given: "", surname: "" } as never)).toBe("(uten navn)");
  });
  it("says errors in Norwegian", () => {
    const made = tree("a+B>c");
    expect(() => runCommand(made, buildIndex(made), { cmd: "person.update", personId: "a", names: [] })).toThrow(t("A person needs at least one name."));
  });
});
