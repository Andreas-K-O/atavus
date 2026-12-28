// Edits of the place hierarchy (milestone 6): rename, set the kind and the
// coordinates, other names, what a place lies in (dated, since borders move),
// merge two places into one, and remove a place no fact uses.
//
// A place lies in one or more larger places ("enclosedBy"); a farm in a
// municipality until 1964 and in another after a merger is two dated links.
// Nothing may lie inside itself, however far up: every change is checked.

import { listOf } from "./join";
import { t as t_, tn, msg, say, inEnglish, did, didN, type Marked } from "./words";
import { compareText } from "./locale";
import { dateText } from "./dates";
import { dateOf, dropIfUnused, EditError, setPrivate, str, type EditCommand, type Tx } from "./edit";
import { placeChain, type TreeIndex } from "./index-tree";
import { eventLabel, surnameText } from "./labels";
import { eventOwner, holders } from "./parts";
import { notesOf, sourceNumbers, type ProfileNote, type ProfileSource } from "./profile";
import { mapRefs } from "./refs";
import type { Event, Id, Place, PlaceLink, PlaceName, Tree } from "./tree";

export interface PlaceLinkInput { placeId: Id; date?: string }
export interface PlaceNameInput { name: string; lang?: string; date?: string }

export type PlaceCommand =
  /** Change a place (all fields given are set; `enclosedBy` and `altNames` replace the lists). */
  | {
      cmd: "place.save"; placeId: Id; name?: string; type?: string; lat?: number | null; long?: number | null;
      enclosedBy?: PlaceLinkInput[]; altNames?: PlaceNameInput[]; /** Others see the place around it instead. */ private?: boolean;
    }
  /** Merge `mergeId` into `keepId`: every fact and place inside it moves over, its name is kept as another name.
   * `deep`: places inside both with the same name are merged too, all the way down. */
  | { cmd: "place.merge"; keepId: Id; mergeId: Id; deep?: boolean }
  /** Put places on the map, as one change. */
  | { cmd: "places.locate"; sets: { placeId: Id; lat: number; long: number; /** Only roughly there. */ approx?: boolean }[] }
  /** Remove a place no fact uses; places inside it move up to where it lay. */
  | { cmd: "place.remove"; placeId: Id };

/** Common kinds, as Gramps names them. Any other text is allowed too. */
export const PLACE_TYPES: readonly Marked[] = [
  msg("Country"), msg("State"), msg("County"), msg("Province"), msg("Region"), msg("Municipality"), msg("City"), msg("Town"), msg("Village"), msg("Parish"), msg("Borough"),
  msg("District"), msg("Department"), msg("Canton"), msg("Township"), msg("Hamlet"), msg("Farm"), msg("Estate"), msg("Neighborhood"), msg("Street"), msg("Building"), msg("Cemetery"), msg("Church"), msg("Locality"), msg("Unknown"),
];

const KINDS = new Map(PLACE_TYPES.map((m) => [inEnglish(m).toLowerCase(), m]));
/** To show the kind of a place: in the reader's language if it is a common one, else as it was typed. */
export const placeKind = (type: string): string => { const m = KINDS.get(type.toLowerCase()); return m ? say(m) : type; };

const quote = (s: string) => `“${s}”`;

/** All places a place lies in, however far up (following every link, dated or not). */
function ancestorsOf(tx: Tx, id: Id): Set<Id> {
  const out = new Set<Id>();
  const todo = [id];
  while (todo.length) {
    const p = tx.peek<Place>("places", todo.pop()!);
    for (const l of p?.enclosedBy ?? []) if (!out.has(l.placeId)) { out.add(l.placeId); todo.push(l.placeId); }
  }
  return out;
}

const num = (v: unknown, field: string, max: number): number | undefined => {
  if (v === null || v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > max) throw new EditError(t_("{field} must be a number between −{max} and {max}.", { field, max }));
  return Math.round(v * 1e6) / 1e6;
};

