// Bulk clean-up: removing many people or unused records, and merging places
// that are the same, each as one change (so one undo). Built to stay fast with
// thousands of records: it works out what goes from the back-link index
// instead of removing one at a time.
//
// The second half works on the light graph, in the browser: groups not
// connected to each other, branches, and who a removal leaves behind.

import { t as t_, did, didN } from "./words";
import { compareText } from "./locale";
import { bareArea, foldPlace } from "./area-words";
import { dropIfUnused, EditError, str, type Change, type EditCommand, type Tx } from "./edit";
import { dateText } from "./dates";
import { placeChain, type TreeIndex } from "./index-tree";
import type { FamilyGraph } from "./index";
import { dropLinks } from "./links";
import { isPart } from "./parts";
import { mayBeSameSpot, mergePlaces } from "./place-edit";
import { forEachRef } from "./refs";
import { COLLECTIONS, type Collection, type Family, type Id, type Person, type Place, type Tree } from "./tree";

export interface RecordRef { c: Collection; id: Id }
export type BulkCommand =
  /** People, and records nothing uses (or families with fewer than two members). What only they used goes too. */
  | { cmd: "bulk.remove"; people?: Id[]; records?: RecordRef[];
      /** Families and facts that are in use: those who had them stay. */ families?: Id[]; facts?: Id[]; /** What was removed, for the history: "the descendants of …". */ what?: string }
  | { cmd: "places.mergeSame"; groups: { keepId: Id; mergeIds: Id[] }[] };

const MAX = 100_000;
/** Goes when nothing uses it any more. Places, sources and photos stay, as when removing one person. */
const GOES_ALONG = new Set<Collection>(["events", "notes", "citations"]);

