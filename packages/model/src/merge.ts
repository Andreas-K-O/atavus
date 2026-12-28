// Merging two records of the same person, and finding likely duplicates.
//
// person.merge moves everything of one person onto the other: names (the
// others become alternative names), facts, family links, photos, sources,
// notes. Nothing is thrown away unless the user chose to leave out a fact.
// Families that become the same (both had the same parents, or the same
// partner) are merged too, and facts that are now exactly the same are kept
// once. One change, so one undo.

import { t as t_, did } from "./words";
import { nameWord } from "./names";
import { dropIfUnused, EditError, personName, type Tx } from "./edit";
import { dateText } from "./dates";
import { tidyLinks } from "./links";
import { isPart } from "./parts";
import { mapRefs } from "./refs";
import type { TreeIndex } from "./index-tree";
import type { Event, EventRef, Family, Id, Person, PersonName, Sex, Tree } from "./tree";

export type MergeCommand = {
  cmd: "person.merge";
  /** The person that stays (their id, links and card). */
  keepId: Id;
  /** The duplicate, which goes. */
  mergeId: Id;
  /** Whose name becomes the main one; the other is kept as an alternative name. Default: keep's. */
  name?: "keep" | "merge";
  sex?: Sex;
  /** Facts (event ids) of either person to leave out, e.g. the wrong one of two births. */
  dropEventIds?: Id[];
};

const quote = (s: string) => `“${s}”`;
const nameKey = (n: PersonName) => `${n.type ?? ""}|${n.given.trim().toLowerCase()}|${n.surnames.map((s) => s.name.trim().toLowerCase()).join(" ")}`;
const union = (a: Id[] | undefined, b: Id[] | undefined) => [...new Set([...(a ?? []), ...(b ?? [])])];

type Holder = { noteIds: Id[]; citationIds: Id[]; mediaRefs: { mediaId: Id }[]; attributes?: unknown[]; raw?: unknown[]; private?: boolean };
export function mergeAnnotations(into: Holder, from: Holder) {
  into.noteIds = union(into.noteIds, from.noteIds);
  into.citationIds = union(into.citationIds, from.citationIds);
  for (const m of from.mediaRefs) if (!into.mediaRefs.some((x) => x.mediaId === m.mediaId)) into.mediaRefs.push(m);
  if (from.attributes?.length) {
    // the same detail, marked private in one of them only, is private
    const key = (a: unknown) => JSON.stringify({ ...(a as object), private: undefined }), had = new Map((into.attributes ?? []).map((a) => [key(a), a as { private?: boolean }]));
    into.attributes = [...(into.attributes ?? []), ...from.attributes.filter((a) => { const same = had.get(key(a)); if (same && (a as { private?: boolean }).private) same.private = true; return !same; })];
  }
  if (from.raw?.length) into.raw = [...(into.raw ?? []), ...from.raw];
  if (from.private) into.private = true;
}

/** Point every link to `fromId` at `intoId` instead. */
export function repoint(tx: Tx, fromId: Id, intoId: Id) {
  for (const u of tx.usersOf(fromId)) {
    if (u.id === fromId) continue;
    mapRefs(u.c, tx.get<unknown>(u.c, u.id), (_t, id) => (id === fromId ? intoId : id));
  }
}

const sameEvent = (a: Event, b: Event) =>
  a.type === b.type && (a.customType ?? "") === (b.customType ?? "") && dateText(a.date) === dateText(b.date) &&
  (a.placeId ?? "") === (b.placeId ?? "") && (a.description ?? "") === (b.description ?? "");

