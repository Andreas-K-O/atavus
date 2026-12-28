// Filters: which people fit a number of conditions ("born in Dale before 1850",
// "no sources"). One list, FILTER_FIELDS, says what can be asked: the window
// where filters are made and the search itself both follow from it, so
// something new to filter on is one entry there. `parts` are what there is to
// fill in; `test` gives, for a condition, the check of one person.

import { msg, say, t as t_, type Marked } from "./words";
import { asGregorian } from "./calendars";
import { ageAt } from "./dates";
import { placeChain, type TreeIndex } from "./index-tree";
import { eventLabel } from "./labels";
import { plainOf } from "./lists";
import { nameMatcher } from "./names";
import { livingPeople } from "./select";
import { tagKey } from "./tags";
import { todosOf } from "./todo";
import type { ChildRef, Event, EventType, Id, Person, Tree } from "./tree";

export interface FilterRule {
  /** Of FILTER_FIELDS. */ field: string;
  /** Turned round: is not, has no. */ not?: true;
  text?: string; place?: string;
  /** A kind of fact: "census", or "custom:Hobbies". */ kind?: string;
  /** Years, or how many. */ from?: number; to?: number;
  /** Someone; left out: the home person, whoever that is. */ person?: Id;
  /** One of the choices, a tag, or the id of a saved filter. */ value?: string;
}
export interface PeopleFilter { /** One of the conditions is enough. */ any?: true; rules: FilterRule[] }
export interface SavedFilter extends PeopleFilter { id: string; name: string }

export type FilterPart = "kind" | "text" | "years" | "place" | "number" | "person" | "tag" | "saved" | "choice";
export interface FilterField {
  /** In saved filters; stays the same for good. */ id: string;
  group: Marked; label: Marked;
  /** How it reads, and how it reads turned round. */ is: [Marked, Marked];
  parts: FilterPart[];
  choices?: { value: string; label: Marked }[];
  /** What the text or the number is about. */ hint?: Marked;
  /** Says something with nothing filled in: "has a birth recorded". */ bare?: true;
  /** About what only those who edit see. */ edits?: true;
  test(r: FilterRule, c: Looking): (p: Person) => boolean;
}

/** The tree while people are looked for. */
export interface Looking {
  t: Tree; ix: TreeIndex; home?: Id;
  living(): ReadonlySet<Id>;
  /** The test of a saved filter. */ saved(id?: string): (p: Person) => boolean;
}

// ---------------------------------------------------------------- what the tests are made of

const nobody = () => false;
const lower = (s: string) => s.normalize("NFC").toLowerCase();
/** Every word typed is in it. */
function wordsIn(q?: string): ((s: string) => boolean) | undefined {
  const words = lower(q ?? "").split(/[\s,]+/).filter(Boolean);
  return words.length ? (s) => { const l = lower(s); return words.every((w) => l.includes(w)); } : undefined;
}
const between = (r: FilterRule): ((n: number) => boolean) | undefined =>
  r.from === undefined && r.to === undefined ? undefined : (n) => n >= (r.from ?? -Infinity) && n <= (r.to ?? Infinity);
/** A date with a year in the range; one from–to counts when any of it is. */
function inYears(r: FilterRule): ((e: Event) => boolean) | undefined {
  if (r.from === undefined && r.to === undefined) return undefined;
  return (e) => {
    const d = e.date && e.date.mod !== "text" ? asGregorian(e.date) : undefined, a = d?.start?.y ? d.start : d?.end, b = d?.end?.y ? d.end : a;
    if (!a?.y || !b?.y) return false;
    return (b.bc ? -b.y : b.y) >= (r.from ?? -Infinity) && (a.bc ? -a.y : a.y) <= (r.to ?? Infinity);
  };
}
/** Somewhere in it: the place, one of its other names, or what it lies in. */
function atPlace(r: FilterRule, { t }: Looking): ((e: Event) => boolean) | undefined {
  const fits = wordsIn(r.place), known = new Map<Id, boolean>();
  if (!fits) return undefined;
  return (e) => {
    if (!e.placeId) return false;
    let yes = known.get(e.placeId);
    if (yes === undefined) known.set(e.placeId, yes = fits([...placeChain(t, e.placeId), ...(t.places.get(e.placeId)?.altNames ?? []).map((n) => n.name)].join(" ")));
    return yes;
  };
}
const own = (p: Person, { t }: Looking): Event[] => p.eventRefs.flatMap((r) => (r.role === "primary" ? t.events.get(r.eventId) ?? [] : []));
/** Theirs, and those of them as a couple. */
const all = (p: Person, c: Looking): Event[] => [...own(p, c), ...(c.ix.partnerFamilies.get(p.id) ?? []).flatMap((f) => c.t.families.get(f)!.eventRefs).flatMap((r) => c.t.events.get(r.eventId) ?? [])];
const kindOf = (e: Event) => (e.type === "custom" ? `custom:${e.customType ?? ""}` : e.type);
const dated = (e: Event) => !!e.date && e.date.mod !== "text";