export function bulkRemove(tx: Tx, c: Extract<EditCommand, { cmd: "bulk.remove" }>): string {
  const people = new Set(list(c.people)), records = list(c.records), chosen = { families: new Set(list(c.families)), events: new Set(list(c.facts)) };
  if (!people.size && !records.length && !chosen.families.size && !chosen.events.size) throw new EditError(t_("Nothing to remove."));
  const gone = new Map<string, RecordRef>();
  const go = (col: Collection, id: Id) => { gone.set(`${col}:${id}`, { c: col, id }); };
  const isGone = (col: Collection, id: Id) => gone.has(`${col}:${id}`);
  /** Records that may have lost their last user. */
  const loose: RecordRef[] = [];

  for (const id of people) {
    if (typeof id !== "string" || !tx.t.persons.has(id)) throw new EditError(t_("Someone in the list no longer exists. Look again."));
    go("persons", id);
  }
  for (const r of records) {
    if (!COLLECTIONS.includes(r?.c) || !tx.t[r.c].has(r.id)) throw new EditError(t_("A record in the list no longer exists. Look again."));
    const f = r.c === "families" ? tx.t.families.get(r.id)! : undefined;
    const free = f ? membersOf(f).length < 2 : r.c !== "persons" && !tx.ix.usedBy.get(r.id)?.length;
    if (!free) throw new EditError(t_("A record in the list is in use now. Look again."));
    go(r.c, r.id);
  }
  for (const col of ["families", "events"] as const) for (const id of chosen[col]) {
    if (typeof id !== "string" || !tx.t[col].has(id)) throw new EditError(t_("A record in the list no longer exists. Look again."));
    go(col, id);
  }

  // families: take the people out; with fewer than two left, the family goes
  const families = new Set<Id>();
  for (const id of people) for (const fid of [...(tx.ix.partnerFamilies.get(id) ?? []), ...(tx.ix.parentFamilies.get(id) ?? [])]) families.add(fid);
  for (const fid of families) {
    if (isGone("families", fid)) continue;
    const f = tx.t.families.get(fid)!;
    if (membersOf(f).filter((m) => !people.has(m)).length < 2) { go("families", fid); continue; }
    const w = tx.get<Family>("families", fid);
    if (w.fatherId && people.has(w.fatherId)) delete w.fatherId;
    if (w.motherId && people.has(w.motherId)) delete w.motherId;
    for (const ch of w.children) {
      if (!people.has(ch.personId)) continue;
      for (const id of ch.citationIds ?? []) loose.push({ c: "citations", id });
      for (const id of ch.noteIds ?? []) loose.push({ c: "notes", id });
    }
    w.children = w.children.filter((ch) => !people.has(ch.personId));
  }
  // the people who stay forget families that went
  for (const { c: col, id } of [...gone.values()]) {
    if (col !== "families") continue;
    for (const m of membersOf(tx.t.families.get(id)!)) {
      const p = tx.peek<Person>("persons", m);
      if (people.has(m) || !p || (p.preferredParentFamilyId !== id && !p.familyOrder?.includes(id))) continue;
      const w = tx.get<Person>("persons", m);
      if (w.preferredParentFamilyId === id) delete w.preferredParentFamilyId;
      w.familyOrder = w.familyOrder?.filter((x) => x !== id);
      if (!w.familyOrder?.length) delete w.familyOrder;
    }
  }

  // facts, notes and citations that only those used
  const usesStill = (u: { collection: Collection; id: Id }, id: Id) => {
    if (isGone(u.collection, u.id)) return false;
    let found = false;
    // to have been the witness at something doesn't keep it when whose it was is gone
    if (u.collection === "persons" && tx.t.events.has(id)) return tx.peek<Person>("persons", u.id)!.eventRefs.some((r) => r.eventId === id && !isPart(r.role));
    forEachRef(u.collection, tx.peek(u.collection, u.id)!, (_t, ref) => { if (ref === id) found = true; });
    return found;
  };
  const refsOf = (r: RecordRef) => forEachRef(r.c, tx.t[r.c].get(r.id)!, (t, id) => { if (GOES_ALONG.has(t)) loose.push({ c: t, id }); });
  for (const r of [...gone.values()]) refsOf(r);
  while (loose.length) {
    const r = loose.pop()!;
    if (isGone(r.c, r.id) || !tx.t[r.c].has(r.id)) continue;
    if ((tx.ix.usedBy.get(r.id) ?? []).some((u) => usesStill(u, r.id))) continue;
    go(r.c, r.id);
    refsOf(r);
  }
  for (const r of gone.values()) tx.remove(r.c, r.id);
  // links to those who went, and parts in facts that went
  const cut = new Map<Id, "persons" | "families">();
  for (const r of gone.values()) if (r.c === "persons" || r.c === "events") for (const u of tx.ix.usedBy.get(r.id) ?? []) if ((u.collection === "persons" || (u.collection === "families" && r.c === "events")) && !isGone(u.collection, u.id)) cut.set(u.id, u.collection);
  for (const [id, col] of cut) {
    const p = tx.get<Person | Family>(col, id), refs = p.eventRefs.filter((r) => isGone("events", r.eventId));
    p.eventRefs = p.eventRefs.filter((r) => !refs.includes(r));
    for (const r of refs) { for (const n of r.noteIds ?? []) dropIfUnused(tx, "notes", n); for (const c of r.citationIds ?? []) dropIfUnused(tx, "citations", c); }
    if (col === "persons") dropLinks(tx, p as Person, (l) => isGone("persons", l.personId));
  }

  const what = str(c.what, t_("Description"), 200);
  const parts = [people.size && didN(people.size, "{n} person", "{n} people"), chosen.families.size && didN(chosen.families.size, "{n} family", "{n} families"), chosen.events.size && didN(chosen.events.size, "{n} fact", "{n} facts"), records.length && didN(records.length, "{n} leftover record", "{n} leftover records")].filter((x) => !!x) as string[], gone_ = parts.length > 1 ? did("{change} and {whose}", { change: parts[0]!, whose: parts[1]! }) : parts[0] ?? "";
  return what ? did("Removed {change} ({what})", { change: gone_, what }) : did("Removed {change}", { change: gone_ });
}

function list<T>(v: T[] | undefined): T[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > MAX) throw new EditError(t_("Bad list."));
  return v;
}
const membersOf = (f: Family): Id[] => [f.fatherId, f.motherId, ...f.children.map((c) => c.personId)].filter((x): x is Id => !!x);

// ---------------------------------------------------------------- places that are the same

export interface SamePlaces {
  /** True: same name and kind, in the same place. False: likely, for the user to judge. */
  sure: boolean;
  /** The one to keep first. `chain`: "Hill, Dale, Norway". */
  places: { id: Id; chain: string; facts: number }[];
}

/** A place name without the word for its kind ("Dale kommune", "Gemeinde Dale" → "dale"). */
const bareName = (s: string) => bareArea(s).name;

/**
 * Places that are there twice. Sure: the same name and kind in the same place.
 * Likely: the same name, where one is written with fewer levels ("Hill, County"
 * and "Hill, Parish, County"), and it fits only that one.
 */
