// All people here are made up.
import { describe, expect, it } from "vitest";
import { buildIndex, checkOk, checkTree, placeChain, surnameText, undeclaredLinks, yearText } from "@atavus/model";
import { grampsDateXml } from "./export";
import { importGramps, grampsDate } from "./import";
import { parseXml } from "./xml";

export const GRAMPS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE database PUBLIC "-//Gramps//DTD Gramps XML 1.7.2//EN"
"http://gramps-project.org/xml/1.7.2/grampsxml.dtd">
<database xmlns="http://gramps-project.org/xml/1.7.2/">
  <header>
    <created date="2026-01-01" version="6.0.6"/>
    <mediapath>C:\\media</mediapath>
  </header>
  <events>
    <event handle="_e1" change="1700000000" id="E0001">
      <type>Birth</type>
      <dateval val="1850-03-12" type="about"/>
      <place hlink="_p1"/>
      <citationref hlink="_c1"/>
    </event>
    <event handle="_e2" change="1700000000" id="E0002">
      <type>Death</type>
      <dateval val="1921"/>
      <place hlink="_p2"/>
      <description>Death of Ola</description>
      <attribute type="Cause" value="Pneumonia"/>
    </event>
    <event handle="_e3" change="1700000000" id="E0003">
      <type>Marriage</type>
      <daterange start="1875" stop="1878"/>
      <place hlink="_p3"/>
    </event>
    <event handle="_e4" change="1700000000" id="E0004">
      <type>Settlement</type>
      <datestr val="in the spring"/>
    </event>
    <event handle="_e5" change="1700000000" id="E0005">
      <type>Occupation</type>
      <datespan start="1880-05" stop="1890"/>
      <description>Bonde &amp; fisker</description>
    </event>
  </events>
  <people home="_i3">
    <person handle="_i1" change="1700000000" id="I0001">
      <gender>M</gender>
      <name type="Birth Name">
        <first>Ola Jakob</first>
        <call>Jakob</call>
        <surname derivation="Patronymic">Olsen</surname>
        <surname prim="0" derivation="Location">Haugen</surname>
        <citationref hlink="_c1"/>
      </name>
      <name alt="1" type="Also Known As">
        <first>Ola</first>
        <surname prefix="van">Berg</surname>
      </name>
      <eventref hlink="_e1" role="Primary">
        <attribute type="Age" value="0"/>
      </eventref>
      <eventref hlink="_e2" role="Primary">
        <attribute type="Age" value="71y"/>
      </eventref>
      <eventref hlink="_e5" role="Primary"/>
      <objref hlink="_o1">
        <region corner1_x="10" corner1_y="5" corner2_x="60" corner2_y="70"/>
      </objref>
      <attribute type="_UID" value="ABC123"/>
      <attribute type="RIN" value="42"/>
      <childof hlink="_f2"/>
      <parentin hlink="_f1"/>
      <personref hlink="_i2" rel="Godfather"/>
      <noteref hlink="_n1"/>
    </person>
    <person handle="_i2" change="1700000000" id="I0002">
      <gender>F</gender>
      <name type="Birth Name">
        <first>Kari</first>
        <surname>Lien</surname>
      </name>
      <parentin hlink="_f1"/>
    </person>
    <person handle="_i3" change="1700000000" id="I0003">
      <gender>M</gender>
      <name type="Birth Name"><first>Per</first><surname>Haugen</surname></name>
      <childof hlink="_f1"/>
    </person>
    <person handle="_i4" change="1700000000" id="I0004">
      <gender>F</gender>
      <name type="Birth Name"><first>Anne</first><surname>Haugen</surname></name>
      <childof hlink="_f1"/>
    </person>
  </people>
  <families>
    <family handle="_f1" change="1700000000" id="F0001">
      <rel type="Married"/>
      <father hlink="_i1"/>
      <mother hlink="_i2"/>
      <eventref hlink="_e3" role="Family"/>
      <childref hlink="_i3"/>
      <childref hlink="_i4" frel="Adopted" mrel="Adopted"/>
      <attribute type="_UID" value="FAM1"/>
    </family>
    <family handle="_f2" change="1700000000" id="F0002">
      <rel type="Unknown"/>
      <childref hlink="_i1"/>
    </family>
  </families>
  <citations>
    <citation handle="_c1" change="1700000000" id="C0001">
      <dateval val="1851-01-01"/>
      <page>Side 12</page>
      <confidence>4</confidence>
      <noteref hlink="_n2"/>
      <sourceref hlink="_s1"/>
      <srcattribute type="EVEN" value="BIRT"/>
    </citation>
  </citations>
  <sources>
    <source handle="_s1" change="1700000000" id="S0001">
      <stitle>Kirkebok for Sunndal</stitle>
      <sauthor>Sogneprest</sauthor>
    </source>
  </sources>
  <places>
    <placeobj handle="_p1" change="1700000000" id="P0001" type="Farm">
      <ptitle>Haugen, Sunndal, Norge</ptitle>
      <pname value="Haugen, Sunndal, Norge"/>
      <coord long="8.56" lat="62.67"/>
    </placeobj>
    <placeobj handle="_p2" change="1700000000" id="P0002" type="Unknown">
      <ptitle>Sunndal, Norge</ptitle>
      <pname value="Sunndal, Norge"/>
    </placeobj>
    <placeobj handle="_p3" change="1700000000" id="P0003" type="Unknown">
      <ptitle>sunndal ,  Norge</ptitle>
      <pname value="sunndal ,  Norge"/>
    </placeobj>
  </places>
  <objects>
    <object handle="_o1" change="1700000000" id="O0001">
      <file src="Users/x/photos/ola.jpg" mime="image/jpeg" checksum="abc" description="Ola as young"/>
    </object>
  </objects>
  <notes>
    <note handle="_n1" change="1700000000" id="N0001" type="Person Note">
      <text>Line one &lt;b&gt;bold&lt;/b&gt;
  indented line two</text>
      <style name="bold" >
        <range start="5" end="8"/>
      </style>
    </note>
    <note handle="_n2" change="1700000000" id="N0002" type="Source text" format="1">
      <text>Fødd på Haugen</text>
    </note>
  </notes>
