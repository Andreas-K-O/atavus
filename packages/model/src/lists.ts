// Rows for the lists (Lists › People, Families, Events, Notes): only what the
// family graph in the browser doesn't already have. Places are sent once and
// pointed to by number, since the same ones come back thousands of times.

import { listOf } from "./join";
import { t as t_ } from "./words";
import { dateText, sayYear } from "./dates";
import { placeChain, type TreeIndex } from "./index-tree";
import { eventLabel, familyTypeLabel, surnameText } from "./labels";
import { livingPeople } from "./select";
import { isHtmlNote, noteHtml, notePlain } from "./richtext";
import type { Collection, DateValue, Event, EventRef, Family, Id, Media, Note, Person, Place, Source, Tree } from "./tree";

interface When { date?: string; /** yyyymmdd, for sorting. */ sort?: number; /** Number in `places`. */ place?: number }
export interface ListOf<T> { places: string[]; rows: T[] }

export interface PersonRow {
  id: Id; ref?: string;
  /** Other names (married, also known as), one text. */
  other?: string;
  born?: When; died?: When;
  /** Different citations on the person, their names and their facts. */
  sources: number; facts: number; notes: number; photos: number;
  living: boolean; changed?: string; tags?: string[];
}
export interface FamilyRow { id: Id; ref?: string; type: string; married?: When; /** "Divorce 1920" */ ended?: string; sources: number }
export interface EventRow extends When {
  id: Id; ref?: string; kind: string;
  /** Whose it is, main people first. */
  who: Id[];
  /** Others with a part in it (witnesses, godparents). */
  others: number;
  text?: string; sources: number;
  /** The date could not be read: only its text is kept. */
  unread?: true;
}
export interface NoteRow { id: Id; ref?: string; type?: string; start: string; length: number; on: RecordLabel[]; uses: number; changed?: string }
/** text, rich: for editing, as in ProfileNote. uses: how many records have it. */
export interface NoteDetail { id: Id; type?: string; html: string; text?: string; rich?: true; private?: true; length: number; uses: number; on: RecordLabel[]; changed?: string }
/** A record in words, and someone to open for it. */
export interface RecordLabel { label: string; personId?: Id }

function placeList(t: Tree) {
  const places: string[] = [];
  const seen = new Map<Id, number>();
  const at = (id?: Id): number | undefined => {
    if (!id || !t.places.has(id)) return undefined;
    let n = seen.get(id);
    if (n === undefined) { n = places.push(placeChain(t, id).join(", ")) - 1; seen.set(id, n); }
    return n;
  };
  return { places, at };
}
/** Without what is undefined. A new object: one that had something deleted is slow from then on. */
const defined = <T extends object>(o: T): T => { const out = {} as T; for (const k in o) if (o[k] !== undefined) out[k] = o[k]; return out; };
const when = (d: DateValue | undefined, place: number | undefined, pre = ""): When =>
  defined({ date: d ? sayYear(pre + dateText(d)) : undefined, sort: d?.sort || undefined, place });