/** A person's or family's facts that are now exactly the same are kept once (sources and notes of both). */
function dedupeEvents(tx: Tx, holder: { eventRefs: EventRef[] }) {
  const kept: { ref: EventRef; ev: Event }[] = [];
  const out: EventRef[] = [];
  for (const ref of holder.eventRefs) {
    const ev = tx.peek<Event>("events", ref.eventId);
    const twin = ev && !isPart(ref.role) && kept.find((k) => k.ref.eventId !== ref.eventId && k.ref.role === ref.role && sameEvent(k.ev, ev));
    if (ev && twin) {
      const into = tx.get<Event>("events", twin.ev.id);
      mergeAnnotations(into, ev);
      twin.ref.citationIds = union(twin.ref.citationIds, ref.citationIds);
      twin.ref.noteIds = union(twin.ref.noteIds, ref.noteIds);
      if (!twin.ref.citationIds.length) delete twin.ref.citationIds;
      if (!twin.ref.noteIds.length) delete twin.ref.noteIds;
      twin.ref.age ??= ref.age;
      continue;
    }
    if (out.some((r) => r.eventId === ref.eventId)) continue;
    out.push(ref);
    if (ev) kept.push({ ref, ev });
  }
  const gone = holder.eventRefs.map((r) => r.eventId).filter((id) => !out.some((r) => r.eventId === id));
  holder.eventRefs = out;
  for (const id of gone) {
    const twin = kept.find((k) => sameEvent(k.ev, tx.peek<Event>("events", id)!));
    if (twin) { // other people's part in it (a witness) moves too
      repoint(tx, id, twin.ev.id);
      for (const u of tx.usersOf(twin.ev.id)) {
        if (u.c !== "persons" || !tx.peek<Person>("persons", u.id)!.eventRefs.some((r, i, a) => a.findIndex((x) => x.eventId === r.eventId && x.role === r.role && x.customRole === r.customRole) < i)) continue;
        const p = tx.get<Person>("persons", u.id);
        p.eventRefs = p.eventRefs.filter((r, i, a) => a.findIndex((x) => x.eventId === r.eventId && x.role === r.role && x.customRole === r.customRole) === i);
      }
    }
    dropIfUnused(tx, "events", id);
  }
}

/** Two families that are now the same couple, or the same parents, become one. */
export function mergeFamily(tx: Tx, into: Family, from: Family) {
  // the couple written the other way round: how a child is related to each parent goes with the parent
  const turned = (!!into.fatherId && into.fatherId === from.motherId) || (!!into.motherId && into.motherId === from.fatherId);
  if (turned) for (const ch of from.children) {
    const { fatherRel, motherRel } = ch;
    delete ch.fatherRel; delete ch.motherRel;
    if (motherRel) ch.fatherRel = motherRel;
    if (fatherRel) ch.motherRel = fatherRel;
  }
  for (const ch of from.children) {
    const there = into.children.find((c) => c.personId === ch.personId);
    if (!there) continue;
    there.fatherRel ??= ch.fatherRel; there.motherRel ??= ch.motherRel;
    if (!there.fatherRel) delete there.fatherRel;
    if (!there.motherRel) delete there.motherRel;
    if (ch.citationIds?.length) there.citationIds = union(there.citationIds, ch.citationIds);
    if (ch.noteIds?.length) there.noteIds = union(there.noteIds, ch.noteIds);
  }
  for (const ch of from.children) if (!into.children.some((c) => c.personId === ch.personId)) into.children.push(ch);
  for (const r of from.eventRefs) if (!into.eventRefs.some((x) => x.eventId === r.eventId)) into.eventRefs.push(r);
  if (into.type === "unknown" && from.type !== "unknown") into.type = from.type;
  into.uid ??= from.uid;
  mergeAnnotations(into, from);
  tx.remove("families", from.id);
  repoint(tx, from.id, into.id);
  for (const u of tx.usersOf(into.id)) {
    if (u.c !== "persons") continue;
    const p = tx.get<Person>("persons", u.id);
    if (p.familyOrder) p.familyOrder = [...new Set(p.familyOrder)];
  }
  dedupeEvents(tx, into);
}

function mergeSameFamilies(tx: Tx, personId: Id) {
  const groups = new Map<string, Family[]>();
  for (const fid of tx.familiesOf(personId, "partner")) {
    const f = tx.peek<Family>("families", fid)!;
    const other = f.fatherId === personId ? f.motherId : f.fatherId;
    if (other) groups.set(`p:${other}`, [...(groups.get(`p:${other}`) ?? []), f]);
  }
  for (const fid of tx.familiesOf(personId, "child")) {
    const f = tx.get<Family>("families", fid);
    // listed twice as a child of one family: once is enough
    f.children = f.children.filter((c, i) => c.personId !== personId || f.children.findIndex((x) => x.personId === personId) === i);
    const pair = [f.fatherId, f.motherId].filter(Boolean).sort().join("+");
    if (pair) groups.set(`c:${pair}`, [...(groups.get(`c:${pair}`) ?? []), f]);
  }
  for (const fams of groups.values()) {
    if (fams.length < 2) continue;
    const into = tx.get<Family>("families", fams[0]!.id);
    for (const f of fams.slice(1)) mergeFamily(tx, into, tx.get<Family>("families", f.id));
  }
}

