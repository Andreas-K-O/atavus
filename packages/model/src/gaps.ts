// Settings › Dates and places missing: what was kept as text with a
// reading to accept, and facts without a place with a likely one.

import { t as t_, msg, didN } from "./words";
import { parseDateInput } from "./date-input";
import { foldWord, OR_WORDS, UNKNOWN_WORDS } from "./date-words";
import { dateText } from "./dates";
import { EditError, str, type EditCommand, type PlaceInput, type Tx } from "./edit";
import { isTechnical } from "./fields";
import { placeChain, type TreeIndex } from "./index-tree";
import { eventLabel } from "./labels";
import { holders } from "./parts";
import { recordLabel, type RecordLabel } from "./lists";
import { newId, type Citation, type DateValue, type Event, type Id, type Media, type Person, type Place, type Tree } from "./tree";

export interface DateFix { c: "events" | "citations" | "media" | "persons"; id: Id; /** Which name, for the dates of names. */ name?: number; /** As typed; empty removes the date. */ date: string }
export type GapCommand =
  | { cmd: "dates.fix"; fixes: DateFix[] }
  /** Give facts that have no place one. */
  | { cmd: "places.fill"; sets: { place: PlaceInput; eventIds: Id[] }[] };

// ---------------------------------------------------------------- dates

export interface DateSuggestion { /** Empty: there is nothing to keep. */ date: string; /** Something in the text is lost by it. */ loses?: true }
const nothing = new RegExp(`^(?:[-?.\\s]+|${UNKNOWN_WORDS})\\.?$`), either = new RegExp(`^(\\d{4})\\s*(?:/|\\s(?:${OR_WORDS})\\s)\\s*(\\d{4})$`);
const yearIn = /(?<!\d)(1[0-9]{3}|20[0-9]{2})(?!\d)/g;