export function findSamePlaces(t: Tree, ix: TreeIndex): SamePlaces[] {
  const uses = (p: Place) => ix.usedBy.get(p.id)?.length ?? 0;
  const show = (p: Place) => ({ id: p.id, chain: placeChain(t, p.id).join(", "), facts: ix.usedBy.get(p.id)?.filter((u) => u.collection === "events").length ?? 0 });
  const by = (key: (p: Place) => string) => {
    const m = new Map<string, Place[]>();
    for (const p of t.places.values()) { const k = key(p), g = m.get(k); if (g) g.push(p); else m.set(k, [p]); }
    return [...m.values()].filter((g) => g.length > 1 && bareName(g[0]!.name));
  };
  const out: SamePlaces[] = [];
  const taken = new Set<Id>();
  for (const g of by((p) => JSON.stringify([p.name.trim().toLowerCase(), (p.type ?? "").toLowerCase(), p.enclosedBy.map((l) => `${l.placeId} ${dateText(l.date)}`).sort()]))) {
    // same name, but on the map in different spots: two places
    if (g.some((p, i) => g.slice(i + 1).some((q) => !mayBeSameSpot(p, q)))) continue;
    out.push({ sure: true, places: g.sort((a, b) => uses(b) - uses(a)).map(show) });
    for (const p of g) taken.add(p.id);
  }
  for (const g of by((p) => bareName(p.name))) {
    const chains = new Map(g.map((p) => [p.id, placeChain(t, p.id).slice(1).map(bareName)]));
    const kinds = new Map(g.map((p) => [p.id, bareArea(p.name).kind]));
    const inside = (a: Place, b: Place) => { for (let x: Place | undefined = a, n = 0; x && n < 50; n++) { x = t.places.get((x.enclosedBy.find((l) => !l.date) ?? x.enclosedBy[0])?.placeId ?? ""); if (x?.id === b.id) return true; } return false; };
    const pairs: [Place, Place][] = [];
    for (const short of g) {
      const a = chains.get(short.id)!;
      const fits = g.filter((long) => {
        const b = chains.get(long.id)!;
        // a parish and a municipality of the same name are two places
        if (kinds.get(long.id) && kinds.get(short.id) && kinds.get(long.id) !== kinds.get(short.id)) return false;
        if (long === short || b.length < a.length || (b.length === a.length && (uses(long) < uses(short) || (uses(long) === uses(short) && long.id > short.id)))) return false;
        let i = 0;
        for (const x of b) if (x === a[i]) i++;
        return i === a.length;
      });
      const exact = fits.filter((f) => foldPlace(f.name) === foldPlace(short.name)), only = exact.length ? exact : fits; // written the same goes before nearly the same
      const long = only.length === 1 ? only[0]! : undefined;
      if (long && !inside(long, short) && !inside(short, long) && mayBeSameSpot(short, long)) pairs.push([long, short]);
    }
    for (const [long, short] of pairs) {
      if (taken.has(long.id) || taken.has(short.id)) continue; // one step at a time: the rest shows after merging
      taken.add(long.id); taken.add(short.id);
      out.push({ sure: false, places: [show(long), show(short)] });
    }
  }
  return out.sort((a, b) => Number(b.sure) - Number(a.sure) || compareText(a.places[0]!.chain, b.places[0]!.chain));
}

export function placesMergeSame(tx: Tx, c: Extract<EditCommand, { cmd: "places.mergeSame" }>): string {
  let n = 0;
  for (const g of list(c.groups)) {
    for (const id of list(g.mergeIds)) {
      if (!tx.t.places.has(g.keepId) || !tx.t.places.has(id)) throw new EditError(t_("A place in the list no longer exists. Look again."));
      // merging an outer place also merges the same places inside it: some may be done already
      if (!tx.peek("places", g.keepId) || !tx.peek("places", id)) continue;
      const links = structuredClone(tx.peek<Place>("places", g.keepId)!.enclosedBy);
      // an earlier merge in the list may have put one inside the other: then they are two places
      try { n += mergePlaces(tx, g.keepId, id, true); } catch (e) { if (e instanceof EditError) continue; throw e; }
      // the one kept already says where it lies, more exactly: only dated links are news
      const keep = tx.get<Place>("places", g.keepId);
      if (links.length) keep.enclosedBy = keep.enclosedBy.filter((l) => l.date || links.some((x) => x.placeId === l.placeId && !x.date));
    }
  }
  if (!n) throw new EditError(t_("Nothing to merge."));
  return didN(n, "Merged {n} place into others that are the same", "Merged {n} places into others that are the same");
}

