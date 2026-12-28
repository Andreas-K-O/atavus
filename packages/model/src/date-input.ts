// Dates as people type them, turned into a DateValue. Forgiving: words in many
// languages (date-words.ts), GEDCOM form, ISO and dotted dates all work.
//   12 Mar 1850 · 12 mars 1850 · 12 de marzo de 1850 · 1850. március 12.
//   12.03.1850 · 12.III.1850 · 1850-03-12 · 1850年3月12日 · Mar 1850 · 1850
//   abt 1850 · ca. 1850 · ~1850 · est 1850 · calc 1850 · około 1850
//   bef 1900 · før 1900 · vor 1900 · aft 1900 · etter 1900 · après 1900
//   between 1850 and 1855 · zwischen 1850 und 1855 · 1850–1855
//   from 1850 to 1855 · fra 1850 til 1855 · from 1850 · to 1855
// 3/4/1850 is 3 April, but March 4 in a tree mostly from the United States.
//   3 Tishri 5610 · 18 Brumaire an VIII · 5 Ramadan 1266 · 12 Mar 1700 (Julian)
// Anything else is kept as a text date (mod "text"), and `understood` is false.

import { daysIn, monthsIn, monthToken, readCalendar } from "./calendars";
import { gedcomDateText, sortKey } from "./dates";
import { EMPTY_WORDS, foldWord, joinMonths, MOD_TAILS, MOD_WORDS, monthOf as wordMonth, RANGES, romanMonth } from "./date-words";
import { monthFirst } from "./locale";
import type { Calendar, DatePart, DateValue } from "./tree";

function part(s: string, calendar: Calendar = "gregorian"): DatePart | undefined {
  const monthOf = (w: string) => monthToken(w) ?? wordMonth(w);
  s = s.trim().replace(/,/g, " ").replace(/\s+/g, " ");
  if (!s) return undefined;
  let m: RegExpExecArray | null;
  const ok = (y: number, mo?: number, d?: number): DatePart | undefined => {
    if (!Number.isInteger(y) || y < 1 || y > 9999) return undefined;
    if (mo !== undefined && (mo < 1 || mo > monthsIn(calendar))) return undefined;
    if (d !== undefined && (mo === undefined || d < 1 || d > daysIn(calendar, mo))) return undefined;
    const p: DatePart = { y };
    if (mo) p.m = mo;
    if (d) p.d = d;
    return p;
  };
  // ISO: 1850-03-12, 1850-03
  if ((m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(s))) return ok(+m[1]!, +m[2]!, m[3] ? +m[3] : undefined);
  // year first: 1850.03.12, 1850/3/12
  if ((m = /^(\d{4})[./](\d{1,2})[./](\d{1,2})$/.exec(s))) return ok(+m[1]!, +m[2]!, +m[3]!);
  // slashed: day first, unless that can't be or the tree is from where the month is
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) { const a = +m[1]!, b = +m[2]!; return (monthFirst() && a <= 12) || (b > 12 && a <= 12) ? ok(+m[3]!, a, b) : ok(+m[3]!, b, a); }
  // dotted, day first: 12.03.1850, 03.1850
  if ((m = /^(?:(\d{1,2})[./])?(\d{1,2})[./](\d{4})$/.exec(s))) return ok(+m[3]!, +m[2]!, m[1] ? +m[1] : undefined);
  // the month in Roman numbers: 12.III.1850, 12/III 1850
  if ((m = /^(\d{1,2})[./ -]+([ivx]+)[./ -]+(\d{4})$/.exec(s)) && romanMonth(m[2]!)) return ok(+m[3]!, romanMonth(m[2]!), +m[1]!);
  // words: [day] [month] year, or month day, year, or year month [day]
  const all = s.replace(/\.(?=\s|$)/g, "").split(" ").map((w) => w.replace(/^(\d{1,2})(?:st|nd|rd|th|er|o|a|º|ª|°)$/, "$1")), t = all.filter((w) => !EMPTY_WORDS.has(foldWord(w)));
  const n = (w: string | undefined) => (w && /^\d{1,2}$/.test(w) ? +w : undefined);
  if (/^\d{4}$/.test(t[0] ?? "") && (t.length === 2 || t.length === 3) && !/^\d{3,4}$/.test(t.at(-1)!)) {
    const mo = n(t[1]) ?? monthOf(t[1]!), d = n(t[2]);
    return mo && (t.length === 2 ? !n(t[1]) : d) ? ok(+t[0]!, mo, d) : undefined;
  }
  // the year, maybe with a dual year ("1750/51", from before the calendar change)
  if ((m = /^(\d{1,4})(?:\/(\d{1,2}))?$/.exec(t.at(-1) ?? "")) === null) return undefined;
  const y = +m[1]!;
  const dual = m[2] !== undefined ? +m[2] : undefined;
  if (dual !== undefined) {
    const r = part(t.slice(0, -1).concat(String(y)).join(" "), calendar);
    return r ? { ...r, dualYear: dual } : undefined;
  }
  const rest = t.slice(0, -1);
  if (!rest.length) return ok(y);
  if (rest.length === 1) { const mo = monthOf(rest[0]!); return mo ? ok(y, mo) : undefined; }
  if (rest.length === 2) {
    const a = n(rest[0]), b = n(rest[1]), mo = monthOf(a ? rest[1]! : rest[0]!);
    if (a && b) return ok(y, b, a); // 12. 3. 1850
    if (mo && (a ?? b)) return ok(y, mo, a ?? b);
  }
  return undefined;
}

