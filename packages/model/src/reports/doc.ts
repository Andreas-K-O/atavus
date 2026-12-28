// What a report holds, whatever it is about: headings, tables, notes, photos
// and numbered sources. A report only says what goes in; html.ts makes the
// pages, so they all look alike.

import type { Id } from "../tree";

/** A line of text, with the numbers of its sources after it. */
export interface Line {
  text: string;
  /** After the text; goto: the entry it leads to ("p12"). */
  link?: { text: string; goto?: string };
  /** Links to this name lead to this line. */
  anchor?: string;
  cites?: number[];
  look?: "soft" | "strong";
}
export type Cell = Line[];
/** A photo, or the part of it that shows the person (percent: left, top, right, bottom). */
export interface Picture { mediaId: Id; region?: [number, number, number, number]; /** All of it, not cut to a square: loaded apart, and larger. */ whole?: true }
/** What a picture is called in the list of loaded ones. */
export const pictureKey = (p: Picture) => `${p.mediaId} ${p.region ?? ""}${p.whole ? " whole" : ""}`;

export type Block =
  | { kind: "heading"; text: string; soft?: string; photo?: Picture }
  | { kind: "lines"; lines: Line[]; inset?: true }
  /** Someone with a number; what follows with inset belongs to them. */
  | { kind: "entry"; number: string; name: string; soft?: string; photo?: Picture; lines: Line[] }
  /** Someone with a large photo beside what is said. apart: on a new page. */
  | { kind: "portrait"; name: string; soft?: string; photo?: Picture; lines: Line[]; apart?: true }
  /** most: how much a full bar is; without, the largest value. */
  | { kind: "bars"; rows: { label: string; value: number; text: string }[]; most?: number }
  | { kind: "index"; groups: { surname: string; names: IndexName[] }[] }
  /** facts: when, what, details, without a head. grid: columns with a head. list: as many columns as one likes, with their widths beside each other's. form: what is asked and what is known, twice; fill: with room to write in. */
  | { kind: "table"; look: "facts" | "grid" | "days" | "numbers" | "records" | "list" | "form"; head?: string[]; widths?: number[]; fill?: true; rows: Cell[][]; inset?: true }
  /** Lines to write on, by hand. */
  | { kind: "write"; label: string; lines: number }
  /** html: made safe by noteHtml. */
  | { kind: "note"; label?: string; html: string }
  | { kind: "photos"; items: (Picture & { caption: string })[] };

export interface IndexName { given: string; years: string; number: string }

/** A place in a report where someone is named; the name as an index has it. */
export interface Mention { id: Id; anchor: string; given: string; surname: string; years: string }

export interface ReportDoc {
  title: string;
  /** Next to the title: the years. */
  soft?: string;
  photo?: Picture;
  /** For paper on its side. */
  side?: true;
  lead: Line[];
  blocks: Block[];
  /** In the order of their numbers. */
  sources: ReportSource[];
  /** Said at the end: what was left out. */
  leftOut: string[];
  /** Who is named where: for the index of a book. */
  mentions?: Mention[];
}
export interface ReportSource { author?: string; title: string; rest: string; /** The words of the source. */ text?: string }