export function personMerge(tx: Tx, c: MergeCommand): string {
  if (c.keepId === c.mergeId) throw new EditError(t_("Choose two different people."));
  const keep = tx.get<Person>("persons", c.keepId, "person");
  const from = tx.get<Person>("persons", c.mergeId, "person");
  const keepName = personName(keep), fromName = personName(from);
  const partnerFams = (id: Id) => tx.familiesOf(id, "partner"), childFams = (id: Id) => tx.familiesOf(id, "child");
  if (partnerFams(keep.id).some((f) => partnerFams(from.id).includes(f))) throw new EditError(t_("{keepName} and {fromName} are partners of each other: they can't be merged.", { keepName, fromName }));
  if (partnerFams(keep.id).some((f) => childFams(from.id).includes(f)) || partnerFams(from.id).some((f) => childFams(keep.id).includes(f))) {
    throw new EditError(t_("One of them is the other's parent: they can't be merged."));
  }

  // names: the chosen one first, every other one kept (with its sources) unless it is the same
  const ordered = c.name === "merge" ? [from.names[0]!, ...keep.names, ...from.names.slice(1)] : [...keep.names, ...from.names];
  const names: PersonName[] = [];
  for (const n of ordered.filter(Boolean)) {
    const same = names.find((x) => nameKey(x) === nameKey(n));
    if (!same) { names.push(n); continue; }
    if (n.citationIds?.length) same.citationIds = union(same.citationIds, n.citationIds);
    if (n.noteIds?.length) same.noteIds = union(same.noteIds, n.noteIds);
  }
  keep.names = names;
  keep.sex = c.sex ?? (keep.sex === "U" ? from.sex : keep.sex);
  keep.living ??= from.living;
  if (from.uid && from.uid !== keep.uid) {
    if (!keep.uid) keep.uid = from.uid;
    else keep.raw = [...(keep.raw ?? []), { tag: "_UID", value: from.uid, children: [] }]; // so a re-import still finds it
  }
  keep.preferredParentFamilyId ??= from.preferredParentFamilyId;
  if (from.familyOrder?.length) keep.familyOrder = union(keep.familyOrder, from.familyOrder);
  mergeAnnotations(keep, from);
  for (const r of from.eventRefs) {
    const i = keep.eventRefs.findIndex((x) => x.eventId === r.eventId);
    if (i < 0) keep.eventRefs.push(r);
    else if (isPart(keep.eventRefs[i]!.role) && !isPart(r.role)) keep.eventRefs[i] = r; // a witness at what was their own
  }
  if (from.tags?.length) keep.tags = [...(keep.tags ?? []), ...from.tags.filter((x) => !keep.tags?.includes(x))];
  if (from.links?.length) keep.links = [...(keep.links ?? []), ...from.links];
  const drop = new Set(c.dropEventIds ?? []);
  keep.eventRefs = keep.eventRefs.filter((r) => !drop.has(r.eventId));

  tx.remove("persons", from.id);
  repoint(tx, from.id, keep.id);
  tidyLinks(tx, keep.id);
  for (const id of drop) dropIfUnused(tx, "events", id);
  dedupeEvents(tx, keep);
  mergeSameFamilies(tx, keep.id);
  return keepName === fromName ? did("Merged two records of {name}", { name: quote(keepName) }) : did("Merged {from} into {to}", { from: quote(fromName), to: quote(keepName) });
}

// ---------------------------------------------------------------- finding duplicates

export interface DuplicatePair {
  a: Id;
  b: Id;
  score: number;
  /** Why they look the same: "same name", "born the same year", "same parents". */
  reasons: string[];
}

