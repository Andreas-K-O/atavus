// What goes into an export: the whole tree or a branch, with living people
// kept, reduced to their names or left out, and private records, notes,
// sources and photos in or out. The result is a new tree (the original is not
// touched) that holds only what was chosen, with no links to what was left
// out. Records nothing links to stay when the whole tree is exported: a full
// export must not lose anything.

import { t as t_ } from "./words";
import { buildIndex, type TreeIndex } from "./index-tree";
import { holders, isMain } from "./parts";
import { withOpenPlaces } from "./open-places";
import { forEachRef, mapRefs } from "./refs";
import { yearIn } from "./dates";
import { COLLECTIONS, type Collection, type Event, type Family, type Id, type Person, type Tree } from "./tree";

export type LivingMode = "full" | "name" | "exclude";
export type ExportScope =
  | { kind: "all" }
  | { kind: "ancestors" | "descendants" | "both"; personId: Id; /** Generations from the person; leave out for all. */ gens?: number }
  /** Exactly these people, and the families between them. */
  | { kind: "people"; ids: Id[] };

export interface ExportSelection {
  scope?: ExportScope;
  /** Living people: everything, name only, or left out. Default "full". */
  living?: LivingMode;
  /** Records marked private. Default true (included). */
  privateRecords?: boolean;
  /** Notes. Default true. */
  notes?: boolean;
  /** Sources, citations and repositories. Default true. */
  sources?: boolean;
  /** Photos and other media records. Default true. */
  media?: boolean;
  /** The current year, for working out who is living (tests). */
  year?: number;
  /** Older than this counts as not living (the tree's setting). Default MAX_AGE. */
  livingAge?: number;
  /** Who counts as living, when that is known already. */
  alive?: ReadonlySet<Id>;
}

export interface SelectionResult {
  tree: Tree;
  /** People counted as living. */
  living: number;
  /** Living people reduced to their names. */
  reduced: number;
  /** Records left out, per collection. */
  leftOut: Record<Collection, number>;
}

/** No one lives longer than this: someone born (or first seen) earlier is not living. */
export const MAX_AGE = 110;
const ENDS_LIFE = new Set(["death", "burial", "cremation", "probate"]);
const BIRTHLIKE = new Set(["birth", "christening", "baptism"]);

/**
 * Who is living. A person's own "living" mark wins; then a death, burial,
 * cremation or probate means not living; then a birth (or the earliest dated
 * event) more than `maxAge` years ago means not living. People with no dates
 * of their own get an estimate from their parents, children and partners;
 * anyone still unknown counts as living, to be safe. Whoever can't have been
 * alive after 1900 is never living, whatever a mark or a mistyped date says.
 */
export function livingPeople(t: Tree, ix: TreeIndex = buildIndex(t), year = new Date().getFullYear(), maxAge = MAX_AGE): Set<Id> {
  const born = new Map<Id, number>(); // estimated birth year
  const dead = new Set<Id>();
  for (const p of t.persons.values()) {
    if (p.living === false) { dead.add(p.id); continue; }
    if (p.living === true) continue;
    let birth: number | undefined, first: number | undefined;
    for (const r of p.eventRefs) {
      if (r.role !== "primary") continue;
      const e = t.events.get(r.eventId);
      if (!e) continue;
      if (ENDS_LIFE.has(e.type)) { dead.add(p.id); break; }
      const y = e.date?.start?.bc ? undefined : yearIn(e.date);
      if (!y) continue;
      if (BIRTHLIKE.has(e.type)) birth = birth === undefined ? y : Math.min(birth, y);
      else first = first === undefined ? y : Math.min(first, y);
    }
    const y = birth ?? first;
    if (y !== undefined) born.set(p.id, y);
  }
  // relatives: parents about 25 years older, children 25 younger, partners the same
  const guess = (id: Id): number | undefined => {
    let out: number | undefined;
    const say = (who: Id | undefined, d: number) => { const y = who ? born.get(who) : undefined; if (y !== undefined && (out === undefined || y + d > out)) out = y + d; };
    for (const fid of ix.parentFamilies.get(id) ?? []) {
      const f = t.families.get(fid);
      say(f?.fatherId, 25); say(f?.motherId, 25);
    }
    for (const fid of ix.partnerFamilies.get(id) ?? []) {
      const f = t.families.get(fid)!;
      if (f.fatherId !== id) say(f.fatherId, 0);
      if (f.motherId !== id) say(f.motherId, 0);
      for (const c of f.children) say(c.personId, -25);
    }
    return out;
  };
  let unknown: Id[] = [];
  for (const p of t.persons.values()) if (p.living === undefined && !born.has(p.id) && !dead.has(p.id)) unknown.push(p.id);
  for (let pass = 0; pass < 6; pass++) {
    const next: [Id, number][] = [], still: Id[] = [];
    for (const id of unknown) { const y = guess(id); if (y === undefined) still.push(id); else next.push([id, y]); }
    for (const [id, y] of next) born.set(id, y);
    if (!next.length) break;
    unknown = still;
  }
  const living = new Set<Id>(), old = longGone(t, ix, maxAge);
  for (const p of t.persons.values()) {
    if (old.has(p.id)) continue;
    if (p.living === true) { living.add(p.id); continue; }
    if (dead.has(p.id)) continue;
    const y = born.get(p.id);
    if (y === undefined || y > year - maxAge) living.add(p.id);
  }
  return living;
}