export function placeSave(tx: Tx, c: Extract<EditCommand, { cmd: "place.save" }>): string {
  const p = tx.get<Place>("places", c.placeId, "place");
  const oldName = p.name;
  if (c.name !== undefined) {
    const name = str(c.name, t_("Name"), 300);
    if (!name) throw new EditError(t_("Give the place a name."));
    p.name = name;
  }
  if (c.type !== undefined) { const t = str(c.type, t_("Kind"), 100); if (t) p.type = t; else delete p.type; }
  if (c.lat !== undefined || c.long !== undefined) {
    const lat = num(c.lat === undefined ? p.lat : c.lat, t_("Latitude"), 90);
    const long = num(c.long === undefined ? p.long : c.long, t_("Longitude"), 180);
    if ((lat === undefined) !== (long === undefined)) throw new EditError(t_("Give both latitude and longitude, or neither."));
    if (lat !== p.lat || long !== p.long) delete p.approx; // moved by hand: it is where it was put
    if (lat === undefined) { delete p.lat; delete p.long; } else { p.lat = lat; p.long = long; }
  }
  if (c.altNames !== undefined) {
    if (!Array.isArray(c.altNames)) throw new EditError(t_("Other names must be a list."));
    const names = c.altNames.flatMap((n): PlaceName[] => {
      const name = str(n?.name, t_("Other name"), 300);
      if (!name) return [];
      const out: PlaceName = { name };
      const lang = str(n.lang, t_("Language"), 20);
      if (lang) out.lang = lang;
      const d = dateOf(n.date, t_("Date of the name"));
      if (d) out.date = d;
      return [out];
    });
    if (names.length) p.altNames = names; else delete p.altNames;
  }
  if (c.enclosedBy !== undefined) {
    if (!Array.isArray(c.enclosedBy)) throw new EditError(t_("“Lies in” must be a list."));
    const links: PlaceLink[] = [];
    for (const l of c.enclosedBy) {
      const parent = tx.get<Place>("places", l?.placeId, "place");
      if (parent.id === p.id) throw new EditError(t_("A place can't lie inside itself."));
      if (ancestorsOf(tx, parent.id).has(p.id)) throw new EditError(t_("{quote} lies inside {quote2}, so {quote2} can't lie inside it.", { quote: quote(parent.name), quote2: quote(p.name) }));
      const link: PlaceLink = { placeId: parent.id };
      // keep a stored date exactly as it was when its text didn't change
      const old = p.enclosedBy.find((x) => x.placeId === parent.id);
      const d = old?.date && dateText(old.date) === (l.date ?? "") ? old.date : dateOf(l.date, t_("Date"));
      if (d) link.date = d;
      if (links.some((x) => x.placeId === link.placeId && dateText(x.date) === dateText(link.date))) continue;
      links.push(link);
    }
    p.enclosedBy = links;
  }
  if (c.private !== undefined) setPrivate(tx, p, c.private);
  return p.name !== oldName ? did("Renamed place {from} to {to}", { from: quote(oldName), to: quote(p.name) }) : did("Changed place {place}", { place: quote(p.name) });
}

export function placesLocate(tx: Tx, c: Extract<EditCommand, { cmd: "places.locate" }>): string {
  if (!Array.isArray(c.sets) || !c.sets.length) throw new EditError(t_("No places chosen."));
  if (c.sets.length > 100_000) throw new EditError(t_("Too many places at once."));
  let name = "";
  for (const s of c.sets) {
    const p = tx.get<Place>("places", s?.placeId, "place"), lat = num(s.lat, t_("Latitude"), 90), long = num(s.long, t_("Longitude"), 180);
    if (lat === undefined || long === undefined) throw new EditError(t_("Give both latitude and longitude."));
    p.lat = lat; p.long = long; name = p.name;
    if (s.approx) p.approx = true; else delete p.approx;
  }
  return didN(c.sets.length, "Put {place} on the map", "Put {n} places on the map", { place: quote(name) });
}

/** False when both are on the map, in different spots: two places, whatever their names. */
export const mayBeSameSpot = (a: Place, b: Place) =>
  a.lat === undefined || a.long === undefined || b.lat === undefined || b.long === undefined || (Math.abs(a.lat - b.lat) <= 0.05 && Math.abs(a.long - b.long) <= 0.05);

