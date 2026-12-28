// A family book: chapters made by the reports and charts, with one list of
// sources and one index of names for all of it. This writes the text as one
// long page; the browser cuts it into pages and fills in the page numbers
// (web/book). What a chapter can be is in layout/book.ts.

import { packCode, t as t_ } from "../words";
import { compareText } from "../locale";
import type { Id } from "../tree";
import type { Line, Mention, Picture, ReportDoc, ReportSource } from "./doc";
import { noteHtml } from "../richtext";
import { balanced, esc, REPORT_CSS, writer } from "./html";
import type { ReportLiving } from "./maker";

export interface Chapter {
  id: string;
  /** One of the kinds in layout/book.ts. */
  kind: string;
  /** Without: what the kind calls itself. */
  title?: string;
  person?: Id;
  /** For a chapter about a family: which of the person's. */
  family?: Id;
  values: Record<string, number>;
  /** What was written for it: safe HTML. */
  html?: string;
  /** The photos picked for it. caption: without, what the tree says; empty, none. */
  photos?: { id: Id; caption?: string }[];
  /** The people picked for it. */
  people?: Id[];
}
export type BookPaper = "a4" | "a5";
export interface Book {
  id: string;
  title: string;
  subtitle: string;
  author: string;
  /** The photo on the cover. */
  photo?: Id;
  paper: BookPaper;
  /** To be bound: more room at the inside of the page. */
  bound: boolean;
  living: ReportLiving;
  chapters: Chapter[];
}

/** What a chapter has to print, made by the server. */
export type ChapterContent =
  | { is: "cover" | "contents" | "sources" | "index"; title: string }
  | { is: "report"; title: string; doc: ReportDoc; /** Its headings are in the contents too. */ parts: boolean }
  /** where: photos through the text (0), before it (1) or after it (2). across: beside each other. */
  | { is: "text"; title: string; html: string; photos: BookPhoto[]; where: number; across: number }
  /** per: photos on a page. */
  | { is: "photos"; title: string; photos: BookPhoto[]; per: number }
  /** src: the address of the picture, with the picture in it. */
  | { is: "chart"; title: string; src: string; w: number; h: number; /** Everyone named on it. */ people: Omit<Mention, "anchor">[] };

/** people: named under it, and so in the index. */
export interface BookPhoto { mediaId: Id; caption: string; people: Omit<Mention, "anchor">[] }

/** A page in millimetres. */
export interface BookPage { w: number; h: number; top: number; bottom: number; inner: number; outer: number }
export function bookPage(b: Pick<Book, "paper" | "bound">): BookPage {
  return b.paper === "a5" ? { w: 148, h: 210, top: 15, bottom: 17, ...(b.bound ? { inner: 18, outer: 12 } : { inner: 13, outer: 13 }) }
    : { w: 210, h: 297, top: 20, bottom: 22, ...(b.bound ? { inner: 25, outer: 16 } : { inner: 18, outer: 18 }) };
}
/** Between the columns the text is measured in, in pixels. */
export const BOOK_GAP = 40;
/** For the title of a chart, in millimetres. */
const CHART_TITLE = 17;
/** How a chart lies on a page: on its side when that makes it larger. scale: millimetres per unit of the chart. */
export function chartOnPage(p: BookPage, w: number, h: number): { side: boolean; w: number; h: number; scale: number } {
  const tw = p.w - p.inner - p.outer, th = p.h - p.top - p.bottom - 2;
  const fit = (W: number, H: number) => Math.min(W / w, (H - CHART_TITLE) / h), up = fit(tw, th), over = fit(th, tw);
  return over > up * 1.05 ? { side: true, w: th, h: tw, scale: over } : { side: false, w: tw, h: th, scale: up };
}

function* linesOf(d: ReportDoc): Generator<Line> {
  yield* d.lead;
  for (const b of d.blocks) {
    if (b.kind === "lines" || b.kind === "entry" || b.kind === "portrait") yield* b.lines;
    if (b.kind === "table") for (const r of b.rows) for (const c of r) yield* c;
  }
}

