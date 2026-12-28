// The words of the program, in the language of whoever uses it. The English
// text in the code is also the key: a language pack says what to put in its
// place, and what it doesn't have stays English.
//
//   t("Add a fact")
//   t("Profile of {name}", { name })      with something in it: never glue pieces together
//   tn(n, "{n} child", "{n} children")    counted: languages have up to six forms
//   msg("Lists")  …  say(x)               written in a list, shown later
//   t("Look", undefined, "appearance")    the same English for two things: say which
//
// The first argument is written out in the code, never put together: the list
// for translators is read from it (apps/api/src/languages). Numbers get 1,234 or
// 1 234; a year is not a number to count with, give it as text. The page has one
// language, the server that of each request (writing.ts), so none of this may run
// while the program starts, and nothing it gives may be kept without its language.
// docs/LANGUAGES.md has the rest.

import { listOf } from "./join";
import { asEnglish, writing } from "./writing";

export type Values = Record<string, string | number>;
/** What a pack says: a text, or one for each form of a number. A key is the English text, after its context and \u0004 if it has one. */
export interface Pack { readonly code: string; /** In its own language. */ readonly name: string; /** Not read yet by someone who speaks it. */ readonly draft?: boolean; readonly texts: Readonly<Record<string, string | string[]>>; /** The English for many, of the counted lines of the history. */ readonly many?: Readonly<Record<string, string>> }

const CONTEXT = "\u0004";
export const packCode = () => writing().pack?.code ?? "en";

/** The forms a language has for whole numbers, in the order they have in a pack. */
export function pluralForms(code: string): string[] {
  const r = new Intl.PluralRules(code), used = new Set(Array.from({ length: 201 }, (_, n) => r.select(n)));
  return ["zero", "one", "two", "few", "many", "other"].filter((f) => used.has(f as Intl.LDMLPluralRule));
}
const rules = new Map<string, { forms: string[]; of: Intl.PluralRules }>();
const rulesOf = (code: string) => rules.get(code) ?? rules.set(code, { forms: pluralForms(code), of: new Intl.PluralRules(code) }).get(code)!;

/** 1,234 the way of the language; in English on the page the way of the computer. */
export const count = (n: number): string => n.toLocaleString(writing().pack?.code ?? ("document" in globalThis ? undefined : "en"));
/** A number with that many decimals: 2.5, or 2,5. */
export const decimal = (n: number, digits = 1): string => (packCode() === "en" ? n.toFixed(digits) : n.toLocaleString(packCode(), { minimumFractionDigits: digits, maximumFractionDigits: digits }));
/** For a text inside another one, between brackets. German writes its nouns as they are. */
export const lower = (s: string): string => (/^(de|lb|gsw)\b/.test(packCode()) ? s : s.charAt(0).toLocaleLowerCase(packCode()) + s.slice(1));
/** French names with an h that isn't heard, and the words with one: "d'Hélène", but "de Hans". */
const FRENCH_VOWEL = /^(?:[aàâæeéèêëiîïoôœuùûüÿ]|y(?![aeiouéè])|h(?:[eé]l[eèé]n|[eé]lo[iï]|henr|enri|enry|ect|erm|ip|il[ad]|on|or|ub|ugu|ya|omm|abit|ist))/i;
/** What small words become before what is put after them: "de" and "Anna" are "d'Anna" in French, "y" and "Inés" are "e Inés" in Spanish. */
const MEETING: Record<string, (before: string, value: string) => string> = {
  fr: (before, value) => (FRENCH_VOWEL.test(value) ? before.replace(/(^|[^\p{L}])(de la|du|de|que) ((?:<\w+>)*)$/iu, (_, edge: string, w: string, tags: string) => `${edge}${w[0]}${/ /.test(w) || /^du$/i.test(w) ? "e l’" : w.length > 2 ? "u’" : "’"}${tags}`) : before),
  es: (before, value) => (/^(?:h?[ií](?![aeo])|y(?![aeiouáéíóú]))/i.test(value) ? before.replace(/(^|\s)y ((?:<\w+>)*)$/, "$1e $2") : /^(?:h?[oó]|8|11(?!\d))/i.test(value) ? before.replace(/(^|\s)o ((?:<\w+>)*)$/, "$1u $2") : before),
  // "del 11" is "dell’11", "del zio" is "dello zio", and "e", "a" get a d before the same vowel.
  it: (before, value) =>
    /^(?:h?[aeiouàèéìòóù]|8|11(?!\d))/i.test(value)
      ? before.replace(/(^|[^\p{L}])(il|al|(?:de|da|ne)l)(?:la)? ((?:<\w+>)*)$/iu, (_, edge: string, w: string, tags: string) => `${edge}${/^il$/i.test(w) ? (w[0] === "I" ? "L" : "l") : `${w}l`}’${tags}`).replace(/(^|\s)([ea]) ((?:<\w+>)*)$/, (all, edge: string, w: string, tags: string) => (value[0]!.toLowerCase() === w ? `${edge}${w}d ${tags}` : all))
      : /^(?:z|s[^aeiouhàèéìòóù\s\d]|gn|ps|x|y)/i.test(value)
        ? before.replace(/(^|[^\p{L}])(il|al|(?:de|da|ne)l) ((?:<\w+>)*)$/u, (_, edge: string, w: string, tags: string) => `${edge}${w === "il" ? "lo" : `${w}lo`} ${tags}`)
        : before,
};
/** The text before something that is filled in, as it is written before just that. For texts that aren't put together with t(). */
export const leadIn = (text: string, value: string): string => MEETING[packCode()]?.(text, value) ?? text;
function put(text: string, values?: Values): string {
  if (!values) return text;
  const valueOf = (all: string, k: string) => { const v = values[k]; return v === undefined ? all : typeof v === "number" ? count(v) : v; };
  if (!MEETING[packCode()]) return text.replace(/\{(\w+)\}/g, valueOf);
  let out = "", at = 0;
  for (const m of text.matchAll(/\{(\w+)\}/g)) { const v = valueOf(m[0], m[1]!); out = leadIn(out + text.slice(at, m.index), v) + v; at = m.index + m[0].length; }
  return out + text.slice(at);
}
const english = (key: string) => key.slice(key.indexOf(CONTEXT) + 1);
const find = (key: string) => { const x = writing().pack?.texts[key]; return typeof x === "string" ? x : undefined; };

