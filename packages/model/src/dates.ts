import type { Calendar, DatePart, DateValue } from "./tree";
import { asGregorian, calendarMonth, calendarNote, GEDCOM_MONTHS } from "./calendars";
import { dayStop, monthName } from "./date-words";
import { t } from "./words";
import { monthLanguage, writing, type DateFormat } from "./writing";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function yearOf(p?: DatePart): string {
  if (!p?.y) return "";
  return `${p.y}${p.dualYear !== undefined ? `/${String(p.dualYear).padStart(2, "0")}` : ""}${p.bc ? " BC" : ""}`;
}

const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const SEPARATOR: Partial<Record<DateFormat, string>> = { dotted: ".", slashed: "/", monthSlashed: "/", iso: "-" };

function partText(p: DatePart | undefined, as: DateFormat, calendar?: Calendar, months?: string): string {
  if (!p) return "";
  const own = p.m ? calendarMonth(calendar, p.m) : undefined;
  if (own) return [p.d, own, yearOf(p) || undefined].filter((x) => x !== undefined).join(" ");
  // numbers only for plain years: "1750/51" and "BC" need words
  const sep = SEPARATOR[as], long = as === "long" || as === "monthLong";
  if (sep && p.m && p.y && p.y >= 1000 && !p.bc && p.dualYear === undefined) {
    const y = String(p.y), m = String(p.m).padStart(2, "0"), d = p.d ? [String(p.d).padStart(2, "0")] : [];
    return (as === "iso" ? [y, m, ...d] : as === "monthSlashed" ? [m, ...d, y] : [...d, m, y]).join(sep);
  }
  const month = p.m ? monthName(p.m, long, !!p.d, months) ?? (long ? LONG : MONTHS)[p.m - 1] ?? "" : undefined;
  // a day without a month can't be written; the model still keeps it
  if ((as === "monthShort" || as === "monthLong" || as === "monthSlashed") && p.m && p.d) return `${month} ${p.d}, ${yearOf(p)}`.trim();
  return [p.m && p.d ? `${p.d}${monthName(p.m, long, true, months) && dayStop(months) ? "." : ""}` : undefined, month, yearOf(p) || undefined].filter((x) => x !== undefined).join(" ");
}

const PREFIX: Partial<Record<DateValue["mod"], string>> = {
  about: "abt.", estimated: "est.", calculated: "calc.", before: "bef.", after: "aft.", from: "from", to: "to",
};
/** A date or a year with its word, in the language of the reader. */
const WORDED: Partial<Record<DateValue["mod"], (date: string) => string>> = {
  about: (date) => t("abt. {date}", { date }), estimated: (date) => t("est. {date}", { date }), calculated: (date) => t("calc. {date}", { date }),
  before: (date) => t("bef. {date}", { date }), after: (date) => t("aft. {date}", { date }), from: (date) => t("from {date}", { date }), to: (date) => t("to {date}", { date }),
};
const YEAR_WORDS: Record<string, (date: string) => string> = { ...Object.fromEntries(Object.entries(PREFIX).map(([mod, p]) => [p, WORDED[mod as DateValue["mod"]]!])), "bet.": (years) => t("bet. {years}", { years }) };
/** What yearText made, for the reader: the people of a tree are kept in English, for every language. */
export const sayYear = (text: string): string => {
  if (!writing().pack) return text;
  const other = /^(bapt|bur|crem)\. (.+)$/.exec(text);
  if (other) { const date = sayYear(other[2]!); return other[1] === "bapt" ? t("bapt. {date}", { date }) : other[1] === "bur" ? t("bur. {date}", { date }) : t("crem. {date}", { date }); }
  return text.replace(/^(abt\.|est\.|calc\.|bef\.|aft\.|bet\.|from|to) (?=\d)(.+)$/, (_, p: string, rest: string) => YEAR_WORDS[p]!(rest));
};

/** Year only, for cards: "1850", "abt. 1850", "bet. 1850–1860"; ours, whatever calendar the date is in. English: sayYear shows it. */
export function yearText(date?: DateValue): string {
  if (!date) return "";
  if (date.mod === "text") return date.text;
  const d = asGregorian(date);
  const y = yearOf(d.start);
  if (!y) return "";
  if (d.mod === "between" || d.mod === "fromTo") {
    const y2 = yearOf(d.end);
    return `${d.mod === "between" ? "bet." : "from"} ${y}${y2 ? `–${y2}` : ""}`;
  }
  const pre = PREFIX[d.mod];
  return pre ? `${pre} ${y}` : y;
}

