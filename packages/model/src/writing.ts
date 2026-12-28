// How a tree wants things written and read: its way of writing dates, and its
// country (locale.ts). The page shows one tree and sets it once. The server
// has several trees open at the same time, so it says for each request which
// one counts (writingFrom); nothing here may be kept between requests. The
// language of the words is that of the reader, not of the tree (words.ts).

import type { Pack } from "./words";

export const DATE_FORMATS = {
  short: "12 Mar 1850", long: "12 March 1850", monthShort: "Mar 12, 1850", monthLong: "March 12, 1850",
  dotted: "12.03.1850", slashed: "12/03/1850", monthSlashed: "03/12/1850", iso: "1850-03-12",
} as const;
export type DateFormat = keyof typeof DATE_FORMATS;

export interface Writing {
  readonly dates: DateFormat;
  /** Two letters, or "" when not known. */ readonly country: string;
  readonly language: string;
  /** The language the months are written in; "" is English. */ readonly months: string;
  /** The words, of the reader; none: English. */ readonly pack?: Pack;
  /** The language dates are typed in, when what is written is in another. */ readonly typed?: string;
  /** Made when first sorted with. */ collator?: Intl.Collator;
}

export function makeWriting(dates: DateFormat, country: string, months = ""): Writing {
  let language = "en";
  try { if (country) language = new Intl.Locale(`und-${country}`).maximize().language; } catch { /* not a code: English */ }
  return { dates, country, language, months };
}

let own = makeWriting("short", ""), find: (() => Writing | undefined) | undefined, english: Writing | undefined;
/** What counts right now. */
export const writing = (): Writing => english ?? find?.() ?? own;
/** For what is kept for everyone, such as the history: in English, whoever asks; a date someone types is still read as they write it. Not for anything that waits. */
export function asEnglish<T>(fn: () => T): T {
  const was = english, w = writing();
  if (!w.pack) return fn();
  english = { ...w, pack: undefined, typed: w.months || w.pack.code };
  try { return fn(); } finally { english = was; }
}
/** Look it up instead of having one for the whole program. */
export function writingFrom(f: () => Writing | undefined) { find = f; }

/** Set for the whole program (the page, tests). */
export function setDateFormat(f: DateFormat) { own = { ...makeWriting(f, own.country, own.months), pack: own.pack }; }
export function setTreeCountry(code: string) { own = { ...makeWriting(own.dates, code, own.months), pack: own.pack }; }
export function setMonthNames(language: string) { own = { ...makeWriting(own.dates, own.country, language), pack: own.pack }; }
/** The words of the page; nothing: English. */
export function setPack(pack: Pack | undefined) { own = { ...own, pack }; }
/** The language months are written in: the tree's own choice, else that of the reader. "" is English. */
export const monthLanguage = () => { const w = writing(); return w.months || (w.pack?.code ?? ""); };
export const typedLanguage = () => writing().typed ?? monthLanguage();
