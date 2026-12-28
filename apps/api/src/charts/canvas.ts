// What a chart is drawn on: a few shapes, text, pictures and links, written
// as a PDF (vector, text can be searched) or as SVG.

import { deflateSync } from "node:zlib";
import { EDGE, OVERLAP, sheetName, type Sheets } from "@atavus/layout/paper";
import { CP, fontObjects, pieces, utf16, type Font, type Look } from "./letters";

export interface Style { fill?: string; stroke?: string; width?: number; dash?: number }
export interface TextStyle { size: number; color: string; bold?: boolean; italic?: boolean; align?: "left" | "center"; /** See-through: 0-1. */ alpha?: number; /** Turned around the point, clockwise, in radians. */ turn?: number }
export interface Canvas {
  rect(x: number, y: number, w: number, h: number, s: Style): void;
  poly(points: number[], s: Style, closed?: boolean): void;
  text(x: number, y: number, t: string, s: TextStyle): void;
  /** round: the corners on the left, or each of the four. */
  image(jpeg: Buffer, x: number, y: number, w: number, h: number, round?: number | [number, number, number, number]): void;
  /** A rectangle with rounded corners: top left, top right, bottom right, bottom left. */
  round(x: number, y: number, w: number, h: number, r: number | [number, number, number, number], fill: string): void;
  /** A line with rounded corners. */
  line(points: number[], r: number, width: number, color: string): void;
  /** Clicking this goes to that spot. */
  link(x: number, y: number, w: number, h: number, to: { x: number; y: number; w: number; h: number }): void;
}