/** Small letters without accents, ordinary digits, and Chinese, Japanese and Korean dates with hyphens. */
function plain(raw: string): string {
  return foldWord(raw).replace(/[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\u09e6-\u09ef\uff10-\uff19]/g, (c) => String((c.charCodeAt(0) - (c >= "\uff10" ? 0xff10 : c >= "\u09e6" ? 0x9e6 : c >= "\u0966" ? 0x966 : c >= "\u06f0" ? 0x6f0 : 0x660))))
    .normalize("NFC").replace(/(\d+)\s*[年년]\s*(?:(\d+)\s*[月월]\s*(?:(\d+)\s*[日일])?)?/g, (_x, y: string, mo?: string, d?: string) => [y, mo, d].filter(Boolean).join("-")).replace(/\s+/g, " ").trim();
}

export interface DateInput {
  /** undefined: the text was empty (no date). */
  value?: DateValue;
  /** False when the text was kept as a text date because it wasn't understood. */
  understood: boolean;
}

export function parseDateInput(input: string): DateInput {
  const raw = input.trim();
  if (!raw) return { understood: true };
  const text: DateInput = { value: { mod: "text", text: raw, sort: 0 }, understood: false };
  const typed = joinMonths(plain(raw)), read = readCalendar(typed), calendar = read?.calendar, s = read?.text ?? typed, part_ = (x: string) => part(x, calendar), key = (p: DatePart) => sortKey(p, calendar);
  const build = (mod: DateValue["mod"], start: DatePart, end?: DatePart): DateInput => {
    const v: Omit<DateValue, "text" | "sort"> = { mod, start, ...(end ? { end } : {}), ...(calendar && calendar !== "gregorian" ? { calendar } : {}) };
    return { value: { ...v, text: gedcomDateText(v), sort: key(start) }, understood: true };
  };
  let m: RegExpExecArray | null;
  for (const [re, mod] of RANGES) if ((m = re.exec(s))) {
    const a = part_(m[1]!), b = part_(m[2]!);
    if (a && b) return key(a) <= key(b) ? build(mod, a, b) : text;
  }
  if ((m = /^(\d{4})\s*[–—-]\s*(\d{4})$/.exec(s))) {
    const a = part_(m[1]!), b = part_(m[2]!);
    if (a && b && key(a) <= key(b)) return build("between", a, b);
  } else {
    let mod: DateValue["mod"] = "exact", rest = s;
    for (const [re, md] of [...MOD_WORDS, ...MOD_TAILS]) {
      const x = re.exec(rest);
      if (x) { mod = md; rest = x.index ? rest.slice(0, x.index) : rest.slice(x[0].length); break; }
    }
    const a = part_(rest);
    if (a) return build(mod, a);
  }
  return text;
}