/** The year a date starts in, in our calendar. */
export const yearIn = (d?: DateValue): number | undefined => (d ? asGregorian(d).start?.y || undefined : undefined);

/** Full date for panels: "abt. 12 Mar 1850", "bet. 1850 and 1860". */
export function dateText(d?: DateValue, as: DateFormat = writing().dates, months = monthLanguage()): string {
  if (!d) return "";
  if (d.mod === "text") return d.text;
  const a = partText(d.start, as, d.calendar, months), note = calendarNote(d);
  if (d.mod === "between") return t("bet. {from} and {to}", { from: a, to: partText(d.end, as, d.calendar, months) }) + note;
  if (d.mod === "fromTo") return t("from {from} to {to}", { from: a, to: partText(d.end, as, d.calendar, months) }) + note;
  return (WORDED[d.mod]?.(a) ?? a) + note;
}

export function sortKey(part?: DatePart, calendar?: Calendar): number {
  const p = calendar ? asGregorian({ start: part, calendar }).start : part;
  if (!p?.y) return 0;
  return (p.bc ? -1 : 1) * (p.y * 10000 + (p.m ?? 0) * 100 + (p.d ?? 0));
}

const GED_MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const GED_MOD: Partial<Record<DateValue["mod"], string>> = {
  about: "ABT", estimated: "EST", calculated: "CAL", before: "BEF", after: "AFT", from: "FROM", to: "TO",
};
const GED_CAL: Record<string, string> = { julian: "@#DJULIAN@ ", hebrew: "@#DHEBREW@ ", french: "@#DFRENCH R@ " };

function gedPart(p?: DatePart, calendar?: Calendar): string {
  if (!p?.y) return "";
  const y = `${p.y}${p.dualYear !== undefined ? `/${String(p.dualYear).padStart(2, "0")}` : ""}${p.bc ? " B.C." : ""}`;
  return [p.m ? p.d : undefined, p.m ? ((calendar && GEDCOM_MONTHS[calendar]) ?? GED_MONTHS)[p.m - 1] : undefined, y].filter((x) => x !== undefined).join(" ");
}

/** The date in GEDCOM form ("ABT 12 MAR 1850"): the `text` of dates that didn't come from GEDCOM, and for export. */
export function gedcomDateText(date: Omit<DateValue, "text" | "sort">): string {
  const d = date.calendar === "islamic" ? asGregorian(date) : date; // GEDCOM has no such calendar
  const cal = d.calendar ? GED_CAL[d.calendar] ?? "" : "";
  const a = gedPart(d.start, d.calendar);
  if (d.mod === "between") return `${cal}BET ${a} AND ${gedPart(d.end, d.calendar)}`;
  if (d.mod === "fromTo") return `${cal}FROM ${a} TO ${gedPart(d.end, d.calendar)}`;
  const m = GED_MOD[d.mod] ?? (d.quality === "estimated" ? "EST" : d.quality === "calculated" ? "CAL" : "");
  return `${cal}${m ? `${m} ` : ""}${a}`;
}

/**
 * Age at an event from the birth date: "34", "abt. 34" when either date is
 * not exact, "<1"; undefined when it can't be told (no year, "before", text,
 * or the event comes before the birth).
 */
export function ageAt(birth?: DateValue, at?: DateValue): string | undefined {
  const b = birth && asGregorian(birth).start, e = at && asGregorian(at).start;
  if (!b?.y || !e?.y || b.bc || e.bc) return undefined;
  if (!birth || !at || ["text", "before", "after", "between", "fromTo", "to"].includes(birth.mod)) return undefined;
  if (["text", "between", "fromTo"].includes(at.mod)) return undefined;
  let age = e.y - b.y;
  const sure = birth.mod === "exact" && at.mod === "exact" && !!b.m && !!e.m;
  if (b.m && e.m && (e.m < b.m || (e.m === b.m && b.d && e.d && e.d < b.d))) age--;
  if (age < 0) return undefined;
  const text = age === 0 ? "<1" : String(age);
  return sure ? text : `abt. ${text}`;
}
