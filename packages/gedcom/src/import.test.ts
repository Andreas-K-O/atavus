// All people here are made up.
import { describe, expect, it } from "vitest";
import { buildIndex, checkTree, graphFromTree, photoTagFacts, placeChain, surnameText, undeclaredLinks, yearText, dateText, gedcomDateText } from "@atavus/model";
import { writeGedcom } from "./export";
import { importGedcom, parseDate } from "./import";
import { syntheticGedcom } from "./synthetic";
import { parseGedcom } from "./parse";

const GED = `0 HEAD
1 SOUR Gramps
2 NAME Gramps
2 VERS 6.0.6
1 CHAR UTF-8
0 @I1@ INDI
1 NAME Ola Jakob /Olsen Haugen/
2 TYPE birth
2 GIVN Ola Jakob
2 SURN Olsen, Haugen
1 NAME Ola /Berg/
2 TYPE aka
1 SEX M
1 _UID ABC123
1 BIRT
2 DATE ABT 12 MAR 1850
2 AGE 0
2 PLAC Haugen, Vestre Sogn, Sunndal, Møre og Romsdal, Norge
2 SOUR @S1@
3 PAGE Side 12
3 QUAY 3
3 DATA
4 DATE 1 JAN 1851
4 TEXT Fødd på Haugen
2 NOTE Born in the old house
1 OCCU Bonde
2 DATE FROM 1880 TO 1890
1 DEAT Y
1 BURI
2 DATE 3 APR 1921
2 PLAC Vestre Sogn, Sunndal, Møre og Romsdal, Norge
2 TYPE Felt A, rad 2
1 FACT 42
2 TYPE RIN
1 EVEN 2020-01-01
2 TYPE _UPD
1 EVEN
2 TYPE Settlement
2 DATE BET 1870 AND 1875
1 FAMS @F1@
1 NOTE @N1@
1 OBJE @O1@
1 _CUSTOM something odd
2 _MORE deeper
1 CHAN
2 DATE 5 JUN 2024
3 TIME 12:30:15
0 @I2@ INDI
1 NAME Kari /Lien/
1 SEX F
1 NATI Norsk
2 NOTE From the census
1 FAMS @F1@
0 @I3@ INDI
1 NAME Per /Haugen/
1 SEX M
1 BIRT
2 DATE 1880
1 FAMC @F1@
2 PEDI birth
0 @I4@ INDI
1 NAME Anne /Haugen/
1 SEX F
1 FAMC @F1@
2 PEDI adopted
1 FAMC @F2@
0 @I5@ INDI
1 NAME Nils /Dahl/
1 SEX M
1 FAMS @F2@
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
1 CHIL @I4@
1 MARR
2 DATE 1878
2 PLAC Vestre Sogn, Sunndal, Møre og Romsdal, Norge
1 FACT 7
2 TYPE RIN
0 @F2@ FAM
1 HUSB @I5@
1 EVEN
2 TYPE MYHERITAGE:REL_PARTNERS
0 @N1@ NOTE A long note
1 CONC  that continues
1 CONT and a second line
0 @S1@ SOUR
1 TITL Kirkebok for Sunndal
1 AUTH Sogneprest
0 @O1@ OBJE
1 FILE C:/photos/ola.jpg
2 FORM jpg
2 TITL Ola as young
0 TRLR
`;

