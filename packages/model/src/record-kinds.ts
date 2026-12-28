// The kinds of record one can add as a source, each with the few things worth
// noting about it. They are only a help with writing: what is filled in becomes
// the title of a new source and the line that says where in it, so nothing new
// is stored, and every export stays as it is. A new kind is one more entry here.

import { leadIn, msg, type Marked, say } from "./words";

export interface RecordField { id: string; label: Marked; hint?: Marked }
export interface WhereField extends RecordField { /** Written before it in the line, if anything. */ before: Marked | ""; /** How it may be written in a line that is there already. */ read: string }
export interface RecordKind {
  id: string; label: Marked;
  /** What a new source is called: {field}, and [parts] left out when a field in them is empty. */
  title: Marked; source: RecordField[];
  /** The field that is also its author. */ author?: string;
  /** Where in it. */ where: WhereField[];
  /** What its date is, and what its words are, when there is a better name for them. */ date?: Marked; text?: Marked;
  /** Sources that are called this, in some of the languages trees are written in. */ known?: RegExp;
}

const page: WhereField = { id: "page", label: msg("Page"), before: msg("p."), read: "pp?\\.\\s*|pp?\\s+(?=\\d)|pages?\\s+|s\\.\\s*|(?:side|sida|seite|página|pagina)\\s+" };
const number = (label = msg("Number"), hint?: Marked): WhereField => ({ id: "number", label, ...(hint && { hint }), before: msg("no."), read: "n[or]\\.\\s*|n[or]\\s+(?=\\d)|number\\s+|[#№]\\s*" });
const place = (label: Marked, hint?: Marked): RecordField => ({ id: "place", label, ...(hint && { hint }) });
const years: RecordField = { id: "years", label: msg("Years"), hint: msg("e.g. 1820–1850") };

export const RECORD_KINDS: readonly RecordKind[] = [
  { id: "church", label: msg("Church book"), title: msg("Church book[, {place}][ {years}]"), source: [place(msg("Parish")), years], where: [page, number(msg("Number"), msg("The entry's number"))], text: msg("What the entry says"),
    known: /church book|(parish|church) (register|record)|kirkebo[kg]|ministerialbok|klokkerbok|kyrkobok|kyrkoarkiv|husförhör|kirchenbuch|registres? paroissi|libros? (parroquial|sacramental)|registr[io] parrocchial|doopboek|trouwboek|rippikirj/i },
  { id: "civil", label: msg("Birth, marriage or death register"), title: msg("Civil register[, {place}][ {years}]"), source: [place(msg("Office or place")), years], where: [number(msg("Certificate or entry number")), page], text: msg("What the entry says"),
    known: /civil (regist|record)|(birth|marriage|death) (certificate|register|index)|vital record|standesamt|état civil|etat civil|registro civil|stato civile|burgerlijke stand/i },
  { id: "census", label: msg("Census"), title: msg("Census[ {year}][, {place}]"), source: [{ id: "year", label: msg("Year") }, place(msg("Place"), msg("Country, county or parish"))],
    where: [{ id: "district", label: msg("District"), before: msg("district"), read: "district\\s+" }, { id: "home", label: msg("Farm or address"), before: msg("at"), read: "at\\s+" }, { id: "household", label: msg("Household"), hint: msg("Its number"), before: msg("household"), read: "household\\s+" }, page], text: msg("What it says about them"),
    known: /census|folketelling|folketælling|folkräkning|volkszählung|volkstelling|recensement|\bcenso\b|censimento|väestönlasken|spis ludności/i },
  { id: "probate", label: msg("Will or probate"), title: msg("Probate[, {place}][ {years}]"), source: [place(msg("Court or district")), years], where: [page, number(msg("Case number"))],
    known: /probate|\bwills?\b|\bskifte|bouppteckning|nachlass|testament|perukirj/i },
  { id: "land", label: msg("Land or tax record"), title: msg("[{what}][, {place}][ {years}]"), source: [{ id: "what", label: msg("What it is"), hint: msg("e.g. Tax list, deeds") }, place(msg("Place")), years], where: [page, number()],
    known: /land (record|register)|deeds|tax (list|roll|record)|matrikkel|matrikel|skattemanntal|jordebok|panteb[oø]k|mantal|grundbuch|cadastr|catastro|catasto/i },
  { id: "newspaper", label: msg("Newspaper"), title: msg("[{name}][, {place}]"), source: [{ id: "name", label: msg("Name of the paper") }, place(msg("Town"))], where: [page, { id: "column", label: msg("Column"), before: msg("column"), read: "col(?:umn|\\.)\\s*" }], date: msg("Date of the paper"), text: msg("What it says"),
    known: /newspaper|\bavis\b|zeitung|\btidning|\bkrant\b/i },
  { id: "grave", label: msg("Grave"), title: msg("Grave[s at {name}][, {place}]"), source: [{ id: "name", label: msg("Cemetery") }, place(msg("Place"))], where: [{ id: "plot", label: msg("Plot or grave"), before: msg("plot"), read: "plot\\s+" }], date: msg("Date it was seen"), text: msg("What the stone says"),
    known: /\bgraves?\b|cemetery|gravestone|headstone|gravminne|kirkegård|gravlund|kyrkogård|friedhof|cimetière|cementerio|cimitero/i },
  { id: "letter", label: msg("Letter or diary"), title: msg("[Letter from {from}][ to {to}]"), author: "from", source: [{ id: "from", label: msg("Written by") }, { id: "to", label: msg("To", "a letter") }], where: [page], date: msg("Date it was written"), text: msg("What it says") },
  { id: "book", label: msg("Book"), title: msg("[{name}][ ({year})]"), author: "by", source: [{ id: "name", label: msg("Title") }, { id: "by", label: msg("Author") }, { id: "year", label: msg("Year") }], where: [{ id: "volume", label: msg("Volume"), before: msg("vol."), read: "vol(?:ume|\\.)\\s*|b(?:in)?d\\.?\\s+(?=\\d)" }, page], text: msg("What the book says"),
    known: /bygdebok|gårdssoge|bygdesoge|ortsfamilienbuch|family history/i },
  { id: "website", label: msg("Website"), title: msg("[{name}]"), source: [{ id: "name", label: msg("Name of the site") }], where: [{ id: "address", label: msg("Web address"), before: "", read: "(?=https?:\\/\\/|www\\.)" }, { id: "seen", label: msg("Seen on"), hint: msg("Pages change"), before: msg("seen"), read: "seen\\s+" }], text: msg("What the page says") },
];
export const recordKind = (id: string | undefined) => RECORD_KINDS.find((k) => k.id === id);
/** The kind a source seems to be, by its title. */
export const kindOfTitle = (title: string) => RECORD_KINDS.find((k) => k.known?.test(title));

