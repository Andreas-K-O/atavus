import { afterEach, describe, expect, it } from "vitest";
import { bareArea, buildIndex, compareText, emptyTree, findDuplicates, findSamePlaces, mainCountry, nameMatcher, nameWord, parseDateInput, setTreeCountry, suggestDate, type Tree } from "./index";

afterEach(() => setTreeCountry(""));

describe("names in any language", () => {
  const same = (a: string, b: string) => [a, b, nameWord(a) === nameWord(b)], as = (q: string, name: string) => nameMatcher(q)(name);
  it("are the same past spelling habits", () => {
    for (const [a, b] of [["Müller", "Mueller"], ["Schröder", "Schroeder"], ["Schmidt", "Schmitt"], ["Meyer", "Meÿer"], ["Dijkstra", "Dykstra"], ["Janszoon", "Janszn"], ["Michael", "Mikael"], ["Cecilia", "Sesilia"], ["François", "Francois"],
      ["McDonald", "MacDonald"], ["O'Brien", "OBrien"], ["Łukasz", "Lukasz"], ["Đorđe", "Dorde"], ["González", "Gonsalez"], ["Þóra", "Thora"], ["Иванов", "Ivanov"], ["Дмитрий", "Dmitry"], ["Παπαδόπουλος", "Papadopoulos"], ["مُحَمَّد", "محمد"], ["أحمد", "احمد"], ["Olsd.", "Olsdatter"]] as const) expect(same(a, b)).toEqual([a, b, true]);
  });
  it("stay apart when they are different", () => {
    for (const [a, b] of [["Иван", "Игорь"], ["राम", "सीता"], ["陳", "林"], ["Schmidt", "Schneider"], ["Alexandr", "Alexandra"], ["Joe", "Jo"]] as const) expect(same(a, b)).toEqual([a, b, false]);
    expect(nameWord("राम")).toBe("राम");
  });
  it("find the form for the other sex", () => {
    for (const [a, b] of [["Kowalski", "Anna Kowalska"], ["Kowalska", "Jan Kowalski"], ["Potocka", "Jan Potocki"], ["Чайковская", "Пётр Чайковский"], ["Ivanova", "Ivan Ivanov"], ["Ivanovna", "Pjotr Ivanovich"], ["Пушкина", "Александр Пушкин"],
      ["Nováková", "Jan Novák"], ["Hájková", "Petr Hájek"], ["Novotná", "Jan Novotný"], ["Kazlauskienė", "Jonas Kazlauskas"], ["Papadopoulou", "Nikos Papadopoulos"], ["Jónsdóttir", "Ari Jónsson"]] as const) expect([a, b, as(a, b)]).toEqual([a, b, 3]);
    for (const [a, b] of [["Martina", "Martin Berg"], ["Ivanova", "Ivan Petrov"], ["Thomas", "Tomis Berg"]] as const) expect([a, b, as(a, b)]).toEqual([a, b, undefined]);
  });
  it("in other letters are looked at for duplicates too", () => {
    const t = emptyTree("t"), blank = { noteIds: [], citationIds: [], mediaRefs: [] };
    for (const [id, given, sur] of [["a", "राम", "शर्मा"], ["b", "राम", "शर्मा"], ["c", "सीता", "शर्मा"]] as const) {
      t.events.set(`b${id}`, { id: `b${id}`, type: "birth", date: parseDateInput("1900").value, ...blank });
      t.persons.set(id, { id, sex: "U", names: [{ given, surnames: [{ name: sur }] }], eventRefs: [{ eventId: `b${id}`, role: "primary" }], ...blank });
    }
    expect(findDuplicates(t, buildIndex(t)).map((p) => [p.a, p.b])).toEqual([["a", "b"]]);
  });
});