// ---------------------------------------------------------------- what a change would do

export interface ChangeSummary {
  label: string;
  /** Records that would go, per collection. */
  removed: Partial<Record<Collection, number>>;
  /** Photos and documents that would be left linked to no one (the files stay). */
  photosLeft: number;
}

export function summarizeChange(t: Tree, ix: TreeIndex, ch: Change): ChangeSummary {
  const removed: ChangeSummary["removed"] = {};
  const gone = new Set<Id>();
  const media = new Set<Id>();
  for (const op of ch.ops) {
    if (op.after !== null) continue;
    removed[op.c] = (removed[op.c] ?? 0) + 1;
    gone.add(op.id);
    forEachRef(op.c, op.before!, (c, id) => { if (c === "media") media.add(id); });
  }
  const photosLeft = [...media].filter((id) => t.media.has(id) && !gone.has(id) && !ix.usedBy.get(id)!.some((u) => !gone.has(u.id))).length;
  return { label: ch.label, removed, photosLeft };
}

// ---------------------------------------------------------------- on the graph (in the browser)

type Gone = ReadonlySet<Id>;
const NONE: Gone = new Set();

/** Everyone linked to these people through families, leaving the people `gone` and the families `shut` out of account. */
function reach(g: FamilyGraph, from: Id[], gone: Gone = NONE, shut: Gone = NONE): Set<Id> {
  const seen = new Set(from), done = new Set<Id>(), todo = [...from];
  while (todo.length) {
    const p = g.persons.get(todo.pop()!);
    for (const fid of p ? [...p.childOf, ...p.partnerIn] : []) {
      if (done.has(fid) || shut.has(fid)) continue;
      done.add(fid);
      const f = g.families.get(fid);
      for (const m of f ? [...f.partners, ...f.children] : []) if (!seen.has(m) && !gone.has(m)) { seen.add(m); todo.push(m); }
    }
  }
  return seen;
}

/** Groups of people connected to each other, biggest first. */
export function peopleGroups(g: FamilyGraph): Id[][] {
  const seen = new Set<Id>(), out: Id[][] = [];
  for (const id of g.persons.keys()) {
    if (seen.has(id)) continue;
    const group = [...reach(g, [id])];
    for (const x of group) seen.add(x);
    out.push(group);
  }
  return out.sort((a, b) => b.length - a.length);
}

export type BranchKind = "descendants" | "ancestors" | "group";
/** A person's descendants or ancestors (through every kind of parent), or everyone connected to them. Without the person. */
export function branchOf(g: FamilyGraph, id: Id, what: BranchKind): Set<Id> {
  let out: Set<Id>;
  if (what === "group") out = reach(g, [id]);
  else {
    out = new Set([id]);
    const todo = [id];
    while (todo.length) {
      const p = g.persons.get(todo.pop()!);
      const next = what === "descendants" ? p?.partnerIn.flatMap((f) => g.families.get(f)?.children ?? []) : p?.childOf.flatMap((f) => g.families.get(f)?.partners ?? []);
      for (const x of next ?? []) if (!out.has(x)) { out.add(x); todo.push(x); }
    }
  }
  out.delete(id);
  return out;
}

/** People who have family now, but would be linked to no one once `gone` are removed (often their partners). */
export function leftAlone(g: FamilyGraph, gone: Gone): Id[] {
  const near = new Set<Id>();
  for (const id of gone) for (const fid of famsOf(g, id)) for (const m of members(g, fid)) if (!gone.has(m)) near.add(m);
  return [...near].filter((id) => !famsOf(g, id).some((fid) => members(g, fid).some((m) => m !== id && !gone.has(m))));
}
/** How many people would no longer be connected to `homeId`, not counting those removed. `shut`: families that go. */
export function cutOff(g: FamilyGraph, gone: Gone, homeId: Id, shut: Gone = NONE): number {
  if (gone.has(homeId) || !g.persons.has(homeId)) return 0;
  const before = reach(g, [homeId]), after = reach(g, [homeId], gone, shut);
  let n = 0;
  for (const id of before) if (!gone.has(id) && !after.has(id)) n++;
  return n;
}
const famsOf = (g: FamilyGraph, id: Id) => { const p = g.persons.get(id); return p ? [...p.childOf, ...p.partnerIn] : []; };
const members = (g: FamilyGraph, fid: Id) => { const f = g.families.get(fid); return f ? [...f.partners, ...f.children] : []; };
