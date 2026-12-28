// A report or a family book as a Word file (.docx), which LibreOffice, Google
// Docs and Pages open too. It is made to be worked on: real headings, tables
// and page numbers, not a picture of the page. This writes the texts inside
// the file; the server puts them in a zip.

import { t, packCode } from "../words";
import { compareText } from "../locale";
import { LATIN_ENTITIES, noteHtml } from "../richtext";
import { bookPage, chartOnPage, leftOutOf, oneList, spots, topParts, type Book, type BookPage, type BookPhoto, type ChapterContent } from "./book";
import { pictureKey, type Block, type Cell, type Line, type Mention, type Picture, type ReportDoc, type ReportSource } from "./doc";
import { balanced } from "./html";

export interface WordPicture { data: Uint8Array; type: "jpeg" | "png"; /** In pixels. */ w: number; h: number }
/** The files in the .docx: name and what is in it. */
export type WordFiles = [name: string, data: string | Uint8Array][];

const GREEN = "2F5D50", SOFT = "6F655A", RULE = "E6DDD0", LINE = "B9AB97";
/** Twips (a twentieth of a point) and EMU in a millimetre. */
const TW = 1440 / 25.4, EMU = 36000;
const tw = (mm: number) => Math.round(mm * TW);

/** Text for XML: characters it can't hold are left out. */
const x = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** What HTML writes as &name; or &#number; as the characters themselves. */
const plainText = (s: string) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]*));/gi, (all, dec?: string, hex?: string, name?: string) => {
  if (name) return LATIN_ENTITIES[name] ?? all;
  const n = dec ? Number(dec) : parseInt(hex!, 16);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
});

interface Look { b?: boolean; i?: boolean; s?: boolean; hidden?: boolean; color?: string; /** Half points. */ size?: number; u?: boolean; up?: "superscript" | "subscript"; style?: string }
/** The order of the parts is fixed by the format. */
const looks = (l: Look) => {
  const s = `${l.style ? `<w:rStyle w:val="${l.style}"/>` : ""}${l.b ? "<w:b/>" : ""}${l.i ? "<w:i/>" : ""}${l.s ? "<w:strike/>" : ""}${l.hidden ? "<w:vanish/>" : ""}${l.color ? `<w:color w:val="${l.color}"/>` : ""}${l.size ? `<w:sz w:val="${l.size}"/>` : ""}${l.u ? `<w:u w:val="single"/>` : ""}${l.up ? `<w:vertAlign w:val="${l.up}"/>` : ""}`;
  return s && `<w:rPr>${s}</w:rPr>`;
};
const run = (text: string, l: Look = {}) => (text ? `<w:r>${looks(l)}${text.split(/(\t|\n)/).map((t) => (t === "\t" ? "<w:tab/>" : t === "\n" ? "<w:br/>" : t && `<w:t xml:space="preserve">${x(t)}</w:t>`)).join("")}</w:r>` : "");
const BREAK = "<w:r><w:br/></w:r>";
const mark = (type: "begin" | "separate" | "end", l: Look = {}) => `<w:r>${looks(l)}<w:fldChar w:fldCharType="${type}"/></w:r>`;
const code = (s: string, l: Look = {}) => `<w:r>${looks(l)}<w:instrText xml:space="preserve"> ${x(s)} </w:instrText></w:r>`;
const field = (s: string, shown: string) => mark("begin") + code(s) + mark("separate") + run(shown) + mark("end");

interface ParaLook { style?: string; next?: boolean; together?: boolean; fresh?: boolean; list?: { num: number; level: number }; rule?: boolean; /** Space before and after, indent: twips. */ before?: number; after?: number; indent?: number; align?: "center" | "right" }
function para(inside: string, l: ParaLook = {}): string {
  const space = l.before !== undefined || l.after !== undefined ? `<w:spacing${l.before !== undefined ? ` w:before="${l.before}"` : ""}${l.after !== undefined ? ` w:after="${l.after}"` : ""}/>` : "";
  return `<w:p><w:pPr>${l.style ? `<w:pStyle w:val="${l.style}"/>` : ""}${l.next ? "<w:keepNext/>" : ""}${l.together ? "<w:keepLines/>" : ""}${l.fresh ? "<w:pageBreakBefore/>" : ""}${l.list ? `<w:numPr><w:ilvl w:val="${l.list.level}"/><w:numId w:val="${l.list.num}"/></w:numPr>` : ""}${l.rule ? `<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="${LINE}"/></w:pBdr>` : ""}${space}${l.indent ? `<w:ind w:left="${l.indent}"/>` : ""}${l.align ? `<w:jc w:val="${l.align}"/>` : ""}</w:pPr>${inside}</w:p>`;
}
/** After a table: without anything in between, Word makes two tables into one. */
const GAP = para("", { style: "Gap" });

