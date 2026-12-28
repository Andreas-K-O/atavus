// Back-links, derived from the stored one-way links. Never stored: rebuilt
// after loading (about 0.1 s for 16,000 people), and after an edit only what
// the edit touched is worked out again (updateIndex).

import { mapRefs } from "./refs";
import { COLLECTIONS, type Collection, type Family, type Id, type Place, type Tree } from "./tree";

export interface UsedBy {
  collection: Collection;
  id: Id;
  field: string;
}

export interface TreeIndex {
  /** Person → families they are a child in. Preferred parents first, then birth families. */
  parentFamilies: Map<Id, Id[]>;
  /** Person → families they are a partner in, in the person's order. */
  partnerFamilies: Map<Id, Id[]>;
  /** Any record → the records that link to it (place → events, source → citations, …). */
  usedBy: Map<Id, UsedBy[]>;
  /** Place → places that lie in it. */
  placeChildren: Map<Id, Id[]>;
}

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
};

const isBirthChild = (f: Family, personId: Id) => {
  const c = f.children.find((x) => x.personId === personId);
  return !!c && !c.fatherRel && !c.motherRel;
};

/** The families of someone in the order they are shown: the preferred parents first, then those of birth; partners as the person has them. */
function inOrder(t: Tree, pid: Id, fams: Id[], as: "child" | "partner"): Id[] {
  if (fams.length < 2) return fams;
  const p = t.persons.get(pid);
  if (as === "child") {
    const pref = p?.preferredParentFamilyId, rank = (fid: Id) => (fid === pref ? 0 : isBirthChild(t.families.get(fid)!, pid) ? 1 : 2);
    return fams.sort((a, b) => rank(a) - rank(b)); // stable: ties keep family order
  }
  const order = p?.familyOrder;
  if (!order?.length) return fams;
  const pos = (fid: Id) => { const i = order.indexOf(fid); return i < 0 ? order.length : i; };
  return fams.sort((a, b) => pos(a) - pos(b));
}

export function buildIndex(t: Tree): TreeIndex {
  const ix: TreeIndex = { parentFamilies: new Map(), partnerFamilies: new Map(), usedBy: new Map(), placeChildren: new Map() };
  for (const c of COLLECTIONS) {
    for (const obj of t[c].values()) {
      const from = (obj as { id: Id }).id;
      mapRefs(c, obj, (target, id, field) => {
        push(ix.usedBy, id, { collection: c, id: from, field });
        return id;
      });
    }
  }
  for (const f of t.families.values()) {
    for (const pid of [f.fatherId, f.motherId]) if (pid) push(ix.partnerFamilies, pid, f.id);
    for (const ch of f.children) push(ix.parentFamilies, ch.personId, f.id);
  }
  for (const p of t.places.values()) for (const l of p.enclosedBy) push(ix.placeChildren, l.placeId, p.id);

  // ordering
  for (const [pid, fams] of ix.parentFamilies) inOrder(t, pid, fams, "child");
  for (const [pid, fams] of ix.partnerFamilies) inOrder(t, pid, fams, "partner");
  return ix;
}

/** One record that is different now; null = not there. */
export interface Changed { c: Collection; id: Id; was: unknown; is: unknown }
/** With more than this at once, everything is worked out again: that is quicker then. */
const MANY = 400;
/** Where each record stands in its collection; made when it is first needed, and kept with the index. */
const places = new WeakMap<TreeIndex, Map<Collection, { at: Map<Id, number>; next: number }>>();

