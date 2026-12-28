// Everything about one person, ready to show: the person panel's data.
// Pure: built from the tree and its index, so the server only sends it.
//
// Sources are numbered in order of first use; facts and names point at them
// by number ([1], [2]), as in a printed family history.

import { ageAt, dateText, yearIn } from "./dates";
import { placeChain, type TreeIndex } from "./index-tree";
import { confidenceLabel, eventLabel, familyTypeLabel, nameTypeLabel, relationLabel, roleLabel, surnameText } from "./labels";
import { msg, say, t as t_, type Marked } from "./words";
import { isHtmlNote, noteHtml } from "./richtext";
import type { FamilyType, Attribute, ChildRelation, DateValue, Event, EventRef, EventRole, Id, Note, Person, PersonLink, Sex, Tree } from "./tree";
import type { NameInput, Owner } from "./edit";
import { fileVersion, placeInPhoto } from "./media-edit";
import { IMPORT_NOTE } from "./photo-tags";
import { holders, isMain, namedPart, PART_ROLES, usesPrivately } from "./parts";
import type { CiteTarget } from "./sources";
import { todosOf, type Todo } from "./todo";


export interface PersonRef {
  id: Id;
  name: string;
  years: string;
  sex: Sex;
  /** Photo key: the person has a card photo (see the photo endpoint). */
  photo?: string;
}

export interface ProfileNote {
  id: Id; type?: string; html: string; length: number;
  /** The stored text, for editing: only on the person's own notes that are plain text. */
  text?: string;
  /** Stored as HTML (edited with formatting) rather than plain text. */
  rich?: boolean;
  private?: true;
}

export interface ProfileEvent {
  id: Id;
  type: Event["type"];
  label: string;
  date: string;
  sort: number;
  place?: string;
  placeId?: Id;
  /** That place is marked private. */
  placePrivate?: true;
  geo?: [number, number];
  description?: string;
  cause?: string;
  agency?: string;
  /** Age at the event: as recorded, else worked out from the birth date. */
  age?: string;
  /** Role when not the main person ("Witness", "Godparent"). */
  role?: string;
  attributes: { type: string; value: string; private?: true }[];
  notes: ProfileNote[];
  /** Source numbers. */
  cites: number[];
  /** own: the person's; family: a marriage etc.; part: someone else's, in which they took part; relative: a relative's birth or death. */
  kind: "own" | "family" | "part" | "relative";
  /** Who else took part: witnesses, godparents. */
  people?: ProfilePart[];
  /** In which they only took part: whose it is. */
  whose?: PersonRef[];
  /** Only shown to who can edit. */
  private?: true;
  relative?: { person: PersonRef; relation: string };
  /** For editing (own and family events): whose event it is and its stored values. */
  edit?: {
    owner: Owner; customType?: string; date: string; placeId?: Id; role: EventRole; age?: string;
    /** Other people and families whose fact it is too (a census). */
    shared: number;
  };
}

/** Someone who took part in a fact: a person in the tree, or a name. */
export interface ProfilePart { person?: PersonRef; name: string; /** In words: "Godparent". */ label: string; role: EventRole; customRole?: string }

/** Someone who isn't family. */
export interface ProfileLink {
  person: PersonRef;
  /** What they are: "Employer". */
  relation: string;
  /** The other way round: this person is the `relation` of `person`, whose link it is. */
  of?: true;
  notes: ProfileNote[]; cites: number[];
}

/** The people of a fact by what they were: "Godparents: A, B". */
export function partLines(people: ProfilePart[]): { role: string; people: ProfilePart[] }[] {
  const by = new Map<string, ProfilePart[]>();
  for (const p of people) by.set(p.label, [...(by.get(p.label) ?? []), p]);
  return [...by].map(([label, list]) => ({ role: list.length > 1 && (list[0]!.role === "witness" || list[0]!.role === "godparent") ? (list[0]!.role === "witness" ? t_("Witnesses") : t_("Godparents")) : label, people: list }));
}