const BIRTH: EventType[] = ["birth", "baptism", "christening"], DEATH: EventType[] = ["death", "burial", "cremation"];
/** Birth or baptism, death or burial: the first of them that has a date says when, the first with a place says where. */
const once = (types: EventType[]): FilterField["test"] => (r, c) => {
  const year = inYears(r), place = atPlace(r, c);
  return (p) => {
    const es = own(p, c), l = types.flatMap((type) => es.filter((e) => e.type === type));
    if (!l.length) return false;
    const when = l.find(dated), where = l.find((e) => e.placeId);
    return (!year || (!!when && year(when))) && (!place || (!!where && place(where)));
  };
};
/** One and the same fact has to fit all that is asked. */
const some = (kind?: EventType): FilterField["test"] => (r, c) => {
  const year = inYears(r), place = atPlace(r, c), text = wordsIn(r.text), want = kind ?? r.kind;
  return (p) => all(p, c).some((e) => (!want || kindOf(e) === want) && (!year || year(e)) && (!place || place(e)) && (!text || text([e.description, e.cause, e.agency].join(" "))));
};
const count = (of: (p: Person, c: Looking) => number): FilterField["test"] => (r, c) => { const fits = between(r) ?? (() => true); return (p) => fits(of(p, c)); };

const parentsOf = (id: Id, { t, ix }: Looking) => (ix.parentFamilies.get(id) ?? []).flatMap((f) => { const x = t.families.get(f)!; return [x.fatherId, x.motherId].filter((q): q is Id => !!q); });
const childrenOf = (id: Id, { t, ix }: Looking) => (ix.partnerFamilies.get(id) ?? []).flatMap((f) => t.families.get(f)!.children.map((k) => k.personId));
/** Everyone reached from someone, with how many steps it took. */
function reach(from: Iterable<Id>, next: (id: Id) => Id[]): Map<Id, number> {
  const far = new Map<Id, number>([...from].map((id) => [id, 0])), queue = [...far.keys()];
  for (let i = 0; i < queue.length; i++) for (const id of next(queue[i]!)) if (!far.has(id)) { far.set(id, far.get(queue[i]!)! + 1); queue.push(id); }
  return far;
}
const line = (next: typeof parentsOf): FilterField["test"] => (r, c) => {
  const who = r.person ?? c.home;
  if (!who || !c.t.persons.has(who)) return nobody;
  const far = reach([who], (id) => next(id, c)), fits = between(r) ?? (() => true);
  return (p) => p.id !== who && far.has(p.id) && fits(far.get(p.id)!);
};
const born = (k: ChildRef, father: boolean) => { const rel = father ? k.fatherRel : k.motherRel; return !rel || rel === "birth"; };
const byBlood: FilterField["test"] = (r, c) => {
  const who = r.person ?? c.home, { t, ix } = c;
  if (!who || !t.persons.has(who)) return nobody;
  const up = reach([who], (id) => (ix.parentFamilies.get(id) ?? []).flatMap((f) => { const x = t.families.get(f)!, k = x.children.find((y) => y.personId === id)!; return [born(k, true) && x.fatherId, born(k, false) && x.motherId].filter((q): q is Id => !!q); }));
  const down = reach(up.keys(), (id) => (ix.partnerFamilies.get(id) ?? []).flatMap((f) => { const x = t.families.get(f)!; return x.children.filter((k) => born(k, x.fatherId === id)).map((k) => k.personId); }));
  return (p) => down.has(p.id);
};
const partnersOf = (id: Id, { t, ix }: Looking) => new Set((ix.partnerFamilies.get(id) ?? []).flatMap((f) => { const x = t.families.get(f)!; return [x.fatherId, x.motherId].filter((q): q is Id => !!q && q !== id); }));