/** A text to show now. */
export const t = (text: string, values?: Values, context?: string): string => put(find(context ? context + CONTEXT + text : text) ?? text, values);
/** One that depends on a number, which is {n} in it. */
export function tn(n: number, one: string, many: string, values?: Values): string {
  const pack = writing().pack, forms = pack?.texts[one], all = { n, ...values };
  if (!pack || !Array.isArray(forms)) return put(n === 1 ? one : many, all);
  const r = rulesOf(pack.code);
  return put(forms[r.forms.indexOf(r.of.select(n))] ?? forms.at(-1)!, all);
}
declare const marked: unique symbol;
/** A text marked with msg(). For the type check it is a symbol, which can't be shown or put into a text: only say() can. */
export type Marked = symbol & { readonly [marked]: true };
/** Marks a text that is shown later, with say(). */
export const msg = (text: string, context?: string): Marked => (context ? context + CONTEXT + text : text) as unknown as Marked;
/** Shows what was marked with msg(). Not for what people wrote themselves. */
export const say = (m: Marked, values?: Values): string => { const key = m as unknown as string; return put(find(key) ?? english(key), values); };
/** The English of what was marked: for files, which every program must be able to read. */
export const inEnglish = (m: Marked): string => english(m as unknown as string);

/**
 * Of a word that some languages have and others don't (morbror, stryj): its context ends with this, and it is
 * no gap in a language that leaves it out. Look it up with sayIf().
 */
export const IF_ANY = "if there is a word for it";
export const isOptional = (key: string) => key.slice(0, Math.max(0, key.indexOf(CONTEXT))).endsWith(IF_ANY);
export const has = (m: Marked): boolean => find(m as unknown as string) !== undefined;

/** Which of the languages there are is best for someone who reads these, the first one most; undefined: English. */
export function bestLanguage(wanted: readonly string[], there: readonly string[]): string | undefined {
  const full = (code: string) => { try { return new Intl.Locale(code.replace(/^no\b/i, "nb")).maximize(); } catch { return undefined; } };
  const have = there.map((code) => ({ code, is: full(code) }));
  for (const w of wanted) {
    const is = full(w);
    if (!is) continue;
    if (is.language === "en") return undefined;
    // the same way of writing it: Chinese has two
    const same = have.filter((h) => h.is?.language === is.language && h.is.script === is.script);
    const best = same.find((h) => h.is!.region === is.region) ?? same.find((h) => !/-/.test(h.code)) ?? same[0] ?? (is.language === "nn" ? have.find((h) => h.is?.language === "nb") : undefined);
    if (best) return best.code;
  }
  return undefined;
}

// ---- the history

/** Lines of the history have this context. */
export const HISTORY = "history";
/**
 * A line of the history: kept in English, and shown with ago(). What is in it:
 * {what} is a word of the program, or some of them ("sex and name"), {change}
 * and {whose} are made with did() themselves, and the rest is what people
 * wrote. Commands are run in English (runCommand), so the words are too.
 */
export const did = (text: string, values?: Values): string => asEnglish(() => put(text, values));
export const didN = (n: number, one: string, many: string, values?: Values): string => asEnglish(() => tn(n, one, many, values));

