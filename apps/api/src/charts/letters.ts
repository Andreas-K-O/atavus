// Letters for the PDFs. The fonts every PDF reader has only cover Western
// Europe, so a text with others in it (Łódź, Αθήνα, Москва) is written with a
// font that goes along in the file: IBM Plex Sans, which the app has already.
// It comes in parts, one for each script, and only those used are put in.
// Not in it: Hebrew, Arabic, and the scripts of South and East Asia.

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
// in the project, and beside the program where that is put together into a few files (portable/pack.mjs)
const FOLDER = existsSync(at("./letters/")) ? at("./letters/") : at("../../../web/node_modules/@fontsource/ibm-plex-sans/files/");
const PARTS = ["latin", "latin-ext", "cyrillic", "cyrillic-ext", "greek", "vietnamese"];
const LOOKS = { R: "400-normal", B: "600-normal", I: "400-italic" } as const;
export type Look = keyof typeof LOOKS;

export interface Font { name: string; /** From a letter to its number in the font. */ glyph: Map<number, number>; /** In thousandths of the size. */ width: number[]; box: number[]; up: number; down: number; slant: number; file: Buffer }

/** A .woff is the font with each of its tables pressed together. */
function unpack(woff: Buffer): { tables: Map<string, Buffer>; file: Buffer } {
  const n = woff.readUInt16BE(12), tables = new Map<string, Buffer>(), sums = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const o = 44 + 20 * i, tag = woff.toString("latin1", o, o + 4), from = woff.readUInt32BE(o + 4), packed = woff.readUInt32BE(o + 8), size = woff.readUInt32BE(o + 12), raw = woff.subarray(from, from + packed);
    tables.set(tag, packed < size ? inflateSync(raw) : raw); sums.set(tag, woff.readUInt32BE(o + 16));
  }
  const keep = [...tables.keys()].filter((t) => /^(cmap|cvt |fpgm|glyf|head|hhea|hmtx|loca|maxp|prep)$/.test(t)).sort(), power = 2 ** Math.floor(Math.log2(keep.length));
  const head = Buffer.alloc(12 + 16 * keep.length), body: Buffer[] = [];
  head.writeUInt32BE(0x00010000, 0); head.writeUInt16BE(keep.length, 4); head.writeUInt16BE(power * 16, 6); head.writeUInt16BE(Math.log2(power), 8); head.writeUInt16BE((keep.length - power) * 16, 10);
  let to = head.length;
  keep.forEach((tag, i) => {
    const t = tables.get(tag)!, o = 12 + 16 * i, whole = Buffer.alloc(Math.ceil(t.length / 4) * 4);
    t.copy(whole); body.push(whole);
    head.write(tag, o, "latin1"); head.writeUInt32BE(sums.get(tag)!, o + 4); head.writeUInt32BE(to, o + 8); head.writeUInt32BE(t.length, o + 12);
    to += whole.length;
  });
  return { tables, file: Buffer.concat([head, ...body]) };
}

/** Which letters are in it, from its table of them (the kinds 4 and 12). */
function lettersIn(cmap: Buffer): Map<number, number> {
  const out = new Map<number, number>();
  for (let i = 0; i < cmap.readUInt16BE(2); i++) {
    const t = cmap.subarray(cmap.readUInt32BE(4 + 8 * i + 4)), kind = t.readUInt16BE(0);
    if (kind === 12) {
      for (let g = 0; g < t.readUInt32BE(12); g++) { const o = 16 + 12 * g, a = t.readUInt32BE(o), b = t.readUInt32BE(o + 4), id = t.readUInt32BE(o + 8); for (let c = a; c <= b; c++) out.set(c, id + c - a); }
    } else if (kind === 4) {
      const n = t.readUInt16BE(6), ends = 14, starts = 16 + n, deltas = starts + n, offsets = deltas + n;
      for (let s = 0; s < n; s += 2) {
        const a = t.readUInt16BE(starts + s), b = t.readUInt16BE(ends + s), delta = t.readUInt16BE(deltas + s), offset = t.readUInt16BE(offsets + s);
        for (let c = a; c <= b && c < 0xffff; c++) {
          const id = offset ? t.readUInt16BE(offsets + s + offset + 2 * (c - a)) : c;
          if (id || !offset) { const g = (id + delta) & 0xffff; if (g) out.set(c, g); }
        }
      }
    }
  }
  return out;
}

function read(file: string, name: string): Font {
  const { tables, file: whole } = unpack(readFileSync(file)), head = tables.get("head")!, hhea = tables.get("hhea")!, hmtx = tables.get("hmtx")!, glyphs = tables.get("maxp")!.readUInt16BE(4), wide = hhea.readUInt16BE(34);
  const k = 1000 / head.readUInt16BE(18), of = (v: number) => Math.round(v * k);
  return {
    name, file: whole, glyph: lettersIn(tables.get("cmap")!), width: Array.from({ length: glyphs }, (_, g) => of(hmtx.readUInt16BE(4 * Math.min(g, wide - 1)))),
    box: [36, 38, 40, 42].map((o) => of(head.readInt16BE(o))), up: of(hhea.readInt16BE(4)), down: of(hhea.readInt16BE(6)), slant: 0,
  };
}