/** Number the sources of all chapters as one list. Without a list of sources, no numbers either. */
export function oneList(docs: ReportDoc[], wanted: boolean): ReportSource[] {
  const all: ReportSource[] = [], numbers = new Map<string, number>();
  for (const d of docs) {
    const now = wanted ? d.sources.map((s) => { const k = JSON.stringify(s); let n = numbers.get(k); if (!n) { n = all.push(s); numbers.set(k, n); } return n; }) : [];
    for (const l of linesOf(d)) if (l.cites) l.cites = wanted ? [...new Set(l.cites.map((n) => now[n - 1]!))].sort((a, b) => a - b) : undefined;
  }
  return all;
}

/** The outermost parts of a balanced text: paragraphs, headings, lists. */
export function topParts(html: string): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  const end = (to: number) => { const s = html.slice(from, to); if (s.trim()) out.push(s); from = to; };
  for (const m of html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>/gi)) {
    if (/^(br|hr)$/i.test(m[2]!)) continue;
    const block = !/^(b|i|u|s|a|em|strong|span|sub|sup|small|code)$/i.test(m[2]!);
    if (!m[1]) { if (!depth && block) end(m.index); depth++; } else if (!--depth && block) end(m.index + m[0].length);
  }
  end(html.length);
  return out;
}
/** Put rows of photos through a text, evenly, and never between a heading and what it is about. */
function through(parts: string[], rows: string[]): string {
  const at = spots(parts, rows.length);
  return parts.map((p, i) => p + rows.filter((_, n) => at[n] === i + 1).join("")).join("") + (parts.length ? "" : rows.join(""));
}
/** After which part of the text (1 is the first) each row of photos comes. */
export function spots(parts: string[], rows: number): number[] {
  return Array.from({ length: rows }, (_, i) => {
    let k = Math.min(parts.length, Math.max(1, Math.round(((i + 1) * parts.length) / (rows + 1))));
    while (k < parts.length && /^<h[1-6]>/.test(parts[k - 1]!.trim())) k++;
    return k;
  });
}
/** Said in the book: when it was made, and what is not in it. */
export const leftOutOf = (b: Pick<Book, "living">, made: string) => [made, b.living === "names" ? t_("Of living people, only the names are shown.") : b.living === "none" ? t_("Living people are not named.") : ""].filter(Boolean).join(" ");

/** A number that is filled in when the pages are known: those of all these places. */
const pages = (to: string[]) => `<span class="pg" data-to="${esc(to.join(" "))}">000</span>`;

/** Everyone named in the chapters, by surname. */
function indexHtml(named: { before: string; mentions: Mention[] }[]): string {
  const people = new Map<Id, { given: string; surname: string; years: string; to: string[] }>(), by = new Map<string, Id[]>(), sort = compareText;
  for (const { before, mentions } of named) for (const m of mentions) {
    let p = people.get(m.id);
    if (!p) { people.set(m.id, (p = { given: m.given, surname: m.surname, years: m.years, to: [] })); by.set(m.surname, [...(by.get(m.surname) ?? []), m.id]); }
    p.to.push(m.anchor ? `${before}-${m.anchor}` : before);
  }
  return [...by].sort(([a], [b]) => sort(a, b)).map(([surname, ids]) => `<div class="sn">${esc(surname)}</div>${ids.map((id) => people.get(id)!).sort((a, b) => sort(a.given, b.given) || sort(a.years, b.years))
    .map((p) => `<div>${esc(p.given)}${p.years ? ` <span class="soft">${esc(p.years)}</span>` : ""}, ${pages(p.to)}</div>`).join("")}`).join("");
}