export interface ProfileName {
  type: string;
  full: string;
  given: string;
  surname: string;
  call?: string;
  nickname?: string;
  title?: string;
  suffix?: string;
  date?: string;
  cites: number[];
  /** The stored name, for editing. */
  input: NameInput;
}

export interface ProfileSource {
  n: number;
  citationId: Id;
  sourceId?: Id;
  title: string;
  author?: string;
  pubInfo?: string;
  page?: string;
  date?: string;
  confidence?: string;
  repository?: string;
  /** It or the source is marked private. */
  private?: true;
  /** The citation's transcription. */
  text?: string;
  notes: ProfileNote[];
  /** What on this profile the citation is for, to edit or take it off. */
  on: { target: CiteTarget; label: string }[];
  /** How many records use the citation, here and elsewhere (editing it changes all of them). */
  uses: number;
  /** The stored citation, for editing. */
  input: { page: string; date: string; confidence?: number; text: string };
}

export interface ProfileMedia {
  id: Id;
  /** The crop showing this person, in percent [left, top, right, bottom]. */
  region?: [number, number, number, number];
  title?: string;
  date?: string;
  mime?: string;
  /** See fileVersion. */ v?: string;
  private?: true;
  /** Where in it this person is: a dot or a square, in percent. */
  at?: number[];
  /** Other people linked to this photo, and where they are in it. */
  people: (PersonRef & { at?: number[] })[];
}

export interface Profile {
  person: PersonRef;
  ref?: string;
  sex: Sex;
  private?: true;
  living: boolean;
  names: ProfileName[];
  birth?: { date: string; place?: string };
  death?: { date: string; place?: string };
  events: ProfileEvent[];
  /** index: its place among the stored ones; some of those are not shown. */
  attributes: { type: string; value: string; cites: number[]; index: number; private?: true }[];
  /** `rel`: how the person is related to these parents, for editing (missing = birth). */
  parents: { familyId: Id; father?: PersonRef; mother?: PersonRef; relation?: string; rel?: ChildRelation; siblings: PersonRef[];
    /** Children of either parent with someone else; `via` is the shared parent. */
    halfSiblings?: (PersonRef & { via: PersonRef })[] }[];
  /** A child's `rel`: how they are related to this person, for editing (missing = birth). */
  families: { familyId: Id; /** Undefined when not recorded. */ type?: string; kind: FamilyType; partner?: PersonRef; children: (PersonRef & { relation?: string; rel?: ChildRelation })[] }[];
  /** Neighbours, employers, friends: only on the profile, never in the tree. */
  links: ProfileLink[];
  notes: ProfileNote[];
  /** Notes Gramps made while importing a GEDCOM: kept, shown apart. */
  importNotes: ProfileNote[];
  /** What there is to find out about them; not among the notes. */ todos: Todo[];
  /** Labels of one's own; only for those who edit. */ tags?: string[];
  media: ProfileMedia[];
  sources: ProfileSource[];
  /** Ids and bookkeeping from other programs (MyHeritage RIN, update stamps). */
  technical: { label: string; value: string }[];
  /** Sources for the person as a whole. */
  cites: number[];
  /** The biography: the person's note of type "Biography". */
  biography?: ProfileNote;
  /** Recorded as living or not; undefined when worked out from the events. */
  livingSet?: boolean;
  stats: ProfileStats;
}

export interface ProfileStats {
  /** Age at death, or now for the living: "84", "abt. 84". */
  age?: string;
  lifespan?: string;
  partners: number;
  children: number;
  grandchildren: number;
  greatGrandchildren: number;
  descendants: number;
  /** Generations below (1 = children only). */
  descendantGenerations: number;
  ancestors: number;
  /** Generations above with at least one known ancestor (1 = parents). */
  ancestorGenerations: number;
  siblings: number;
  facts: number;
  photos: number;
  sources: number;
  /** Distinct places in the person's own events, most used first. */
  places: { name: string; count: number }[];
  /** What is not recorded yet. */
  missing: Missing[];
}