/** The likeliest reading of a date the reader doesn't understand. */
export function suggestDate(text: string): DateSuggestion | undefined {
  const s = text.replace(/[\u00a0\s]+/g, " ").trim();
  if (!s || nothing.test(foldWord(s))) return { date: "" };
  const read = (x: string): string | undefined => {
    const r = parseDateInput(x);
    return r.understood && r.value ? dateText(r.value, "short") : undefined;
  };
  const ok = (x: string, loses = false): DateSuggestion | undefined => { const date = read(x); return date ? { date, ...(loses ? { loses: true as const } : {}) } : undefined; };
  // brackets, quotes, a full stop at the end; "?" and "ca" after it mean about
  let t = s.replace(/[()[\]"“”«»]/g, " ").replace(/[.,;:]+$/, "").replace(/\s+/g, " ").trim();
  const unsure = /\?|\b(?:ca|circa|omtrent|omkr|about|approx)\.?$/i.test(t);
  t = t.replace(/\?/g, " ").replace(/\s+(?:ca|circa|omtrent|omkr|about|approx)\.?$/i, "").replace(/\s+/g, " ").trim();
  const about = (x: string) => (unsure ? ok(`abt ${x}`) : undefined) ?? ok(x);
  const direct = about(t);
  if (direct) return direct;
  let m: RegExpExecArray | null;
  // 18/3-1850, 18/3 1850, 18.3 1850, 18-3-1850
  if ((m = /^(\d{1,2})[./-](\d{1,2})[\s.,-]+(\d{4})$/.exec(t))) { const r = about(`${m[1]}.${m[2]}.${m[3]}`); if (r) return r; }
  // parts written as zeros: 00.03.1850, 1850-00-00
  if ((m = /^0{1,2}[./-]0{1,2}[./-](\d{4})$/.exec(t) ?? /^(\d{4})[./-]0{1,2}[./-]0{1,2}$/.exec(t))) return about(m[1]!);
  if ((m = /^0{1,2}[./-](\d{1,2})[./-](\d{4})$/.exec(t))) { const r = about(`${m[1]}.${m[2]}`); if (r) return r; }
  if ((m = /^(\d{4})-(\d{1,2})-0{1,2}$/.exec(t))) { const r = about(`${m[1]}-${m[2]}`); if (r) return r; }
  // 1850s, 1850-årene, 1850-55, 1850/1855, "1850 or 1851"
  if ((m = /^(\d{3})0(?:['’]?s|[- ]?(?:årene|åra|tallet))$/i.exec(t))) return ok(`between ${m[1]}0 and ${m[1]}9`);
  if ((m = /^(\d{2})(\d{2})\s*[-–—]\s*(\d{2})$/.exec(t))) { const r = ok(`between ${m[1]}${m[2]} and ${m[1]}${m[3]}`); if (r) return r; }
  if ((m = either.exec(foldWord(t)))) { const r = ok(`between ${m[1]} and ${m[2]}`); if (r) return r; }
  // a range whose ends are vague themselves: "from abt 1850 to 9 Dec 1860"
  const VAGUE = /\b(?:abt|about|ca|circa|bef|before|før|aft|after|etter|est|calc?)\b\.?\s*/gi;
  if (/^(?:from|fra|bet|between|mellom)\b/i.test(t)) { const r = ok(t.replace(VAGUE, ""), true); if (r) return r; }
  // words around one year: at least the year
  const years = [...new Set([...t.matchAll(yearIn)].map((x) => x[1]!))];
  if (years.length === 1) return ok(`abt ${years[0]}`, true);
  if (years.length === 2) return ok(`between ${[...years].sort().join(" and ")}`, true);
  return undefined;
}

export interface UnreadDate extends Omit<DateFix, "date"> { what: string; on: RecordLabel; text: string; suggestion?: DateSuggestion }

export function unreadDates(t: Tree, ix: TreeIndex): UnreadDate[] {
  const out: UnreadDate[] = [];
  const look = (d: DateValue | undefined, c: DateFix["c"], id: Id, what: string, name?: number) => {
    if (d?.mod !== "text") return;
    const suggestion = suggestDate(d.text);
    out.push({ c, id, ...(name !== undefined ? { name } : {}), what, on: recordLabel(t, ix, c, id), text: d.text, ...(suggestion ? { suggestion } : {}) });
  };
  for (const e of t.events.values()) look(e.date, "events", e.id, eventLabel(e));
  for (const p of t.persons.values()) p.names.forEach((n, i) => look(n.date, "persons", p.id, t_("Name"), i));
  for (const c of t.citations.values()) look(c.date, "citations", c.id, t_("Source"));
  for (const m of t.media.values()) look(m.date, "media", m.id, t_("Photo or document"));
  return out;
}

const listOf = <T>(v: unknown, what: string): T[] => {
  if (!Array.isArray(v) || !v.length || v.length > 100_000) throw new EditError(what);
  return v as T[];
};

export function datesFix(tx: Tx, c: Extract<EditCommand, { cmd: "dates.fix" }>): string {
  const fixes = listOf<DateFix>(c.fixes, t_("No dates to change."));
  let removed = 0;
  for (const f of fixes) {
    if (!["events", "citations", "media", "persons"].includes(f?.c)) throw new EditError(t_("Unknown kind of date."));
    const rec = tx.get<Event | Citation | Media | Person>(f.c, f.id, "record");
    const o = (f.c === "persons" ? (rec as Person).names[f.name ?? -1] : rec) as { date?: DateValue } | undefined;
    if (o?.date?.mod !== "text") throw new EditError(t_("One of these dates has changed meanwhile. Look again."));
    const text = str(f.date, t_("Date"), 200), r = parseDateInput(text ?? "");
    if (!r.understood) throw new EditError(t_("“{text}” can't be read as a date.", { text: text ?? "" }));
    if (r.value) o.date = r.value; else { delete o.date; removed++; }
  }
  return removed === fixes.length ? didN(removed, "Removed {n} empty date", "Removed {n} empty dates") : didN(fixes.length, "Fixed {n} unreadable date", "Fixed {n} unreadable dates");
}

// ---------------------------------------------------------------- places

export const PLACE_HINTS = {
  "same-text": msg("The same fact elsewhere has this place"),
  "text-is-place": msg("The description is the name of a place"),
  "burial": msg("Buried where they died"),
  "death": msg("Died where they were buried"),
  "baptism": msg("Baptised where they were born"),
  "birth": msg("Born where they were baptised"),
  "siblings": msg("Born where all their siblings were"),
} as const;
export type PlaceHint = keyof typeof PLACE_HINTS;
export interface PlacelessFact {
  id: Id; kind: string; on: RecordLabel; date?: string; sort?: number; text?: string;
  /** Number in `places`. */
  hint?: { why: PlaceHint; place: number };
}
export interface MissingPlaces { places: { id: Id; chain: string }[]; rows: PlacelessFact[]; /** Left out: neither a date nor a text, so only "it happened". */ bare: number; /** Left out: what other programs keep for themselves. */ technical: number }

export function missingPlaces(t: Tree, ix: TreeIndex): MissingPlaces {
  const places: MissingPlaces["places"] = [], seen = new Map<Id, number>();
  const at = (id: Id) => { let n = seen.get(id); if (n === undefined) { n = places.push({ id, chain: placeChain(t, id).join(", ") }) - 1; seen.set(id, n); } return n; };
  const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

  const byName = new Map<string, Set<Id>>(), byText = new Map<string, Set<Id>>();
  const note = (m: Map<string, Set<Id>>, k: string, id: Id) => { const s = m.get(k); if (s) s.add(id); else m.set(k, new Set([id])); };
  for (const p of t.places.values()) { note(byName, key(p.name), p.id); note(byName, key(placeChain(t, p.id).join(", ")), p.id); }
  for (const e of t.events.values()) if (e.placeId && e.description) note(byText, `${eventLabel(e)}|${key(e.description)}`, e.placeId);
  // a common trade or school name with one place by chance says nothing: the same place at least twice
  const uses = new Map<string, number>();
  for (const e of t.events.values()) if (e.placeId && e.description) { const k = `${eventLabel(e)}|${key(e.description)}`; uses.set(k, (uses.get(k) ?? 0) + 1); }
  const only = (s: Set<Id> | undefined) => (s?.size === 1 ? [...s][0] : undefined);

  const factOf = (p: Person | undefined, ...types: Event["type"][]) => {
    for (const type of types) for (const r of p?.eventRefs ?? []) { const e = r.role === "primary" ? t.events.get(r.eventId) : undefined; if (e?.type === type && e.placeId) return e.placeId; }
    return undefined;
  };
  const siblingsPlace = (p: Person): Id | undefined => {
    const kids = (ix.parentFamilies.get(p.id) ?? []).slice(0, 1).flatMap((fid) => t.families.get(fid)!.children.map((x) => x.personId)).filter((id) => id !== p.id);
    const known = kids.map((id) => factOf(t.persons.get(id), "birth")).filter((x): x is Id => !!x);
    return known.length >= 2 ? only(new Set(known)) : undefined;
  };
  const hint = (e: Event): PlacelessFact["hint"] => {
    const give = (why: PlaceHint, id: Id | undefined) => (id ? { why, place: at(id) } : undefined);
    if (e.description) {
      const k = `${eventLabel(e)}|${key(e.description)}`;
      const h = give("same-text", (uses.get(k) ?? 0) > 1 ? only(byText.get(k)) : undefined) ?? give("text-is-place", only(byName.get(key(e.description))));
      if (h) return h;
    }
    const u = holders(t, ix, e.id).main[0], p = u && t.persons.get(u.id);
    if (!p || p.eventRefs.find((r) => r.eventId === e.id)?.role !== "primary") return undefined;
    switch (e.type) {
      case "burial": case "cremation": return give("burial", factOf(p, "death"));
      case "death": return give("death", factOf(p, "burial"));
      case "christening": case "baptism": return give("baptism", factOf(p, "birth"));
      case "birth": return give("birth", factOf(p, "baptism", "christening")) ?? give("siblings", siblingsPlace(p));
      default: return undefined;
    }
  };

  const out: MissingPlaces = { places, rows: [], bare: 0, technical: 0 };
  for (const e of t.events.values()) {
    if (e.placeId) continue;
    if (e.type === "custom" && (isTechnical(e.customType ?? "") || /^reference number$/i.test(e.customType ?? ""))) { out.technical++; continue; }
    const h = hint(e), text = [e.description, e.cause && t_("Cause: {cause}", { cause: e.cause })].filter(Boolean).join(" · ");
    if (!h && !text && !e.date?.text) { out.bare++; continue; }
    out.rows.push({
      id: e.id, kind: eventLabel(e), on: recordLabel(t, ix, "events", e.id),
      ...(e.date ? { date: dateText(e.date) } : {}), ...(e.date?.sort ? { sort: e.date.sort } : {}), ...(text ? { text } : {}), ...(h ? { hint: h } : {}),
    });
  }
  return out;
}

export function placesFill(tx: Tx, c: Extract<EditCommand, { cmd: "places.fill" }>): string {
  let n = 0, last = "";
  for (const s of listOf<{ place: PlaceInput; eventIds: Id[] }>(c.sets, t_("No facts to give a place."))) {
    let place: Place;
    const to = s?.place;
    if (to && "id" in to) place = tx.get<Place>("places", to.id, "place");
    else {
      const name = str(to?.name, t_("Place"), 300);
      if (!to || !name) throw new EditError(t_("Give the place a name."));
      if (to.parentId) tx.get<Place>("places", to.parentId, "place");
      place = tx.create<Place>("places", { id: newId(), name, enclosedBy: to.parentId ? [{ placeId: to.parentId }] : [], noteIds: [], citationIds: [], mediaRefs: [] });
    }
    last = place.name;
    for (const id of listOf<Id>(s.eventIds, t_("No facts to give a place."))) {
      const e = tx.get<Event>("events", id, "fact");
      if (e.placeId) throw new EditError(t_("One of these facts has a place now. Look again."));
      e.placeId = place.id;
      n++;
    }
  }
  return c.sets.length < 2 ? didN(n, "Gave {n} fact the place {place}", "Gave {n} facts the place {place}", { place: last }) : didN(n, "Gave {n} fact a place", "Gave {n} facts a place");
}