function css(p: BookPage, paper: BookPaper): string {
  const tw = p.w - p.inner - p.outer, th = p.h - p.top - p.bottom, small = paper === "a5";
  return `
@page { size: ${p.w}mm ${p.h}mm; margin: 0; }
body { font-size: ${small ? "9.5pt" : "10.5pt"}; }
h1 { font-size: ${small ? "17pt" : "22pt"}; margin-bottom: 4mm; break-after: avoid; }
h2 { font-size: ${small ? "12pt" : "13pt"}; margin: 15pt 0 5pt; }
td, th { padding-top: 3pt; padding-bottom: 3pt; }
a { color: inherit; text-decoration: none; }
p, li { orphans: 3; widows: 3; }
thead { break-inside: avoid; }
header h1 { margin: 0; }
.book { width: ${tw}mm; height: ${th - 1}mm; columns: ${tw}mm auto; column-gap: ${BOOK_GAP}px; column-fill: auto; }
.chapter { break-before: column; }
.onepage { break-inside: avoid; height: ${th - 2}mm; overflow: hidden; position: relative; }
.cover { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
.cover img { max-width: 78%; max-height: 52%; margin-bottom: 14mm; }
.cover h1 { font-size: ${small ? "26pt" : "36pt"}; }
.cover .sub { font: ${small ? "13pt" : "17pt"}/1.4 Georgia, serif; color: #6f655a; }
.cover .by { margin-top: 12mm; font-size: 1.1em; }
.lying { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.lying h1 { height: ${CHART_TITLE - 4}mm; margin: 0 0 4mm; overflow: hidden; }
.lying img { display: block; margin: 0 auto; }
.portrait { display: flex; gap: 7mm; margin: 8mm 0 5mm; break-inside: avoid; break-after: avoid; }
.portrait.apart { break-before: column; }
.portrait > img { width: ${small ? 42 : 58}mm; height: ${small ? 52 : 72}mm; object-fit: cover; border-radius: 1mm; flex: none; }
.portrait > div { flex: 1; min-width: 0; }
.portrait h2 { margin-top: 0; font-size: ${small ? "14pt" : "17pt"}; }
.own { font-size: 1.08em; line-height: 1.55; }
.own > .note > p, .own > .note > div { margin: 0 0 3mm; }
.own .note h1, .own .note h2, .own .note h3, .own .note h4 { font: 600 ${small ? "12pt" : "13pt"}/1.3 Georgia, serif; margin: 6mm 0 2mm; break-after: avoid; }
.shots { display: flex; gap: 6mm; justify-content: center; align-items: flex-end; margin: 4mm 0 6mm; break-inside: avoid; }
.shots figure { flex: 0 1 auto; min-width: 0; text-align: center; }
.shots img { max-width: 100%; max-height: ${small ? 80 : 110}mm; margin: 0 auto; }
.shots.two figure { flex: 1 1 0; } .shots.two img { max-height: ${small ? 60 : 80}mm; }
.album { display: flex; flex-direction: column; }
.album .set { flex: 1; min-height: 0; display: grid; gap: 6mm; }
.album figure { display: flex; flex-direction: column; min-height: 0; min-width: 0; text-align: center; }
.album img { flex: 1; min-height: 0; width: 100%; max-height: none; object-fit: contain; object-position: center bottom; }
.album .single img { flex: 0 1 auto; height: auto; }
.album .single figure { justify-content: center; }
figcaption { flex: none; font-size: .85em; line-height: 1.35; margin-top: 1.5mm; }
/* a very long one ends in dots: the photo needs its room */
.shots figcaption, .album figcaption { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 10; overflow: hidden; }
.album figcaption { -webkit-line-clamp: 3; } .album .single figcaption { -webkit-line-clamp: 6; }
.toc div { display: flex; gap: 2mm; align-items: baseline; padding: 1.2mm 0; font-weight: 600; break-inside: avoid; }
.toc div a { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.toc div::after { content: ""; flex: 1; order: 1; border-bottom: 1px dotted #9a8f82; min-width: 8mm; }
.toc .pg { order: 2; }
.toc .part { font-weight: 400; padding: .4mm 0 .4mm 6mm; }
.toc + .about { margin-top: 10mm; }
.pg { font-variant-numeric: tabular-nums; }
.index { columns: ${small ? 2 : 3}; font-size: ${small ? "8pt" : "9pt"}; }
.index div { break-inside: avoid; padding-left: 10px; text-indent: -10px; }
.index .sn { font-weight: 700; padding-top: 7px; break-after: avoid; }
.sources { font-size: .88em; padding-left: 9mm; }
li.cont { list-style: none; }
.sheet { position: relative; width: ${p.w}mm; height: ${p.h - 0.5}mm; overflow: hidden; background: #fff; break-after: page; }
.sheet:last-child { break-after: auto; }
.text { position: absolute; top: ${p.top}mm; left: ${p.inner}mm; width: ${tw}mm; height: ${th}mm; }
.sheet:nth-child(even) .text, .sheet:nth-child(even) .edge { left: ${p.outer}mm; }
.edge { position: absolute; left: ${p.inner}mm; width: ${tw}mm; font-size: 8.5pt; color: #6f655a; }
.head { top: ${p.top * 0.45}mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.foot { bottom: ${p.bottom * 0.42}mm; text-align: center; }
@media screen { body { background: #d9d4cc; } .sheets { display: flex; flex-direction: column; align-items: center; gap: 18px; padding: 18px 0; min-width: ${p.w}mm; } .sheet { flex: none; box-shadow: 0 1px 6px rgb(0 0 0 / .28); } .book { visibility: hidden; } }
`;
}

