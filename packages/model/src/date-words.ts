// The words people write dates with, in many languages. Names of months come
// with the browser and Node (Intl); words like "about" and "between" are
// listed here. All without accents, as `foldWord` gives them.

import { LANGUAGES } from "./countries";
import { treeLanguage } from "./locale";
import { monthLanguage, typedLanguage } from "./writing";

export const foldWord = (w: string) => w.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").replace(/ł/g, "l").replace(/ı/g, "i");

// common short forms and old ones (7ber is September), which always mean this
const FIXED: Record<string, number> = {};
[
  "jan january januar", "feb february februar", "mar march mars", "apr april", "may mai", "jun june juni", "jul july juli", "aug august",
  "sep sept september 7ber 7bre", "oct october okt oktober 8ber 8bre", "nov november 9ber 9bre", "dec december des desember 10ber 10bre xber xbre",
].forEach((words, i) => { for (const w of words.split(" ")) FIXED[w] = i + 1; });
const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"];

/** III is March: only looked for between a day and a year, since "i" and "v" are words too. */
export const romanMonth = (w: string) => ROMAN.indexOf(w) + 1 || undefined;

let byWord: Map<string, Map<string, number>> | undefined;
/** Every language's own words, made when a word is first not one of the usual ones. */
function months(): Map<string, Map<string, number>> {
  if (byWord) return byWord;
  byWord = new Map();
  for (const lang of Intl.DateTimeFormat.supportedLocalesOf(LANGUAGES)) for (const month of ["long", "short"] as const) for (const day of [undefined, "numeric"] as const) { // "1 stycznia", but "styczeń"
    const f = new Intl.DateTimeFormat(`${lang}-u-ca-gregory-nu-latn`, { month, day, timeZone: "UTC" });
    for (let m = 1; m <= 12; m++) {
      const w = foldWord(f.formatToParts(Date.UTC(2001, m - 1, 1)).find((p) => p.type === "month")?.value ?? "").replace(/\.$/, "");
      if (w.length < 2 || /[\d\s.]/.test(w)) continue;
      (byWord.get(w) ?? byWord.set(w, new Map()).get(w)!).set(lang, m);
    }
  }
  return byWord;
}
const named = new Map<string, string[] | undefined>();
/** The months in a language, as they are written with a day or without; undefined when it writes them as numbers. */
function namesIn(lang: string, long: boolean, day: boolean): string[] | undefined {
  const key = `${lang} ${long} ${day}`;
  if (!named.has(key)) {
    const f = new Intl.DateTimeFormat(`${lang}-u-ca-gregory-nu-latn`, { month: long ? "long" : "short", ...(day && { day: "numeric" }), timeZone: "UTC" });
    const names = Array.from({ length: 12 }, (_, m) => (f.formatToParts(Date.UTC(2001, m, 1)).find((p) => p.type === "month")?.value ?? "").replace(/^(?:de |d['’])/, "").replace(/\.$/, ""));
    named.set(key, names.every((n) => n && !/\d/.test(n)) ? names : undefined);
  }
  return named.get(key);
}
/** A month in the language the tree writes them in; undefined for English. */
export function monthName(m: number, long: boolean, day: boolean, lang = monthLanguage()): string | undefined {
  return lang ? ((long ? undefined : namesIn(lang, false, day)) ?? namesIn(lang, true, day))?.[m - 1] : undefined;
}
const stops = new Map<string, boolean>();
/** Whether a language writes a full stop after the day: "14. juni", "14. Juni". */
export function dayStop(lang = monthLanguage()): boolean {
  if (!lang) return false;
  if (!stops.has(lang)) {
    const parts = new Intl.DateTimeFormat(`${lang}-u-ca-gregory-nu-latn`, { month: "long", day: "numeric", timeZone: "UTC" }).formatToParts(Date.UTC(2001, 5, 14)), at = parts.findIndex((p) => p.type === "day");
    stops.set(lang, at >= 0 && at < parts.findIndex((p) => p.type === "month") && /^\.\s/.test(parts[at + 1]?.value ?? ""));
  }
  return stops.get(lang)!;
}
/** Names of months that are more than one word, in the language the tree writes them in ("Meán Fómhair", "ม.ค."), as one: "zzm09". */
export function joinMonths(s: string): string {
  const lang = typedLanguage();
  if (!lang) return s;
  for (const long of [true, false]) for (const day of [true, false]) namesIn(lang, long, day)?.forEach((n, i) => { const w = foldWord(n); if (/[ .]/.test(w)) s = s.replace(w, `zzm${String(i + 1).padStart(2, "0")}`); });
  return s;
}
/** The languages months can be written in, besides English. */
export const monthLanguages = (): string[] => Intl.DateTimeFormat.supportedLocalesOf(LANGUAGES).filter((l) => l !== "en" && namesIn(l, true, true) && namesIn(l, true, false));

/** The month a word means, or undefined: also when it depends on the language ("listopad") and the tree's doesn't have it. */
export function monthOf(word: string): number | undefined {
  const w = foldWord(word), shown = typedLanguage(), sure = (shown && w.length > 1 && months().get(w)?.get(shown)) || FIXED[w];
  if (sure) return sure;
  if (w.length < 2 || /\d/.test(w)) return undefined;
  const in_ = months().get(w);
  if (!in_) return undefined;
  const all = new Set(in_.values());
  return all.size === 1 ? [...all][0] : in_.get(treeLanguage());
}

/** Words between the parts of a date that say nothing: "12 de marzo de 1850", "12 марта 1850 года". */
export const EMPTY_WORDS = new Set("de del di den der the of el le la am dne dnia an anno ano year ar aar r rok roku rok. г года год р року m d men thang ngay nam tahun".split(" "));

// only whole words, with or without a full stop. The longest first, so that "antes de" is not "antes" and "de"
const words = (list: string) => list.split(",").map((w) => w.trim()).sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
const lead = (list: string, sign = "") => new RegExp(`^(?:(?:${words(list)})\\.?\\s+${sign ? `|${sign}\\s*` : ""})`);

export const MOD_WORDS = [
  [lead("abt, about, approx, approximately, around, c, ca, circa, cirka, omkring, omkr, omtrent, omtr, rundt, ungefar, um, etwa, gegen, omstreeks, rond, ongeveer, vers, env, environ, autour de, hacia, alrededor de, aprox, aproximadamente, cerca de, por volta de, verso, verso il, circa il, intorno al, okolo, ok, kolem, kb, korul, noin, около, ок, примерно, прибл, приблизно, близько", "~"), "about"],
  [lead("est, estimated, anslatt, uppskattat, uppskattad, anslaet, geschatzt, gesch, geschat, estime, estimee, estimado, estimada, stimato, stimata, szac, szacunkowo, odhad, odhadem, arviolta"), "estimated"],
  [lead("cal, calc, calculated, beregnet, beraknat, beraknad, berechnet, errechnet, berekend, calcule, calculee, calculado, calculada, calcolato, calcolata, obliczone, vypocteno, laskettu"), "calculated"],
  [lead("bef, before, før, fore, fyrir, innan, vor, voor, avant, av, antes de, antes del, antes, prima del, prima di, przed, pred, pries, pirms, enne, ennen, inainte de, ante, до, перед, раньше", "<"), "before"],
  [lead("aft, after, etter, efter, eftir, nach, na, apres, ap, despues de, despues del, despues, depois de, dopo il, dopo, po, dupa, parast, jalkeen, post, после, після", ">"), "after"],
  [lead("from, since, fra, fran, von, ab, seit, van, vanaf, depuis, desde, dal, od, z, din, alkaen, с, від, з"), "from"],
  [lead("to, until, til, till, bis, tot, jusqu'en, jusqu'a, jusque, hasta, ate, fino al, al, do, pana in, asti, по"), "to"],
] as const;

/** The same after the year: "1850 körül", "1850 jälkeen". */
const tail = (list: string) => new RegExp(`\\s+(?:${words(list)})\\.?$`);
export const MOD_TAILS = [[tail("korul, tienoilla, circa, ca, approx, about, omkring"), "about"], [tail("elott, ennen"), "before"], [tail("utan, jalkeen"), "after"]] as const;

/** Two dates with a word before and between them. */
export const RANGES = [
  [new RegExp(`^(?:${words("bet, between, mellom, mellem, mellan, milli, zwischen, zw, tussen, entre, tra, fra il, tra il, miedzy, mezi, medzi, izmedu, intre, между, між, valilla")})\\.?\\s+(.+?)\\s+(?:${words("and, og, och, und, en, et, y, e, e il, i, a, ja, si, и, та, і, &")})\\s+(.+)$`), "between"],
  [new RegExp(`^(?:${words("from, fra, fran, von, van, de, du, desde, dal, od, din, с, від, з")})\\.?\\s+(.+?)\\s+(?:${words("to, til, till, bis, tot, a, au, hasta, ate, al, do, pana in, по, до")})\\s+(.+)$`), "fromTo"],
] as const;
/** A year, and one of two: "1850 or 1851". */
export const OR_WORDS = words("or, and, eller, og, och, oder, und, of, en, ou, et, o, y, e, lub, albo, i, nebo, a, vagy, tai, или, и, або");
/** Someone wrote that they don't know. */
export const UNKNOWN_WORDS = words("unknown, not known, n/a, nn, ukjent, ukendt, okand, okant, ov, othekkt, tuntematon, unbekannt, onbekend, inconnu, inconnue, desconocido, desconocida, sconosciuto, sconosciuta, desconhecido, desconhecida, nieznany, nieznana, neznamo, neznamy, ismeretlen, necunoscut, неизвестно, неизвестна, невідомо");
