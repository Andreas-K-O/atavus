// Calendars with months of their own: Hebrew, French Republican and Islamic.
// Their dates are kept and shown as they were written; for sorting, ages and
// years they count as the same day in our calendar (`asGregorian`). Julian and
// Swedish dates have our months and years, and count as they are.

import { inEnglish, msg, say, type Marked } from "./words";
import type { Calendar, DatePart, DateValue } from "./tree";

type Own = "hebrew" | "french" | "islamic";
/** Each month: as it is shown, then other ways to write it (small letters, no accents). */
const MONTHS: Record<Own, string[][]> = {
  hebrew: [["Tishri", "tishrei", "tisri"], ["Heshvan", "cheshvan", "marheshvan", "marcheshvan"], ["Kislev"], ["Tevet", "tebet", "teveth"], ["Shevat", "shvat", "sh'vat"], ["Adar", "adar i", "adar 1", "adar rishon"],
    ["Adar II", "adar 2", "adar sheni", "veadar"], ["Nisan", "nissan"], ["Iyar", "iyyar"], ["Sivan"], ["Tammuz", "tamuz"], ["Av", "ab", "menachem av"], ["Elul"]],
  french: [["Vendémiaire"], ["Brumaire"], ["Frimaire"], ["Nivôse"], ["Pluviôse"], ["Ventôse"], ["Germinal"], ["Floréal"], ["Prairial"], ["Messidor"], ["Thermidor"], ["Fructidor"], ["Jour complémentaire", "jours complementaires", "complementaire", "extra"]],
  islamic: [["Muharram"], ["Safar"], ["Rabi I", "rabi al-awwal"], ["Rabi II", "rabi al-thani", "rabi al-akhir"], ["Jumada I", "jumada al-awwal", "jumada al-ula"], ["Jumada II", "jumada al-thani", "jumada al-akhira"],
    ["Rajab"], ["Sha'ban", "shaban", "shaaban"], ["Ramadan"], ["Shawwal"], ["Dhu al-Qa'da", "dhu al-qadah"], ["Dhu al-Hijja", "dhu al-hijjah"]],
};
/** The months in GEDCOM files. */
export const GEDCOM_MONTHS: Partial<Record<Calendar, string[]>> = {
  hebrew: "TSH CSH KSL TVT SHV ADR ADS NSN IYR SVN TMZ AAV ELL".split(" "),
  french: "VEND BRUM FRIM NIVO PLUV VENT GERM FLOR PRAI MESS THER FRUC COMP".split(" "),
};
const NAMES: Record<Exclude<Calendar, "gregorian">, Marked> = { julian: msg("Julian", "calendar"), swedish: msg("Swedish", "calendar"), hebrew: msg("Hebrew", "calendar"), french: msg("French Republican", "calendar"), islamic: msg("Islamic", "calendar") };
const isOwn = (c: Calendar | undefined): c is Own => c === "hebrew" || c === "french" || c === "islamic";

/** The name of a month in a calendar with its own months; undefined in the others. */
export const calendarMonth = (c: Calendar | undefined, m: number): string | undefined => (isOwn(c) ? MONTHS[c][m - 1]?.[0] : undefined);
/** What is written after a date when its months don't say which calendar it is in: " (Julian)". */
export function calendarNote(d: Pick<DateValue, "calendar" | "start" | "end">): string {
  const c = d.calendar;
  if (!c || c === "gregorian") return "";
  const plain = !isOwn(c) || [d.start, d.end].some((p) => p?.y && (!p.m || (c === "hebrew" && p.y < HEBREW_FROM)));
  return plain ? ` (${say(NAMES[c])})` : "";
}

// ---------------------------------------------------------------- reading what is typed