function citations(p: Person, { t }: Looking): number {
  const s = new Set(p.citationIds);
  for (const n of p.names) for (const c of n.citationIds ?? []) s.add(c);
  for (const r of p.eventRefs) { for (const c of r.citationIds ?? []) s.add(c); if (r.role === "primary") for (const c of t.events.get(r.eventId)?.citationIds ?? []) s.add(c); }
  return s.size;
}
/** What someone can lack, and whether they do. */
const LACKS: Record<string, { label: Marked; test: (p: Person, c: Looking) => boolean }> = {
  birth: { label: msg("a date of birth or baptism"), test: (p, c) => !own(p, c).some((e) => BIRTH.includes(e.type) && dated(e)) },
  birthplace: { label: msg("a birthplace"), test: (p, c) => !own(p, c).some((e) => BIRTH.includes(e.type) && e.placeId) },
  death: { label: msg("a date of death (the dead only)"), test: (p, c) => !c.living().has(p.id) && !own(p, c).some((e) => DEATH.includes(e.type) && dated(e)) },
  deathplace: { label: msg("a place of death (the dead only)"), test: (p, c) => !c.living().has(p.id) && !own(p, c).some((e) => DEATH.includes(e.type) && e.placeId) },
  parents: { label: msg("parents (neither is known)"), test: (p, c) => !parentsOf(p.id, c).length },
  parent: { label: msg("one or both parents"), test: (p, c) => new Set(parentsOf(p.id, c)).size < 2 },
  partner: { label: msg("a partner"), test: (p, c) => !partnersOf(p.id, c).size },
  children: { label: msg("children"), test: (p, c) => !childrenOf(p.id, c).length },
  sources: { label: msg("sources"), test: (p, c) => !citations(p, c) },
  photo: { label: msg("a photo"), test: (p) => !p.mediaRefs.length },
  notes: { label: msg("notes"), test: (p, c) => p.noteIds.every((id) => !c.t.notes.has(id)) },
};

const pick = (o: Record<string, Marked>) => Object.entries(o).map(([value, label]) => ({ value, label }));
const PERSON = msg("Person"), FACTS = msg("Birth, death and other facts"), FAMILY = msg("Family"), RESEARCH = msg("Research");
const IS: [Marked, Marked] = [msg("is"), msg("is not")], HAS: [Marked, Marked] = [msg("has"), msg("has no")];