/** Someone who died before this can't be anyone's living relative. */
const LONG_AGO = 1900;

/**
 * People who were dead before 1900, by all that is known of them and their
 * parents, partners, children and siblings. Trees have mistakes: a "living"
 * mark or a birth in 1985 on someone whose children were born around 1100. One
 * date that differs from the rest can be the mistake itself, so what most of
 * them say counts, and nobody is taken for long gone on the word of one.
 */
export function longGone(t: Tree, ix: TreeIndex, maxAge = MAX_AGE): Set<Id> {
  const firstIn = (refs: { eventId: Id; role: string }[]): number | undefined => {
    let out: number | undefined;
    for (const r of refs) {
      const d = r.role === "primary" || r.role === "family" ? t.events.get(r.eventId)?.date : undefined, y = d && d.mod !== "after" ? yearIn(d) : undefined;
      if (!y) continue;
      const at = d!.start!.bc ? -y : y;
      if (out === undefined || at < out) out = at;
    }
    return out;
  };
  const seen = new Map<Id, number>(); // the first year someone is heard of: they were born by then
  for (const p of t.persons.values()) { const y = firstIn(p.eventRefs); if (y !== undefined) seen.set(p.id, y); }
  const lastBirth = LONG_AGO - maxAge, old = new Set<Id>(), open: Id[] = [], latest = new Map<Id, number>();
  // each relative with a date: the latest year this person can have been born
  let past = 0, later = 0, least = 0;
  const say = (y: number | undefined, d: number) => { if (y !== undefined) { least = Math.min(least, y + d); if (y + d < lastBirth) past++; else later++; } };
  for (const p of t.persons.values()) {
    past = later = 0; least = lastBirth - 1;
    for (const fid of ix.parentFamilies.get(p.id) ?? []) {
      const f = t.families.get(fid)!;
      if (f.fatherId) say(seen.get(f.fatherId), 80);
      if (f.motherId) say(seen.get(f.motherId), 80);
      for (const c of f.children) if (c.personId !== p.id) say(seen.get(c.personId), 50);
    }
    for (const fid of ix.partnerFamilies.get(p.id) ?? []) {
      const f = t.families.get(fid)!;
      say(firstIn(f.eventRefs), 0);
      if (f.fatherId && f.fatherId !== p.id) say(seen.get(f.fatherId), 60);
      if (f.motherId && f.motherId !== p.id) say(seen.get(f.motherId), 60);
      for (const c of f.children) say(seen.get(c.personId), -10);
    }
    const own = seen.get(p.id);
    if (own === undefined ? past > later : own < lastBirth ? past >= later : past > later + 1) { old.add(p.id); latest.set(p.id, Math.min(least, own ?? least)); }
    else if (own === undefined && !later) open.push(p.id);
  }
  // no dates close by, but not far from someone long gone: from one to the next, as late as each can have been born
  const queue = [...old], undated = new Set(open);
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!, y = latest.get(id)!;
    const reach = (other: Id | undefined, d: number) => {
      if (!other || !undated.has(other) || y + d >= lastBirth || y + d >= (latest.get(other) ?? Infinity)) return;
      latest.set(other, y + d); old.add(other); queue.push(other);
    };
    for (const fid of ix.parentFamilies.get(id) ?? []) { const f = t.families.get(fid)!; reach(f.fatherId, -10); reach(f.motherId, -10); }
    for (const fid of ix.partnerFamilies.get(id) ?? []) { const f = t.families.get(fid)!; for (const o of [f.fatherId, f.motherId]) if (o !== id) reach(o, 60); for (const c of f.children) reach(c.personId, 80); }
  }
  return old;
}