/** The index after a change: `t` has the change already. The index given is changed itself, unless it was quicker to make a new one. The same as buildIndex, down to the order of everything. */
export function updateIndex(t: Tree, ix: TreeIndex, changes: Changed[]): TreeIndex {
  if (changes.length > MANY) return buildIndex(t);
  const stands = places.get(ix) ?? places.set(ix, new Map()).get(ix)!;
  // records come last when they are new, also those that are back after an undo
  for (const { c, id, was, is } of changes) {
    const s = stands.get(c);
    if (!s) continue;
    if (is === null) s.at.delete(id); else if (was === null || !s.at.has(id)) s.at.set(id, s.next++);
  }
  const stand = (c: Collection, id: Id): number => {
    let s = stands.get(c);
    if (!s) { let next = 0; const at = new Map<Id, number>(); for (const k of (t[c] as Map<Id, unknown>).keys()) at.set(k, next++); stands.set(c, (s = { at, next })); }
    return s.at.get(id) ?? Infinity;
  };
  const people = new Set<Id>(), areas = new Set<Id>();
  for (const { c, id: from, was, is } of changes) {
    const refs = (obj: unknown) => { const m = new Map<Id, UsedBy[]>(); if (obj) mapRefs(c, obj, (_, id, field) => { push(m, id, { collection: c, id: from, field }); return id; }); return m; };
    const old = refs(was), now = refs(is), rank = COLLECTIONS.indexOf(c);
    if (c === "persons") people.add(from);
    for (const f of [was, is] as (Family | null)[]) if (c === "families" && f) for (const id of [f.fatherId, f.motherId, ...f.children.map((x) => x.personId)]) if (id) people.add(id);
    for (const p of [was, is] as (Place | null)[]) if (c === "places" && p) for (const l of p.enclosedBy) areas.add(l.placeId);
    for (const id of new Set([...old.keys(), ...now.keys()])) {
      const add = now.get(id) ?? [], had = ix.usedBy.get(id) ?? [], first = had.findIndex((u) => u.id === from && u.collection === c);
      let at = first, left = had;
      if (first >= 0) left = had.filter((u) => u.id !== from || u.collection !== c);
      else if (add.length) {
        // after everything that stands before it
        const mine = had.length ? stand(c, from) : 0;
        at = had.length;
        while (at > 0) { const u = had[at - 1]!, r = COLLECTIONS.indexOf(u.collection); if (r < rank || (r === rank && stand(c, u.id) < mine)) break; at--; }
      }
      const list = add.length ? [...left.slice(0, at), ...add, ...left.slice(at)] : left;
      if (list.length) ix.usedBy.set(id, list); else ix.usedBy.delete(id);
    }
  }
  const linked = (id: Id, c: Collection) => new Set((ix.usedBy.get(id) ?? []).flatMap((u) => (u.collection === c ? [u.id] : [])));
  const put = (m: Map<Id, Id[]>, id: Id, l: Id[]) => { if (l.length) m.set(id, l); else m.delete(id); };
  for (const pid of people) {
    const child: Id[] = [], partner: Id[] = [];
    for (const fid of linked(pid, "families")) {
      const f = t.families.get(fid)!;
      for (const x of [f.fatherId, f.motherId]) if (x === pid) partner.push(fid);
      for (const x of f.children) if (x.personId === pid) child.push(fid);
    }
    put(ix.parentFamilies, pid, inOrder(t, pid, child, "child"));
    put(ix.partnerFamilies, pid, inOrder(t, pid, partner, "partner"));
  }
  for (const id of areas) put(ix.placeChildren, id, [...linked(id, "places")].flatMap((p) => t.places.get(p)!.enclosedBy.flatMap((l) => (l.placeId === id ? [p] : []))));
  return ix;
}

/** The place and the places it lies in, innermost first ("Haugen, Sunndal, Norge"). Follows undated or first links. `open`: without those marked private. */
export function placeChain(t: Tree, placeId: Id | undefined, open = false): string[] {
  const out: string[] = [];
  const seen = new Set<Id>();
  for (let id = placeId; id && !seen.has(id); ) {
    seen.add(id);
    const p = t.places.get(id);
    if (!p) break;
    if (!open || !p.private) out.push(p.name);
    id = (p.enclosedBy.find((l) => !l.date) ?? p.enclosedBy[0])?.placeId;
  }
  return out;
}