export const FILTER_FIELDS: FilterField[] = [
  { id: "name", group: PERSON, label: msg("Name"), is: IS, parts: ["text"], hint: msg("any part, also other spellings"),
    test: (r) => { const m = nameMatcher(r.text ?? ""); return (p) => p.names.some((n) => m([n.given, ...n.surnames.flatMap((s) => [s.prefix, s.name]), n.nickname].filter(Boolean).join(" ")) !== undefined); } },
  { id: "given", group: PERSON, label: msg("Given name"), is: IS, parts: ["text"], hint: msg("also other spellings"),
    test: (r) => { const m = nameMatcher(r.text ?? ""); return (p) => p.names.some((n) => m(n.given) !== undefined); } },
  { id: "surname", group: PERSON, label: msg("Surname"), is: IS, parts: ["text"], hint: msg("also other spellings"),
    test: (r) => { const m = nameMatcher(r.text ?? ""); return (p) => p.names.some((n) => m(n.surnames.flatMap((s) => [s.prefix, s.name]).filter(Boolean).join(" ")) !== undefined); } },
  { id: "sex", group: PERSON, label: msg("Sex"), is: IS, parts: ["choice"], choices: pick({ M: msg("male"), F: msg("female"), X: msg("other"), U: msg("not known") }), test: (r) => (p) => p.sex === r.value },
  { id: "living", group: PERSON, label: msg("Living"), is: IS, parts: ["choice"], choices: pick({ yes: msg("living"), no: msg("dead") }), test: (r, c) => { const l = c.living(); return (p) => l.has(p.id) === (r.value === "yes"); } },
  { id: "age", group: PERSON, label: msg("Age at death"), is: [msg("was"), msg("was not")], parts: ["number"], hint: msg("years"),
    test: (r, c) => { const fits = between(r) ?? (() => true); return (p) => { const es = own(p, c), first = (l: EventType[]) => l.flatMap((x) => es.filter((e) => e.type === x)).find(dated), a = ageAt(first(BIRTH)?.date, first(DEATH)?.date); return a !== undefined && fits(a.includes("<") ? 0 : Number(/\d+/.exec(a)![0])); }; } },

  { id: "birth", group: FACTS, label: msg("Birth or baptism"), is: [msg("is recorded"), msg("is not recorded")], parts: ["years", "place"], bare: true, test: once(BIRTH) },
  { id: "death", group: FACTS, label: msg("Death or burial"), is: [msg("is recorded"), msg("is not recorded")], parts: ["years", "place"], bare: true, test: once(DEATH) },
  { id: "marriage", group: FACTS, label: msg("Marriage"), is: [msg("is recorded"), msg("is not recorded")], parts: ["years", "place"], bare: true, test: some("marriage") },
  { id: "fact", group: FACTS, label: msg("Any other fact"), is: [msg("is recorded"), msg("is not recorded")], parts: ["kind", "years", "place", "text"], hint: msg("words in it"), bare: true, test: some() },

  { id: "ancestor", group: FAMILY, label: msg("Ancestor of"), is: IS, parts: ["person", "number"], hint: msg("generations"), test: line(parentsOf) },
  { id: "descendant", group: FAMILY, label: msg("Descendant of"), is: IS, parts: ["person", "number"], hint: msg("generations"), test: line(childrenOf) },
  { id: "blood", group: FAMILY, label: msg("Of the same blood as"), is: IS, parts: ["person"], test: byBlood },
  { id: "children", group: FAMILY, label: msg("Number of children"), is: IS, parts: ["number"], test: count((p, c) => new Set(childrenOf(p.id, c)).size) },
  { id: "partners", group: FAMILY, label: msg("Number of partners"), is: IS, parts: ["number"], test: count((p, c) => partnersOf(p.id, c).size) },

  { id: "tag", group: RESEARCH, label: msg("Tag"), is: HAS, parts: ["tag"], edits: true, test: (r) => { const k = tagKey(r.value ?? ""); return (p) => !!p.tags?.some((x) => tagKey(x) === k); } },
  { id: "missing", group: RESEARCH, label: msg("Something missing"), is: [msg("lacks"), msg("does not lack")], parts: ["choice"], choices: pick(Object.fromEntries(Object.entries(LACKS).map(([k, v]) => [k, v.label]))), test: (r, c) => { const l = LACKS[r.value ?? ""]; return l ? (p) => l.test(p, c) : nobody; } },
  { id: "sources", group: RESEARCH, label: msg("Number of sources"), is: IS, parts: ["number"], test: count(citations) },
  { id: "photos", group: RESEARCH, label: msg("Number of photos"), is: IS, parts: ["number"], test: count((p) => p.mediaRefs.length) },
  { id: "words", group: RESEARCH, label: msg("Notes and facts"), is: [msg("say"), msg("do not say")], parts: ["text"], hint: msg("words in them"),
    test: (r, c) => { const fits = wordsIn(r.text) ?? nobody; return (p) => p.noteIds.some((id) => { const n = c.t.notes.get(id); return !!n && fits(plainOf(n)); }) || own(p, c).some((e) => fits([e.description, e.cause, e.agency].join(" "))) || !!p.attributes?.some((a) => fits(a.value)); } },
  { id: "todo", group: RESEARCH, label: msg("Something to do"), is: [msg("is on the list"), msg("is not on the list")], parts: [], bare: true, edits: true, test: (_, c) => (p) => todosOf(c.t, p).some((x) => !x.done) },
  { id: "private", group: RESEARCH, label: msg("Private"), is: [msg("is marked"), msg("is not marked")], parts: [], bare: true, edits: true, test: () => (p) => !!p.private },
  { id: "filter", group: RESEARCH, label: msg("Another filter"), is: [msg("fits"), msg("does not fit")], parts: ["saved"], edits: true, test: (r, c) => c.saved(r.value) },
];
const FIELD = new Map(FILTER_FIELDS.map((f) => [f.id, f]));
export const filterField = (id: string): FilterField | undefined => FIELD.get(id);