export function peopleRows(t: Tree, ix: TreeIndex, livingAge?: number, living: ReadonlySet<Id> = livingPeople(t, ix, undefined, livingAge)): ListOf<PersonRow> {
  const { places, at } = placeList(t);
  const first = (p: Person, kinds: [Event["type"], string][]): When | undefined => {
    let some: When | undefined;
    for (const [type, pre] of kinds) for (const r of p.eventRefs) {
      const e = r.role === "primary" ? t.events.get(r.eventId) : undefined;
      if (e?.type !== type) continue;
      if (e.date) return when(e.date, at(e.placeId), pre);
      some ??= when(undefined, at(e.placeId));
    }
    return some;
  };
  const rows = [...t.persons.values()].map((p): PersonRow => {
    const cites = new Set(p.citationIds);
    for (const n of p.names) for (const c of n.citationIds ?? []) cites.add(c);
    let facts = 0;
    for (const r of p.eventRefs) {
      for (const c of r.citationIds ?? []) cites.add(c);
      if (r.role !== "primary") continue;
      facts++;
      for (const c of t.events.get(r.eventId)?.citationIds ?? []) cites.add(c);
    }
    const main = p.names[0] ? `${p.names[0].given} ${surnameText(p.names[0])}`.trim() : "";
    const other = [...new Set(p.names.slice(1).map((n) => `${n.given} ${surnameText(n)}`.trim()).filter((n) => n && n !== main))];
    for (const n of p.names) if (n.nickname) other.push(`“${n.nickname}”`);
    return defined({
      id: p.id, ref: p.ref, other: other.join(", ") || undefined,
      born: first(p, [["birth", ""], ["baptism", "bapt. "], ["christening", "bapt. "]]), died: first(p, [["death", ""], ["burial", "bur. "], ["cremation", "bur. "]]),
      sources: cites.size, facts, notes: p.noteIds.length, photos: p.mediaRefs.length, living: living.has(p.id), changed: p.changed, tags: p.tags,
    });
  });
  return { places, rows };
}

const ENDS = new Set<Event["type"]>(["divorce", "annulment", "divorce_filed"]);
export function familyRows(t: Tree): ListOf<FamilyRow> {
  const { places, at } = placeList(t);
  const rows = [...t.families.values()].map((f): FamilyRow => {
    const cites = new Set(f.citationIds);
    let married: When | undefined, ended: string | undefined;
    for (const r of f.eventRefs) {
      const e = t.events.get(r.eventId);
      if (!e) continue;
      for (const c of [...e.citationIds, ...(r.citationIds ?? [])]) cites.add(c);
      if (e.type === "marriage" && !married?.date) married = when(e.date, at(e.placeId));
      else if (ENDS.has(e.type)) ended ??= `${eventLabel(e)} ${dateText(e.date)}`.trim();
    }
    return defined({ id: f.id, ref: f.ref, type: familyTypeLabel(f.type), married, ended, sources: cites.size });
  });
  return { places, rows };
}

/** Who an event belongs to (main people first), and how many others have a part in it. */
export function peopleOf(t: Tree, ix: TreeIndex, eventId: Id): { who: Id[]; others: number } {
  // most events are one person's
  const only = ix.usedBy.get(eventId);
  if (only?.length === 1 && only[0]!.collection === "persons") return { who: [only[0]!.id], others: 0 };
  const who = new Set<Id>(), others = new Set<Id>();
  for (const u of ix.usedBy.get(eventId) ?? []) {
    if (u.collection === "families") {
      const f = t.families.get(u.id)!;
      for (const id of [f.fatherId, f.motherId]) if (id) who.add(id);
      if (!f.fatherId && !f.motherId && f.children[0]) who.add(f.children[0].personId);
    } else if (u.collection === "persons") {
      const role = t.persons.get(u.id)!.eventRefs.find((r: EventRef) => r.eventId === eventId)?.role;
      (role === "primary" || role === "bride" || role === "groom" || role === "family" ? who : others).add(u.id);
    }
  }
  if (!who.size) return { who: [...others], others: 0 };
  return { who: [...who], others: [...others].filter((id) => !who.has(id)).length };
}

export function eventRows(t: Tree, ix: TreeIndex): ListOf<EventRow> {
  const { places, at } = placeList(t);
  const rows = [...t.events.values()].map((e): EventRow => defined({
    id: e.id, ref: e.ref, kind: eventLabel(e), ...when(e.date, at(e.placeId)), ...peopleOf(t, ix, e.id),
    text: [e.description, e.cause && t_("Cause: {cause}", { cause: e.cause }), e.agency].filter(Boolean).join(" · ") || undefined,
    sources: e.citationIds.length, unread: e.date?.mod === "text" ? (true as const) : undefined,
  }));
  return { places, rows };
}

// ---------------------------------------------------------------- notes

const nameOf = (t: Tree, id?: Id) => {
  const n = id ? t.persons.get(id)?.names[0] : undefined;
  return (n && `${n.given} ${surnameText(n)}`.trim()) || "(no name)";
};