const made = new Map<Look, Font[]>();
function fonts(look: Look): Font[] {
  let all = made.get(look);
  if (!all) made.set(look, (all = PARTS.flatMap((part) => { const f = `${FOLDER}ibm-plex-sans-${part}-${LOOKS[look]}.woff`; return existsSync(f) ? [{ ...read(f, `${{ R: "AAAAAA", B: "BBBBBB", I: "CCCCCC" }[look]}+IBMPlexSans-${part}-${look}`), slant: look === "I" ? -12 : 0 }] : []; }))); // not shown
  return all;
}

/** Letters Helvetica has in a PDF, apart from those below 256. */
export const CP: Record<string, number> = { "€": 128, "…": 133, "–": 150, "—": 151, "‘": 145, "’": 146, "“": 147, "”": 148, "•": 149, "Š": 138, "š": 154, "Ž": 142, "ž": 158, "Œ": 140, "œ": 156 };
const western = (ch: string) => ch.charCodeAt(0) < 128 || (ch.charCodeAt(0) >= 160 && ch.charCodeAt(0) < 256) || ch in CP;

export interface Piece { font: Font; glyphs: number[]; letters: string[] }
const kept = new Map<string, { pieces: Piece[]; width: number } | undefined>();
/** How to write a text in the font that goes along; undefined when Helvetica can, or nothing here can. The whole text, so that a name isn't in two fonts. */
export function pieces(text: string, look: Look): { pieces: Piece[]; width: number } | undefined {
  let plain = true;
  for (let i = 0; i < text.length && plain; i++) plain = text.charCodeAt(i) < 128; // most of them
  if (plain) return undefined;
  const t = text.normalize("NFC"), chars = [...t];
  if (chars.every(western)) return undefined;
  const key = look + t, had = kept.get(key);
  if (had || kept.has(key)) return had;
  const all = fonts(look), out: Piece[] = [];
  const find = (ch: string) => { for (const font of all) { const g = font.glyph.get(ch.codePointAt(0)!); if (g) return { font, g, ch }; } return undefined; };
  let width = 0, others = 0;
  for (const ch of chars) {
    const x = find(ch) ?? find(ch.normalize("NFD")[0]!) ?? find("?");
    if (!x) { others = 0; break; }
    if (!western(ch) && x.ch !== "?") others++;
    const last = out.at(-1), p = last?.font === x.font ? last : (out.push({ font: x.font, glyphs: [], letters: [] }), out.at(-1)!);
    p.glyphs.push(x.g); p.letters.push(x.ch); width += x.font.width[x.g] ?? 0;
  }
  const r = others ? { pieces: out, width } : undefined;
  if (kept.size > 20_000) kept.clear();
  kept.set(key, r);
  return r;
}

const hex = (n: number) => n.toString(16).padStart(4, "0");
export const utf16 = (s: string) => Buffer.from(s, "utf16le").swap16().toString("hex");
/** The five objects of a font in a PDF, the first of which is the one to name; `n` is its number. */
export function fontObjects(f: Font, used: Map<number, string>, n: number): { body: string; stream?: Buffer }[] {
  const ids = [...used].sort(([a], [b]) => a - b), chunks = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(100 * i, 100 * i + 100));
  const map = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Letters def /CMapType 2 def 1 begincodespacerange <0000> <ffff> endcodespacerange\n${chunks.map((c) => `${c.length} beginbfchar\n${c.map(([g, ch]) => `<${hex(g)}> <${utf16(ch)}>`).join("\n")}\nendbfchar`).join("\n")}\nendcmap CMapName currentdict /CMap defineresource pop end end`; // not shown
  return [
    { body: `<</Type/Font/Subtype/Type0/BaseFont/${f.name}/Encoding/Identity-H/DescendantFonts[${n + 1} 0 R]/ToUnicode ${n + 4} 0 R>>` },
    { body: `<</Type/Font/Subtype/CIDFontType2/BaseFont/${f.name}/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)/Supplement 0>>/CIDToGIDMap/Identity/DW 600/W[${ids.map(([g]) => `${g}[${f.width[g] ?? 600}]`).join("")}]/FontDescriptor ${n + 2} 0 R>>` },
    { body: `<</Type/FontDescriptor/FontName/${f.name}/Flags ${f.slant ? 68 : 4}/FontBBox[${f.box.join(" ")}]/ItalicAngle ${f.slant}/Ascent ${f.up}/Descent ${f.down}/CapHeight 698/StemV 80/FontFile2 ${n + 3} 0 R>>` },
    { body: `/Filter/FlateDecode/Length1 ${f.file.length}`, stream: deflateSync(f.file) },
    { body: "/Filter/FlateDecode", stream: deflateSync(Buffer.from(map, "latin1")) },
  ];
}