/** Some filters to begin with. */
export const FILTER_IDEAS: { label: Marked; filter: PeopleFilter }[] = [
  { label: msg("My ancestors without parents"), filter: { rules: [{ field: "ancestor" }, { field: "missing", value: "parents" }] } },
  { label: msg("My blood relatives without sources"), filter: { rules: [{ field: "blood" }, { field: "sources", to: 0 }] } },
  { label: msg("Died as children"), filter: { rules: [{ field: "age", to: 14 }] } },
  { label: msg("Moved to another country"), filter: { any: true, rules: [{ field: "fact", kind: "emigration" }, { field: "fact", kind: "immigration" }] } },
  { label: msg("Large families"), filter: { rules: [{ field: "children", from: 8 }] } },
];

// ---------------------------------------------------------------- filters as a whole

/** Enough is filled in for the condition to say something; until then it is left out. */
export function ruleSays(r: FilterRule): boolean {
  const f = filterField(r.field);
  return !!f && (!!f.bare || f.parts.some((x) => (x === "person" ? true : x === "text" ? !!r.text?.trim() : x === "place" ? !!r.place?.trim() : x === "years" || x === "number" ? r.from !== undefined || r.to !== undefined : x === "kind" ? !!r.kind : !!r.value)));
}

const LONGEST = 200, MOST_RULES = 30;
/** A filter from outside, with nothing in it but what belongs there. */
export function readFilter(v: unknown): PeopleFilter | undefined {
  const o = v as { any?: unknown; rules?: unknown } | null;
  if (!o || typeof o !== "object" || !Array.isArray(o.rules) || o.rules.length > MOST_RULES) return undefined;
  const rules: FilterRule[] = [];
  for (const x of o.rules as Record<string, unknown>[]) {
    const f = typeof x?.field === "string" ? filterField(x.field) : undefined;
    if (!f) return undefined;
    const r: FilterRule = { field: f.id, ...(x.not === true && { not: true }) }, has = (p: FilterPart) => f.parts.includes(p);
    const text = (k: "text" | "place" | "kind" | "person" | "value") => { const s = x[k]; if (s === undefined || s === "") return true; if (typeof s !== "string" || s.length > LONGEST) return false; r[k] = s; return true; };
    const number = (k: "from" | "to") => { const n = x[k]; if (n === undefined) return true; if (!Number.isInteger(n) || Math.abs(n as number) > 9999) return false; r[k] = n as number; return true; };
    if ((has("text") && !text("text")) || (has("place") && !text("place")) || (has("kind") && !text("kind")) || (has("person") && !text("person")) || ((has("tag") || has("saved") || has("choice")) && !text("value"))
      || ((has("years") || has("number")) && (!number("from") || !number("to")))) return undefined;
    if (r.value !== undefined && f.choices && !f.choices.some((c) => c.value === r.value)) return undefined;
    rules.push(r);
  }
  return { ...(o.any === true && { any: true }), rules };
}
export function readSavedFilter(v: unknown): SavedFilter | undefined {
  const f = readFilter(v), { id, name } = (v ?? {}) as { id?: unknown; name?: unknown };
  if (!f || typeof id !== "string" || !/^[\w-]{1,60}$/.test(id) || typeof name !== "string" || !name.trim() || name.length > 80) return undefined;
  return { id, name: name.trim(), ...f };
}

