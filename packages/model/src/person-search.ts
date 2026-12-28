// What to search for someone with on other sites, and what was looked for
// before. The searches are kept in a note on the person, one line for each,
// so that they are in the history, in every export, and readable anywhere.

import { t as t_, msg, did } from "./words";
import { countryCode, formerCountry } from "./countries";
import { EditError, ownerName, str, type Tx } from "./edit";
import { placeChain, type TreeIndex } from "./index-tree";
import { nameTypeLabel, surnameText } from "./labels";
import { dateSpan, type Span } from "./life";
import { notePlain } from "./richtext";
import { newId, type Event, type EventType, type Id, type Note, type Person, type Tree } from "./tree";

export const SEARCH_LOG = "Search log"; // not shown: kept in the tree
const TITLE = "Searched on other sites", SAID = { found: "Found something", nothing: "Nothing there" } as const; // not shown: kept in the tree
export type SearchOutcome = keyof typeof SAID;
export interface Looked { /** yyyy-mm-dd */ on: string; site: string; outcome: SearchOutcome; what: string }

export interface SearchName { label: string; given: string; surname: string }
export interface PersonSearch {
  name: string; living: boolean;
  names: SearchName[];
  /** Years they may have been born in, a little wide. */ born?: [number, number];
  /** Years they may have lived. */ lived?: [number, number];
  /** Birthplace without its country, the smallest place first. */ places: string[];
  /** Which of `places` to begin with is for the user to say. The country of birth, in English when it is known. */ country?: string;
  /** Codes of the countries things happened to them in. */ countries: string[];
  looked: Looked[];
}

const english = (code: string) => { try { return new Intl.DisplayNames("en", { type: "region" }).of(code); } catch { return undefined; } };
/** Other ways records write a father's name: Larsson and Larsen, Larsdatter and Larsdotter. */
function otherSpelling(s: string): string | undefined {
  const swap = (from: RegExp, to: string) => (from.test(s) ? s.replace(from, to) : undefined);
  return swap(/(?<=\p{L}{2}s)son$/u, "en") ?? swap(/(?<=\p{L}{2}s)en$/u, "son") ?? swap(/(?<=\p{L}{2}s)datter$/u, "dotter") ?? swap(/(?<=\p{L}{2}s)dotter$/u, "datter");
}

export function searchNamesOf(p: Person): SearchName[] {
  const out: SearchName[] = [];
  const add = (label: string, given: string, surname: string) => { if ((given || surname) && !out.some((n) => n.given === given && n.surname === surname)) out.push({ label, given, surname }); };
  for (const [i, n] of p.names.entries()) {
    const given = n.given.trim(), type = i || n.type ? nameTypeLabel(n.type) : t_("Name"), all = surnameText(n);
    add(type, given, all);
    if (n.surnames.length > 1) for (const s of n.surnames) if (s.name) add(type, given, [s.prefix, s.name].filter(Boolean).join(" "));
  }
  for (const n of [...out]) { const s = otherSpelling(n.surname); if (s) add(t_("Other spelling"), n.given, s); }
  return out.slice(0, 12);
}

/** Whole years of a span; its end is where the last year ends. */
const years = (s: Span): [number, number] => [Math.floor(s[0]), Math.max(Math.floor(s[0]), Math.ceil(s[1]) - 1)];