describe("full GEDCOM import", () => {
  const { tree, report, idOf } = importGedcom(GED, { name: "Test" });
  const id = (x: string) => idOf.get(x)!;
  const ola = tree.persons.get(id("INDI:I1"))!;
  const events = (p: typeof ola) => p.eventRefs.map((r) => tree.events.get(r.eventId)!);

  it("imports every record and every check matches", () => {
    expect(report.sourceProgram).toBe("Gramps 6.0.6");
    expect(report.counts).toMatchObject({ persons: 5, families: 2, notes: 3, sources: 1, citations: 1, media: 1 });
    for (const c of report.checks) expect(c.imported, c.what).toBe(c.inFile);
    expect(report.warnings).toEqual([]);
    expect(checkTree(tree).filter((p) => p.severity === "error")).toEqual([]);
    expect(undeclaredLinks(tree)).toEqual([]);
  });

  it("reads names, sex and ids", () => {
    expect(ola.ref).toBe("I1");
    expect(ola.uid).toBe("ABC123");
    expect(ola.sex).toBe("M");
    expect(ola.names).toMatchObject([
      { type: "birth", given: "Ola Jakob", surnames: [{ name: "Olsen" }, { name: "Haugen" }] },
      { type: "aka", given: "Ola", surnames: [{ name: "Berg" }] },
    ]);
    expect(surnameText(ola.names[0]!)).toBe("Olsen Haugen");
    expect(ola.changed).toBe("2024-06-05T12:30:15");
  });

  it("reads events with dates, places, descriptions and citations", () => {
    const [birth, occu, death, burial, upd, settlement] = events(ola);
    expect(birth).toMatchObject({ type: "birth", date: { mod: "about", start: { y: 1850, m: 3, d: 12 }, text: "ABT 12 MAR 1850" } });
    expect(birth!.noteIds.map((n) => tree.notes.get(n)!.text)).toEqual(["Born in the old house"]);
    const cit = tree.citations.get(birth!.citationIds[0]!)!;
    expect(ola.eventRefs[0]).toEqual({ eventId: birth!.id, role: "primary", age: "0" });
    expect(cit).toMatchObject({ sourceId: id("SOUR:S1"), page: "Side 12", confidence: 4, text: "Fødd på Haugen", date: { mod: "exact" } });
    expect(occu).toMatchObject({ type: "occupation", description: "Bonde", date: { mod: "fromTo", start: { y: 1880 }, end: { y: 1890 } } });
    expect(death).toMatchObject({ type: "death" });
    expect(death!.description).toBeUndefined();
    expect(burial).toMatchObject({ type: "burial", description: "Felt A, rad 2" });
    expect(settlement).toMatchObject({ type: "custom", customType: "Settlement", date: { mod: "between" } });
    expect(upd).toMatchObject({ type: "custom", customType: "_UPD", description: "2020-01-01" });
    expect(ola.attributes).toEqual([{ type: "RIN", value: "42" }]);
  });

  it("keeps GEDCOM attribute tags as attributes, as Gramps does", () => {
    const kari = tree.persons.get(id("INDI:I2"))!;
    expect(kari.eventRefs).toEqual([]);
    expect(kari.attributes).toMatchObject([{ type: "National Origin", value: "Norsk" }]);
    expect(tree.notes.get(kari.attributes![0]!.noteIds![0]!)!.text).toBe("From the census");
  });

  it("builds a place hierarchy and shares places", () => {
    const [birth, , , burial] = events(ola);
    expect(placeChain(tree, birth!.placeId)).toEqual(["Haugen", "Vestre Sogn", "Sunndal", "Møre og Romsdal", "Norge"]);
    expect(tree.places.get(birth!.placeId!)!.enclosedBy).toEqual([{ placeId: burial!.placeId }]);
    // the marriage in the same parish uses the same place record
    const marr = tree.events.get(tree.families.get(id("FAM:F1"))!.eventRefs[0]!.eventId)!;
    expect(marr.placeId).toBe(burial!.placeId);
    expect(buildIndex(tree).usedBy.get(burial!.placeId!)!.map((u) => u.collection).sort()).toEqual(["events", "events", "places"]);
    expect(tree.places.size).toBe(5);
  });

  it("links families, child relations and preferred parents", () => {
    const f1 = tree.families.get(id("FAM:F1"))!;
    expect(f1).toMatchObject({ fatherId: id("INDI:I1"), motherId: id("INDI:I2"), type: "married" });
    expect(f1.children).toEqual([
      { personId: id("INDI:I3") },
      { personId: id("INDI:I4"), fatherRel: "adopted", motherRel: "adopted" },
    ]);
    // Anne is adopted into F1 but a birth child of F2 (one-sided FAMC, repaired): F2 is preferred
    const ix = buildIndex(tree);
    expect(ix.parentFamilies.get(id("INDI:I4"))).toEqual([id("FAM:F2"), id("FAM:F1")]);
    expect(ix.partnerFamilies.get(id("INDI:I1"))).toEqual([id("FAM:F1")]);
    // links are stored on the family only
    expect(Object.keys(ola)).not.toContain("parentFamilyIds");
    expect(tree.families.get(id("FAM:F2"))!.children).toEqual([{ personId: id("INDI:I4") }]);
    expect(tree.families.get(id("FAM:F2"))!.type).toBe("unmarried");
  });

  it("keeps notes (CONC/CONT), media and unknown tags", () => {
    expect(tree.notes.get(ola.noteIds[0]!)!.text).toBe("A long note that continues\nand a second line");
    const m = tree.media.get(ola.mediaRefs[0]!.mediaId)!;
    expect(m).toMatchObject({ originalPath: "C:/photos/ola.jpg", mime: "image/jpeg", title: "Ola as young" });
    expect(ola.raw).toEqual([{ tag: "_CUSTOM", value: "something odd", children: [{ tag: "_MORE", value: "deeper", children: [] }] }]);
    expect(report.unmapped).toEqual({ "INDI._CUSTOM": 1 });
  });

  it("gives the same graph as the spike reader on a synthetic tree", () => {
    const ged = syntheticGedcom({ persons: 3000, seed: 7 });
    const { tree: t, report: r, idOf: ids } = importGedcom(ged);
    for (const c of r.checks) expect(c.imported, c.what).toBe(c.inFile);
    const full = graphFromTree(t);
    const spike = parseGedcom(ged).graph;
    expect(full.persons.size).toBe(spike.persons.size);
    const back = new Map([...ids].filter(([k]) => k.startsWith("INDI:")).map(([k, v]) => [v, k.slice(5)]));
    const fback = new Map([...ids].filter(([k]) => k.startsWith("FAM:")).map(([k, v]) => [v, k.slice(4)]));
    let checked = 0;
    for (const p of full.persons.values()) {
      const s = spike.persons.get(back.get(p.id)!)!;
      expect([p.given, p.surname, p.sex, p.birth, p.death, p.deceased]).toEqual([s.given, s.surname, s.sex, s.birth, s.death, s.deceased]);
      expect(p.childOf.map((f) => fback.get(f))).toEqual(s.childOf);
      checked++;
    }
    expect(checked).toBe(3000);
  });
});