describe("dates in any language", () => {
  const txt = (s: string) => { const r = parseDateInput(s); return r.understood ? r.value?.text : undefined; };
  it("read the day, month and year", () => {
    for (const s of ["12 mars 1850", "12. März 1850", "12 de marzo de 1850", "12 de março de 1850", "12 marca 1850", "12. března 1850", "12 марта 1850 г.", "12 березня 1850", "1850. március 12.", "12 Μαρτίου 1850", "12 maaliskuuta 1850", "12 mars 1850 r.", "12 Mart 1850",
      "1850年3月12日", "1850년 3월 12일", "१२ मार्च १८५०", "١٢ مارس ١٨٥٠", "12 tháng 3 1850", "12.III.1850", "12 III 1850", "12. 3. 1850", "1850/3/12", "March 12th, 1850", "den 12 mars 1850", "1850 m. kovo 12 d."]) expect([s, txt(s)]).toEqual([s, "12 MAR 1850"]);
    expect([txt("1er mai 1850"), txt("août 1850"), txt("7ber 1750"), txt("2 Xber 1750"), txt("i 1850"), txt("v 1850"), txt("12 foo 1850")]).toEqual(["1 MAY 1850", "AUG 1850", "SEP 1750", "2 DEC 1750", undefined, undefined, undefined]);
  });
  it("read about, before, after and ranges", () => {
    for (const [s, is] of [["um 1850", "ABT"], ["około 1850", "ABT"], ["vers 1850", "ABT"], ["hacia 1850", "ABT"], ["около 1850", "ABT"], ["1850 körül", "ABT"], ["noin 1850", "ABT"], ["vor 1850", "BEF"], ["avant 1850", "BEF"], ["antes de 1850", "BEF"], ["před 1850", "BEF"], ["до 1850", "BEF"], ["1850 előtt", "BEF"],
      ["nach 1850", "AFT"], ["après 1850", "AFT"], ["después de 1850", "AFT"], ["dopo il 1850", "AFT"], ["po 1850", "AFT"], ["efter 1850", "AFT"], ["1850 jälkeen", "AFT"], ["geschätzt 1850", "EST"]] as const) expect([s, txt(s)]).toEqual([s, `${is} 1850`]);
    for (const s of ["zwischen 1850 und 1855", "entre 1850 et 1855", "entre 1850 y 1855", "tra il 1850 e il 1855", "między 1850 a 1855", "mezi 1850 a 1855", "между 1850 и 1855", "mellan 1850 och 1855", "tussen 1850 en 1855"]) expect([s, txt(s)]).toEqual([s, "BET 1850 AND 1855"]);
    for (const s of ["von 1850 bis 1855", "de 1850 à 1855", "de 1850 a 1855", "od 1850 do 1855", "с 1850 по 1855", "från 1850 till 1855"]) expect([s, txt(s)]).toEqual([s, "FROM 1850 TO 1855"]);
  });
  it("follow the tree's country where they mean different things", () => {
    expect([txt("3/4/1850"), txt("3/25/1850"), txt("25/3/1850"), txt("1 listopad 1850")]).toEqual(["3 APR 1850", "25 MAR 1850", "25 MAR 1850", undefined]);
    setTreeCountry("US");
    expect([txt("3/4/1850"), txt("25/3/1850"), txt("3.4.1850")]).toEqual(["4 MAR 1850", "25 MAR 1850", "3 APR 1850"]);
    setTreeCountry("PL"); expect(txt("1 listopad 1850")).toBe("1 NOV 1850");
    setTreeCountry("HR"); expect(txt("1 listopad 1850")).toBe("1 OCT 1850");
  });
  it("suggest readings", () => { expect(["unbekannt", "неизвестно", "1850 oder 1851", "1850 ou 1851"].map((s) => suggestDate(s)?.date)).toEqual(["", "", "bet. 1850 and 1851", "bet. 1850 and 1851"]); });
});

describe("the tree's country", () => {
  const places = (...chains: string[][]): Tree => {
    const t = emptyTree("t"), blank = { noteIds: [], citationIds: [], mediaRefs: [] };
    chains.forEach((c, k) => c.forEach((name, i) => { const id = c.slice(i).join("/"); if (!t.places.has(id)) t.places.set(id, { id, name, enclosedBy: i + 1 < c.length ? [{ placeId: c.slice(i + 1).join("/") }] : [], ...blank }); if (!i) t.events.set(`e${k}`, { id: `e${k}`, type: "birth", placeId: id, ...blank }); }));
    return t;
  };
  it("is where most happened, in whatever language it is written", () => {
    expect(mainCountry(places(["Oslo", "Norway"], ["Hill", "Schweden"], ["Dale", "Sverige"]))).toBe("SE");
    expect(mainCountry(places(["Hill"]))).toBe("");
  });
  it("orders the alphabet", () => {
    const sort = (code: string) => { setTreeCountry(code); return ["Zorn", "Ås", "Berg"].sort(compareText).join(); };
    expect([sort("NO"), sort("SE"), sort("DE"), sort("US"), sort("")]).toEqual(["Berg,Zorn,Ås", "Berg,Zorn,Ås", "Ås,Berg,Zorn", "Ås,Berg,Zorn", "Ås,Berg,Zorn"]);
  });
  it("does not matter for kinds of places", () => {
    expect([bareArea("Dale kommune"), bareArea("Gemeinde Dale"), bareArea("Provincia di Lucca"), bareArea("Dale"), bareArea("County")]).toEqual([{ name: "dale", kind: "municipality" }, { name: "dale", kind: "municipality" }, { name: "lucca", kind: "region" }, { name: "dale" }, { name: "county" }]);
    const pairs = (...c: string[][]) => { const t = places(...c); return findSamePlaces(t, buildIndex(t)).map((s) => s.places.map((p) => p.chain).sort()); };
    expect(pairs(["Hill", "Gemeinde Dale", "Kreis Vale"], ["Hill", "Dale"])).toContainEqual(["Hill, Dale", "Hill, Gemeinde Dale, Kreis Vale"]);
    expect(pairs(["Dale parish", "Westshire"], ["Dale municipality", "Northshire", "Westshire"])).toEqual([]);
    // written the same goes before nearly the same
    expect(pairs(["Dale", "Westshire", "Northland"], ["Dale county", "Eastshire", "Northland"], ["Dale", "Northland"])).toEqual([["Dale, Northland", "Dale, Westshire, Northland"]]);
  });
});