const BIRTH = ["birth", "baptism", "christening"], DEATH = ["death", "burial", "cremation"];

/** How a pair marked as "not the same" is kept, whichever comes first. */
export const pairKey = (p: { a: Id; b: Id }) => [p.a, p.b].sort().join("+");
interface Shelved { sur: Set<string>; born?: number; died?: number; parents: Set<Id>; partners: Set<Id>; children: Set<Id> }
/** Sorts people with the same first name by what they need to have in common; gives, for one of them, those after them worth a look, in order. */
function shelve(all: Shelved[]): (i: number) => number[] {
  const shelf = new Map<string, number[]>(), put = (k: string, i: number) => { const l = shelf.get(k); if (l) l.push(i); else shelf.set(k, [i]); };
  // someone without a surname may be anybody: they are on a shelf of their own, and look at everyone's
  const years = (p: Shelved) => [["b", p.born], ["d", p.died]] as const, kin = (p: Shelved) => [["p", p.parents], ["s", p.partners], ["c", p.children]] as const;
  all.forEach((p, i) => {
    for (const [k, y] of years(p)) if (y !== undefined) { put(`${k}${y}*`, i); for (const s of p.sur.size ? p.sur : [""]) put(`${k}${y} ${s}`, i); }
    for (const [k, ids] of kin(p)) for (const id of ids) put(`${k}${id}`, i);
  });
  return (i) => {
    const p = all[i]!, out = new Set<number>(), take = (k: string) => { const l = shelf.get(k); if (l) for (let n = l.length - 1; n >= 0 && l[n]! > i; n--) out.add(l[n]!); };
    for (const [k, y] of years(p)) if (y !== undefined) for (let x = y - 2; x <= y + 2; x++) { if (!p.sur.size) take(`${k}${x}*`); else { take(`${k}${x} `); for (const s of p.sur) take(`${k}${x} ${s}`); } }
    for (const [k, ids] of kin(p)) for (const id of ids) take(`${k}${id}`);
    return [...out].sort((a, b) => a - b);
  };
}