/** The people in a branch: ancestors and/or descendants of one person (with the descendants' partners). */
export function branchPeople(t: Tree, ix: TreeIndex, scope: Extract<ExportScope, { personId: Id }>): Set<Id> {
  const out = new Set<Id>([scope.personId]);
  const max = scope.gens ?? Infinity;
  if (scope.kind !== "descendants") {
    let gen = [scope.personId];
    for (let g = 1; g <= max && gen.length; g++) {
      const next: Id[] = [];
      for (const id of gen) for (const fid of ix.parentFamilies.get(id) ?? []) {
        const f = t.families.get(fid)!;
        for (const pid of [f.fatherId, f.motherId]) if (pid && !out.has(pid)) { out.add(pid); next.push(pid); }
      }
      gen = next;
    }
  }
  if (scope.kind !== "ancestors") {
    let gen = [scope.personId];
    for (let g = 1; g <= max && gen.length; g++) {
      const next: Id[] = [];
      for (const id of gen) for (const fid of ix.partnerFamilies.get(id) ?? []) {
        const f = t.families.get(fid)!;
        for (const pid of [f.fatherId, f.motherId]) if (pid) out.add(pid);
        for (const c of f.children) if (!out.has(c.personId)) { out.add(c.personId); next.push(c.personId); }
      }
      gen = next;
    }
    // partners of the last generation shown
    for (const id of gen) for (const fid of ix.partnerFamilies.get(id) ?? []) {
      const f = t.families.get(fid)!;
      for (const pid of [f.fatherId, f.motherId]) if (pid) out.add(pid);
    }
  }
  return out;
}