const BIOGRAPHY = "Biography"; // same as edit.ts BIOGRAPHY; not shown
const TECH_ATTRIBUTES = new Set(["RIN", "_UID", "REFN", "AFN"]);
const isTechEvent = (e: Event) => e.type === "custom" && /^(_|MYHERITAGE:|Reference Number$)/.test(e.customType ?? "");
const BIRTHS = new Set(["birth", "christening", "baptism"]);
const DEATHS = new Set(["death", "burial", "cremation"]);

/** Undated facts: births first, deaths last, the rest just before the deaths. */
function sortOf(e: Event): number {
  if (e.date?.sort) return e.date.sort;
  if (BIRTHS.has(e.type)) return -1;
  if (e.type === "death") return 9e8 + 1;
  if (DEATHS.has(e.type)) return 9e8 + 2;
  return 9e8;
}

/** One of three texts marked with msg(), by sex. */
const word = (sex: Sex, m: Marked, f: Marked, u: Marked) => say(sex === "M" ? m : sex === "F" ? f : u);
const DEATH_OF_PARENT = [msg("Death of father"), msg("Death of mother"), msg("Death of parent")] as const, DEATH_OF_PARTNER = [msg("Death of husband"), msg("Death of wife"), msg("Death of partner")] as const;
const BIRTH_OF = [msg("Birth of son"), msg("Birth of daughter"), msg("Birth of child")] as const, PARTNER = [msg("husband"), msg("wife"), msg("partner")] as const;
/** What can be missing: shown with say(), and what the page does about each goes by these. */
export const MISSING = {
  birthDate: msg("Birth date"), birthPlace: msg("Birth place"), deathDate: msg("Death date"), deathPlace: msg("Death place"),
  parents: msg("Parents"), father: msg("Father"), mother: msg("Mother"), photo: msg("Photo"), sources: msg("Sources"),
} as const;
export type Missing = keyof typeof MISSING;

export interface ProfileOptions {
  /** Card photo key for a person, if any. */
  photoOf?: (id: Id) => string | undefined;
  /** Name and years for a person (the layout graph has them ready). */
  refOf?: (id: Id) => PersonRef | undefined;
  /** false: ancestors and descendants are not counted (many profiles at once). */
  counts?: boolean;
}

/** Sources numbered in order of first use: `cite` gives the numbers for a list of citations. */
export function sourceNumbers(t: Tree, ix: TreeIndex) {
  const sources: ProfileSource[] = [];
  const numberOf = new Map<Id, number>();
  const cite = (ids?: Id[], on?: { target: CiteTarget; label: string }) => (ids ?? []).flatMap((cid) => {
    let n = numberOf.get(cid);
    if (n !== undefined) {
      const src = sources[n - 1]!;
      if (on && !src.on.some((o) => JSON.stringify(o.target) === JSON.stringify(on.target))) src.on.push(on);
    } else {
      const c = t.citations.get(cid);
      if (!c) return [];
      const s = c.sourceId ? t.sources.get(c.sourceId) : undefined;
      n = sources.length + 1;
      numberOf.set(cid, n);
      const repo = s?.repositoryRefs[0] ? t.repositories.get(s.repositoryRefs[0].repositoryId)?.name : undefined;
      sources.push(clean({
        n, citationId: cid, sourceId: s?.id, title: s?.title || t_("(untitled source)"), author: s?.author, pubInfo: s?.pubInfo,
        page: c.page, date: dateText(c.date) || undefined, confidence: c.confidence !== undefined ? confidenceLabel(c.confidence) : undefined,
        repository: repo, private: c.private || s?.private || undefined, text: c.text, notes: notesOf(t, c.noteIds),
        on: on ? [on] : [], uses: (ix.usedBy.get(cid) ?? []).length,
        input: clean({ page: c.page ?? "", date: dateText(c.date), confidence: c.confidence, text: c.text ?? "" }),
      }));
    }
    return [n];
  });
  return { sources, cite };
}