interface Line { key: string; many: boolean; re: RegExp; holes: string[]; size: number }
const lines = new WeakMap<Pack, Line[]>();
const linesOf = (pack: Pack) => {
  const had = lines.get(pack);
  if (had) return had;
  const out: Line[] = [], add = (key: string, text: string, many: boolean) => {
    const parts = text.split(/\{(\w+)\}/), holes = parts.filter((_, i) => i % 2);
    out.push({ key, many, holes, size: parts.reduce((n, p, i) => (i % 2 ? n : n + p.length), /\{(whose|change)\}/.test(text) ? 3 : 0), re: new RegExp(`^${parts.map((p, i) => (i % 2 ? (p === "n" ? "([\\d,.\\s]+)" : p === "tags" ? "(“[^]*?”)" : "([^]*?)") : p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("")}$`) });
  };
  for (const key of Object.keys(pack.texts)) if (key.startsWith(HISTORY + CONTEXT)) { add(key, english(key), false); if (pack.many?.[key]) add(key, pack.many[key], true); }
  out.sort((a, b) => b.size - a.size); // the one that says most fits best
  lines.set(pack, out);
  return out;
};
/** A line of the history, in the language of whoever reads it. What isn't known stays as it is. */
export const ago = (line: string): string => told(line, false);
/** `inside`: in the middle of another line, so without a capital when it begins with a word of the program. */
function told(line: string, inside: boolean): string {
  const { pack } = writing();
  if (!pack) return line;
  for (const l of linesOf(pack)) {
    const m = l.re.exec(line);
    // "Earl of York" is a name, "Birth of Ada" is not
    if (!m || (l.holes[0] === "what" && m[0].startsWith(m[1]!) && word(m[1]!) === m[1])) continue;
    const values: Values = {};
    l.holes.forEach((h, i) => { const v = m[i + 1]!; if (h === "n") values.n = Number(v.replace(/\D/g, "")); else if (h !== "what" && h !== "change" && h !== "whose") values[h] = v; });
    let to = pack.texts[l.key]!;
    if (typeof to !== "string") { const r = rulesOf(pack.code), n = typeof values.n === "number" ? values.n : 1; to = to[r.forms.indexOf(r.of.select(n))] ?? to.at(-1)!; }
    if (inside && !to.startsWith("{")) to = lower(to);
    const text = to;
    l.holes.forEach((h, i) => { const mid = inside || !text.startsWith(`{${h}}`); if (h === "what") values[h] = word(m[i + 1]!, mid); else if (h === "change" || h === "whose") values[h] = h === "whose" ? pair(m[i + 1]!, mid) : told(m[i + 1]!, mid); });
    const said = put(text, values);
    // "name van Ada gewijzigd": a line that begins with what was changed still begins with a capital
    return !inside && /^\{(what|change)\}/.test(text) ? said.charAt(0).toUpperCase() + said.slice(1) : said;
  }
  return line;
}
/** Whose it is: a couple is kept as "Ada and Bo". */
const pair = (v: string, inside: boolean): string => { const x = told(v, inside); return x === v ? listOf(v.split(" and ")) : x; };
/** Words of the program inside one, which may be a line themselves: "birth", "birth and name". */
const word = (v: string, inside = false): string => {
  const x = told(v, inside);
  if (x !== v) return x;
  const all = v.split(" and ").map((p, i) => { const own = find(p), big = own ?? find(p.charAt(0).toUpperCase() + p.slice(1)); return big === undefined ? p : own === undefined || inside || i ? lower(big) : big; });
  return listOf(all);
};

/** What a text has room for: {name}, and <a> for a part that is a link or the like. */
export const holes = (text: string): string[] => [...new Set(text.match(/\{\w+\}|<\/?\w+>/g) ?? [])].sort();
/** A number can be said from another one: two generations "great" in English is one in Norwegian (kin-words.ts). */
const sameNumber = (hole: string) => (/^\{(less|lesser|next|ordinal|away)\}$/.test(hole) ? "{n}" : hole);
/**
 * Whether a translation can stand for the English. {n} may be left out of a counted one ("one child"), and
 * the forms can say different things ("Turned {photo}", "Turned {n} photos"): each is as one of the English ones.
 * {of} is whose it is with the word for "of" that goes with a man or a woman (kin-words.ts).
 */
export function fits(id: string, to: string | string[], plural?: string): boolean {
  const counted = Array.isArray(to), whose = id.includes("{cousin}") ? "{cousin}" : "{whose}", need = (s: string) => [...new Set(holes(s.replace("{of}", whose)).map(sameNumber))].sort().filter((h) => !counted || h !== "{n}").join(), all = counted ? to : [to];
  return all.length > 0 && all.every((s) => !!s.trim() && (need(s) === need(id) || (plural !== undefined && need(s) === need(plural))));
}
/** A pack without the lines that would leave something out: those stay English. */
export const soundPack = (p: Pack, plurals: Record<string, string> = {}): Pack => ({ ...p, texts: Object.fromEntries(Object.entries(p.texts).filter(([key, to]) => fits(english(key), to, plurals[key]))) });