/** Move everything of `from` onto `into` (both exist in the transaction); returns how many were merged. */
function mergeInto(tx: Tx, into: Place, from: Place, deep: boolean): number {
  // everything that points at `from` points at `into` instead
  for (const u of tx.usersOf(from.id)) {
    const rec = tx.get<unknown>(u.c, u.id);
    mapRefs(u.c, rec, (_t, id) => (id === from.id ? into.id : id));
    if (u.c === "places") {
      const pl = rec as Place;
      // one link per parent and date; and never inside itself
      const seen = new Set<string>();
      pl.enclosedBy = pl.enclosedBy.filter((l) => {
        const k = `${l.placeId}|${dateText(l.date)}`;
        if (l.placeId === pl.id || seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }
  }
  // its name, other names, links up, coordinates and kind are kept where `into` has none
  const names = [...(into.altNames ?? [])];
  const has = (n: string) => n.toLowerCase() === into.name.toLowerCase() || names.some((x) => x.name.toLowerCase() === n.toLowerCase());
  if (!has(from.name)) names.push({ name: from.name });
  for (const n of from.altNames ?? []) if (!has(n.name)) names.push(n);
  if (names.length) into.altNames = names;
  for (const l of from.enclosedBy) {
    if (l.placeId === into.id || into.enclosedBy.some((x) => x.placeId === l.placeId)) continue;
    // a link that would put `into` inside one of its own inner places is dropped
    const inner = ancestorsOf(tx, l.placeId);
    if (inner.has(into.id)) continue;
    into.enclosedBy.push(l);
  }
  if (from.lat !== undefined && (into.lat === undefined || (into.approx && !from.approx))) { into.lat = from.lat; into.long = from.long; if (from.approx) into.approx = true; else delete into.approx; }
  if (!into.type && from.type) into.type = from.type;
  for (const id of from.noteIds) if (!into.noteIds.includes(id)) into.noteIds.push(id);
  for (const id of from.citationIds) if (!into.citationIds.includes(id)) into.citationIds.push(id);
  for (const m of from.mediaRefs) if (!into.mediaRefs.some((x) => x.mediaId === m.mediaId)) into.mediaRefs.push(m);
  if (from.attributes?.length) into.attributes = [...(into.attributes ?? []), ...from.attributes];
  if (from.private) into.private = true;
  tx.remove("places", from.id);
  let n = 1;
  if (deep) {
    // places inside `into` that now share a name (two "Haugen" farms after merging two parishes)
    const kids = tx.usersOf(into.id).filter((u) => u.c === "places").map((u) => tx.peek<Place>("places", u.id)!).filter(Boolean);
    const byName = new Map<string, Place>();
    for (const k of kids) {
      const key = `${k.name.trim().toLowerCase()}|${(k.type ?? "").toLowerCase()}`;
      const first = byName.get(key);
      if (!first) { byName.set(key, k); continue; }
      if (!mayBeSameSpot(first, k)) continue;
      if (ancestorsOf(tx, first.id).has(k.id) || ancestorsOf(tx, k.id).has(first.id)) continue;
      n += mergeInto(tx, tx.get<Place>("places", first.id), tx.get<Place>("places", k.id), true);
    }
  }
  return n;
}

/** Merge one place into another (`deep`: and the same places inside them); returns how many were merged. */
export function mergePlaces(tx: Tx, keepId: Id, mergeId: Id, deep: boolean): number {
  if (keepId === mergeId) throw new EditError(t_("Choose two different places."));
  const keep = tx.get<Place>("places", keepId, "place");
  const from = tx.get<Place>("places", mergeId, "place");
  if (ancestorsOf(tx, keep.id).has(from.id) || ancestorsOf(tx, from.id).has(keep.id)) {
    throw new EditError(t_("One of the places lies inside the other: they can't be merged."));
  }
  return mergeInto(tx, keep, from, deep);
}

export function placeMerge(tx: Tx, c: Extract<EditCommand, { cmd: "place.merge" }>): string {
  const fromName = tx.get<Place>("places", c.mergeId, "place").name;
  const n = mergePlaces(tx, c.keepId, c.mergeId, !!c.deep);
  return n > 1 ? didN(n - 1, "Merged place {from} into {to} (and {n} place inside)", "Merged place {from} into {to} (and {n} places inside)", { from: quote(fromName), to: quote(tx.get<Place>("places", c.keepId).name) }) : did("Merged place {from} into {to}", { from: quote(fromName), to: quote(tx.get<Place>("places", c.keepId).name) });
}

export function placeRemove(tx: Tx, c: Extract<EditCommand, { cmd: "place.remove" }>): string {
  const p = tx.get<Place>("places", c.placeId, "place");
  const users = tx.usersOf(p.id);
  const facts = users.filter((u) => u.c !== "places").length;
  if (facts) throw new EditError(tn(facts, "{quote} is used by {n} fact: merge it into another place instead.", "{quote} is used by {n} facts: merge it into another place instead.", { quote: quote(p.name) }));
  // places inside it now lie where it lay
  for (const u of users) {
    const kid = tx.get<Place>("places", u.id);
    const rest = kid.enclosedBy.filter((l) => l.placeId !== p.id);
    for (const l of p.enclosedBy) if (!rest.some((x) => x.placeId === l.placeId)) rest.push({ ...l });
    kid.enclosedBy = rest;
  }
  tx.remove("places", p.id);
  for (const nid of p.noteIds) dropIfUnused(tx, "notes", nid);
  for (const cid of p.citationIds) dropIfUnused(tx, "citations", cid);
  return users.length ? didN(users.length, "Removed place {place} ({n} place inside moved up)", "Removed place {place} ({n} places inside moved up)", { place: quote(p.name) }) : did("Removed place {place}", { place: quote(p.name) });
}

// ---------------------------------------------------------------- reading

/** One row per place, for the Places page. */
export interface PlaceSummary {
  id: Id; name: string; type?: string;
  /** The place it lies in (the undated link, else the first). */
  parentId?: Id;
  /** Facts that use it directly, and places directly inside it. */
  events: number; inside: number;
  geo?: boolean;
  private?: true;
}

export interface PlaceDetail {
  id: Id; ref?: string; name: string; type?: string; lat?: number; long?: number; approx?: true;
  private?: true;
  /** What others see instead when it is private: the nearest place around it that isn't. */
  around: string;
  chain: string;
  altNames: { name: string; lang?: string; date: string }[];
  enclosedBy: { placeId: Id; chain: string; date: string }[];
  inside: { id: Id; name: string; type?: string; events: number; inside: number }[];
  /** Facts using it (the first 300), sorted by date. */
  events: { id: Id; label: string; date: string; sort: number; personId?: Id }[];
  eventCount: number;
  notes: ProfileNote[];
  sources: ProfileSource[];
}

export function placeSummaries(t: Tree, ix: TreeIndex): PlaceSummary[] {
  return [...t.places.values()].map((p) => {
    const users = ix.usedBy.get(p.id) ?? [];
    const s: PlaceSummary = {
      id: p.id, name: p.name, events: users.filter((u) => u.collection === "events").length,
      inside: users.filter((u) => u.collection === "places").length,
    };
    if (p.type) s.type = p.type;
    const parent = (p.enclosedBy.find((l) => !l.date) ?? p.enclosedBy[0])?.placeId;
    if (parent && t.places.has(parent)) s.parentId = parent;
    if (p.lat !== undefined) s.geo = true;
    if (p.private) s.private = true;
    return s;
  });
}

function nameOf(t: Tree, pid?: Id) {
  const n = pid ? t.persons.get(pid)?.names[0] : undefined;
  return (n && [n.given, surnameText(n)].filter(Boolean).join(" ")) || "(no name)";
}

export function placeDetail(t: Tree, ix: TreeIndex, id: Id): PlaceDetail | undefined {
  const p = t.places.get(id);
  if (!p) return undefined;
  const users = ix.usedBy.get(id) ?? [];
  const evs = users.filter((u) => u.collection === "events").map((u) => t.events.get(u.id)).filter((e): e is Event => !!e);
  const events = evs.map((e) => {
    const owner = eventOwner(holders(t, ix, e.id));
    let who = "";
    let personId: Id | undefined;
    if (owner?.c === "persons") { who = nameOf(t, owner.id); personId = owner.id; }
    else if (owner) {
      const f = t.families.get(owner.id);
      who = listOf([f?.fatherId, f?.motherId].filter(Boolean).map((x) => nameOf(t, x)));
      personId = f?.fatherId ?? f?.motherId;
    }
    return { id: e.id, label: who ? t_("{name} of {who}", { name: eventLabel(e), who }) : eventLabel(e), date: dateText(e.date), sort: e.date?.sort ?? 0, ...(personId ? { personId } : {}) };
  }).sort((a, b) => a.sort - b.sort).slice(0, 300);
  const inside = users.filter((u) => u.collection === "places").map((u) => t.places.get(u.id)).filter((x): x is Place => !!x)
    .map((k) => {
      const ku = ix.usedBy.get(k.id) ?? [];
      return { id: k.id, name: k.name, ...(k.type ? { type: k.type } : {}), events: ku.filter((u) => u.collection === "events").length, inside: ku.filter((u) => u.collection === "places").length };
    })
    .sort((a, b) => compareText(a.name, b.name));
  const { sources, cite } = sourceNumbers(t, ix);
  cite(p.citationIds, { target: { kind: "place", id }, label: p.name });
  const out: PlaceDetail = {
    id: p.id, name: p.name, chain: placeChain(t, p.id).join(", "), around: placeChain(t, p.id, true).slice(p.private ? 0 : 1).join(", "),
    altNames: (p.altNames ?? []).map((n) => ({ name: n.name, ...(n.lang ? { lang: n.lang } : {}), date: dateText(n.date) })),
    enclosedBy: p.enclosedBy.map((l) => ({ placeId: l.placeId, chain: placeChain(t, l.placeId).join(", "), date: dateText(l.date) })),
    inside, events, eventCount: evs.length, notes: notesOf(t, p.noteIds), sources,
  };
  if (p.ref) out.ref = p.ref;
  if (p.type) out.type = p.type;
  if (p.private) out.private = true;
  if (p.lat !== undefined) { out.lat = p.lat; out.long = p.long; if (p.approx) out.approx = true; }
  return out;
}