/** Any record in words: "Birth of Kari Lien", "Family of …", "Source: …". */
export function recordLabel(t: Tree, ix: TreeIndex, c: Collection, id: Id, depth = 0): RecordLabel {
  const rec = t[c].get(id);
  switch (c) {
    case "persons": return { label: nameOf(t, id), personId: id };
    case "families": {
      const f = rec as Family, ps = [f.fatherId, f.motherId].filter((x): x is Id => !!x);
      const one = ps[0] ?? f.children[0]?.personId;
      return { label: ps.length ? t_("Family of {list}", { list: listOf(ps.map((x) => nameOf(t, x))) }) : t_("A family"), ...(one ? { personId: one } : {}) };
    }
    case "events": {
      const { who } = peopleOf(t, ix, id), what = eventLabel(rec as Event);
      return who.length ? { label: t_("{what} of {list}", { what, list: listOf(who.slice(0, 2).map((x) => nameOf(t, x))) }), personId: who[0]! } : { label: what };
    }
    case "places": return { label: t_("Place: {name}", { name: (rec as Place).name }) };
    case "sources": return { label: t_("Source: {title}", { title: (rec as Source).title }) };
    case "media": return { label: t_("Photo or document: {title}", { title: (rec as Media).title ?? (rec as Media).originalPath.split(/[\\/]/).at(-1)! }) };
    case "citations": {
      const u = depth < 2 ? ix.usedBy.get(id)?.[0] : undefined;
      if (!u) return { label: t_("A citation") };
      const on = recordLabel(t, ix, u.collection, u.id, depth + 1);
      return { ...on, label: t_("Source for {label}", { label: on.label }) };
    }
    case "repositories": return { label: t_("A repository") };
    case "notes": return { label: t_("A note") };
  }
}
const usesOf = (t: Tree, ix: TreeIndex, id: Id, max: number) => {
  const seen = new Set<string>();
  const uses = (ix.usedBy.get(id) ?? []).filter((u) => !seen.has(u.id) && !!seen.add(u.id));
  return { uses: uses.length, on: uses.slice(0, max).map((u) => recordLabel(t, ix, u.collection, u.id)) };
};

// the text of a note without its formatting: worked out once per note (an edit makes a new note object)
const plain = new WeakMap<Note, string>();
/** Kept by the note itself. */
export const plainOf = (n: Note) => { let p = plain.get(n); if (p === undefined) { p = notePlain(n.text); plain.set(n, p); } return p; };
const START = 200;

export function noteRows(t: Tree, ix: TreeIndex): NoteRow[] {
  return [...t.notes.values()].map((n) => {
    const text = plainOf(n);
    return defined({ id: n.id, ref: n.ref, type: n.type, start: text.length > START ? `${text.slice(0, START)}…` : text, length: text.length, ...usesOf(t, ix, n.id, 2), changed: n.changed });
  });
}

export function noteDetail(t: Tree, ix: TreeIndex, id: Id): NoteDetail | undefined {
  const n = t.notes.get(id);
  if (!n) return undefined;
  const rich = n.format === "html" || isHtmlNote(n.text);
  return defined({ id, type: n.type, html: noteHtml(n.text), ...(rich ? { rich: true as const } : { text: n.text }), private: n.private || undefined, length: plainOf(n).length, ...usesOf(t, ix, id, 50), changed: n.changed });
}

/** Notes with every word typed, and the text around the first one. */
export function searchNotes(t: Tree, query: string): { id: Id; hit: string }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out: { id: Id; hit: string }[] = [];
  for (const n of t.notes.values()) {
    const text = plainOf(n), low = text.toLowerCase();
    const at = low.indexOf(words[0]!);
    if (at < 0 || !words.every((w) => low.includes(w))) continue;
    const from = Math.max(0, at - 60);
    out.push({ id: n.id, hit: `${from ? "…" : ""}${text.slice(from, at + 140)}${at + 140 < text.length ? "…" : ""}` });
  }
  return out;
}