export function buildProfile(t: Tree, ix: TreeIndex, id: Id, opts: ProfileOptions = {}): Profile | undefined {
  const p = t.persons.get(id);
  if (!p) return undefined;

  const refCache = new Map<Id, PersonRef | undefined>();
  const ref = (pid?: Id): PersonRef | undefined => {
    if (!pid) return undefined;
    if (!refCache.has(pid)) refCache.set(pid, opts.refOf?.(pid) ?? basicRef(t, pid, opts.photoOf));
    return refCache.get(pid);
  };

  const { sources, cite } = sourceNumbers(t, ix);

  const birthEvent = firstOf(t, p, BIRTHS);
  const deathEvent = firstOf(t, p, DEATHS);
  const birthDate = birthEvent?.date;
  const deathSort = deathEvent?.date?.sort;
  const technical: Profile["technical"] = [];

  const eventOf = (r: EventRef, kind: ProfileEvent["kind"], owner: Owner): ProfileEvent | undefined => {
    const e = t.events.get(r.eventId);
    if (!e) return undefined;
    if (isTechEvent(e)) {
      technical.push({ label: eventLabel(e), value: [dateText(e.date), e.description].filter(Boolean).join(" · ") });
      return undefined;
    }
    const pl = e.placeId ? t.places.get(e.placeId) : undefined, h = holders(t, ix, e.id), part = kind === "own" && !isMain(r.role) && !h.main.some((m) => m.id === id);
    if (part) kind = "part";
    const people: ProfilePart[] = h.others.filter((o) => o.ref !== r).flatMap((o) => {
      const person = ref(o.id);
      return person ? [clean({ person, name: person.name, label: roleLabel(o.ref.role, o.ref.customRole), role: o.ref.role, customRole: o.ref.customRole })] : [];
    });
    for (const a of visibleAttributes(e.attributes)) { const n = a.private ? undefined : namedPart(a); if (n) people.push(clean({ ...n, label: roleLabel(n.role, n.customRole) })); }
    const order = (x: ProfilePart) => { const i = PART_ROLES.indexOf(x.role); return i < 0 ? PART_ROLES.length : i; };
    people.sort((a, b) => order(a) - order(b));
    const whose = part ? h.main.flatMap((m) => (m.c === "persons" ? [m.id] : [t.families.get(m.id)?.fatherId, t.families.get(m.id)?.motherId])).map(ref).filter((x): x is PersonRef => !!x) : [];
    const age = r.age ?? (BIRTHS.has(e.type) && kind === "own" ? undefined : ageAt(birthDate, e.date));
    return clean({
      id: e.id, type: e.type, label: eventLabel(e), date: dateText(e.date), sort: sortOf(e),
      place: placeChain(t, e.placeId).join(", ") || undefined, placeId: e.placeId, placePrivate: pl?.private || undefined,
      geo: pl?.lat !== undefined && pl.long !== undefined ? [pl.lat, pl.long] as [number, number] : undefined,
      description: e.description, cause: e.cause, agency: e.agency, age,
      role: r.role === "primary" || r.role === "family" ? undefined : roleLabel(r.role, r.customRole),
      private: e.private || usesPrivately(t, ix, e.id) || undefined, people: people.length ? people : undefined, whose: whose.length ? whose : undefined,
      attributes: visibleAttributes(e.attributes).filter((a) => a.private || !namedPart(a)).concat(visibleAttributes(r.attributes)).map(({ type, value, private: priv }) => ({ type, value, ...(priv && { private: true as const }) })),
      notes: notesOf(t, [...e.noteIds, ...(r.noteIds ?? [])]),
      cites: [
        ...cite(e.citationIds, { target: { kind: "event", id: e.id }, label: eventLabel(e) }),
        ...cite(r.citationIds, { target: { ...owner, eventRefId: e.id }, label: owner.kind === "family" ? t_("{fact} (the family's part)", { fact: eventLabel(e) }) : t_("{fact} (this person's part)", { fact: eventLabel(e) }) }),
      ],
      kind,
      edit: clean({
        owner, customType: e.customType, date: dateText(e.date), placeId: e.placeId, role: r.role, age: r.age,
        shared: h.main.filter((m) => m.id !== owner.id).length,
      }),
    });
  };

  // names first, so their sources come first after the person's own
  const personCites = cite(p.citationIds, { target: { kind: "person", id }, label: t_("The person as a whole") });
  const names: ProfileName[] = p.names.map((n, nameIndex) => {
    const surname = surnameText(n);
    return clean({
      type: nameTypeLabel(n.type), full: [n.title, n.given, surname, n.suffix].filter(Boolean).join(" ") || t_("(no name)"),
      given: n.given, surname, call: n.call, nickname: n.nickname, title: n.title, suffix: n.suffix,
      date: dateText(n.date) || undefined,
      cites: cite(n.citationIds, { target: { kind: "person", id, nameIndex }, label: t_("Name: {name}", { name: [n.given, surname].filter(Boolean).join(" ") || t_("(no name)") }) }),
      input: clean({
        type: n.type, given: n.given, surnames: n.surnames.map((x) => ({ ...x })), title: n.title, suffix: n.suffix,
        nickname: n.nickname, call: n.call, date: dateText(n.date) || undefined,
      }) as NameInput,
    });
  });

  const events: ProfileEvent[] = [];
  for (const r of p.eventRefs) { const e = eventOf(r, "own", { kind: "person", id }); if (e) events.push(e); }

  const parents: Profile["parents"] = [];
  for (const fid of ix.parentFamilies.get(id) ?? []) {
    const f = t.families.get(fid)!;
    const c = f.children.find((x) => x.personId === id);
    const rel = c?.fatherRel || c?.motherRel ? `${relationLabel(c.fatherRel)} / ${relationLabel(c.motherRel)}` : undefined;
    parents.push(clean({
      familyId: fid, father: ref(f.fatherId), mother: ref(f.motherId), relation: rel, rel: c?.fatherRel ?? c?.motherRel,
      siblings: f.children.filter((x) => x.personId !== id).map((x) => ref(x.personId)!).filter(Boolean),
      halfSiblings: [f.fatherId, f.motherId].flatMap((pid) => {
        const via = ref(pid);
        if (!pid || !via) return [];
        return (ix.partnerFamilies.get(pid) ?? []).filter((o) => o !== fid).flatMap((o) =>
          (t.families.get(o)?.children ?? []).filter((x) => x.personId !== id).map((x) => ref(x.personId)).filter((r): r is PersonRef => !!r).map((r) => ({ ...r, via })));
      }),
    }));
    for (const pid of [f.fatherId, f.motherId]) {
      const d = pid ? deathOf(t, pid) : undefined;
      const who = ref(pid);
      if (d && who && within(d.date, birthDate?.sort, deathSort)) events.push(relativeEvent(d, who, word(who.sex, ...DEATH_OF_PARENT), birthDate));
    }
  }

  const families: Profile["families"] = [];
  for (const fid of ix.partnerFamilies.get(id) ?? []) {
    const f = t.families.get(fid)!;
    const partnerId = f.fatherId === id ? f.motherId : f.fatherId;
    const partner = ref(partnerId);
    families.push(clean({
      familyId: fid, type: f.type === "unknown" ? undefined : familyTypeLabel(f.type), kind: f.type, partner,
      children: f.children.map((c) => {
        const r = ref(c.personId);
        if (!r) return undefined;
        const rel = f.fatherId === id ? c.fatherRel : c.motherRel;
        return rel && rel !== "birth" ? { ...r, relation: relationLabel(rel), rel } : r;
      }).filter((x): x is PersonRef => !!x),
    }));
    for (const r of f.eventRefs) {
      const e = eventOf(r, "family", { kind: "family", id: fid });
      if (!e) continue;
      if (partner) e.relative = { person: partner, relation: word(partner.sex, ...PARTNER) };
      events.push(e);
    }
    if (partnerId && partner) {
      const d = deathOf(t, partnerId);
      if (d && within(d.date, birthDate?.sort, deathSort)) events.push(relativeEvent(d, partner, word(partner.sex, ...DEATH_OF_PARTNER), birthDate));
    }
    for (const c of f.children) {
      const b = birthOf(t, c.personId);
      const who = ref(c.personId);
      if (b && who && within(b.date, birthDate?.sort, deathSort)) events.push(relativeEvent(b, who, word(who.sex, ...BIRTH_OF), birthDate));
    }
  }
  events.sort((a, b) => a.sort - b.sort);

  const attributes = (p.attributes ?? []).flatMap((a, index) => (isVisibleAttribute(a)
    ? [{ type: a.type, value: a.value, cites: cite(a.citationIds, { target: { kind: "person", id: p.id, attributeIndex: index }, label: a.type }), index, ...(a.private && { private: true as const }) }] : []));
  for (const a of p.attributes ?? []) if (TECH_ATTRIBUTES.has(a.type)) technical.push({ label: a.type, value: a.value });
  if (p.ref) technical.unshift({ label: t_("Gramps ID"), value: p.ref });
  if (p.uid) technical.push({ label: t_("Unique ID"), value: p.uid });

  // from both sides: theirs, and those of others that say what this person is to them
  const links: ProfileLink[] = [];
  const linkOf = (owner: Id, l: PersonLink, person: PersonRef | undefined, of?: true) => person && links.push(clean({
    person, relation: l.relation, of, notes: notesOf(t, l.noteIds, true),
    cites: cite(l.citationIds, { target: { kind: "person", id: owner, link: { to: l.personId, relation: l.relation } }, label: of ? t_("{relation} of {name}", { relation: l.relation, name: person.name }) : `${l.relation}: ${person.name}` }),
  }));
  for (const l of p.links ?? []) linkOf(id, l, ref(l.personId));
  for (const o of new Set((ix.usedBy.get(id) ?? []).flatMap((u) => (u.field === "links" ? [u.id] : [])))) for (const l of t.persons.get(o)?.links ?? []) if (l.personId === id) linkOf(o, l, ref(o), true);

  const allNotes = notesOf(t, p.noteIds, true), todos = todosOf(t, p);
  const biography = allNotes.find((n) => n.type === BIOGRAPHY);
  const media: ProfileMedia[] = p.mediaRefs.flatMap((r) => {
    const m = t.media.get(r.mediaId);
    if (!m?.path) return [];
    const people = (ix.usedBy.get(m.id) ?? []).filter((u) => u.collection === "persons" && u.id !== id).flatMap((u) => {
      const who = ref(u.id), at = placeInPhoto(t.persons.get(u.id)?.mediaRefs.find((x) => x.mediaId === m.id));
      return who ? [at ? { ...who, at } : who] : [];
    });
    return [clean({ id: m.id, v: fileVersion(m), region: r.region, at: placeInPhoto(r), title: m.title, date: dateText(m.date) || undefined, mime: m.mime, private: m.private || usesPrivately(t, ix, m.id) || undefined, people: dedupe(people) })];
  });

  const self = ref(id)!;
  return clean({
    person: self, ref: p.ref, sex: p.sex, private: p.private || undefined, living: !deathEvent && !self.years.includes("–") && self.years !== t_("Deceased"),
    names,
    birth: birthEvent ? clean({ date: dateText(birthEvent.date), place: placeChain(t, birthEvent.placeId).join(", ") || undefined }) : undefined,
    death: deathEvent ? clean({ date: dateText(deathEvent.date), place: placeChain(t, deathEvent.placeId).join(", ") || undefined }) : undefined,
    events, attributes, parents, families, links,
    notes: allNotes.filter((n) => n.type !== IMPORT_NOTE && n !== biography && !todos.some((x) => x.id === n.id)), todos, tags: p.tags,
    importNotes: allNotes.filter((n) => n.type === IMPORT_NOTE),
    media, sources, technical, cites: personCites,
    biography, livingSet: p.living,
    stats: personStats(t, ix, p, { events, sources: sources.length, photos: media.length, partners: families.length, parents, birth: birthEvent, death: deathEvent, counts: opts.counts }),
  });
}