export type RecordValues = Record<string, string>;

/** The title of a new source; empty while nothing is filled in. */
export function recordTitle(k: RecordKind, v: RecordValues): string {
  const of = (id: string) => (v[id] ?? "").trim();
  if (!k.source.some((f) => of(f.id))) return "";
  const full = say(k.title).replace(/\[([^\]]*)\]/g, (_, part: string) => ([...part.matchAll(/\{(\w+)\}/g)].every((m) => of(m[1]!)) ? part : "")).split(/\{(\w+)\}/).reduce((out, x, i) => (i % 2 ? leadIn(out, of(x)) + of(x) : out + x), "");
  // its first part may have been left out
  const t = full.replace(/^[\s,]+/, "").trim();
  return t && t[0]!.toUpperCase() + t.slice(1);
}

/** As it is written in English and some others, and in the language of whoever writes. */
const reads = (f: WhereField) => new RegExp(`^(?:${f.read}${f.before ? `|${say(f.before).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+` : ""})(.+)$`, "i");

/** A line taken apart in the fields of a kind. What fits none stays with the field before it, or comes first in `rest`, so that nothing is lost. */
export function readWhere(k: RecordKind, line: string): { values: RecordValues; rest: string } {
  const values: RecordValues = {}, rest: string[] = [];
  let at: string | undefined;
  for (const piece of line.split(/,\s+/)) {
    if (!piece.trim()) continue;
    const f = k.where.find((x) => values[x.id] === undefined && reads(x).test(piece.trim()));
    if (f) values[(at = f.id)] = reads(f).exec(piece.trim())![1]!;
    else if (at) values[at] += `, ${piece}`;
    else rest.push(piece);
  }
  return { values, rest: rest.join(", ").trim() };
}
/** The fields as one line: "p. 112, no. 14". */
export function whereLine(k: RecordKind, values: RecordValues, rest = ""): string {
  const parts = k.where.flatMap((f) => {
    const typed = (values[f.id] ?? "").trim(), own = f.before ? reads(f).exec(typed)?.[1] ?? typed : typed; // "p. 5" typed under Page
    return own ? [f.before ? `${say(f.before)} ${own}` : own] : [];
  });
  return [rest, ...parts].filter(Boolean).join(", ");
}