/** Av is also "avant", and Nisan April in Turkish: with a Hebrew year they are the months. */
const HEBREW_FROM = 3000;
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const TOKEN = "zzm";
const words = (Object.keys(MONTHS) as Own[]).map((c) => {
  const of = new Map(MONTHS[c].flatMap((names, i) => names.map((n) => [fold(n), i + 1] as const)));
  return { c, of, re: new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...of.keys()].sort((a, b) => b.length - a.length).join("|")})(?![\\p{L}\\p{N}])`, "gu") };
});
const NOTE = /\s*\(([^()]+)\)$/;
/** The calendar with this name, in English or in the language of whoever writes. */
const calendarNamed = (s: string) => (Object.keys(NAMES) as (keyof typeof NAMES)[]).find((c) => [c, fold(inEnglish(NAMES[c])), fold(say(NAMES[c]))].includes(s));
const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii", "xiii", "xiv"];

/** Which calendar a folded text is in, and the text with its months as "zzm07"; undefined: ours, or not said. */
export function readCalendar(s: string): { calendar: Calendar; text: string } | undefined {
  const note = NOTE.exec(s), said = note ? calendarNamed(note[1]!) : undefined;
  const rest = note && said ? s.slice(0, note.index) : s;
  for (const { c, of, re } of words) {
    if (said && said !== c) continue;
    let text = rest.replace(re, (w) => `${TOKEN}${String(of.get(w)).padStart(2, "0")}`);
    if (text === rest || (c === "hebrew" && !said && !/(?<!\d)[3-9]\d{3}(?!\d)/.test(text))) continue;
    // "18 brumaire an VIII"
    if (c === "french") text = text.replace(/(zzm\d\d(?:\s+an)?\s+)([ivx]+)(?![\p{L}\p{N}])/gu, (all, before: string, y: string) => (ROMAN.includes(y) ? before + (ROMAN.indexOf(y) + 1) : all));
    return { calendar: c, text };
  }
  return said ? { calendar: said, text: rest } : undefined;
}
export const monthToken = (w: string): number | undefined => (/^zzm\d\d$/.test(w) ? Number(w.slice(3)) : undefined);
export const daysIn = (c: Calendar, m: number): number => (c === "french" && m === 13 ? 6 : c === "swedish" && m === 2 ? 30 : isOwn(c) ? 30 : [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]!);
export const monthsIn = (c: Calendar): number => (isOwn(c) ? MONTHS[c].length : 12);

// ---------------------------------------------------------------- the same day in our calendar

const div = Math.floor;
/** Days since the Hebrew calendar began, to the first of Tishri. */
function hebrewNewYear(y: number): number {
  const months = div((235 * y - 234) / 19), parts = 12084 + 13753 * months;
  let day = months * 29 + div(parts / 25920);
  if ((3 * (day + 1)) % 7 < 3) day++;
  return day;
}
const hebrewStart = (y: number) => {
  const a = hebrewNewYear(y - 1), b = hebrewNewYear(y), c = hebrewNewYear(y + 1);
  return b + (c - b === 356 ? 2 : b - a === 382 ? 1 : 0);
};
/** The Julian day number of a day in one of these calendars. */
function dayNumber(c: Own, y: number, m: number, d: number): number {
  if (c === "french") return 2375840 + (y - 1) * 365 + div(y / 4) + (m - 1) * 30 + d - 1;
  if (c === "islamic") return d + Math.ceil(29.5 * (m - 1)) + (y - 1) * 354 + div((3 + 11 * y) / 30) + 1948439;
  const start = hebrewStart(y), length = hebrewStart(y + 1) - start, leap = length > 360;
  const days = [30, length % 10 === 5 ? 30 : 29, length % 10 === 3 ? 29 : 30, 29, 30, leap ? 30 : 29, leap ? 29 : 0, 30, 29, 30, 29, 30, 29];
  // Adar II in a year with one Adar is that one
  const month = !leap && m === 7 ? 6 : m;
  return 347998 + start + days.slice(0, month - 1).reduce((a, b) => a + b, 0) + d - 1;
}
function fromDayNumber(n: number): Required<Pick<DatePart, "y" | "m" | "d">> {
  const a = n + 32044, b = div((4 * a + 3) / 146097), c = a - div((146097 * b) / 4), d = div((4 * c + 3) / 1461), e = c - div((1461 * d) / 4), m = div((5 * e + 2) / 153);
  return { y: 100 * b + d - 4800 + div(m / 10), m: m + 3 - 12 * div(m / 10), d: e - div((153 * m + 2) / 5) + 1 };
}
function gregorianPart(p: DatePart | undefined, c: Own): DatePart | undefined {
  if (!p?.y || p.bc) return p;
  // of a year, the one most of it is in; of a month, the one its middle is in
  const { y, m, d } = fromDayNumber(dayNumber(c, p.y, p.m ?? 7, p.d ?? 15));
  return p.m ? (p.d ? { y, m, d } : { y, m }) : { y };
}
/** The same date in our calendar, for sorting, ages and years. Dates that are in it already are given back as they are. */
export function asGregorian<T extends Pick<DateValue, "calendar" | "start" | "end">>(d: T): T {
  const c = d.calendar;
  if (!isOwn(c)) return d;
  const { calendar: _, ...rest } = d;
  return { ...rest, start: gregorianPart(d.start, c), end: gregorianPart(d.end, c) } as T;
}