/** Make the tree to export. */
export function selectForExport(whole: Tree, sel: ExportSelection = {}, ix: TreeIndex = buildIndex(whole)): SelectionResult {
  const scope = sel.scope ?? { kind: "all" };
  const livingMode = sel.living ?? "full";
  const keepPrivate = sel.privateRecords ?? true, src = keepPrivate ? whole : withOpenPlaces(whole);
  const keepNotes = sel.notes ?? true, keepSources = sel.sources ?? true, keepMedia = sel.media ?? true;
  const living = sel.alive ?? livingPeople(src, ix, sel.year, sel.livingAge);

  // 1. people and families
  let people = scope.kind === "all" ? new Set(src.persons.keys())
    : scope.kind === "people" ? new Set(scope.ids.filter((id) => src.persons.has(id))) : branchPeople(src, ix, scope);
  if ("personId" in scope && !src.persons.has(scope.personId)) throw new Error(t_("No such person"));
  const dropRecord = (o: { private?: boolean }) => !keepPrivate && !!o.private;
  people = new Set([...people].filter((id) => {
    const p = src.persons.get(id)!;
    return !dropRecord(p) && !(livingMode === "exclude" && living.has(id));
  }));
  const families = new Set<Id>();
  for (const f of src.families.values()) {
    if (dropRecord(f)) continue;
    const partners = [f.fatherId, f.motherId].filter((x): x is Id => !!x);
    const kp = partners.filter((id) => people.has(id)).length;
    const kc = f.children.filter((c) => people.has(c.personId)).length;
    const whole = kp === partners.length && kc === f.children.length;
    if (kp >= 2 || (kp >= 1 && kc >= 1) || kc >= 2 || (kp + kc >= 1 && whole)) families.add(f.id);
  }

  // 2. every other record reachable from them (and, for the whole tree, records nothing links to)
  const allowed = (c: Collection) =>
    !((c === "notes" && !keepNotes) || ((c === "citations" || c === "sources" || c === "repositories") && !keepSources) || (c === "media" && !keepMedia));
  const keep: Record<Collection, Set<Id>> = Object.fromEntries(COLLECTIONS.map((c) => [c, new Set<Id>()])) as Record<Collection, Set<Id>>;
  keep.persons = people;
  keep.families = families;
  const reduce = livingMode === "name" ? new Set([...people].filter((id) => living.has(id))) : new Set<Id>();
  const familyHasReduced = (f: Family) => [f.fatherId, f.motherId].some((id) => id && (reduce.has(id) || (livingMode === "exclude" && living.has(id))));
  const queue: [Collection, Id][] = [];
  /** The baptism of someone who is left out, or only a name, doesn't come along with the godparent. */
  const someoneElses = (id: Id) => {
    const { main } = holders(src, ix, id);
    return main.length > 0 && !main.some((m) => (m.c === "persons" ? people.has(m.id) && !reduce.has(m.id) : families.has(m.id) && !familyHasReduced(src.families.get(m.id)!)));
  };
  const visit = (c: Collection, id: Id) => {
    if (!allowed(c) || keep[c].has(id)) return;
    const o = src[c].get(id) as { private?: boolean } | undefined;
    if (!o || dropRecord(o)) return;
    keep[c].add(id);
    queue.push([c, id]);
  };
  const follow = (c: Collection, obj: unknown) => forEachRef(c, obj, (target, id) => {
    if (target === "persons" || target === "families") return; // never pulls people in
    visit(target, id);
  });
  for (const id of people) {
    if (reduce.has(id)) continue;
    const p = src.persons.get(id)!, others = p.eventRefs.filter((r) => !isMain(r.role) && someoneElses(r.eventId)), links = (p.links ?? []).filter((l) => !people.has(l.personId) || reduce.has(l.personId));
    follow("persons", others.length || links.length ? { ...p, eventRefs: p.eventRefs.filter((r) => !others.includes(r)), links: p.links?.filter((l) => !links.includes(l)) } : p);
  }
  for (const id of families) { const f = src.families.get(id)!; if (!familyHasReduced(f)) follow("families", f); }
  if (scope.kind === "all") {
    for (const c of COLLECTIONS) {
      if (c === "persons" || c === "families") continue;
      for (const id of src[c].keys()) if (!ix.usedBy.get(id)?.length) visit(c, id);
    }
  }
  while (queue.length) { const [c, id] = queue.pop()!; follow(c, src[c].get(id)); }

  // 3. copy what is kept, cutting links to what isn't
  const out: Tree = { meta: { ...src.meta } } as Tree;
  for (const c of COLLECTIONS) {
    const m = new Map<Id, unknown>();
    for (const id of keep[c]) m.set(id, copyOf(src[c].get(id)));
    (out as unknown as Record<Collection, Map<Id, unknown>>)[c] = m;
  }
  if (out.meta.homePersonId && !people.has(out.meta.homePersonId)) delete out.meta.homePersonId;
  for (const id of reduce) reducePerson(out.persons.get(id)!);
  if (reduce.size) for (const p of out.persons.values()) if (p.links) p.links = p.links.filter((l) => !reduce.has(l.personId));
  for (const f of out.families.values()) if (familyHasReduced(f)) { f.eventRefs = []; f.noteIds = []; f.citationIds = []; f.mediaRefs = []; delete f.attributes; delete f.raw; }
  for (const c of COLLECTIONS) for (const obj of out[c].values()) prune(c, obj, out, keepPrivate);

  const leftOut = Object.fromEntries(COLLECTIONS.map((c) => [c, whole[c].size - out[c].size])) as Record<Collection, number>;
  return { tree: out, living: living.size, reduced: reduce.size, leftOut };
}

/** A copy that shares nothing with the record: records are plain data, and structuredClone takes several times as long. */
export function copyOf<T>(v: T): T {
  if (typeof v !== "object" || v === null) return v;
  if (Array.isArray(v)) return v.map(copyOf) as T;
  const out: Record<string, unknown> = {};
  for (const k in v) out[k] = copyOf(v[k]);
  return out as T;
}