/** The book as one long text. Chapter i of the parts has the name "c<i>"; one that is nothing has no place in it. pictures: by pictureKey; the cover's among them. */
export function bookHtml(b: Book, parts: (ChapterContent | undefined)[], about: { made: string; pictures?: ReadonlyMap<string, string> }): string {
  const p = bookPage(b), reports = parts.flatMap((c) => (c?.is === "report" ? [c.doc] : []));
  const sources = oneList(reports, parts.some((c) => c?.is === "sources"));
  const plain = writer(about.pictures), cover: Picture | undefined = b.photo ? { mediaId: b.photo, whole: true } : undefined;
  const left = leftOutOf(b, about.made);
  const h1 = (t: string) => `<h1>${esc(t)}</h1>`, inBook = parts.some((c) => c?.is === "contents");
  const figure = (f: BookPhoto, id: string) => `<figure id="${id}">${plain.img({ mediaId: f.mediaId, whole: true }, f.caption) || `<p class="soft">${esc(t_("This photo could not be read."))}</p>`}${f.caption ? `<figcaption>${esc(f.caption)}</figcaption>` : ""}</figure>`;
  const write = (c: ChapterContent, i: number): string => {
    const id = `c${i}`;
    switch (c.is) {
      case "cover": return `<div class="onepage cover">${plain.img(cover)}${b.title ? h1(b.title) : ""}${b.subtitle ? `<p class="sub">${esc(b.subtitle)}</p>` : ""}${b.author ? `<p class="by">${esc(b.author)}</p>` : ""}</div>`;
      case "contents": return `${h1(c.title)}<div class="toc">${parts.map((x, k) => {
        if (!x || x.is === "cover" || x.is === "contents") return "";
        const row = (to: string, text: string, look = "") => `<div${look}><a href="#${to}">${esc(text)}</a>${pages([to])}</div>`;
        return row(`c${k}`, x.title) + (x.is === "report" && x.parts ? x.doc.blocks.map((y, n) => (y.kind === "heading" || y.kind === "portrait" ? row(`c${k}-h${n}`, y.kind === "heading" ? y.text : y.name, ' class="part"') : "")).join("") : "");
      }).join("")}</div><p class="soft about">${esc(left)}</p>`;
      case "sources": return h1(c.title) + (sources.length ? `<ol class="sources">${plain.sources(sources)}</ol>` : `<p class="soft">${esc(t_("No sources are recorded for what is in this book."))}</p>`);
      case "index": { const names = indexHtml(parts.map((x, k) => ({ before: `c${k}`, mentions: x?.is === "report" ? x.doc.mentions ?? [] : x?.is === "photos" || x?.is === "text" ? x.photos.flatMap((f, n) => f.people.map((y) => ({ ...y, anchor: `f${n}` }))) : x?.is === "chart" ? x.people.map((y) => ({ ...y, anchor: "" })) : [] }))); return h1(c.title) + (names ? `<div class="index">${names}</div>` : `<p class="soft">The chapters name no one yet.</p>`); }
      case "chart": {
        const on = chartOnPage(p, c.w, c.h), mm = (n: number) => `${n.toFixed(2)}mm`;
        return `<div class="onepage"><div class="lying" style="width:${mm(on.w)};height:${mm(on.h)}${on.side ? `;transform:translateY(${mm(on.w)}) rotate(-90deg)` : ""}">${h1(c.title)}<img src="${esc(c.src)}" alt="${esc(c.title)}" style="width:${mm(c.w * on.scale)};height:${mm(c.h * on.scale)}"></div></div>`;
      }
      case "text": {
        const shots = c.photos.map((f, n) => figure(f, `${id}-f${n}`)), rows: string[] = [];
        for (let n = 0; n < shots.length; n += c.across) rows.push(`<div class="shots${c.across > 1 ? " two" : ""}">${shots.slice(n, n + c.across).join("")}</div>`);
        const text = topParts(balanced(noteHtml(c.html))), note = c.where ? text.join("") : through(text, rows), all = rows.join("");
        return `${h1(c.title)}<div class="own">${c.where === 1 ? all : ""}<div class="note">${note}</div>${c.where === 2 ? all : ""}</div>`;
      }
      case "photos": {
        const [across, down] = c.per === 1 ? [1, 1] : c.per === 2 ? [1, 2] : c.per === 4 ? [2, 2] : [2, 3], out: string[] = [];
        for (let n = 0; n === 0 || n < c.photos.length; n += c.per) {
          const set = c.photos.slice(n, n + c.per).map((f, k) => figure(f, `${id}-f${n + k}`)).join("");
          out.push(`<div class="onepage album">${n ? "" : h1(c.title)}<div class="set${across === 1 ? " single" : ""}" style="grid-template:repeat(${down},minmax(0,1fr))/repeat(${across},minmax(0,1fr))">${set}</div></div>`);
        }
        return out.join("");
      }
      case "report": {
        const w = writer(about.pictures, `${id}-`), pic = w.img(c.doc.photo, c.doc.title), lead = c.doc.lead.length ? `<p class="lead">${c.doc.lead.map(w.line).join("<br>")}</p>` : "";
        return (pic ? `<header>${pic}<div>${h1(c.title)}${lead}</div></header>` : h1(c.title) + lead) + c.doc.blocks.map((x, n) => (x.kind === "heading" || x.kind === "portrait" ? w.block(x).replace("<h2", `<h2 id="${id}-h${n}"`) : w.block(x))).join("\n");
      }
    }
  };
  const last = parts.findLastIndex((c) => c && c.is !== "cover");
  return `<!DOCTYPE html>
<html lang="${packCode()}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${esc(b.title || t_("Family book"))}</title><style>${REPORT_CSS}${css(p, b.paper)}</style></head><body><div class="book">${
    parts.map((c, i) => (c ? `<section class="chapter" id="c${i}" data-is="${c.is}" data-title="${esc(c.title)}">${write(c, i)}${!inBook && i === last ? `<p class="soft about">${esc(left)}</p>` : ""}</section>` : "")).join("\n")
  }</div></body></html>
`;
}