export function personSearch(t: Tree, ix: TreeIndex, id: Id, living: ReadonlySet<Id>, mainCountry = ""): PersonSearch | undefined {
  const p = t.persons.get(id);
  if (!p) return undefined;
  const own = p.eventRefs.filter((r) => r.role === "primary").flatMap((r) => t.events.get(r.eventId) ?? []);
  const all = [...own, ...(ix.partnerFamilies.get(id) ?? []).flatMap((f) => t.families.get(f)?.eventRefs ?? []).flatMap((r) => t.events.get(r.eventId) ?? [])];
  const pick = (...types: EventType[]): { e: Event; s: [number, number] } | undefined => { for (const type of types) for (const e of own) { const s = e.type === type ? dateSpan(e.date) : undefined; if (s) return { e, s: years(s) }; } return undefined; };
  const b = pick("birth", "christening", "baptism"), d = pick("death", "burial", "cremation");
  // a birth year is often a year or two off in censuses; a vague date is wide already
  const wide = b && (b.s[1] - b.s[0] > 2 ? 0 : 2), born: [number, number] | undefined = b && [b.s[0] - wide!, b.s[1] + wide!];
  const seen = all.flatMap((e) => { const s = e.type === "probate" ? undefined : dateSpan(e.date); return s ? years(s) : []; });
  const lived: [number, number] | undefined = born || seen.length ? [born?.[0] ?? Math.min(...seen), Math.max(d?.s[1] ?? (b ? b.s[1] + 100 : 0), ...seen)] : undefined;
  const at = (...types: EventType[]) => { for (const type of types) for (const e of own) if (e.type === type && e.placeId) return placeChain(t, e.placeId); return []; };
  const chain = at("birth", "christening", "baptism"), last = chain.at(-1), code = countryCode(last), isCountry = !!code || !!formerCountry(last);
  const countries = new Set<string>();
  for (const e of all) if (e.placeId) { const c = placeChain(t, e.placeId).at(-1), k = countryCode(c); for (const x of k ? [k] : formerCountry(c) ?? []) countries.add(x); }
  if (!countries.size && mainCountry) countries.add(mainCountry);
  const country = isCountry ? (code && english(code)) || last : undefined;
  return {
    name: `${p.names[0]?.given ?? ""} ${p.names[0] ? surnameText(p.names[0]) : ""}`.trim() || "(no name)", living: living.has(id), names: searchNamesOf(p),
    ...(born && { born }), ...(lived && { lived }), places: isCountry ? chain.slice(0, -1) : chain, ...(country && { country }), countries: [...countries], looked: lookedFor(t, p),
  };
}

// ---------------------------------------------------------------- what was looked for

const isLog = (n: Note | undefined): n is Note => !!n && (n.type === SEARCH_LOG || n.text.includes(TITLE) && notePlain(n.text).trimStart().startsWith(TITLE));
const LINE = new RegExp(`(\\d{4}-\\d\\d-\\d\\d) · ([^·]+?) · (${Object.values(SAID).join("|")})(?: · (.*?))?(?=\\s*(?:\\d{4}-\\d\\d-\\d\\d · |$))`, "gs");

/** The newest first. Lines that were changed by hand into something else are left alone, and not listed. */
export function lookedFor(t: Tree, p: Person): Looked[] {
  const out: Looked[] = [];
  for (const id of p.noteIds) {
    const n = t.notes.get(id);
    if (isLog(n)) for (const m of notePlain(n.text).matchAll(LINE)) out.push({ on: m[1]!, site: m[2]!.trim(), outcome: m[3] === SAID.found ? "found" : "nothing", what: (m[4] ?? "").trim() });
  }
  return out.map((l, i) => ({ l, i })).sort((a, b) => (a.l.on === b.l.on ? b.i - a.i : a.l.on < b.l.on ? 1 : -1)).map((x) => x.l);
}

/** Remember that someone was searched for. `on`: the user's own date, yyyy-mm-dd. */
export type SearchCommand = { cmd: "search.log"; personId: Id; site: string; outcome: SearchOutcome; what?: string; on: string };

export function searchLog(tx: Tx, c: SearchCommand): string {
  const p = tx.get<Person>("persons", c.personId, "person"), one = (s: string | undefined) => s?.replace(/\s+/g, " ").replace(/·/g, "-").trim();
  const site = one(str(c.site, t_("Where you looked"), 120)), what = one(str(c.what, t_("What was looked for"), 300));
  if (!site) throw new EditError(t_("Say where you looked."));
  if (typeof c.outcome !== "string" || !Object.hasOwn(SAID, c.outcome)) throw new EditError(t_("Say how it went."));
  if (typeof c.on !== "string" || !/^\d{4}-(0\d|1[0-2])-([0-2]\d|3[01])$/.test(c.on)) throw new EditError(t_("Bad date."));
  const line = [c.on, site, SAID[c.outcome], what].filter(Boolean).join(" · ");
  const id = p.noteIds.find((x) => isLog(tx.peek<Note>("notes", x)));
  if (id) {
    const n = tx.get<Note>("notes", id, "note");
    n.text += n.format === "html" ? `<p>${line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>` : `\n${line}`;
  } else {
    p.noteIds.push(tx.create<Note>("notes", { id: newId(), type: SEARCH_LOG, text: `${TITLE}\n${line}` }).id);
  }
  return did("Noted a search for {whose}: {site}", { whose: ownerName(tx, { kind: "person", id: c.personId }), site });
}
