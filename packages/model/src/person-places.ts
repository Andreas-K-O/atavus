// The places in people's facts, so that a search for a farm or a village also
// finds who lived there. Only the place itself and its other names, not what
// it lies in: a search for a country would find everyone.

import type { SearchIndex } from "./index";
import { placeChain } from "./index-tree";
import type { Id, Tree } from "./tree";

export interface PersonPlaces {
  /** The name of each place, then its other names. */
  places: string[][];
  /** What a place lies in, where several of them have the same name. */
  within: Record<number, string>;
  /** For each person with any: the places, by position in `places`. */
  people: Record<Id, number[]>;
}

export function personPlaces(t: Tree): PersonPlaces {
  const at = new Map<Id, number>(), places: string[][] = [], within: PersonPlaces["within"] = {}, people: Record<Id, number[]> = {};
  const number = (id: Id): number | undefined => {
    let n = at.get(id);
    const p = n === undefined ? t.places.get(id) : undefined;
    if (p) { n = places.push([...new Set([p.name, ...(p.altNames ?? []).map((a) => a.name)].filter(Boolean))]) - 1; at.set(id, n); }
    return n;
  };
  const add = (person: Id, refs: { eventId: Id; role: string }[]) => {
    for (const r of refs) {
      if (r.role !== "primary" && r.role !== "family") continue;
      const id = t.events.get(r.eventId)?.placeId, n = id && number(id);
      if (n === undefined || n === "") continue;
      const list = (people[person] ??= []);
      if (!list.includes(n)) list.push(n);
    }
  };
  for (const p of t.persons.values()) add(p.id, p.eventRefs);
  for (const f of t.families.values()) for (const id of [f.fatherId, f.motherId]) if (id && t.persons.has(id)) add(id, f.eventRefs);
  const named = new Map<string, number>(), key = (n: number) => places[n]![0]?.toLowerCase() ?? "";
  for (const n of places.keys()) named.set(key(n), (named.get(key(n)) ?? 0) + 1);
  for (const [id, n] of at) {
    const larger = named.get(key(n))! > 1 && placeChain(t, id)[1];
    if (larger) within[n] = larger;
  }
  return { places, within, people };
}

/** The same index of names, with the places in it. */
export const withPlaces = (ix: SearchIndex, p: PersonPlaces | undefined): SearchIndex => (p ? { ...ix, places: p.places, within: p.within, at: ix.ids.map((id) => p.people[id]) } : ix);