describe("dates", () => {
  it.each([
    ["12 MAR 1850", "exact", "1850", "12 Mar 1850"],
    ["MAR 1850", "exact", "1850", "Mar 1850"],
    ["ABT 1850", "about", "abt. 1850", "abt. 1850"],
    ["BEF 1902", "before", "bef. 1902", "bef. 1902"],
    ["AFT 1 JAN 1700", "after", "aft. 1700", "aft. 1 Jan 1700"],
    ["BET 1850 AND 1860", "between", "bet. 1850–1860", "bet. 1850 and 1860"],
    ["FROM 1880 TO 1890", "fromTo", "from 1880–1890", "from 1880 to 1890"],
    ["EST 1750", "estimated", "est. 1750", "est. 1750"],
    ["11 FEB 1731/32", "exact", "1731/32", "11 Feb 1731/32"],
    ["@#DJULIAN@ 5 MAY 1700", "exact", "1700", "5 May 1700 (Julian)"],
    ["@#DHEBREW@ 3 TSH 5610", "exact", "1849", "3 Tishri 5610"],
    ["@#DFRENCH R@ ABT 18 BRUM 8", "about", "abt. 1799", "abt. 18 Brumaire 8"],
    ["INT 1850 (about midsummer)", "exact", "1850", "1850"],
    ["(around the war)", "text", "(around the war)", "(around the war)"],
    ["Spring 1850", "text", "Spring 1850", "Spring 1850"],
  ])("%s", (input, mod, year, full) => {
    const d = parseDate(input);
    expect(d.mod).toBe(mod);
    expect(d.text).toBe(input);
    expect(yearText(d)).toBe(year);
    expect(dateText(d)).toBe(full);
    if (mod !== "text" && !input.startsWith("INT")) expect(gedcomDateText(d)).toBe(input);
  });

  it("sorts", () => {
    const keys = ["1850", "MAR 1850", "12 MAR 1850", "1 APR 1850", "1700"].map((s) => parseDate(s).sort);
    expect(keys).toEqual([18500000, 18500300, 18500312, 18500401, 17000000]);
    expect(parseDate("@#DJULIAN@ 5 MAY 1700").calendar).toBe("julian");
  });
});