/** Everyone who fits, in the order of the tree. With nothing asked, that is everyone. */
export function filterPeople(t: Tree, ix: TreeIndex, filter: PeopleFilter, o: { home?: Id; livingAge?: number; saved?: SavedFilter[]; year?: number; /** Who counts as living, when that is known already. */ alive?: ReadonlySet<Id> } = {}): Id[] {
  let living: ReadonlySet<Id> | undefined;
  const open: string[] = [], done = new Map<string, (p: Person) => boolean>();
  const c: Looking = {
    t, ix, home: o.home, living: () => (living ??= o.alive ?? livingPeople(t, ix, o.year, o.livingAge)),
    // one that is gone, or that asks for itself, fits nobody
    saved: (id = "") => {
      const f = o.saved?.find((x) => x.id === id);
      if (!f || open.includes(id)) return nobody;
      if (!done.has(id)) { open.push(id); done.set(id, test(f)); open.pop(); }
      return done.get(id)!;
    },
  };
  const test = (f: PeopleFilter): ((p: Person) => boolean) => {
    const rules = f.rules.filter(ruleSays).map((r) => { const is = filterField(r.field)!.test(r, c); return r.not ? (p: Person) => !is(p) : is; });
    return !rules.length ? () => true : f.any ? (p) => rules.some((r) => r(p)) : (p) => rules.every((r) => r(p));
  };
  const fits = test(filter);
  return [...t.persons.values()].filter(fits).map((p) => p.id);
}

/** A filter in words, a condition a line: "Birth or baptism: is recorded, 1800–1850, Dale". who: the name to use for someone. */
export function filterSays(filter: PeopleFilter, o: { who(id?: Id): string; saved?: SavedFilter[] }): string[] {
  const range = (r: FilterRule, years: boolean) => (r.from !== undefined && r.to !== undefined ? (r.from === r.to ? String(r.from) : `${r.from}–${r.to}`) : r.from !== undefined ? (years ? t_("from {n}", { n: String(r.from) }) : t_("at least {n}", { n: String(r.from) })) : r.to !== undefined ? (years ? t_("up to {n}", { n: String(r.to) }) : t_("at most {n}", { n: String(r.to) })) : "");
  const lines = filter.rules.filter(ruleSays).map((r) => {
    const f = filterField(r.field)!, plain = !r.not && (f.is === IS || f.is === HAS), hint = f.parts.includes("number") && f.hint ? ` ${say(f.hint)}` : "";
    const parts = f.parts.map((p) => {
      switch (p) {
        case "text": return r.text?.trim() && `“${r.text.trim()}”`;
        case "place": return r.place?.trim();
        case "years": case "number": { const x = range(r, p === "years"); return x && x + hint; }
        case "person": return o.who(r.person);
        case "kind": return r.kind && (r.kind.startsWith("custom:") ? r.kind.slice(7) : eventLabel({ type: r.kind as EventType }));
        case "saved": return o.saved?.find((x) => x.id === r.value)?.name ?? "";
        case "choice": { const c = f.choices?.find((x) => x.value === r.value); return c && say(c.label); }
        case "tag": return r.value;
      }
    }).filter(Boolean).join(", ");
    const is = plain ? "" : say(f.is[r.not ? 1 : 0]);
    return `${say(f.label)}: ${f.bare ? [is, parts].filter(Boolean).join(", ") : [is, parts].filter(Boolean).join(" ")}`;
  });
  return filter.any && lines.length > 1 ? [t_("People who fit at least one of these:"), ...lines] : lines;
}

export interface FactKind { id: string; label: string; facts: number }
/** The kinds of facts there are, the most used first. */
export function factKinds(t: Tree): FactKind[] {
  const n = new Map<string, FactKind>();
  for (const e of t.events.values()) { const id = kindOf(e), had = n.get(id); if (had) had.facts++; else n.set(id, { id, label: eventLabel(e), facts: 1 }); }
  return [...n.values()].sort((a, b) => b.facts - a.facts);
}