// ---------------------------------------------------------------- stats

interface StatsInput {
  events: ProfileEvent[]; sources: number; photos: number; partners: number;
  parents: Profile["parents"]; birth?: Event; death?: Event; counts?: boolean;
}

function personStats(t: Tree, ix: TreeIndex, p: Person, x: StatsInput): ProfileStats {
  const childrenOf = (pid: Id) => (ix.partnerFamilies.get(pid) ?? []).flatMap((fid) => t.families.get(fid)?.children.map((c) => c.personId) ?? []);
  const parentsOf = (pid: Id) => (ix.parentFamilies.get(pid) ?? []).flatMap((fid) => {
    const f = t.families.get(fid);
    return f ? [f.fatherId, f.motherId].filter((v): v is Id => !!v) : [];
  });
  // generation by generation; a person reached twice (cousin marriages) counts once
  const walk = (next: (id: Id) => Id[]) => {
    const seen = new Set<Id>([p.id]);
    const perGen: number[] = [];
    for (let gen = [p.id]; gen.length; ) {
      const n: Id[] = [];
      for (const id of gen) for (const c of next(id)) if (!seen.has(c)) { seen.add(c); n.push(c); }
      if (n.length) perGen.push(n.length);
      gen = n;
    }
    return perGen;
  };
  const down = x.counts === false ? [] : walk(childrenOf), up = x.counts === false ? [] : walk(parentsOf);

  const now = new Date();
  const today: DateValue = { mod: "exact", start: { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() }, text: "", sort: 0 };
  const alive = !x.death && p.living !== false;
  const age = x.death ? ageAt(x.birth?.date, x.death.date) : alive ? ageAt(x.birth?.date, today) : undefined;
  const by = yearIn(x.birth?.date), dy = yearIn(x.death?.date);
  const lifespan = by || dy ? `${by ?? "?"}–${dy ?? (alive ? "" : "?")}` : undefined;

  const own = x.events.filter((e) => e.kind !== "relative");
  const places = new Map<string, number>();
  for (const e of own) if (e.place) places.set(e.place, (places.get(e.place) ?? 0) + 1);

  const missing: Missing[] = [];
  if (!x.birth?.date?.sort) missing.push("birthDate");
  if (!x.birth?.placeId) missing.push("birthPlace");
  // someone who was never said to be dead, but would be older than anyone gets
  if (x.death ? !x.death.date?.sort : p.living === false || (p.living === undefined && by !== undefined && now.getFullYear() - by > 115)) missing.push("deathDate");
  if (x.death && !x.death.placeId) missing.push("deathPlace");
  const father = x.parents.some((f) => f.father), mother = x.parents.some((f) => f.mother);
  if (!father || !mother) missing.push(father ? "mother" : mother ? "father" : "parents");
  // before photography there is none to miss
  if (!x.photos && (dy !== undefined ? dy >= 1860 : by !== undefined && by >= 1800)) missing.push("photo");
  if (!x.sources) missing.push("sources");

  return clean({
    age, lifespan, partners: x.partners,
    children: down[0] ?? 0, grandchildren: down[1] ?? 0, greatGrandchildren: down[2] ?? 0,
    descendants: down.reduce((a, b) => a + b, 0), descendantGenerations: down.length,
    ancestors: up.reduce((a, b) => a + b, 0), ancestorGenerations: up.length,
    siblings: new Set(x.parents.flatMap((f) => f.siblings.map((s) => s.id))).size,
    facts: own.length, photos: x.photos, sources: x.sources,
    places: [...places].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([name, count]) => ({ name, count })),
    missing,
  });
}