/** People who may be the same person, most likely first. `about`: only pairs with one of these. */
export function findDuplicates(t: Tree, ix: TreeIndex, limit = 1000, about?: ReadonlySet<Id>): DuplicatePair[] {
  const steps = duplicateSteps(t, ix, limit, about);
  for (;;) { const s = steps.next(); if (s.done) return s.value; }
}
/** The same in short steps, so that whoever runs it can do other things in between. The tree is only read in the first part; `yield true` is where that ends. */
export function* duplicateSteps(t: Tree, ix: TreeIndex, limit = 1000, about?: ReadonlySet<Id>, /** So many with the same first name are simply all held together. */ few = 40): Generator<boolean, DuplicatePair[]> {
  const info = new Map<Id, { given: string[]; sur: Set<string>; sex: Sex; born?: number; died?: number; bornDay?: number; diedDay?: number; bornAt?: Id; parents: Set<Id>; partners: Set<Id>; children: Set<Id> }>();
  const yearOf = (p: Person, types: string[]) => {
    for (const type of types) for (const r of p.eventRefs) {
      if (r.role !== "primary") continue;
      const e = t.events.get(r.eventId);
      if (e?.type !== type) continue;
      const d = e.date?.mod === "text" ? undefined : e.date?.start;
      // a full date (day and month) is kept to tell apart siblings given the same name
      const day = d?.y && d.m && d.d && e.date?.mod === "exact" ? d.y * 372 + d.m * 31 + d.d : undefined;
      if (d?.y) return { y: d.y, day, at: e.placeId };
    }
    return undefined;
  };
  const blocks = new Map<string, Id[]>();
  let count = 0;
  for (const p of [...t.persons.values()]) {
    if (++count % 2000 === 0) yield false;
    const n = p.names[0];
    if (!n) continue;
    const given = n.given.split(/\s+/).map(nameWord).filter(Boolean);
    if (!given.length) continue;
    const sur = new Set(p.names.flatMap((x) => x.surnames.map((s) => nameWord(s.name))).filter(Boolean));
    const parents = new Set<Id>(), partners = new Set<Id>(), children = new Set<Id>();
    for (const fid of ix.parentFamilies.get(p.id) ?? []) { const f = t.families.get(fid); if (f?.fatherId) parents.add(f.fatherId); if (f?.motherId) parents.add(f.motherId); }
    for (const fid of ix.partnerFamilies.get(p.id) ?? []) { const f = t.families.get(fid); const o = f?.fatherId === p.id ? f?.motherId : f?.fatherId; if (o) partners.add(o); for (const c of f?.children ?? []) children.add(c.personId); }
    const b = yearOf(p, BIRTH), d = yearOf(p, DEATH);
    info.set(p.id, { given, sur, sex: p.sex, born: b?.y, died: d?.y, bornDay: b?.day, diedDay: d?.day, bornAt: b?.at, parents, partners, children });
    const same = blocks.get(given[0]!);
    if (same) same.push(p.id); else blocks.set(given[0]!, [p.id]);
  }
  yield true;
  const out: DuplicatePair[] = [];
  const yearScore = (x?: number, y?: number) => (x === undefined || y === undefined ? 0 : Math.abs(x - y) <= 1 ? 3 : Math.abs(x - y) === 2 ? 1 : -99);
  for (const ids of blocks.values()) {
    // the name alone is never enough: only those are held together who also share a surname and a year, or a relative
    const shelves = ids.length > few ? shelve(ids.map((id) => info.get(id)!)) : undefined;
    for (let i = 0; i < ids.length; i++) {
      if (++count % 200 === 0) yield false;
      const A = info.get(ids[i]!)!, near = shelves?.(i), end = near ? near.length : ids.length;
      for (let n = near ? 0 : i + 1; n < end; n++) {
        const j = near ? near[n]! : n;
        if (about && !about.has(ids[i]!) && !about.has(ids[j]!)) continue;
        const B = info.get(ids[j]!)!;
        if (A.sex !== B.sex && A.sex !== "U" && B.sex !== "U") continue;
        if (A.sur.size && B.sur.size && ![...A.sur].some((s) => B.sur.has(s))) continue;
        // a parent and child, or a couple, are never the same person
        if (A.parents.has(ids[j]!) || B.parents.has(ids[i]!) || A.partners.has(ids[j]!)) continue;
        const born = yearScore(A.born, B.born), died = yearScore(A.died, B.died);
        if (born < 0 || died < 0) continue;
        // both dated to the day, and far apart: two people (a child named after a sibling who died)
        const apart = (x?: number, y?: number) => x !== undefined && y !== undefined && Math.abs(x - y) > 62;
        if (apart(A.bornDay, B.bornDay) || apart(A.diedDay, B.diedDay)) continue;
        const reasons: string[] = [];
        let score = born + died;
        const sameGiven = A.given.join(" ") === B.given.join(" ");
        score += sameGiven ? 2 : 1;
        reasons.push(sameGiven ? t_("same name") : t_("similar name"));
        if (born) reasons.push(born === 3 ? t_("born the same year") : t_("born close in time"));
        if (died) reasons.push(died === 3 ? t_("died the same year") : t_("died close in time"));
        let samePartner = false;
        const sharedParents = [...A.parents].filter((x) => B.parents.has(x)).length;
        if (sharedParents) { score += 4; reasons.push(sharedParents > 1 ? t_("same parents") : t_("a parent in common")); }
        if ([...A.partners].some((x) => B.partners.has(x))) { score += 4; reasons.push(t_("same partner", undefined, "two people")); samePartner = true; }
        // left behind when a child entered twice was merged: that child now has both as a father, or as a mother
        const sharedChild = [...A.children].some((x) => B.children.has(x));
        if (sharedChild) { score += 4; reasons.push(t_("a child in common")); }
        if (A.bornAt && A.bornAt === B.bornAt) { score += 2; reasons.push(t_("born in the same place")); }
        // the name alone is not enough: something about their lives must match too
        if (!born && !died && !sharedParents && !sharedChild && !samePartner) continue;
        // siblings given the same name (one died young) differ in birth year; with no year, ask the user
        if (score < 5) continue;
        out.push({ a: ids[i]!, b: ids[j]!, score, reasons });
      }
    }
  }
  return out.sort((x, y) => y.score - x.score).slice(0, limit);
}