/** A living person, name only: names and sex stay; facts, notes, sources and photos go. */
function reducePerson(p: Person) {
  p.names = p.names.map((n) => ({ ...n, noteIds: undefined, citationIds: undefined, date: undefined, raw: undefined }))
    .map((n) => JSON.parse(JSON.stringify(n)));
  p.eventRefs = []; p.noteIds = []; p.citationIds = []; p.mediaRefs = [];
  delete p.attributes; delete p.raw; delete p.uid; delete p.links; delete p.tags;
  p.living = true;
}

/** Remove links to records that are not in `t` (and private sub-parts, when asked). */
export function prune(c: Collection, obj: unknown, t: Tree, keepPrivate: boolean) {
  const GONE = "\u0000";
  mapRefs(c, obj, (target, id) => (t[target].has(id) ? id : GONE));
  const ids = (a?: Id[]) => a?.filter((x) => x !== GONE);
  const subs = <T extends { private?: boolean; noteIds?: Id[]; citationIds?: Id[] }>(a: T[] | undefined): T[] | undefined => {
    if (!a) return a;
    const r = a.filter((x) => keepPrivate || !x.private);
    for (const x of r) { if (x.noteIds) x.noteIds = ids(x.noteIds); if (x.citationIds) x.citationIds = ids(x.citationIds); }
    return r;
  };
  const o = obj as Record<string, unknown> & {
    noteIds?: Id[]; citationIds?: Id[]; mediaRefs?: { mediaId: Id; private?: boolean; noteIds?: Id[]; citationIds?: Id[]; attributes?: Person["attributes"] }[];
    attributes?: Person["attributes"];
  };
  if (o.noteIds) o.noteIds = ids(o.noteIds);
  if (o.citationIds) o.citationIds = ids(o.citationIds);
  if (o.mediaRefs) {
    o.mediaRefs = subs(o.mediaRefs)!.filter((m) => m.mediaId !== GONE);
    for (const m of o.mediaRefs) if (m.attributes) m.attributes = subs(m.attributes);
  }
  if (o.attributes) o.attributes = subs(o.attributes);
  switch (c) {
    case "persons": {
      const p = obj as Person;
      for (const n of p.names) { if (n.noteIds) n.noteIds = ids(n.noteIds); if (n.citationIds) n.citationIds = ids(n.citationIds); }
      p.eventRefs = subs(p.eventRefs)!.filter((r) => r.eventId !== GONE);
      for (const r of p.eventRefs) if (r.attributes) r.attributes = subs(r.attributes);
      if (p.preferredParentFamilyId === GONE) delete p.preferredParentFamilyId;
      if (p.familyOrder) p.familyOrder = ids(p.familyOrder);
      if (!keepPrivate) delete p.tags; // for whoever edits this tree, not for others
      if (p.links) { p.links = subs(p.links)!.filter((l) => l.personId !== GONE); if (!p.links.length) delete p.links; }
      break;
    }
    case "families": {
      const f = obj as Family;
      if (f.fatherId === GONE) delete f.fatherId;
      if (f.motherId === GONE) delete f.motherId;
      f.children = f.children.filter((ch) => ch.personId !== GONE);
      for (const ch of f.children) { if (ch.noteIds) ch.noteIds = ids(ch.noteIds); if (ch.citationIds) ch.citationIds = ids(ch.citationIds); }
      f.eventRefs = subs(f.eventRefs)!.filter((r) => r.eventId !== GONE);
      break;
    }
    case "events": { const e = obj as Event; if (e.placeId === GONE) delete e.placeId; break; }
    case "places": { const p = obj as Tree["places"] extends Map<Id, infer P> ? P : never; p.enclosedBy = p.enclosedBy.filter((l) => l.placeId !== GONE); break; }
    case "sources": { const s = obj as Tree["sources"] extends Map<Id, infer S> ? S : never; s.repositoryRefs = s.repositoryRefs.filter((r) => r.repositoryId !== GONE); break; }
    case "citations": { const ci = obj as Tree["citations"] extends Map<Id, infer C> ? C : never; if (ci.sourceId === GONE) delete ci.sourceId; break; }
  }
  // empty optional lists that were set only to be filtered are left as they are: their shape matches the source
}