// ---------------------------------------------------------------- helpers

function basicRef(t: Tree, id: Id, photoOf?: (id: Id) => string | undefined): PersonRef | undefined {
  const p = t.persons.get(id);
  if (!p) return undefined;
  const n = p.names[0];
  const name = n ? [n.given, surnameText(n)].filter(Boolean).join(" ") : "";
  const b = firstOf(t, p, BIRTHS), d = firstOf(t, p, DEATHS);
  const y = (e?: Event) => String(yearIn(e?.date) ?? "");
  const years = b || d ? (d ? `${y(b)}–${y(d)}` : y(b)) : "";
  const photo = photoOf?.(id);
  return clean({ id, name: name || t_("(no name)"), years, sex: p.sex, photo });
}

function firstOf(t: Tree, p: Person, types: Set<string>): Event | undefined {
  // the first of the kinds listed, in that order (birth before christening)
  let best: Event | undefined, rank = Infinity;
  const order = [...types];
  for (const r of p.eventRefs) {
    if (r.role !== "primary") continue;
    const e = t.events.get(r.eventId);
    const i = e ? order.indexOf(e.type) : -1;
    if (e && i >= 0 && i < rank) { best = e; rank = i; }
  }
  return best;
}
const birthOf = (t: Tree, id: Id) => { const p = t.persons.get(id); return p ? firstOf(t, p, new Set(["birth", "christening", "baptism"])) : undefined; };
const deathOf = (t: Tree, id: Id) => { const p = t.persons.get(id); return p ? firstOf(t, p, new Set(["death", "burial"])) : undefined; };

