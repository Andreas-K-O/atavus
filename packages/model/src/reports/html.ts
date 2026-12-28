// A report as one web page: shown in the app, printed from there (or saved as
// a PDF by the print window), or kept as a file that opens anywhere.

import { t, packCode } from "../words";
import { pictureKey, type Block, type Cell, type Line, type Picture, type ReportDoc, type ReportSource } from "./doc";

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const VOID = new Set(["br", "hr"]);

/** Safe note HTML with every tag closed, and none closed that was not opened: a note must not break out of its place. */
export function balanced(html: string): string {
  const open: string[] = [];
  const out = html.replace(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>/gi, (tag, closing: string, name: string) => {
    if (VOID.has(name)) return tag;
    if (!closing) { open.push(name); return tag; }
    const i = open.lastIndexOf(name);
    return i < 0 ? "" : open.splice(i).reverse().map((n) => `</${n}>`).join("");
  });
  return out + open.reverse().map((n) => `</${n}>`).join("");
}

/** How everything in a report looks, whatever it is printed on. */
export const REPORT_CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; background: #fff; color: #2b2622; font: 14px/1.45 "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif; overflow-wrap: anywhere; }
main { max-width: 820px; margin: 0 auto; padding: 40px 44px 56px; }
h1, h2 { font-family: Georgia, "Times New Roman", serif; font-weight: 600; line-height: 1.2; margin: 0; }
h1 { font-size: 30px; }
h2 { font-size: 18px; margin: 28px 0 8px; padding-bottom: 5px; border-bottom: 1px solid #b9ab97; break-after: avoid; }
h1 small, h2 small { font-size: .72em; font-weight: 400; color: #6f655a; margin-left: .5em; white-space: nowrap; }
.kind { color: #2f5d50; font-size: 12px; font-weight: 600; margin: 0 0 6px; }
header { display: flex; gap: 22px; align-items: center; }
header img { width: 112px; height: 112px; object-fit: cover; border-radius: 6px; flex: none; }
.with { display: flex; gap: 12px; align-items: flex-end; }
.with img { width: 56px; height: 56px; object-fit: cover; border-radius: 4px; }
p { margin: 0 0 8px; }
.soft { color: #6f655a; }
.lead { margin-top: 6px; }
table { width: 100%; border-collapse: collapse; }
td, th { text-align: left; vertical-align: top; padding: 5px 14px 5px 0; }
td:last-child, th:last-child { padding-right: 0; }
tr + tr td, thead + tbody td { border-top: 1px solid #e6ddd0; }
th { font-size: 12px; font-weight: 600; color: #6f655a; }
tr { break-inside: avoid; }
.facts { table-layout: fixed; }
.facts td:nth-child(-n+2):not(:last-child) { width: 20%; }
.grid td:nth-child(n+3), .grid th:nth-child(n+3) { width: 22%; }
.grid td:first-child { white-space: nowrap; width: 1%; }
sup { font-size: 10px; line-height: 0; margin-left: 2px; font-weight: 400; }
a { color: #2f5d50; }
sup a { text-decoration: none; }
.entry { display: flex; gap: 12px; margin-top: 16px; break-inside: avoid; }
.entry img { width: 52px; height: 52px; object-fit: cover; border-radius: 4px; flex: none; }
.entry p { margin: 2px 0 6px; }
.entry a, .grid a, .index a { text-decoration: none; }
.entry + .inset, p.inset + .inset { break-before: avoid; }
.inset .grid td:nth-child(n+3), .inset .grid th:nth-child(n+3) { width: 29%; }
.entry:target { background: #e4ece8; outline: 6px solid #e4ece8; }
h3 { font: 600 15px/1.3 Georgia, "Times New Roman", serif; margin: 0; }
h3 small { font: 400 13px "Segoe UI", Arial, sans-serif; color: #6f655a; margin-left: .4em; }
h3 .n { font: 600 14px "Segoe UI", Arial, sans-serif; color: #2f5d50; margin-right: .3em; }
.inset { margin-left: 24px; }
.wide.inset { margin-bottom: 10px; }
.days td:first-child { width: 34px; } .days td:nth-child(3) { width: 60px; } .days td:nth-child(4) { width: 190px; }
.numbers td, .numbers th { text-align: right; padding-right: 18px; vertical-align: bottom; font-variant-numeric: tabular-nums; }
.numbers td:first-child, .numbers th:first-child { text-align: left; white-space: nowrap; }
.numbers th { overflow-wrap: normal; padding-left: 0; }
.records td:first-child { width: 110px; }
.list { table-layout: fixed; } .list td, .list th { padding-right: 10px; } .fill td { height: 40px; } .fill tr:last-child td { border-bottom: 1px solid #e6ddd0; }
.form { table-layout: fixed; } .form td { height: 34px; vertical-align: bottom; padding: 4px 10px 3px 0; border: 0; } .form tr + tr td { border: 0; }
.form td:nth-child(odd) { width: 13%; } .form td:nth-child(even) { border-bottom: 1px solid #b9ab97; padding-right: 0; } .form td:nth-child(3) { padding-left: 14px; }
.write { break-inside: avoid; margin: 14px 0 20px; } .write p { margin: 0; } .write div { height: 34px; border-bottom: 1px solid #b9ab97; }
.bars { break-inside: avoid; table-layout: fixed; margin-bottom: 14px; }
.bars td, .bars tr + tr td { border: 0; padding: 2px 12px 2px 0; vertical-align: middle; line-height: 1.3; }
.bars td:first-child { width: 32%; } .bars td:last-child { width: 118px; font-variant-numeric: tabular-nums; }
.bars div { height: 11px; background: #5d8a7a; border-radius: 0 3px 3px 0; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
.index { columns: 3; column-gap: 24px; font-size: 12px; }
.index p { break-inside: avoid-column; margin: 0 0 8px; }
.note + .note { border-top: 1px solid #e6ddd0; padding-top: 8px; }
.note h1, .note h2, .note h3, .note h4, .note h5, .note h6 { font: 600 14px/1.4 inherit; font-size: 14px; border: 0; padding: 0; margin: 10px 0 4px; }
.note pre { white-space: pre-wrap; font: inherit; }
.photos { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; align-items: end; }
figure { margin: 0; break-inside: avoid; }
figure img { display: block; max-width: 100%; max-height: 260px; }
figcaption { font-size: 12px; color: #6f655a; margin-top: 4px; }
.sources { margin: 0; padding-left: 28px; font-size: 13px; }
.sources li { padding: 2px 0 2px 4px; }
.sources li:target { background: #e4ece8; }
.sources q { display: block; quotes: none; color: #6f655a; margin-top: 2px; }
footer { margin-top: 28px; padding-top: 8px; border-top: 1px solid #b9ab97; font-size: 12px; color: #6f655a; }
`;
const PAGE = `@media (max-width: 600px) { main { padding: 22px 18px 40px; } header { flex-wrap: wrap; } .photos { grid-template-columns: 1fr 1fr; } .index { columns: 1; } .inset { margin-left: 0; } .wide { overflow-x: auto; } .grid, .list { min-width: 520px; } }
@page { margin: 16mm 16mm 18mm; @bottom-right { content: counter(page) " / " counter(pages); font: 9pt "Segoe UI", Arial, sans-serif; color: #6f655a; } }
@media print { body { font-size: 10.5pt; } main { max-width: none; padding: 0; } h1 { font-size: 22pt; } h2 { font-size: 13pt; margin: 15pt 0 5pt; } td, th { padding-top: 3pt; padding-bottom: 3pt; } footer { margin-top: 12pt; } a { color: inherit; } p, li { orphans: 3; widows: 3; } }
`;

/** On paper lying on its side. */
const SIDE = "@page { size: landscape; } main { max-width: 1120px; }\n";

/** Writes the parts of a report. before: put before every name to link to, so several reports can share a page; sources keep their numbers. */
export function writer(pictures?: ReadonlyMap<string, string>, before = "") {
  const to = (name: string) => esc(before + name);
  const cites = (ns?: number[]) => (ns?.length ? `<sup>${ns.map((n) => `<a href="#s${n}">${n}</a>`).join(", ")}</sup>` : "");
  const link = (l: { text: string; goto?: string }) => (l.goto ? `<a href="#${to(l.goto)}">${esc(l.text)}</a>` : esc(l.text));
  const line = (l: Line) => { const t = `${l.anchor ? `<span id="${to(l.anchor)}">${esc(l.text)}</span>` : esc(l.text)}${l.link ? link(l.link) : ""}${cites(l.cites)}`; return l.look === "strong" ? `<b>${t}</b>` : l.look === "soft" ? `<span class="soft">${t}</span>` : t; };
  const cell = (c: Cell) => c.filter((l) => l.text || l.link || l.cites?.length).map((l) => `<div>${line(l)}</div>`).join("");
  const img = (p: Picture | undefined, alt = "") => { const src = p && pictures?.get(pictureKey(p)); return src ? `<img src="${esc(src)}" alt="${esc(alt)}">` : ""; };
  const heading = (tag: string, text: string, soft?: string) => `<${tag}>${esc(text)}${soft ? ` <small>${esc(soft)}</small>` : ""}</${tag}>`;
  const block = (b: Block): string => {
    switch (b.kind) {
      case "heading": { const pic = img(b.photo, b.text), t = heading("h2", b.text, b.soft); return pic ? t.replace(/^<h2>/, `<h2 class="with">${pic}<span>`).replace(/<\/h2>$/, "</span></h2>") : t; }
      case "lines": return `<p${b.inset ? ' class="inset"' : ""}>${b.lines.map(line).join("<br>")}</p>`;
      case "table": return `<div class="wide${b.inset ? " inset" : ""}"><table class="${b.look}${b.fill ? " fill" : ""}">${b.widths ? `<colgroup>${b.widths.map((w) => `<col style="width:${((100 * w) / b.widths!.reduce((x, y) => x + y, 0)).toFixed(1)}%">`).join("")}</colgroup>` : ""}${b.head ? `<thead><tr>${b.head.map((x) => `<th>${esc(x)}</th>`).join("")}</tr></thead>` : ""}<tbody>${b.rows.map((r) => `<tr>${r.map((c) => `<td>${cell(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
      case "write": return `<div class="write"><p>${esc(b.label)}</p>${"<div></div>".repeat(b.lines)}</div>`;
      case "entry": return `<section class="entry" id="${to(`p${b.number}`)}">${img(b.photo, b.name)}<div>${heading("h3", b.name, b.soft).replace("<h3>", `<h3><span class="n">${esc(b.number)}</span> `)}${b.lines.length ? `<p>${b.lines.map(line).join("<br>")}</p>` : ""}</div></section>`;
      case "portrait": return `<section class="portrait${b.apart ? " apart" : ""}">${img(b.photo, b.name)}<div>${heading("h2", b.name, b.soft)}${b.lines.length ? `<p>${b.lines.map(line).join("<br>")}</p>` : ""}</div></section>`;
      case "bars": { const most = b.most ?? Math.max(1, ...b.rows.map((r) => r.value)); return `<table class="bars"><tbody>${b.rows.map((r) => `<tr><td>${esc(r.label)}</td><td><div style="width:${Math.max(r.value ? 0.5 : 0, Math.min(100, (100 * r.value) / most)).toFixed(1)}%"></div></td><td>${esc(r.text)}</td></tr>`).join("")}</tbody></table>`; }
      case "index": return `<div class="index">${b.groups.map((g) => `<p><b>${esc(g.surname)}</b>${g.names.map((n) => `<br>${esc(n.given)}${n.years ? ` <span class="soft">${esc(n.years)}</span>` : ""} ${link({ text: n.number, goto: `p${n.number}` })}`).join("")}</p>`).join("")}</div>`;
      case "note": return `<div class="note">${b.label ? `<p class="soft">${esc(b.label)}</p>` : ""}${balanced(b.html)}</div>`;
      case "photos": { const f = b.items.map((p) => [img({ mediaId: p.mediaId, whole: true }, p.caption), p.caption]).filter(([i]) => i); return f.length ? `<div class="photos">${f.map(([i, c]) => `<figure>${i}${c ? `<figcaption>${esc(c)}</figcaption>` : ""}</figure>`).join("")}</div>` : `<p class="soft">The photos could not be read.</p>`; }
    }
  };
  const sources = (all: ReportSource[]) => all.map((s, i) => `<li id="s${i + 1}">${s.author ? `${esc(s.author)}. ` : ""}<i>${esc(s.title)}</i>${s.rest ? `. ${esc(s.rest)}` : ""}${s.text ? `<q>${esc(s.text)}</q>` : ""}</li>`).join("");
  return { img, block, heading, line, sources };
}

/** kind: what sort of report. pictures: the loaded photos by pictureKey, as addresses with the data in them. */
export function reportHtml(doc: ReportDoc, about: { kind: string; made: string; pictures?: ReadonlyMap<string, string> }): string {
  const { img, block, heading: h, line, sources: list } = writer(about.pictures);
  const sources = list(doc.sources);
  return `<!DOCTYPE html>
<html lang="${packCode()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${esc(`${about.kind}: ${doc.title}`)}</title><style>${REPORT_CSS}${PAGE}${doc.side ? SIDE : ""}</style></head><body><main>
<header>${img(doc.photo, doc.title)}<div><p class="kind">${esc(about.kind)}</p>${h("h1", doc.title, doc.soft)}${doc.lead.length ? `<p class="lead">${doc.lead.map(line).join("<br>")}</p>` : ""}</div></header>
${doc.blocks.map(block).join("\n")}
${sources ? `<h2>${esc(t("Sources"))}</h2><ol class="sources">${sources}</ol>` : ""}
<footer>${[about.made, ...doc.leftOut].map(esc).join(" ")}</footer>
</main></body></html>
`;
}

/** Every photo a report shows; size: pixels along the longest side. */
export function picturesOf(doc: ReportDoc): (Picture & { size: number })[] {
  const out = doc.photo ? [{ ...doc.photo, size: 320 }] : [];
  for (const b of doc.blocks) {
    if (b.kind === "heading" && b.photo) out.push({ ...b.photo, size: 256 });
    if (b.kind === "entry" && b.photo) out.push({ ...b.photo, size: 128 });
    if (b.kind === "portrait" && b.photo) out.push({ ...b.photo, size: 640 });
    if (b.kind === "photos") out.push(...b.items.map((p) => ({ mediaId: p.mediaId, size: 800, whole: true as const })));
  }
  return out;
}