interface TableLook { rules?: boolean; head?: boolean; indent?: number; middle?: boolean; bottom?: boolean; /** Between columns, twips. */ between?: number; centre?: boolean; /** Lowest a row can be, twips. */ high?: number; /** A line under every second cell. */ under?: boolean }
/** cols: widths in twips. The cells are paragraphs already. */
function table(cols: number[], rows: string[][], l: TableLook = {}): string {
  const w = cols.map(Math.round), between = l.between ?? 160;
  const cell = (c: string | undefined, i: number, r: number) => `<w:tc><w:tcPr><w:tcW w:w="${w[i]}" w:type="dxa"/>${l.under && i % 2 ? `<w:tcBorders><w:bottom w:val="single" w:sz="4" w:space="0" w:color="${LINE}"/></w:tcBorders>` : ""}${l.rules && r ? `<w:tcBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="${RULE}"/></w:tcBorders>` : ""}${i === w.length - 1 ? `<w:tcMar><w:right w:w="0" w:type="dxa"/></w:tcMar>` : ""}${l.middle ? `<w:vAlign w:val="center"/>` : l.bottom ? `<w:vAlign w:val="bottom"/>` : ""}</w:tcPr>${c || para("", { style: "Cell" })}</w:tc>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${w.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${l.centre ? `<w:jc w:val="center"/>` : ""}${l.indent ? `<w:tblInd w:w="${l.indent}" w:type="dxa"/>` : `<w:tblInd w:w="0" w:type="dxa"/>`}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="${l.rules ? 50 : 0}" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="${l.rules ? 50 : 0}" w:type="dxa"/><w:right w:w="${between}" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${w.map((n) => `<w:gridCol w:w="${n}"/>`).join("")}</w:tblGrid>${
    rows.map((r, k) => `<w:tr><w:trPr><w:cantSplit/>${l.high ? `<w:trHeight w:val="${l.high}" w:hRule="atLeast"/>` : ""}${l.head && !k ? "<w:tblHeader/>" : ""}</w:trPr>${w.map((_, i) => cell(r[i], i, k)).join("")}</w:tr>`).join("")
  }</w:tbl>`;
}

interface Section { start: "nextPage" | "continuous"; cols?: number; /** On its side. */ side?: boolean; /** Its first page has no header and footer. */ bare?: boolean }