/** A relative's event belongs on the timeline only when dated within the person's life. */
function within(d: DateValue | undefined, from?: number, to?: number): boolean {
  if (!d?.sort) return false;
  if (from && d.sort < from) return false;
  if (to && d.sort > to) return false;
  return !!from || !!to;
}

function relativeEvent(e: Event, person: PersonRef, label: string, birth?: DateValue): ProfileEvent {
  return clean({
    id: `${e.id}:${person.id}`, type: e.type, label, date: dateText(e.date), sort: e.date?.sort ?? 0,
    age: ageAt(birth, e.date), attributes: [], notes: [], cites: [], kind: "relative" as const, relative: { person, relation: label },
  });
}

export function notesOf(t: Tree, ids: Id[] = [], editable = false): ProfileNote[] {
  return ids.map((nid) => t.notes.get(nid)).filter((n): n is Note => !!n).map((n) => {
    const rich = n.format === "html" || isHtmlNote(n.text);
    return clean({
      id: n.id, type: n.type, html: noteHtml(n.text), length: n.text.length,
      rich: rich || undefined, text: editable && !rich ? n.text : undefined, private: n.private || undefined,
    });
  });
}

/** Shown for reading and editing: not the ids other programs keep. */
export const isVisibleAttribute = (a: Attribute) => !TECH_ATTRIBUTES.has(a.type);
const visibleAttributes = (as?: Attribute[]) => (as ?? []).filter(isVisibleAttribute);
const dedupe = (rs: PersonRef[]) => [...new Map(rs.map((r) => [r.id, r])).values()];

/** Drop undefined fields (smaller JSON, simpler tests). */
function clean<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}