</database>
`;

describe("Gramps XML import", () => {
  const { tree, report, idOf } = importGramps(GRAMPS_XML, { name: "Test" });
  const id = (h: string) => idOf.get(h)!;
  const ola = tree.persons.get(id("_i1"))!;

  it("imports everything and every check matches", () => {
    expect(report.sourceProgram).toBe("Gramps 6.0.6");
    expect(report.xmlVersion).toBe("1.7.2");
    expect(tree.meta.homePersonId).toBe(id("_i3"));
    for (const c of report.checks) expect(checkOk(c), `${c.what}: ${c.inFile} vs ${c.imported}`).toBe(true);
    expect(report.checks.find((c) => c.what.startsWith("Links"))).toMatchObject({ inFile: 19, imported: 19 });
    expect(report.warnings).toEqual([]);
    expect(checkTree(tree).filter((p) => p.severity === "error")).toEqual([]);
    expect(undeclaredLinks(tree)).toEqual([]);
    expect(report.unmapped).toEqual({});
    expect(ola.links).toEqual([{ personId: id("_i2"), relation: "Godfather" }]);
  });

  it("reads names with several surnames", () => {
    expect(ola).toMatchObject({ ref: "I0001", uid: "ABC123", sex: "M", attributes: [{ type: "RIN", value: "42" }], changed: "2023-11-14T22:13:20" });
    expect(ola.names[0]).toMatchObject({ type: "birth", given: "Ola Jakob", call: "Jakob", surnames: [{ name: "Olsen", origin: "Patronymic" }, { name: "Haugen", origin: "Location" }] });
    expect(ola.names[0]!.citationIds).toEqual([id("_c1")]);
    expect(surnameText(ola.names[0]!)).toBe("Olsen Haugen");
    expect(ola.names[1]).toMatchObject({ type: "aka", given: "Ola", surnames: [{ name: "Berg", prefix: "van" }] });
  });

  it("reads events, dates, roles and per-person age", () => {
    expect(ola.eventRefs).toEqual([
      { eventId: id("_e1"), role: "primary", age: "0" },
      { eventId: id("_e2"), role: "primary", age: "71y" },
      { eventId: id("_e5"), role: "primary" },
    ]);
    const ev = (h: string) => tree.events.get(id(h))!;
    expect(ev("_e1")).toMatchObject({ type: "birth", date: { mod: "about", start: { y: 1850, m: 3, d: 12 }, text: "ABT 12 MAR 1850" }, citationIds: [id("_c1")] });
    expect(ev("_e2")).toMatchObject({ type: "death", description: "Death of Ola", cause: "Pneumonia" });
    expect(ev("_e2").attributes).toBeUndefined();
    expect(ev("_e3")).toMatchObject({ type: "marriage", date: { mod: "between", text: "BET 1875 AND 1878" } });
    expect(ev("_e4")).toMatchObject({ type: "custom", customType: "Settlement", date: { mod: "text", text: "in the spring" } });
    expect(ev("_e5")).toMatchObject({ type: "occupation", description: "Bonde & fisker", date: { mod: "fromTo", start: { y: 1880, m: 5 } } });
    expect(yearText(ev("_e5").date)).toBe("from 1880–1890");
  });

  it("splits flat places into a hierarchy and merges equal titles", () => {
    const birthPlace = tree.events.get(id("_e1"))!.placeId!;
    expect(placeChain(tree, birthPlace)).toEqual(["Haugen", "Sunndal", "Norge"]);
    expect(tree.places.get(birthPlace)).toMatchObject({ ref: "P0001", type: "Farm", lat: 62.67, long: 8.56 });
    // "Sunndal, Norge" and "sunndal ,  Norge" are one place; it is also the farm's parent
    const deathPlace = tree.events.get(id("_e2"))!.placeId!;
    expect(tree.events.get(id("_e3"))!.placeId).toBe(deathPlace);
    expect(tree.places.get(birthPlace)!.enclosedBy).toEqual([{ placeId: deathPlace }]);
    expect(tree.places.get(deathPlace)).toMatchObject({ ref: "P0002", attributes: [{ type: "Merged Gramps ID", value: "P0003" }] });
    expect(tree.places.size).toBe(3);
    expect(report.places).toEqual({ grampsPlaces: 3, hierarchical: false, recordsAfterSplit: 3, mergedDuplicates: 1 });
  });

  it("reads families, child relations and Gramps' parent order", () => {
    const f1 = tree.families.get(id("_f1"))!;
    expect(f1).toMatchObject({ ref: "F0001", uid: "FAM1", type: "married", fatherId: id("_i1"), motherId: id("_i2"), eventRefs: [{ eventId: id("_e3"), role: "family" }] });
    expect(f1.children).toEqual([{ personId: id("_i3") }, { personId: id("_i4"), fatherRel: "adopted", motherRel: "adopted" }]);
    expect(buildIndex(tree).parentFamilies.get(id("_i1"))).toEqual([id("_f2")]);
  });

  it("keeps notes with formatting, citations and photo crops", () => {
    const n1 = tree.notes.get(id("_n1"))!;
    expect(n1).toMatchObject({ ref: "N0001", type: "Person Note", text: "Line one <b>bold</b>\n  indented line two", styles: [{ name: "bold", ranges: [[5, 8]] }] });
    expect(tree.notes.get(id("_n2"))).toMatchObject({ format: "preformatted", text: "Fødd på Haugen" });
    expect(tree.citations.get(id("_c1"))).toMatchObject({ page: "Side 12", confidence: 4, sourceId: id("_s1"), noteIds: [id("_n2")], attributes: [{ type: "EVEN", value: "BIRT" }] });
    expect(tree.sources.get(id("_s1"))).toMatchObject({ title: "Kirkebok for Sunndal", author: "Sogneprest" });
    expect(ola.mediaRefs).toEqual([{ mediaId: id("_o1"), region: [10, 5, 60, 70] }]);
    expect(tree.media.get(id("_o1"))).toMatchObject({ originalPath: "Users/x/photos/ola.jpg", mime: "image/jpeg", checksum: "abc", title: "Ola as young" });
  });

  it("warns about links to missing records instead of failing", () => {
    const broken = GRAMPS_XML.replace('<childref hlink="_i3"/>', '<childref hlink="_nobody"/>');
    const r = importGramps(broken);
    expect(r.report.warnings).toEqual([
      "family: <childref> points at a missing person",
      // Per's own <childof> still names the family: the link is repaired from that side
      "Person I0003: child link only on the person side; added to the family",
    ]);
    expect(r.report.checks.find((c) => c.what.startsWith("Links"))).toMatchObject({ inFile: 19, imported: 19 });
  });
});

describe("Gramps dates", () => {
  const d = (xml: string) => grampsDate(parseXml(xml))!;
  it.each([
    ['<dateval val="1850"/>', "exact", "1850"],
    ['<dateval val="1850-03"/>', "exact", "MAR 1850"],
    ['<dateval val="1850-00-12"/>', "exact", "1850"],
    ['<dateval val="1850" quality="estimated"/>', "estimated", "EST 1850"],
    ['<dateval val="1850" type="before"/>', "before", "BEF 1850"],
    ['<dateval val="1850" type="about" quality="calculated"/>', "about", "ABT 1850"],
    ['<dateval val="1700-05-05" cformat="Julian"/>', "exact", "@#DJULIAN@ 5 MAY 1700"],
    ['<datespan start="1880" stop="1890"/>', "fromTo", "FROM 1880 TO 1890"],
    ['<datestr val="ukjent"/>', "text", "ukjent"],
  ])("%s", (xml, mod, text) => {
    expect(d(xml).mod).toBe(mod);
    expect(d(xml).text).toBe(text);
  });
  it("keeps quality next to the modifier", () => {
    expect(d('<dateval val="1850" type="about" quality="calculated"/>').quality).toBe("calculated");
  });
  it("keeps the day the year began, and writes it back", () => {
    const xml = '<dateval val="1700-02-05" newyear="Mar25"/>';
    expect(d(xml).newYear).toBe("Mar25");
    expect(grampsDateXml(d(xml))).toBe(xml);
    expect(d('<dateval val="1700"/>')).not.toHaveProperty("newYear");
  });
});

describe("XML reader", () => {
  it("handles entities, CDATA, comments and quoted '>'", () => {
    const el = parseXml(`<?xml version="1.0"?><!-- c --><a x="1 &gt; 0" y='q'><b>&#229;&#x00F8; &amp;</b><c><![CDATA[<raw>]]></c><d/></a>`);
    expect(el.attrs).toEqual({ x: "1 > 0", y: "q" });
    expect(el.children.map((c) => [c.name, c.text])).toEqual([["b", "åø &"], ["c", "<raw>"], ["d", ""]]);
    expect(() => parseXml("<a><b></a>")).toThrow(/does not match/);
  });
});