/** One pixel in the green of the bars; stretched to their length. */
const BAR: WordPicture = { type: "png", w: 1, h: 1, data: Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQI12OI7aoCAAKpAWL9SPInAAAAAElFTkSuQmCC"), (c) => c.charCodeAt(0)) };

class WordFile {
  private body: string[] = [];
  private media = new Map<WordPicture, string>();
  private outside = new Map<string, string>();
  private names = new Map<string, string>();
  private marked = new Set<string>();
  private lists = 0;
  private drawn = 0;
  private section: Section;
  private headed = false;
  /** Something is in this section. */
  private used = false;
  /** Who is named at a place, for the index of a book. */
  readonly named = new Map<string, Omit<Mention, "anchor">[]>();
  /** Nothing is on this page yet. */
  fresh = true;
  /** Of the text, in twips. */
  readonly width: number;

  constructor(readonly page: BookPage, private o: { title: string; author?: string; header?: string; footer: string; pictures?: ReadonlyMap<string, WordPicture>; /** Contents and index are worked out when it is opened. */ fields?: boolean; /** Headings of the first kind are chapters. */ chapters?: boolean; mirrored?: boolean; small?: boolean; bare?: boolean }) {
    this.width = tw(page.w - page.inner - page.outer);
    this.section = { start: "nextPage", bare: o.bare };
  }

  add(...xml: string[]) { for (const s of xml) if (s) { this.body.push(s); this.fresh = false; this.used = true; } }

  /** What is added from here on is in a new section; the one before ends here. */
  next(s: Section) {
    if (!this.used) { this.section = { ...this.section, ...s, start: this.section.start }; return; }
    const last = this.body.at(-1), props = this.sectionXml();
    // in the last paragraph, for one of its own could end up alone on a page
    if (last?.startsWith("<w:p>") && !last.includes("<w:sectPr>")) this.body[this.body.length - 1] = last.replace(/<\/w:pPr>(?![\s\S]*<\/w:pPr>)/, () => `${props}</w:pPr>`);
    else this.body.push(para("", { style: "Gap" }).replace("</w:pPr>", `${props}</w:pPr>`));
    this.section = s;
    this.used = false;
    if (s.start === "nextPage") this.fresh = true;
  }
  private sectionXml(): string {
    const { start, cols, side, bare } = this.section, p = this.page, first = !this.headed;
    this.headed = true;
    const [w, h] = side ? [p.h, p.w] : [p.w, p.h];
    return `<w:sectPr>${first ? `${this.o.header ? `<w:headerReference w:type="default" r:id="head"/>` : ""}<w:footerReference w:type="default" r:id="foot"/>` : ""}<w:type w:val="${start}"/><w:pgSz w:w="${tw(w)}" w:h="${tw(h)}"${side || w > h ? ` w:orient="landscape"` : ""}/><w:pgMar w:top="${tw(p.top)}" w:right="${tw(p.outer)}" w:bottom="${tw(p.bottom)}" w:left="${tw(p.inner)}" w:header="${tw(p.top * 0.45)}" w:footer="${tw(p.bottom * 0.45)}" w:gutter="0"/><w:cols${cols ? ` w:num="${cols}"` : ""} w:space="340"/>${bare ? "<w:titlePg/>" : ""}</w:sectPr>`;
  }

  // ---- places and links

  /** The format wants short names without points or dashes. */
  private name(key: string) { let n = this.names.get(key); if (!n) this.names.set(key, (n = `_a${this.names.size + 1}`)); return n; }
  /** Links to this name lead to this text, and whoever is named here is in the index with its page. */
  place(key: string, inside: string): string {
    if (this.marked.has(key)) return inside;
    this.marked.add(key);
    const quiet: Look = { hidden: true }, entry = (s: string) => s.replace(/[\\":;]/g, "\\$&");
    const people = (this.named.get(key) ?? []).map((p) => mark("begin", quiet) + code(`XE "${entry(p.surname)}:${entry([p.given, p.years].filter(Boolean).join(" "))}"`, quiet) + mark("end", quiet)).join("");
    return `<w:bookmarkStart w:id="${this.marked.size}" w:name="${this.name(key)}"/>${inside}<w:bookmarkEnd w:id="${this.marked.size}"/>${people}`;
  }
  to(key: string, inside: string) { return inside && `<w:hyperlink w:anchor="${this.name(key)}">${inside}</w:hyperlink>`; }
  private web(url: string, inside: string) {
    let id = this.outside.get(url);
    if (!id) this.outside.set(url, (id = `web${this.outside.size + 1}`));
    return `<w:hyperlink r:id="${id}">${inside}</w:hyperlink>`;
  }

  // ---- pictures

  loaded(p: Picture | undefined) { return p && this.o.pictures?.get(pictureKey(p)); }
  /** In the line, w × h millimetres. */
  picture(p: WordPicture, w: number, h: number, alt = ""): string {
    let file = this.media.get(p);
    if (!file) this.media.set(p, (file = `image${this.media.size + 1}.${p.type}`));
    const n = ++this.drawn, size = `cx="${Math.max(1, Math.round(w * EMU))}" cy="${Math.max(1, Math.round(h * EMU))}"`;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent ${size}/><wp:docPr id="${n}" name="Picture ${n}" descr="${x(alt)}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="${file}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${file.replace(".", "_")}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }
  /** As large as fits, and no coarser than 110 dots an inch. */
  fitted(p: WordPicture, w: number, h: number, alt = "") {
    const k = Math.min(w / p.w, h / p.h, 25.4 / 110);
    return this.picture(p, p.w * k, p.h * k, alt);
  }

  // ---- the parts of a report. before: put before every name to link to

  cites(ns?: number[]) { return (ns ?? []).map((n, i) => (i ? run(", ", { up: "superscript" }) : "") + this.to(`s${n}`, run(String(n), { up: "superscript" }))).join(""); }
  line(l: Line, before = ""): string {
    const look: Look = l.look === "strong" ? { b: true } : l.look === "soft" ? { color: SOFT } : {}, text = run(l.text, look);
    return (l.anchor ? this.place(before + l.anchor, text) : text) + (l.link ? (l.link.goto ? this.to(before + l.link.goto, run(l.link.text, { ...look, color: GREEN })) : run(l.link.text, look)) : "") + this.cites(l.cites);
  }
  lines(ls: Line[], before = "") { return ls.map((l) => this.line(l, before)).join(BREAK); }
  private cell(c: Cell, before: string, style = "Cell") { return c.filter((l) => l.text || l.link || l.cites?.length).map((l) => para(this.line(l, before), { style })).join(""); }

  private table(b: Extract<Block, { kind: "table" }>, before: string) {
    const blank = !b.widths && b.look !== "form" && !b.head?.[0] && b.rows.every((r) => !r[0]?.some((l) => l.text || l.link)), from = blank && (b.head ?? b.rows[0] ?? []).length > 1 ? 1 : 0;
    const head = b.head?.slice(from), rows = b.rows.map((r) => r.slice(from)), n = Math.max(1, head?.length ?? 0, ...rows.map((r) => r.length));
    const indent = b.inset ? 360 : 0, W = this.width - indent, rest = (cols: (number | undefined)[]) => { const left = W - cols.reduce<number>((a, c) => a + (c ?? 0), 0), open = cols.filter((c) => c === undefined).length; return cols.map((c) => c ?? left / open); };
    /** As wide as the longest text in it asks for. */
    const first = () => Math.min(W * 0.26, 220 + 112 * Math.max(0, head?.[0]?.length ?? 0, ...rows.flatMap((r) => (r[0] ?? []).map((l) => l.text.length + (l.link?.text.length ?? 0)))));
    const all = Array.from({ length: n }, (_, i) => i);
    const cols = n === 1 ? [W]
      : b.look === "form" ? all.map((i) => W * (i % 2 ? 0.37 : 0.13))
      : b.widths ? all.map((i) => (W * b.widths![i]!) / b.widths!.reduce((x, y) => x + y, 0))
      : b.look === "facts" ? rest(all.map((i) => (i < Math.min(2, n - 1) ? W * 0.2 : undefined)))
      : b.look === "grid" ? (from ? rest(all.map((i) => (i ? W * 0.27 : undefined))) : rest(all.map((i) => (i ? (i === 1 ? undefined : W * (n > 4 ? 0.19 : 0.23)) : first()))))
      : b.look === "days" ? rest(all.map((i) => (i === 0 ? tw(10) : i === 2 ? tw(17) : i === 3 ? tw(48) : undefined)))
      : b.look === "records" ? rest(all.map((i) => (i ? undefined : tw(30))))
      : rest(all.map((i) => (i ? undefined : first())));
    const style = (i: number) => (b.look === "numbers" && i ? "CellRight" : "Cell");
    this.add(table(cols, [...(head ? [head.map((h, i) => para(run(h, { b: true, color: SOFT, size: 18 }), { style: style(i), next: true }))] : []), ...rows.map((r) => r.map((c, i) => this.cell(c, before, style(i))))], b.look === "form" ? { under: true, bottom: true, high: 480 } : { rules: true, head: !!head, indent, bottom: b.look === "numbers", ...(b.fill && { high: 560 }) }), GAP);
  }

  /** level: which kind of heading its headings are. */
  block(b: Block, i: number, before = "", level = 1) {
    const heading = (text: string, soft: string | undefined, fresh = false) => this.add(para(this.place(`${before}h${i}`, run(text) + (soft ? run(`  ${soft}`, { style: "Aside" }) : "")), { style: `Heading${level}`, fresh: fresh && !this.fresh }));
    switch (b.kind) {
      case "heading": {
        heading(b.text, b.soft);
        const pic = this.loaded(b.photo);
        if (pic) this.add(para(this.picture(pic, 18, 18, b.text), { next: true, after: 80 }));
        return;
      }
      case "lines": return this.add(para(this.lines(b.lines, before), { indent: b.inset && 360 }));
      case "table": return this.table(b, before);
      case "write": return this.add(para(run(b.label), { next: true, before: 200, after: 0 }), ...Array.from({ length: b.lines }, (_, k) => para("", { before: 380, after: 0, rule: true, next: k < b.lines - 1 })));
      case "entry": {
        const pic = this.loaded(b.photo);
        const text = para(this.place(`${before}p${b.number}`, run(`${b.number}  `, { color: GREEN })) + run(b.name) + (b.soft ? run(`  ${b.soft}`, { style: "Aside" }) : ""), { style: "Entry", next: !!b.lines.length }) + (b.lines.length ? para(this.lines(b.lines, before), { together: b.lines.length < 8 }) : "");
        return pic ? this.add(table([tw(18), this.width - tw(18)], [[para(this.picture(pic, 14, 14, b.name), { before: 140 }), text]]), GAP) : this.add(text);
      }
      case "portrait": {
        const pic = this.loaded(b.photo), size = this.o.small ? 40 : 52, text = b.lines.length ? para(this.lines(b.lines, before)) : "";
        heading(b.name, b.soft, b.apart);
        return pic ? this.add(table([tw(size + 7), this.width - tw(size + 7)], [[para(this.picture(pic, size, size, b.name)), text]]), GAP) : this.add(text);
      }
      case "bars": {
        const most = b.most ?? Math.max(1, ...b.rows.map((r) => r.value)), label = this.width * 0.32, end = tw(32), room = this.width - label - end, mm = room / TW - 3;
        return this.add(table([label, room, end], b.rows.map((r) => [para(run(r.label), { style: "Cell" }), r.value > 0 ? para(this.picture(BAR, Math.max(0.4, mm * Math.min(1, r.value / most)), 2.8), { style: "Cell" }) : "", para(run(r.text), { style: "Cell" })]), { middle: true }), GAP);
      }
      case "index": {
        const cols = this.o.small ? 2 : 3;
        this.next({ start: "continuous", cols });
        for (const g of b.groups) this.add(para(run(g.surname, { b: true }) + g.names.map((n) => BREAK + run(n.given) + (n.years ? run(` ${n.years}`, { color: SOFT }) : "") + run(" ") + this.to(`${before}p${n.number}`, run(n.number, { color: GREEN }))).join(""), { style: "IndexGroup" }));
        this.next({ start: "continuous" });
        return;
      }
      case "note": {
        if (b.label) this.add(para(run(b.label, { color: SOFT }), { next: true, after: 40 }));
        return this.add(...this.note(balanced(b.html)));
      }
      case "photos": {
        const found = b.items.flatMap((p) => { const pic = this.loaded({ mediaId: p.mediaId, whole: true }); return pic ? [{ pic, caption: p.caption }] : []; });
        if (!found.length) return this.add(para(run(t("The photos could not be read."), { color: SOFT })));
        const across = this.o.small ? 2 : 3, w = this.width / across, rows: string[][] = [];
        for (let k = 0; k < found.length; k += across) rows.push(found.slice(k, k + across).map((f) => para(this.fitted(f.pic, w / TW - 5, 70, f.caption), { next: !!f.caption, after: 40 }) + (f.caption ? para(run(f.caption), { style: "Caption" }) : "")));
        return this.add(table(Array.from({ length: across }, () => w), rows, { bottom: true }), GAP);
      }
    }
  }

  sources(all: ReportSource[]) {
    all.forEach((s, i) => this.add(para(this.place(`s${i + 1}`, run(`${i + 1}.`)) + run(`\t${s.author ? `${s.author}. ` : ""}`) + run(s.title, { i: true }) + run(s.rest ? `. ${s.rest}` : "") + (s.text ? BREAK + run(s.text.trim(), { color: SOFT }) : ""), { style: "Source" })));
  }

  /** A note (made safe by noteHtml, every tag closed) as paragraphs. */
  note(html: string): string[] {
    const out: string[] = [], open: string[] = [], lists: { num: number }[] = [], has = (...t: string[]) => t.some((n) => open.includes(n));
    let inside = "", link: { url: string; runs: string } | undefined, item = false, spaced = true;
    const put = (r: string) => { if (link) link.runs += r; else inside += r; };
    const unlink = () => { if (link?.runs) inside += this.web(link.url, link.runs); if (link) link.runs = ""; };
    const end = () => {
      unlink();
      if (/<w:t |<w:tab\/>/.test(inside)) {
        const level = lists.length - 1, indent = (level + 1) * 360 + (has("blockquote") ? 360 : 0);
        out.push(para(inside, open.some((t) => /^h[1-6]$/.test(t)) ? { style: "NoteHeading" } : level < 0 ? { indent } : item ? { list: { num: lists[level]!.num, level: Math.min(8, level) }, after: 40 } : { indent, after: 40 }));
        item = false;
      }
      inside = ""; spaced = true;
    };
    for (const m of html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b([^>]*)>|([^<]+)/gi)) {
      if (m[4] !== undefined) {
        let t = plainText(m[4].replace(/\r\n?/g, "\n"));
        if (!has("pre")) { t = t.replace(/[ \t\n]+/g, " "); if (spaced) t = t.trimStart(); }
        if (!t) continue;
        spaced = /\s$/.test(t);
        put(run(t, { b: has("b", "strong", "th"), i: has("i", "em"), s: has("s"), u: has("u") || !!link, color: link && GREEN, size: has("small") ? 18 : undefined, up: has("sup") ? "superscript" : has("sub") ? "subscript" : undefined }));
        continue;
      }
      const name = m[2]!.toLowerCase(), closing = !!m[1];
      if (name === "br") { if (inside || link?.runs) put(BREAK); spaced = true; continue; }
      if (name === "hr") { end(); out.push(para("", { rule: true })); continue; }
      if (name === "a") { if (closing) { unlink(); link = undefined; } else { const url = /href="([^"]+)"/.exec(m[3]!)?.[1]; if (url) link = { url: plainText(url), runs: "" }; } }
      else if (/^t[dh]$/.test(name)) { if (closing) { put(run("\t")); spaced = true; } }
      else if (!/^(b|strong|i|em|u|s|sub|sup|small|span|code)$/.test(name)) {
        end();
        if (name === "ul" || name === "ol") { if (closing) lists.pop(); else lists.push({ num: name === "ul" ? 1 : 2 + this.lists++ }); }
        if (name === "li") item = !closing;
      }
      if (!closing) open.push(name); else { const i = open.lastIndexOf(name); if (i >= 0) open.splice(i, 1); }
    }
    end();
    return out;
  }

  // ---- the file

  files(): WordFiles {
    const o = this.o, NS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`;
    const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`, REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", OF = "application/vnd.openxmlformats-officedocument.wordprocessingml";
    if (!this.used) this.body.push(GAP);
    const end = this.sectionXml(), rel = (id: string, type: string, target: string, outside = false) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${x(target)}"${outside ? ` TargetMode="External"` : ""}/>`;
    const RELS = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`;
    const levels = (one: (i: number) => string) => Array.from({ length: 9 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/>${one(i)}<w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(i + 1) * 360}" w:hanging="360"/></w:pPr></w:lvl>`).join("");
    return [
      ["[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/>${([["document", "document.main"], ["styles", "styles"], ["settings", "settings"], ["numbering", "numbering"], ["footer1", "footer"], ...(o.header ? [["header1", "header"]] : [])]).map(([f, t]) => `<Override PartName="/word/${f}.xml" ContentType="${OF}.${t}+xml"/>`).join("")}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
      ["_rels/.rels", `${RELS}${rel("doc", "officeDocument", "word/document.xml")}<Relationship Id="core" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
      ["docProps/core.xml", `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${x(o.title)}</dc:title>${o.author ? `<dc:creator>${x(o.author)}</dc:creator>` : ""}</cp:coreProperties>`],
      ["word/document.xml", `${XML}<w:document ${NS}><w:body>${this.body.join("\n")}${end}</w:body></w:document>`],
      ["word/_rels/document.xml.rels", `${RELS}${rel("styles", "styles", "styles.xml")}${rel("settings", "settings", "settings.xml")}${rel("numbering", "numbering", "numbering.xml")}${rel("foot", "footer", "footer1.xml")}${o.header ? rel("head", "header", "header1.xml") : ""}${[...this.media.values()].map((f) => rel(f.replace(".", "_"), "image", `media/${f}`)).join("")}${[...this.outside].map(([url, id]) => rel(id, "hyperlink", url, true)).join("")}</Relationships>`],
      ["word/styles.xml", XML + styles(NS, !!o.small, !!o.chapters)],
      ["word/settings.xml", `${XML}<w:settings ${NS}>${o.mirrored ? "<w:mirrorMargins/>" : ""}<w:defaultTabStop w:val="720"/>${o.fields ? `<w:updateFields w:val="true"/>` : ""}<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`],
      ["word/numbering.xml", `${XML}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels((i) => `<w:numFmt w:val="bullet"/><w:lvlText w:val="${i % 2 ? "–" : "•"}"/>`)}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels((i) => `<w:numFmt w:val="decimal"/><w:lvlText w:val="%${i + 1}."/>`)}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${
        // every numbered list starts at 1
        Array.from({ length: this.lists }, (_, k) => `<w:num w:numId="${k + 2}"><w:abstractNumId w:val="1"/>${Array.from({ length: 9 }, (_, i) => `<w:lvlOverride w:ilvl="${i}"><w:startOverride w:val="1"/></w:lvlOverride>`).join("")}</w:num>`).join("")}</w:numbering>`],
      ["word/footer1.xml", `${XML}<w:ftr ${NS}>${para((o.footer ? run(`${o.footer}  ·  `) : "") + field("PAGE", "1") + (o.footer ? run(" / ") + field("NUMPAGES", "1") : ""), { style: "Edge", align: "center" })}</w:ftr>`],
      ...(o.header ? [["word/header1.xml", `${XML}<w:hdr ${NS}>${para(run(o.header), { style: "Edge" })}</w:hdr>`] as [string, string]] : []),
      ...[...this.media].map(([p, f]): [string, Uint8Array] => [`word/media/${f}`, p.data]),
    ];
  }
}

function styles(ns: string, small: boolean, chapters: boolean): string {
  const text = small ? 19 : 21, fonts = (f: string) => `<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}"/>`, head = fonts("Georgia");
  const p = (id: string, name: string, ppr: string, rpr = "", on = "Normal", more = "") => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${on ? `<w:basedOn w:val="${on}"/>` : ""}${more}<w:qFormat/>${ppr && `<w:pPr>${ppr}</w:pPr>`}${rpr && `<w:rPr>${rpr}</w:rPr>`}</w:style>`;
  const size = (n: number) => `<w:sz w:val="${n}"/><w:szCs w:val="${n}"/>`, space = (b: number, a: number, line = "") => `<w:spacing w:before="${b}" w:after="${a}"${line}/>`, next = `<w:next w:val="Normal"/>`;
  const rule = `<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="3" w:color="${LINE}"/></w:pBdr>`;
  return `<w:styles ${ns}><w:docDefaults><w:rPrDefault><w:rPr>${fonts("Calibri")}<w:color w:val="2B2622"/>${size(text)}<w:lang w:val="${packCode() === "en" ? "en-GB" : packCode()}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>${space(0, 120, ` w:line="264" w:lineRule="auto"`)}</w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="character" w:styleId="Aside"><w:name w:val="Aside"/><w:rPr><w:b w:val="0"/><w:color w:val="${SOFT}"/><w:sz w:val="20"/></w:rPr></w:style>
${[
    p("Title", "Title", `<w:keepNext/>${space(0, 80, ` w:line="240" w:lineRule="auto"`)}`, `${head}<w:b/>${size(small ? 36 : 46)}`, "Normal", next),
    p("Subtitle", "Subtitle", space(0, 120), `${head}<w:color w:val="${SOFT}"/>${size(small ? 26 : 34)}`, "Normal", next),
    p("Kind", "Kind of report", `<w:keepNext/>${space(0, 40)}`, `<w:b/><w:color w:val="${GREEN}"/>${size(18)}`, "Normal", next),
    p("Heading1", "heading 1", `<w:keepNext/><w:keepLines/>${chapters ? space(0, 240) : rule + space(320, 120)}<w:outlineLvl w:val="0"/>`, `${head}<w:b/>${size(chapters ? (small ? 34 : 44) : 28)}`, "Normal", next),
    p("Heading2", "heading 2", `<w:keepNext/><w:keepLines/>${rule}${space(280, 100)}<w:outlineLvl w:val="1"/>`, `${head}<w:b/>${size(small ? 24 : 26)}`, "Normal", next),
    p("Heading3", "heading 3", `<w:keepNext/><w:keepLines/>${rule}${space(280, 100)}<w:outlineLvl w:val="2"/>`, `${head}<w:b/>${size(small ? 24 : 26)}`, "Normal", next),
    p("Entry", "Entry", `<w:keepNext/>${space(200, 40)}`, `${head}<w:b/>${size(small ? 21 : 23)}`, "Normal", next),
    p("NoteHeading", "Heading in a note", `<w:keepNext/>${space(200, 60)}`, `<w:b/>${size(text + 1)}`, "Normal", next),
    p("Cell", "Cell", space(0, 0, ` w:line="250" w:lineRule="auto"`)),
    p("CellRight", "Cell with a number", `<w:jc w:val="right"/>`, "", "Cell"),
    p("Caption", "caption", space(0, 160), `<w:color w:val="${SOFT}"/>${size(18)}`),
    p("Source", "Source", `<w:tabs><w:tab w:val="left" w:pos="480"/></w:tabs>${space(0, 60)}<w:ind w:left="480" w:hanging="480"/>`, size(small ? 17 : 19)),
    p("IndexGroup", "Names", `<w:keepLines/>${space(0, 120, ` w:line="240" w:lineRule="auto"`)}`, size(18)),
    p("Index1", "index 1", `<w:keepNext/>${space(100, 0, ` w:line="240" w:lineRule="auto"`)}<w:ind w:left="200" w:hanging="200"/>`, `<w:b/>${size(small ? 16 : 18)}`),
    p("Index2", "index 2", `${space(0, 0, ` w:line="240" w:lineRule="auto"`)}<w:ind w:left="400" w:hanging="200"/>`, size(small ? 16 : 18)),
    p("TOC1", "toc 1", `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="TOCEND"/></w:tabs>${space(80, 40)}`, "<w:b/>"),
    p("TOC2", "toc 2", `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="TOCEND"/></w:tabs>${space(0, 20)}<w:ind w:left="340"/>`),
    p("ContentsTitle", "Contents title", `<w:keepNext/>${space(0, 240)}`, `${head}<w:b/>${size(small ? 34 : 44)}`, "Normal", next),
    p("Edge", "Header and footer", space(0, 0), `<w:color w:val="${SOFT}"/>${size(17)}`),
    p("Gap", "Gap", space(0, 0, ` w:line="120" w:lineRule="exact"`), size(4)),
  ].join("\n")}</w:styles>`;
}

/** kind: what sort of report. pictures: by pictureKey. */
export function reportWord(doc: ReportDoc, about: { kind: string; made: string; letter?: boolean; pictures?: ReadonlyMap<string, WordPicture> }): WordFiles {
  const [w, h] = about.letter ? [215.9, 279.4] : [210, 297];
  const f = new WordFile({ ...(doc.side ? { w: h, h: w } : { w, h }), top: 18, bottom: 20, inner: 19, outer: 19 }, { title: `${about.kind}: ${doc.title}`, footer: doc.title, pictures: about.pictures });
  const pic = f.loaded(doc.photo);
  f.add(para(run(about.kind), { style: "Kind" }), para(run(doc.title) + (doc.soft ? run(`  ${doc.soft}`, { style: "Aside" }) : ""), { style: "Title" }));
  head(f, pic, doc, "");
  doc.blocks.forEach((b, i) => f.block(b, i));
  if (doc.sources.length) { f.add(para(run(t("Sources")), { style: "Heading1" })); f.sources(doc.sources); }
  f.add(para(run([about.made, ...doc.leftOut].join(" "), { color: SOFT, size: 18 }), { before: 320 }));
  return finish(f);
}
function head(f: WordFile, pic: WordPicture | undefined, doc: ReportDoc, before: string) {
  const lead = doc.lead.length ? para(f.lines(doc.lead, before)) : "";
  if (pic) f.add(table([tw(37), f.width - tw(37)], [[para(f.picture(pic, 30, 30, doc.title)), lead]], { middle: true }), GAP); else f.add(lead);
}
/** The dotted lines of the contents end at the edge of the text. */
const finish = (f: WordFile): WordFiles => f.files().map(([n, d]) => [n, n === "word/styles.xml" ? (d as string).replaceAll("TOCEND", String(f.width)) : d]);

/** The book. charts: the picture of the chart in chapter i. Page numbers in the contents and the index are worked out by the program that opens it. */
export function bookWord(b: Book, parts: (ChapterContent | undefined)[], about: { made: string; pictures?: ReadonlyMap<string, WordPicture>; charts: ReadonlyMap<number, WordPicture> }): WordFiles {
  const page = bookPage(b), title = b.title || t("Family book"), th = page.h - page.top - page.bottom, wide = page.w - page.inner - page.outer, small = b.paper === "a5";
  const sources = oneList(parts.flatMap((c) => (c?.is === "report" ? [c.doc] : [])), parts.some((c) => c?.is === "sources")), left = leftOutOf(b, about.made);
  const inBook = parts.some((c) => c?.is === "contents"), withIndex = parts.some((c) => c?.is === "index");
  const f = new WordFile(page, { title, author: b.author, header: title, footer: "", pictures: about.pictures, fields: inBook || withIndex, chapters: true, mirrored: b.bound, small, bare: parts.find(Boolean)?.is === "cover" });

  // who is named where. Without an index there is nothing to write down
  if (withIndex) parts.forEach((c, i) => {
    const at = (key: string, p: Omit<Mention, "anchor">) => { const l = f.named.get(key); if (l) l.push(p); else f.named.set(key, [p]); };
    if (c?.is === "report") for (const m of c.doc.mentions ?? []) at(m.anchor ? `c${i}-${m.anchor}` : `c${i}`, m);
    if (c?.is === "chart") for (const p of c.people) at(`c${i}`, p);
    if (c?.is === "text" || c?.is === "photos") c.photos.forEach((x, n) => x.people.forEach((p) => at(`c${i}-f${n}`, p)));
  });

  const fresh = () => ({ fresh: !f.fresh });
  const heading = (c: ChapterContent, i: number) => f.add(para(f.place(`c${i}`, run(c.title)), { style: "Heading1", ...fresh() }));
  const figure = (x: BookPhoto, key: string, w: number, h: number) => {
    const pic = f.loaded({ mediaId: x.mediaId, whole: true });
    return para(f.place(key, pic ? f.fitted(pic, w, h, x.caption) : run(t("This photo could not be read."), { color: SOFT })), { align: "center", next: !!x.caption, after: 60 }) + (x.caption ? para(run(x.caption), { style: "Caption", align: "center" }) : "");
  };
  const row = (cells: string[], across: number) => table(Array.from({ length: across }, () => f.width / across), [cells], { bottom: true }) + GAP;

  parts.forEach((c, i) => {
    if (!c) return;
    switch (c.is) {
      case "cover": {
        const pic = b.photo ? f.loaded({ mediaId: b.photo, whole: true }) : undefined;
        f.add(para("", { before: tw(pic ? th * 0.1 : th * 0.33), after: 0 }));
        if (pic) f.add(para(f.fitted(pic, wide * 0.78, th * 0.5, ""), { align: "center", after: tw(12) }));
        f.add(b.title ? para(run(b.title), { style: "Title", align: "center" }) : "", b.subtitle ? para(run(b.subtitle), { style: "Subtitle", align: "center" }) : "", b.author ? para(run(b.author), { align: "center", before: tw(10) }) : "");
        break;
      }
      case "contents": {
        // there from the start without numbers, for a program that doesn't work them out by itself
        const rows = parts.flatMap((p, k) => (!p || p.is === "cover" || p.is === "contents" ? [] : [{ key: `c${k}`, text: p.title, style: "TOC1" }, ...(p.is === "report" && p.parts ? p.doc.blocks.flatMap((y, n) => (y.kind === "heading" || y.kind === "portrait" ? [{ key: `c${k}-h${n}`, text: y.kind === "heading" ? y.text : y.name, style: "TOC2" }] : [])) : [])]));
        f.add(para(run(c.title), { style: "ContentsTitle", ...fresh() }));
        if (!rows.length) rows.push({ key: "", text: "", style: "TOC1" });
        rows.forEach((r, k) => f.add(para((k ? "" : mark("begin") + code(`TOC \\h \\z \\o "1-2"`) + mark("separate")) + f.to(r.key, run(r.text)) + (k === rows.length - 1 ? mark("end") : ""), { style: r.style })));
        f.add(para(run(left, { color: SOFT }), { before: tw(8) }));
        break;
      }
      case "sources":
        heading(c, i);
        if (sources.length) f.sources(sources); else f.add(para(run(t("No sources are recorded for what is in this book."), { color: SOFT })));
        break;
      case "index": {
        heading(c, i);
        const by = new Map<string, Set<string>>();
        for (const l of f.named.values()) for (const p of l) by.set(p.surname, (by.get(p.surname) ?? new Set()).add([p.given, p.years].filter(Boolean).join(" ")));
        const rows = [...by].sort(([p], [q]) => compareText(p, q)).flatMap(([s, names]) => [{ text: s, style: "Index1" }, ...[...names].sort(compareText).map((text) => ({ text, style: "Index2" }))]);
        if (!rows.length) { f.add(para(run(t("The chapters name no one yet."), { color: SOFT }))); break; }
        f.next({ start: "continuous", cols: small ? 2 : 3 });
        rows.forEach((r, k) => f.add(para((k ? "" : mark("begin") + code(`INDEX \\e ", "`) + mark("separate")) + run(r.text) + (k === rows.length - 1 ? mark("end") : ""), { style: r.style })));
        f.next({ start: "continuous" });
        break;
      }
      case "chart": {
        const pic = about.charts.get(i), on = chartOnPage(page, c.w, c.h);
        if (on.side) f.next({ start: "nextPage", side: true });
        heading(c, i);
        // a little smaller than it could be: a line too much would put it on the next page
        const k = on.scale * 0.95;
        f.add(para(pic ? f.picture(pic, c.w * k, c.h * k, c.title) : run(t("This chart could not be drawn."), { color: SOFT }), { align: "center", after: 0 }));
        if (on.side && parts.slice(i + 1).some(Boolean)) f.next({ start: "nextPage" });
        break;
      }
      case "text": {
        heading(c, i);
        const shots = c.photos.map((x, n) => figure(x, `c${i}-f${n}`, wide / c.across - (c.across > 1 ? 5 : 0), c.across > 1 ? (small ? 60 : 80) : small ? 80 : 110)), rows: string[] = [];
        for (let n = 0; n < shots.length; n += c.across) rows.push(c.across > 1 ? row(shots.slice(n, n + c.across), c.across) : shots[n]!);
        const text = topParts(balanced(noteHtml(c.html))), after = c.where ? undefined : spots(text, rows.length);
        if (c.where === 1) f.add(...rows);
        text.forEach((t, k) => f.add(...f.note(t), ...rows.filter((_, n) => after?.[n] === k + 1)));
        if (c.where === 2 || (!c.where && !text.length)) f.add(...rows);
        break;
      }
      case "photos": {
        const [across, down] = c.per === 1 ? [1, 1] : c.per === 2 ? [1, 2] : c.per === 4 ? [2, 2] : [2, 3];
        heading(c, i);
        for (let n = 0; n < c.photos.length; n += c.per) {
          const set = c.photos.slice(n, n + c.per), room = (th - (n ? 6 : 24)) / down - (down === 1 ? 24 : 17);
          if (n) f.add(para("", { style: "Gap", fresh: true }));
          for (let k = 0; k < set.length; k += across) {
            const cells = set.slice(k, k + across).map((x, m) => figure(x, `c${i}-f${n + k + m}`, wide / across - (across > 1 ? 5 : 0), room));
            f.add(across > 1 ? row(cells, across) : cells[0]!);
          }
        }
        break;
      }
      case "report": {
        const before = `c${i}-`;
        heading(c, i);
        head(f, f.loaded(c.doc.photo), c.doc, before);
        // headings that aren't in the contents are a step lower
        c.doc.blocks.forEach((x, n) => f.block(x, n, before, c.parts ? 2 : 3));
        break;
      }
    }
  });
  if (!inBook) f.add(para(run(left, { color: SOFT }), { before: tw(8) }));
  return finish(f);
}
