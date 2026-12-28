// Reports and books as Word files: what is inside the zip.
import { describe, expect, it } from "vitest";
import { bookWord, noteHtml, reportWord, spots, type Book, type ChapterContent, type ReportDoc, type WordFiles, type WordPicture } from "../index";

const picture: WordPicture = { data: new Uint8Array([1, 2, 3]), type: "jpeg", w: 400, h: 200 };
const base: ReportDoc = { title: "Magne & Example", soft: "1880–1950", lead: [], blocks: [], sources: [], leftOut: [] };
const file = (f: WordFiles, name: string) => f.find(([n]) => n === name)![1] as string;
const body = (f: WordFiles) => file(f, "word/document.xml");
const text = (xml: string) => xml.split("</w:p>").map((p) => [...p.matchAll(/<w:t [^>]*>([^<]*)<|<w:(tab|br)\/>/g)].map((m) => m[1] ?? (m[2] === "tab" ? "\t" : "\n")).join("")).filter(Boolean);
const word = (d: Partial<ReportDoc>, pictures?: Map<string, WordPicture>) => reportWord({ ...base, ...d }, { kind: "Person report", made: "Made today.", pictures });
const note = (s: string) => body(word({ blocks: [{ kind: "note", html: noteHtml(s) }] }));

/** Every tag is closed in its turn, names of attributes are not repeated, and every link inside the file leads somewhere. */
function sound(f: WordFiles) {
  for (const [name, xml] of f) {
    if (typeof xml !== "string") continue;
    const open: string[] = [];
    for (const m of xml.replace(/^<\?xml[^>]*>/, "").matchAll(/<(\/?)([\w:]+)((?:\s+[\w:]+="[^"<]*")*)\s*(\/?)>|<|&(?!amp;|lt;|gt;|quot;)/g)) {
      expect(m[2], `${name}: ${xml.slice(m.index, m.index + 60)}`).toBeTruthy();
      if (m[1]) expect(open.pop(), name).toBe(m[2]); else if (!m[4]) open.push(m[2]!);
    }
    expect(open, name).toEqual([]);
  }
  const doc = body(f), marks = [...doc.matchAll(/<w:bookmarkStart w:id="\d+" w:name="([^"]+)"/g)].map((m) => m[1]);
  expect(new Set(marks).size).toBe(marks.length);
  for (const m of doc.matchAll(/w:anchor="([^"]+)"/g)) expect(marks).toContain(m[1]);
  const rels = file(f, "word/_rels/document.xml.rels");
  for (const m of doc.matchAll(/r:(?:id|embed)="([^"]+)"/g)) expect(rels).toContain(`Id="${m[1]}"`);
  // two tables without anything between them become one, and a cell must end with a paragraph
  expect(doc).not.toMatch(/<\/w:tbl>\s*(<w:tbl>|<\/w:tc>|<w:sectPr>)/);
}

describe("a report as a Word file", () => {
  it("has room to write in, and lies on its side when it is wide", () => {
    const f = word({ side: true, blocks: [
      { kind: "table", look: "form", rows: [[[{ text: "Name" }], [], [{ text: "Called" }], []]] },
      { kind: "table", look: "list", fill: true, head: ["Name", ""], widths: [3, 1], rows: [[[{ text: "Signe" }], []], [[], []]] },
      { kind: "write", label: "Which stories?", lines: 3 },
    ] });
    sound(f);
    const doc = body(f);
    expect(doc).toMatch(/w:orient="landscape"/);
    expect(doc.match(/<w:trHeight /g)).toHaveLength(4);
    expect(doc.split("Which stories?")[1]!.match(/<w:pBdr>/g)).toHaveLength(3);
  });

  it("has headings, tables, photos, links and sources", () => {
    const f = word({
      blocks: [
        { kind: "heading", text: "Facts" },
        { kind: "table", look: "facts", rows: [[[{ text: "1880" }], [{ text: "Birth" }], [{ text: "at <Vik>", cites: [1, 2] }]], [[], [{ text: "Work" }], []]] },
        { kind: "table", look: "grid", head: ["", "Name", "Born"], rows: [[[{ text: "1" }], [{ text: "Signe", anchor: "n1", look: "strong" }], []]] },
        { kind: "entry", number: "1.2", name: "Signe", photo: { mediaId: "m1" }, lines: [{ text: "The same as ", link: { text: "1.2", goto: "p1.2" } }] },
        { kind: "bars", rows: [{ label: "A", value: 3, text: "3" }, { label: "B", value: 0, text: "0" }] },
        { kind: "index", groups: [{ surname: "Vik", names: [{ given: "Signe", years: "1882", number: "1.2" }] }] },
        { kind: "photos", items: [{ mediaId: "m1", caption: "At home" }, { mediaId: "gone", caption: "Not there" }] },
      ],
      sources: [{ author: "A. Clerk", title: "Register", rest: "p. 12", text: "Words" }, { title: "Census", rest: "" }],
      leftOut: ["Something was left out."],
    }, new Map([["m1 ", picture], ["m1  whole", picture]]));
    sound(f);
    const doc = body(f), lines = text(doc);
    expect(lines.slice(0, 3)).toEqual(["Person report", "Magne & Example  1880–1950".replace("&", "&amp;"), "Facts"]);
    expect(doc).toMatch(/<w:pStyle w:val="Heading1"\/>/);
    expect(lines).toContain("at &lt;Vik&gt;1, 2");
    expect(lines).toContain("1.\tA. Clerk. Register. p. 12\nWords");
    expect(lines.at(-1)).toBe("Made today. Something was left out.");
    expect(lines).toContain("At home"); expect(lines).not.toContain("Not there");
    expect(f.filter(([n]) => n.startsWith("word/media/")).map(([n]) => n)).toHaveLength(2); // the photo, once, and the colour of the bars
    expect(doc.match(/<w:cols w:num="3"/g)).toHaveLength(1);
    expect(doc.match(/<w:sectPr>/g)).toHaveLength(3);
  });

  it("keeps the shape of a note", () => {
    const xml = note("<h2>Life</h2><p>Kept <b>bees</b> &amp; hens&nbsp;— see <a href=\"https://example.org/?a=1&amp;b=2\">this</a></p><ol><li>one<ul><li>inside</li></ul></li><li>two</li></ol><ol><li>again</li></ol><table><tr><td>a</td><td>b</td></tr></table>");
    expect(text(xml)).toEqual(expect.arrayContaining(["Life", "Kept bees &amp; hens\u00a0— see this", "one", "inside", "two", "again", "a\tb\t"]));
    expect([...xml.matchAll(/<w:ilvl w:val="(\d)"\/><w:numId w:val="(\d)"\/>/g)].map((m) => [m[1], m[2]].join())).toEqual(["0,2", "1,1", "0,2", "0,3"]);
    const f = word({ blocks: [{ kind: "note", html: noteHtml("One\nline\n\nAnother \u0001 https://example.org/a?b=1&c=2") }] });
    sound(f);
    expect(text(body(f))).toEqual(expect.arrayContaining(["One\nline", "Another  https://example.org/a?b=1&amp;c=2"]));
    expect(file(f, "word/_rels/document.xml.rels")).toContain('Target="https://example.org/a?b=1&amp;c=2" TargetMode="External"');
  });

  it("is on the paper asked for", () => {
    expect(body(word({}))).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
    expect(body(reportWord(base, { kind: "x", made: "", letter: true }))).toContain('<w:pgSz w:w="12240" w:h="15840"/>');
  });
});

describe("a book as a Word file", () => {
  const book: Book = { id: "b", title: "Ours", subtitle: "A family", author: "Me", paper: "a4", bound: true, living: "names", chapters: [] };
  const person = { id: "p", given: "Signe", surname: 'Vik: "the" elder', years: "1882" };
  const parts: (ChapterContent | undefined)[] = [
    { is: "cover", title: "Cover" }, { is: "contents", title: "Contents" }, undefined,
    { is: "chart", title: "Fan", src: "", w: 2000, h: 900, people: [person] },
    { is: "chart", title: "Tall", src: "", w: 500, h: 900, people: [] },
    { is: "text", title: "Words", html: "<p>First.</p><h3>Then</h3><p>Last.</p>", where: 0, across: 1, photos: [{ mediaId: "m1", caption: "By the sea", people: [person] }] },
    { is: "photos", title: "Album", per: 4, photos: Array.from({ length: 5 }, (_, i) => ({ mediaId: "m1", caption: `No. ${i}`, people: [] })) },
    { is: "report", title: "Signe", parts: true, doc: { ...base, blocks: [{ kind: "heading", text: "Facts" }], mentions: [{ ...person, anchor: "h0" }], sources: [{ title: "Register", rest: "" }] } },
    { is: "sources", title: "Sources" }, { is: "index", title: "Names" },
  ];
  const make = (list = parts, b = book) => bookWord(b, structuredClone(list), { made: "Made today.", pictures: new Map([["m1  whole", picture]]), charts: new Map([[3, picture], [4, picture]]) });

  it("has chapters, a contents list and an index that count the pages themselves", () => {
    const f = make(), doc = body(f), lines = text(doc);
    sound(f);
    expect(lines.slice(0, 5)).toEqual(["Ours", "A family", "Me", "Contents", "Fan"]);
    expect(doc).toContain('TOC \\h \\z \\o &quot;1-2&quot;');
    expect(doc.match(/XE &quot;Vik\\: \\&quot;the\\&quot; elder:Signe 1882&quot;/g)).toHaveLength(3); // chart, photo and report
    expect(doc.match(/fldCharType="begin"/g)!.length).toBe(doc.match(/fldCharType="end"/g)!.length);
    expect(file(f, "word/settings.xml")).toMatch(/<w:mirrorMargins\/>.*<w:updateFields/);
    // only the wide chart lies on its side, and the cover has no page number
    expect(doc.match(/w:orient="landscape"/g)).toHaveLength(1);
    expect(doc.match(/<w:titlePg\/>/g)).toHaveLength(1);
    expect(lines.indexOf("By the sea")).toBe(lines.indexOf("Last.") + 1);
  });

  it("does without what is not in it", () => {
    for (const list of [[], [undefined], parts.slice(3, 4), parts.slice(3, 5), [parts[3], parts[3]], parts.slice(9), [parts[0]]]) {
      const f = make(list);
      sound(f);
      // no page without anything on it: a section never ends right after another
      expect(body(f)).not.toMatch(/<\/w:sectPr><\/w:pPr><\/w:p>\s*<w:p><w:pPr>(<w:pStyle w:val="Gap"\/>)?<w:sectPr>/);
    }
    expect(file(make([parts[5]]), "word/settings.xml")).not.toContain("updateFields");
  });

  it("puts photos through a text as the printed book does", () => { expect([spots(["<p>a</p>", "<h2>b</h2>", "<p>c</p>"], 1), spots(["<p>a</p>"], 2), spots([], 1)]).toEqual([[3], [1, 1], [0]]); });
});
