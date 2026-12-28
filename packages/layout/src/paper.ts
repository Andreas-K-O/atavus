// A chart on paper: on one sheet, or spread over several that are put together.
// The dialog uses it to say how many sheets it takes, the PDF to cut them.

import { inEnglish, msg } from "@atavus/model";
import type { ChartData } from "./chart";
import { fanCell } from "./fan";

const MM = 72 / 25.4;
/** Width and height in points, upright. */
export const PAPERS = [
  { id: "a4", label: "A4", w: 210 * MM, h: 297 * MM },
  { id: "a3", label: "A3", w: 297 * MM, h: 420 * MM },
  { id: "a2", label: "A2", w: 420 * MM, h: 594 * MM },
  { id: "a1", label: "A1", w: 594 * MM, h: 841 * MM },
  { id: "a0", label: "A0", w: 841 * MM, h: 1189 * MM },
  { id: "letter", label: inEnglish(msg("US Letter")) /* not shown as it is: keptWord */, w: 612, h: 792 },
] as const;
/** scale: points on paper per unit of the chart; a name on a card is 13 units high. 0: whatever gets it all on one sheet. */
export const PAPER_SIZES = [
  { id: "one", label: msg("All on one sheet"), scale: 0 },
  { id: "small", label: msg("Small"), scale: 0.46 },
  { id: "medium", label: msg("Medium"), scale: 0.65 },
  { id: "large", label: msg("Large"), scale: 0.95 },
] as const;
export type PaperId = (typeof PAPERS)[number]["id"];
export type PaperSize = (typeof PAPER_SIZES)[number]["id"];

/** Blank edge most printers need, and how much of a sheet is repeated on the next one for gluing. */
export const EDGE = 10 * MM, OVERLAP = 10 * MM;
/** More than this nobody puts together. */
export const MOST_SHEETS = 400;

export interface Sheets {
  /** The sheet as it lies: its width and height in points. */
  w: number; h: number;
  across: number; down: number; count: number;
  scale: number;
  /** From one sheet to the next. */
  stepX: number; stepY: number;
  /** Where the chart begins, from the inside corner of the first sheet: it is in the middle of them all. */
  x: number; y: number;
  /** Letter height of the smallest names in points; the whole in centimetres when put together. */
  name: number; cm: [number, number];
}

/** Letter height of the smallest names: on cards all the same, in a fan those of the outer ring. */
export const smallest = (chart: Pick<ChartData, "fan" | "time">) => (chart.fan ? fanCell(chart.fan, chart.fan.rings.length - 1, 0).size : chart.time ? 12.5 : 13);

export function sheetsFor(chart: Pick<ChartData, "w" | "h" | "fan" | "time">, paper: PaperId, size: PaperSize): Sheets {
  const p = PAPERS.find((x) => x.id === paper)!, want = PAPER_SIZES.find((x) => x.id === size)!.scale;
  const letters = smallest(chart);
  const lay = (w: number, h: number, less: number): Sheets => {
    const inW = w - 2 * EDGE, inH = h - 2 * EDGE, scale = want * less || Math.min(1.5, inW / chart.w, inH / chart.h);
    const stepX = inW - OVERLAP, stepY = inH - OVERLAP, W = chart.w * scale, H = chart.h * scale;
    const across = want ? Math.max(1, Math.ceil((W - OVERLAP) / stepX - 1e-6)) : 1, down = want ? Math.max(1, Math.ceil((H - OVERLAP) / stepY - 1e-6)) : 1;
    return { w, h, across, down, count: across * down, scale, stepX, stepY, x: (across * stepX + OVERLAP - W) / 2, y: (down * stepY + OVERLAP - H) / 2, name: letters * scale, cm: [W / MM / 10, H / MM / 10] };
  };
  // upright or on its side, and up to an eighth smaller: whichever takes the fewest sheets, then the largest
  const wide = chart.w > chart.h, ways = [1, 0.97, 0.94, 0.91, 0.88].flatMap((k) => (wide ? [lay(p.h, p.w, k), lay(p.w, p.h, k)] : [lay(p.w, p.h, k), lay(p.h, p.w, k)]));
  return ways.reduce((best, s) => (s.count < best.count || (s.count === best.count && s.scale > best.scale + 1e-9) ? s : best));
}

/** Pixels per unit of the chart. */
export const IMAGE_SIZES = [
  { id: "small", label: msg("Small"), scale: 0.75 },
  { id: "medium", label: msg("Medium"), scale: 1.5 },
  { id: "large", label: msg("Large"), scale: 3 },
] as const;
export type ImageSize = (typeof IMAGE_SIZES)[number]["id"];
/** What browsers can still make an image of: pixels along a side, and in all. */
const SIDE = 16000, PIXELS = 120e6;
/** An image of a chart, no larger than can be made. */
export function imageFor(chart: Pick<ChartData, "w" | "h" | "fan" | "time">, size: ImageSize): { w: number; h: number; scale: number; /** Not as large as asked for. */ less: boolean; name: number } {
  const want = IMAGE_SIZES.find((x) => x.id === size)!.scale, scale = Math.min(want, SIDE / chart.w, SIDE / chart.h, Math.sqrt(PIXELS / (chart.w * chart.h)));
  return { w: Math.max(1, Math.floor(chart.w * scale)), h: Math.max(1, Math.floor(chart.h * scale)), scale, less: scale < want, name: smallest(chart) * scale };
}

/** The name of a sheet: columns A, B… Z, AA…, rows from 1. */
export function sheetName(col: number, row: number): string {
  let s = "";
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return `${s}${row + 1}`;
}
