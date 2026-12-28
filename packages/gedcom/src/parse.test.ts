import { describe, expect, it } from "vitest";
import { dateToYearText, parseGedcom, syntheticGedcom } from "./index";

const SAMPLE = `0 HEAD
1 SOUR GRAMPS
1 CHAR UTF-8
0 @O1@ OBJE
1 FILE photos/ola.jpg
0 @I1@ INDI
1 NAME Ola Johan /Haugen/
1 SEX M
1 BIRT
2 DATE ABT 1850
1 DEAT
1 FAMS @F1@
1 OBJE @O1@
0 @I2@ INDI
1 NAME Kari /Lien/
2 GIVN Kari
2 SURN Lien
1 SEX F
1 BIRT
2 DATE 12 MAR 1852
1 FAMS @F1@
0 @I3@ INDI
1 NAME Per /Haugen/
1 SEX M
1 FAMC @F1@
2 PEDI adopted
1 NOTE First line
2 CONT second line
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 CHIL @I3@
1 CHIL @I99@
0 TRLR
`;

describe("parseGedcom", () => {
  const { graph, report } = parseGedcom(SAMPLE);

  it("reads people, names, dates and photos", () => {
    expect(report.source).toBe("GRAMPS");
    const ola = graph.persons.get("I1")!;
    expect(ola).toMatchObject({ given: "Ola Johan", surname: "Haugen", sex: "M", birth: "abt. 1850", deceased: true, photo: "photos/ola.jpg" });
    expect(graph.persons.get("I2")).toMatchObject({ given: "Kari", surname: "Lien", birth: "1852" });
  });

  it("links families both ways and drops dangling ids", () => {
    const f = graph.families.get("F1")!;
    expect(f.partners).toEqual(["I1", "I2"]);
    expect(f.children).toEqual(["I3"]);
    expect(f.relation).toEqual({ I3: "adopted" });
    expect(graph.persons.get("I3")!.childOf).toEqual(["F1"]);
  });

  it("decodes a UTF-8 BOM", () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("0 HEAD\n0 @I1@ INDI\n1 NAME Bjørn /Ødegård/\n0 TRLR\n")]);
    expect(parseGedcom(bytes).graph.persons.get("I1")).toMatchObject({ given: "Bjørn", surname: "Ødegård" });
  });
});

describe("dateToYearText", () => {
  it.each([
    ["12 MAR 1850", "1850"],
    ["ABT 1850", "abt. 1850"],
    ["BEF 1902", "bef. 1902"],
    ["BET 1850 AND 1860", "bet. 1850–1860"],
    ["", ""],
    ["UNKNOWN", ""],
  ])("%s → %s", (input, out) => expect(dateToYearText(input)).toBe(out));
});

describe("syntheticGedcom", () => {
  it("makes a connected tree of the requested size", () => {
    const { graph } = parseGedcom(syntheticGedcom({ persons: 16000 }));
    expect(graph.persons.size).toBeGreaterThan(15000);
    expect(graph.persons.size).toBeLessThanOrEqual(16050);
    const multi = [...graph.persons.values()].filter((p) => p.partnerIn.length > 1).length;
    expect(multi).toBeGreaterThan(50);
  });
});