// Helvetica's letter widths, space to ~ (thousandths of the size)
const REG = "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584".split(" ").map(Number);
const BOLD = "278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584".split(" ").map(Number);
const base = (c: string) => ({ æ: "m", Æ: "M", ø: "o", Ø: "O", "–": "0", "→": "M", "×": "+" })[c] ?? c.normalize("NFD")[0]!;
export function textWidth(t: string, size: number, bold = false): number {
  const own = pieces(t, bold ? "B" : "R");
  if (own) return (own.width * size) / 1000;
  const w = bold ? BOLD : REG;
  let n = 0;
  for (const c of t) n += c === "…" || c === "—" ? 1000 : w[base(c).charCodeAt(0) - 32] ?? 600;
  return (n * size) / 1000;
}
export function fit(t: string, size: number, max: number, bold = false): string {
  if (textWidth(t, size, bold) <= max) return t;
  let s = t;
  while (s && textWidth(`${s}…`, size, bold) > max) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

/** The corners as short straight bits, so a line can be filled as a shape of its own width. */
function strip(p: number[], r: number, width: number): number[] {
  const q: [number, number][] = [[p[0]!, p[1]!]];
  for (let i = 2; i < p.length - 2; i += 2) {
    const [ax, ay, bx, by, cx, cy] = p.slice(i - 2, i + 4) as [number, number, number, number, number, number];
    const n = Math.hypot(ax - bx, ay - by), m = Math.hypot(cx - bx, cy - by), k = Math.min(r, n / 2, m / 2);
    if (k < 0.5) { if (n > 0.01) q.push([bx, by]); continue; }
    const s = [bx + ((ax - bx) / n) * k, by + ((ay - by) / n) * k], e = [bx + ((cx - bx) / m) * k, by + ((cy - by) / m) * k];
    for (let t = 0; t <= 1.001; t += 0.25) q.push([(1 - t) ** 2 * s[0]! + 2 * t * (1 - t) * bx + t * t * e[0]!, (1 - t) ** 2 * s[1]! + 2 * t * (1 - t) * by + t * t * e[1]!]);
  }
  q.push([p.at(-2)!, p.at(-1)!]);
  if (q.length === 2) q.splice(1, 0, [(q[0]![0] + q[1]![0]) / 2, (q[0]![1] + q[1]![1]) / 2]);
  const left: number[] = [], right: number[] = [];
  q.forEach(([x, y], i) => {
    const a = q[Math.max(0, i - 1)]!, b = q[Math.min(q.length - 1, i + 1)]!, n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = (-(b[1] - a[1]) / n) * (width / 2), ny = ((b[0] - a[0]) / n) * (width / 2);
    left.push(x + nx, y + ny); right.unshift(x - nx, y - ny);
  });
  return [...left, ...right];
}
const corners = (r: number | [number, number, number, number]) => (typeof r === "number" ? [r, r, r, r] : r) as [number, number, number, number];

// ---------------------------------------------------------------- PDF

const pdfText = (t: string) => {
  let out = "";
  for (const ch of t.normalize("NFC")) {
    let c = CP[ch] ?? (ch.charCodeAt(0) < 256 ? ch.charCodeAt(0) : 0);
    if (!c) { const b = ch.normalize("NFD").charCodeAt(0); c = b < 256 ? b : 63; }
    out += c === 40 || c === 41 || c === 92 ? `\\${String.fromCharCode(c)}` : String.fromCharCode(c);
  }
  return out;
};
const rgb = (hex: string) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(" ");
const f = (n: number) => String(Math.round(n * 100) / 100);

interface Box { x: number; y: number; w: number; h: number }
/** A page: its size, what is drawn, and the links on it (from and to in points of their pages; page: which it goes to). */
interface PdfPage { w: number; h: number; draw: string; links: { from: Box; page: number; to: Box }[] }

export class PdfCanvas implements Canvas {
  /** What is drawn, each with the part of the chart it covers: a sheet only gets what lies on it. */
  private out: { s: string; x0: number; y0: number; x1: number; y1: number; shape: boolean }[] = [];
  private images: Buffer[] = [];
  private links: { from: Box; to: Box }[] = [];
  /** Fonts that go along, with the letters used of each. */
  private fonts = new Map<Font, { name: string; used: Map<number, string> }>();
  private k: number;
  constructor(readonly w: number, readonly h: number) { this.k = Math.min(1, 14400 / Math.max(w, h)); }
  private put(s: string, x0: number, y0: number, x1: number, y1: number, shape = true) { this.out.push({ s, x0, y0, x1, y1, shape }); }
  private paint(s: Style): string {
    const p: string[] = [];
    if (s.fill) p.push(`${rgb(s.fill)} rg`);
    if (s.stroke) p.push(`${rgb(s.stroke)} RG ${f(s.width ?? 1)} w [${s.dash ? `${s.dash} ${s.dash}` : ""}] 0 d`);
    return p.join(" ");
  }
  /** A text at the size and place that were set. */
  private show(t: string, look: Look, size: number): string {
    const own = pieces(t, look);
    if (!own) return `/${look} ${f(size)} Tf (${pdfText(t)}) Tj`;
    return own.pieces.map((p) => {
      let x = this.fonts.get(p.font);
      if (!x) this.fonts.set(p.font, (x = { name: `L${this.fonts.size}`, used: new Map() }));
      p.glyphs.forEach((g, i) => x.used.set(g, p.letters[i]!));
      return `/${x.name} ${f(size)} Tf <${p.glyphs.map((g) => g.toString(16).padStart(4, "0")).join("")}> Tj`;
    }).join(" ");
  }
  private op = (s: Style) => (s.fill && s.stroke ? "B" : s.fill ? "f" : "S");
  // Viewers draw every stroke at least a pixel wide, which turns a big chart black from
  // afar. Borders and straight lines are filled shapes instead: those fade as they should.
  rect(x: number, y: number, w: number, h: number, s: Style) {
    if (s.fill && s.stroke) {
      const b = s.width ?? 1;
      this.rect(x - b / 2, y - b / 2, w + b, h + b, { fill: s.stroke });
      this.rect(x + b / 2, y + b / 2, w - b, h - b, { fill: s.fill });
      return;
    }
    // a point halfway along the top: a plain rectangle would be snapped to whole pixels
    if (s.stroke) this.put(`${this.paint(s)} ${f(x)} ${f(this.h - y - h)} ${f(w)} ${f(h)} re S`, x, y, x + w, y + h);
    else this.poly([x, y, x + w / 2, y, x + w, y, x + w, y + h, x, y + h], s, true);
  }
  poly(p: number[], s: Style, closed = false): void {
    const [x0, y0, x1, y1] = p as [number, number, number, number], half = (s.width ?? 1) / 2;
    if (p.length === 4 && s.stroke) {
      const n = Math.hypot(x1 - x0, y1 - y0);
      if (!n) return;
      const ax = ((x1 - x0) / n) * half, ay = ((y1 - y0) / n) * half;
      return this.poly([x0 - ax - ay, y0 - ay + ax, (x0 + x1) / 2 - ay, (y0 + y1) / 2 + ax, x1 + ax - ay, y1 + ay + ax, x1 + ax + ay, y1 + ay - ax, x0 - ax + ay, y0 - ay - ax], { fill: s.stroke }, true);
    }
    let d = "", l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (let i = 0; i < p.length; i += 2) {
      const x = p[i]!, y = p[i + 1]!;
      d += `${f(x)} ${f(this.h - y)} ${i ? "l" : "m"} `;
      l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y);
    }
    this.put(`${this.paint(s)} ${d}${closed ? "h " : ""}${this.op(s)}`, l - half, t - half, r + half, b + half);
  }
  text(x: number, y: number, t: string, s: TextStyle) {
    const back = s.align === "center" ? textWidth(t, s.size, s.bold) / 2 : 0, cos = Math.cos(s.turn ?? 0), sin = Math.sin(s.turn ?? 0), at = x - back * cos, down = y - back * sin;
    const n = (v: number) => String(Math.round(v * 1e5) / 1e5);
    const gs = s.alpha ? Math.round(s.alpha * 20) : 0;
    const long = textWidth(t, s.size, s.bold), ex = at + long * cos, ey = down + long * sin;
    this.put(`${gs ? `q /A${gs} gs ` : ""}BT ${rgb(s.color)} rg ${s.turn ? `${n(cos)} ${n(-sin)} ${n(sin)} ${n(cos)} ${f(at)} ${f(this.h - down)} Tm` : `${f(at)} ${f(this.h - y)} Td`} ${this.show(t, s.bold ? "B" : s.italic ? "I" : "R", s.size)} ET${gs ? " Q" : ""}`, Math.min(at, ex) - s.size, Math.min(down, ey) - s.size, Math.max(at, ex) + s.size, Math.max(down, ey) + s.size, false);
  }
  private roundPath(x: number, y: number, w: number, h: number, r: number | [number, number, number, number]): string {
    const [a, b, c, d] = corners(r), H = this.h, k = 0.4477, P = (px: number, py: number) => `${f(px)} ${f(H - py)}`;
    return `${P(x + a, y)} m ${P(x + w - b, y)} l ${b ? `${P(x + w - b * k, y)} ${P(x + w, y + b * k)} ${P(x + w, y + b)} c ` : ""}${P(x + w, y + h - c)} l ${c ? `${P(x + w, y + h - c * k)} ${P(x + w - c * k, y + h)} ${P(x + w - c, y + h)} c ` : ""}${P(x + d, y + h)} l ${d ? `${P(x + d * k, y + h)} ${P(x, y + h - d * k)} ${P(x, y + h - d)} c ` : ""}${P(x, y + a)} l ${a ? `${P(x, y + a * k)} ${P(x + a * k, y)} ${P(x + a, y)} c ` : ""}h`;
  }
  round(x: number, y: number, w: number, h: number, r: number | [number, number, number, number], fill: string) { this.put(`${rgb(fill)} rg ${this.roundPath(x, y, w, h, r)} f`, x, y, x + w, y + h); }
  line(p: number[], r: number, width: number, color: string) { this.poly(strip(p, r, width), { fill: color }, true); }
  image(jpeg: Buffer, x: number, y: number, w: number, h: number, round: number | [number, number, number, number] = 0) {
    this.images.push(jpeg);
    this.put(`q ${round ? `${this.roundPath(x, y, w, h, typeof round === "number" ? [round, 0, 0, round] : round)} W n ` : ""}${f(w)} 0 0 ${f(h)} ${f(x)} ${f(this.h - y - h)} cm /P${this.images.length - 1} Do Q`, x, y, x + w, y + h, false);
  }
  link(x: number, y: number, w: number, h: number, to: { x: number; y: number; w: number; h: number }) {
    this.links.push({ from: { x, y, w, h }, to });
  }
  /** The file: one page as big as the chart, or spread over sheets of paper. */
  done(title: string, sheets?: Sheets): Buffer {
    const parts: Buffer[] = [], at: number[] = [];
    let len = 0;
    const push = (b: Buffer | string) => { const x = typeof b === "string" ? Buffer.from(b, "latin1") : b; parts.push(x); len += x.length; };
    const obj = (n: number, body: string, stream?: Buffer) => {
      at[n] = len;
      push(`${n} 0 obj\n`);
      if (stream) { push(`<<${body}/Length ${stream.length}>>\nstream\n`); push(stream); push("\nendstream"); } else push(body);
      push("\nendobj\n");
    };
    const whole = (b: Box): Box => ({ x: b.x * this.k, y: b.y * this.k, w: b.w * this.k, h: b.h * this.k });
    const pages: PdfPage[] = sheets ? this.onSheets(title, sheets)
      : [{ w: this.w * this.k, h: this.h * this.k, draw: `${this.k.toFixed(6)} 0 0 ${this.k.toFixed(6)} 0 0 cm 1 j 1 J\n${this.out.map((o) => o.s).join("\n")}`, links: this.links.map((l) => ({ from: whole(l.from), page: 0, to: whole(l.to) })) }];
    push("%PDF-1.5\n%\xe2\xe3\xcf\xd3\n");
    // 1 catalogue, 2 pages, 3 what the pages use, 4 title, 5-7 fonts, then the pages (the page itself and what is on it) and pictures
    const page0 = 8, img0 = page0 + 2 * pages.length, font0 = img0 + this.images.length, more = [...this.fonts];
    obj(1, "<</Type/Catalog/Pages 2 0 R/ViewerPreferences<</PrintScaling/None>>>>");
    obj(2, `<</Type/Pages/Kids[${pages.map((_, i) => `${page0 + 2 * i} 0 R`).join(" ")}]/Count ${pages.length}>>`);
    obj(3, `<</Font<</R 5 0 R/B 6 0 R/I 7 0 R${more.map(([, x], i) => `/${x.name} ${font0 + 5 * i} 0 R`).join("")}>>/ExtGState<<${Array.from({ length: 20 }, (_, i) => `/A${i + 1}<</ca ${(i + 1) / 20}>>`).join("")}>>/XObject<<${this.images.map((_, i) => `/P${i} ${img0 + i} 0 R`).join("")}>>>>`);
    obj(4, `<</Title${/^[\x20-\x7e]*$/.test(title) ? `(${pdfText(title)})` : `<feff${utf16(title)}>`}/Creator(Atavus)>>`);
    [["Helvetica"], ["Helvetica-Bold"], ["Helvetica-Oblique"]].forEach(([n], i) => obj(5 + i, `<</Type/Font/Subtype/Type1/BaseFont/${n}/Encoding/WinAnsiEncoding>>`));
    // a box in points from the top left of a page, as a PDF counts: from the bottom
    const box = (b: Box, on: { h: number }) => `${f(b.x)} ${f(on.h - b.y - b.h)} ${f(b.x + b.w)} ${f(on.h - b.y)}`;
    pages.forEach((p, i) => {
      obj(page0 + 2 * i, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${f(p.w)} ${f(p.h)}]/Contents ${page0 + 2 * i + 1} 0 R${p.links.length ? `/Annots[${p.links.map((l) => `<</Type/Annot/Subtype/Link/Border[0 0 0]/Rect[${box(l.from, p)}]/Dest[${page0 + 2 * l.page} 0 R/FitR ${box(l.to, pages[l.page]!)}]>>`).join("")}]` : ""}/Resources 3 0 R>>`);
      obj(page0 + 2 * i + 1, "/Filter/FlateDecode", deflateSync(Buffer.from(p.draw, "latin1")));
    });
    this.images.forEach((b, i) => { const [w, h] = jpegSize(b); obj(img0 + i, `/Type/XObject/Subtype/Image/Width ${w}/Height ${h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode`, b); });
    more.forEach(([font, x], i) => fontObjects(font, x.used, font0 + 5 * i).forEach((o, k) => obj(font0 + 5 * i + k, o.body, o.stream)));
    const n = font0 + 5 * more.length, xref = len;
    push(`xref\n0 ${n}\n0000000000 65535 f \n${Array.from({ length: n - 1 }, (_, i) => `${String(at[i + 1]).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size ${n}/Root 1 0 R/Info 4 0 R>>\nstartxref\n${xref}\n%%EOF\n`);
    return Buffer.concat(parts);
  }

  /** The sheets that have something on them; when there are several, first one that shows how they go together. */
  private onSheets(title: string, s: Sheets): PdfPage[] {
    const E = EDGE, inW = s.w - 2 * E, inH = s.h - 2 * E, grey = "0.45 0.45 0.45";
    const say = (x: number, y: number, t: string, size: number, font: Look = "R", colour = grey) => `BT ${colour} rg ${f(x)} ${f(y)} Td ${this.show(t, font, size)} ET`;
    // the chart moved and scaled so that (left, top), in points from its own corner, comes to (x, y from the top) on the page
    const place = (scale: number, x: number, y: number) => `${scale.toFixed(6)} 0 0 ${scale.toFixed(6)} ${f(x)} ${f(s.h - y - this.h * scale)} cm 1 j 1 J`;
    const several = s.count > 1, made: { col: number; row: number; draw: string }[] = [];
    for (let row = 0; row < s.down; row++) for (let col = 0; col < s.across; col++) {
      // what lies on it, in chart units
      const l = (col * s.stepX - s.x) / s.scale, t = (row * s.stepY - s.y) / s.scale, r = l + inW / s.scale, b = t + inH / s.scale;
      const on = this.out.filter((o) => o.x0 < r && o.x1 > l && o.y0 < b && o.y1 > t);
      // only the strip that is on the next sheet too: not needed
      const ownR = col + 1 < s.across ? l + s.stepX / s.scale : r, ownB = row + 1 < s.down ? t + s.stepY / s.scale : b;
      if (!on.some((o) => o.x0 < ownR && o.y0 < ownB)) continue;
      const draw = [`q ${f(E)} ${f(E)} ${f(inW)} ${f(inH)} re W n ${place(s.scale, E + s.x - col * s.stepX, E + s.y - row * s.stepY)}`, ...on.map((o) => o.s), "Q"];
      if (several) {
        const X0 = E, X1 = s.w - E, Y0 = E, Y1 = s.h - E, gx = X1 - OVERLAP, gy = Y0 + OVERLAP, tick = E * 0.55, m: string[] = [];
        // where to cut: at the corners; where the next sheet goes: dashes in the edge
        if (col) m.push(`${f(X0)} ${f(Y1 + 2)} m ${f(X0)} ${f(Y1 + tick)} l`, `${f(X0)} ${f(Y0 - 2)} m ${f(X0)} ${f(Y0 - tick)} l`);
        if (row) m.push(`${f(X0 - 2)} ${f(Y1)} m ${f(X0 - tick)} ${f(Y1)} l`, `${f(X1 + 2)} ${f(Y1)} m ${f(X1 + tick)} ${f(Y1)} l`);
        draw.push(`${grey} RG 0.6 w [] 0 d ${m.join(" ")} S`);
        const g: string[] = [];
        if (col + 1 < s.across) g.push(`${f(gx)} ${f(Y1 + 2)} m ${f(gx)} ${f(Y1 + tick)} l`, `${f(gx)} ${f(Y0 - 2)} m ${f(gx)} ${f(Y0 - tick)} l`);
        if (row + 1 < s.down) g.push(`${f(X0 - 2)} ${f(gy)} m ${f(X0 - tick)} ${f(gy)} l`, `${f(X1 + 2)} ${f(gy)} m ${f(X1 + tick)} ${f(gy)} l`);
        if (g.length) draw.push(`[2 2] 0 d ${g.join(" ")} S [] 0 d`);
        draw.push(say(E + 12, E - 13, `${sheetName(col, row)}   ${title}`, 8));
      }
      made.push({ col, row, draw: draw.join("\n") });
    }
    // a link goes to the sheet that has the middle of where it leads; a place in the strip two sheets share is on the later one
    const plan = made.length < 2 ? 0 : 1, sheet = new Map(made.map((m, i) => [`${m.col}:${m.row}`, i + plan]));
    const onSheet = (b: Box, col: number, row: number): Box | undefined => {
      const x0 = Math.max(E, E + s.x - col * s.stepX + b.x * s.scale), y0 = Math.max(E, E + s.y - row * s.stepY + b.y * s.scale);
      const x1 = Math.min(s.w - E, E + s.x - col * s.stepX + (b.x + b.w) * s.scale), y1 = Math.min(s.h - E, E + s.y - row * s.stepY + (b.y + b.h) * s.scale);
      return x1 - x0 > 1 && y1 - y0 > 1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : undefined;
    };
    const cell = (at: number, step: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor(at / step)));
    const ends = this.links.flatMap((l) => {
      const col = cell(s.x + (l.to.x + l.to.w / 2) * s.scale, s.stepX, s.across), row = cell(s.y + (l.to.y + l.to.h / 2) * s.scale, s.stepY, s.down);
      const page = sheet.get(`${col}:${row}`), to = onSheet(l.to, col, row);
      return page !== undefined && to ? [{ from: l.from, page, to }] : [];
    });
    const pages = made.map((m) => ({ w: s.w, h: s.h, draw: m.draw, links: ends.flatMap((l) => { const from = onSheet(l.from, m.col, m.row); return from ? [{ ...l, from }] : []; }) }));
    if (made.length < 2) return pages;

    // ---- how they go together
    const text = [
      say(E, s.h - E - 16, title, 16, "B", "0.17 0.14 0.11"),
      ...[
        `${made.length} sheets, ${Math.round(s.cm[0])} × ${Math.round(s.cm[1])} cm when put together.`,
        "1.  Print at actual size (100%), not “fit to page”.",
        "2.  Cut the white edge off the left and top of each sheet, from corner mark to corner mark. The first column keeps its left edge, the top row its top edge.",
        "3.  Glue each sheet over the strip at the right or bottom of the one before it: the dashed marks show where its edge goes.",
      ].flatMap((t) => wrap(t, 9.5, inW)).map((t, i) => say(E, s.h - E - 36 - i * 13.5, t, 9.5, "R", "0.3 0.26 0.22")),
    ];
    const top = E + 36 + (text.length - 1) * 13.5, totalW = s.across * s.stepX + OVERLAP, totalH = s.down * s.stepY + OVERLAP;
    const k = Math.min(inW / totalW, (s.h - top - E) / totalH), x0 = E + (inW - totalW * k) / 2, small = s.scale * k;
    const map = [`q ${place(small, x0 + s.x * k, top + s.y * k)}`, ...this.out.filter((o) => o.shape && Math.max(o.x1 - o.x0, o.y1 - o.y0) * small > 0.6).map((o) => o.s), "Q"];
    const cw = s.stepX * k, ch = s.stepY * k, size = Math.min(16, cw * 0.3, ch * 0.5);
    const grid = made.map(({ col, row }) => {
      const w = col + 1 < s.across ? cw : cw + OVERLAP * k, h = row + 1 < s.down ? ch : ch + OVERLAP * k, x = x0 + col * cw, y = s.h - top - row * ch - h, t = sheetName(col, row), tw = textWidth(t, size, true);
      return `0.18 0.36 0.31 RG 0.7 w ${f(x)} ${f(y)} ${f(w)} ${f(h)} re S q /A16 gs 1 1 1 rg ${f(x + w / 2 - tw / 2 - 3)} ${f(y + h / 2 - size * 0.6)} ${f(tw + 6)} ${f(size * 1.2)} re f Q ${say(x + w / 2 - tw / 2, y + h / 2 - size * 0.36, t, size, "B", "0.18 0.36 0.31")}`;
    });
    return [{ w: s.w, h: s.h, draw: [...map, ...text, ...grid].join("\n"), links: [] }, ...pages];
  }
}
function wrap(t: string, size: number, room: number): string[] {
  const out: string[] = [""];
  for (const w of t.split(" ")) { const next = out.at(-1) ? `${out.at(-1)} ${w}` : w; if (textWidth(next, size) > room && out.at(-1)) out.push(`      ${w}`); else out[out.length - 1] = next; }
  return out;
}
function jpegSize(b: Buffer): [number, number] {
  for (let i = 2; i < b.length; ) {
    const m = b[i + 1]!;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + b.readUInt16BE(i + 2);
  }
  throw new Error("Not a JPEG");
}

// ---------------------------------------------------------------- SVG

/** For text and attributes; characters XML does not allow are dropped. */
const x = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
type Round = number | [number, number, number, number];
export class SvgCanvas implements Canvas {
  private out: string[] = [];
  private clips = 0;
  constructor(readonly w: number, readonly h: number) {}
  private st = (s: Style) => `fill="${s.fill ?? "none"}"${s.stroke ? ` stroke="${s.stroke}" stroke-width="${s.width ?? 1}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ""}` : ""}`;
  rect(a: number, b: number, w: number, h: number, s: Style) { this.out.push(`<rect x="${f(a)}" y="${f(b)}" width="${f(w)}" height="${f(h)}" ${this.st(s)}/>`); }
  poly(p: number[], s: Style, closed = false) { this.out.push(`<${closed ? "polygon" : "polyline"} points="${p.map(f).join(" ")}" ${this.st(s)}/>`); }
  text(a: number, b: number, t: string, s: TextStyle) {
    // centred by the program that shows it, whatever letters it has
    this.out.push(`<text x="${f(a)}" y="${f(b)}"${s.align === "center" ? ' text-anchor="middle"' : ""}${s.turn ? ` transform="rotate(${f((s.turn * 180) / Math.PI)} ${f(a)} ${f(b)})"` : ""} font-size="${f(s.size)}" fill="${s.color}"${s.alpha ? ` opacity="${s.alpha}"` : ""}${s.bold ? ' font-weight="bold"' : ""}${s.italic ? ' font-style="italic"' : ""}>${x(t)}</text>`);
  }
  round(a: number, b: number, w: number, h: number, r: Round, fill: string) { this.out.push(`<path d="${this.d(a, b, w, h, r)}" fill="${fill}"/>`); }
  private d(x: number, y: number, w: number, h: number, r: Round) {
    const [a, b, c, d] = corners(r), arc = (q: number, dx: number, dy: number) => (q ? `a${f(q)} ${f(q)} 0 0 1 ${f(dx)} ${f(dy)}` : "");
    return `M${f(x + a)} ${f(y)}H${f(x + w - b)}${arc(b, b, b)}V${f(y + h - c)}${arc(c, -c, c)}H${f(x + d)}${arc(d, -d, -d)}V${f(y + a)}${arc(a, a, -a)}z`;
  }
  line(p: number[], r: number, width: number, color: string) { this.poly(strip(p, r, width), { fill: color }, true); }
  image(j: Buffer, a: number, b: number, w: number, h: number, round: Round = 0) {
    const id = round ? `c${this.clips++}` : "";
    if (id) this.out.push(`<clipPath id="${id}"><path d="${this.d(a, b, w, h, typeof round === "number" ? [round, 0, 0, round] : round)}"/></clipPath>`);
    this.out.push(`<image x="${f(a)}" y="${f(b)}" width="${f(w)}" height="${f(h)}"${id ? ` clip-path="url(#${id})"` : ""} preserveAspectRatio="none" href="data:image/jpeg;base64,${j.toString("base64")}"/>`);
  }
  link() {}
  done(title: string): string { return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" font-family="Arial, Helvetica, 'Liberation Sans', sans-serif">\n<title>${x(title)}</title>\n${this.out.join("\n")}\n</svg>\n`; }
}