describe("people who aren't family, and who took part", () => {
  // made up; as different programs write it
  const { tree, report, idOf } = importGedcom(`0 HEAD
1 GEDC
2 VERS 5.5.1
0 @I1@ INDI
1 NAME Ada /Example/
1 BAPM
2 DATE 1 MAY 1850
2 _ASSO @I2@
3 RELA godparent
3 NOTE Her aunt
2 _WITN @I3@
2 _SHAR @I3@
3 ROLE Organist
2 _WITN Some One
2 ASSO @I9@
3 RELA witness
1 ASSO @I3@
2 RELA Neighbour
2 SOUR Letters
1 ASSO @I1@
2 RELA Self
1 ASSO @VOID@
2 PHRASE Otto Smith
2 ROLE OTHER
3 PHRASE Employer
0 @I2@ INDI
1 NAME Vera /Example/
0 @I3@ INDI
1 NAME Nils /Example/
0 TRLR
`);
  const id = (x: string) => idOf.get(`INDI:${x}`)!, ada = tree.persons.get(id("I1"))!;
  const bap = tree.events.get(ada.eventRefs[0]!.eventId)!;

  it("gives each their part in the event", () => {
    expect(tree.persons.get(id("I2"))!.eventRefs).toMatchObject([{ eventId: bap.id, role: "godparent", noteIds: [expect.any(String)] }]);
    expect(tree.persons.get(id("I3"))!.eventRefs).toEqual([{ eventId: bap.id, role: "witness" }, { eventId: bap.id, role: "custom", customRole: "Organist" }]);
    expect(bap.attributes).toEqual([{ type: "Witness", value: "Some One" }]);
    expect(report.unmapped).toEqual({ "INDI.BAPM.ASSO": 1, "INDI.ASSO": 1 }); // someone who isn't in the file, and oneself
  });

  it("links people, and keeps those who are only a name as a detail", () => {
    expect(ada.links).toMatchObject([{ personId: id("I3"), relation: "Neighbour", citationIds: [expect.any(String)] }]);
    expect(ada.attributes).toEqual([{ type: "Employer", value: "Otto Smith" }]);
    expect(undeclaredLinks(tree)).toEqual([]);
  });
});

describe("photos as MyHeritage writes them", () => {
  const photo = (rin: string, more: string) => `1 OBJE\n2 FORM jpg\n2 FILE https://example.org/${rin}.jpg\n2 TITL Outing\n2 _FILESIZE 1000\n2 _PHOTO_RIN MH:${rin}\n${more}`;
  const { tree, report } = importGedcom(`0 HEAD\n1 SOUR MYHERITAGE\n1 GEDC\n2 VERS 5.5.1\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Ann /Example/\n${photo("P2", "2 _CUTOUT Y\n2 _PARENTRIN MH:P1\n")}${photo("P1", "2 _PRIM_CUTOUT Y\n2 _POSITION 10 10 60 60\n")}0 @I2@ INDI\n1 NAME Bob /Example/\n${photo("P1", "2 _POSITION 100 10 160 60\n")}0 TRLR`);
  const [ann, bob] = [...tree.persons.values()];
  it("a photo of several people is one photo, with what is about each of them on their own link", () => {
    expect(tree.media.size).toBe(2);
    expect(bob!.mediaRefs[0]!.mediaId).toBe(ann!.mediaRefs[1]!.mediaId);
    expect(bob!.mediaRefs[0]!.raw).toEqual([{ tag: "_POSITION", value: "100 10 160 60", children: [] }]);
    expect(tree.media.get(bob!.mediaRefs[0]!.mediaId)!.raw!.map((r) => r.tag)).toEqual(["_FILESIZE", "_PHOTO_RIN"]);
    expect(report.checks.find((c) => c.what.startsWith("Media"))).toMatchObject({ inFile: 2, imported: 2 });
  });
  it("tells the places in pixels, and which portrait was cut out of which photo", () => {
    const [small, large] = ann!.mediaRefs;
    expect(photoTagFacts(tree, () => undefined)).toEqual([
      { personId: ann!.id, mediaId: large!.mediaId, px: [10, 10, 60, 60], cut: small!.mediaId },
      { personId: bob!.id, mediaId: large!.mediaId, px: [100, 10, 160, 60] },
    ]);
  });
});

describe("a private detail", () => {
  it("is private in the file and when it is read again", () => {
    const { tree } = importGedcom("0 HEAD\n1 GEDC\n2 VERS 5.5.1\n0 @I1@ INDI\n1 NAME Ada /Example/\n1 NATI British\n2 RESN privacy\n1 CAST Baker\n0 TRLR\n");
    const details = (t: typeof tree) => [...t.persons.values()][0]!.attributes!.map((a) => [a.value, !!a.private]);
    expect(details(tree)).toEqual([["British", true], ["Baker", false]]);
    for (const version of ["5.5.1", "7.0"] as const) {
      const { text, losses } = writeGedcom(tree, { version });
      expect(text).toMatch(/1 NATI British\r?\n2 RESN privacy/i); expect(JSON.stringify(losses)).not.toMatch(/Private/);
      expect(details(importGedcom(text).tree)).toEqual([["British", true], ["Baker", false]]);
    }
  });
});
