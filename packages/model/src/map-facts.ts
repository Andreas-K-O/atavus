// What the map shows: every fact that happened somewhere with a position.
// Places and names are sent once and pointed to by number, as in the lists.

import { msg } from "./words";
import { countryCode, formerCountry } from "./countries";
import { dateText } from "./dates";
import { placeChain, type TreeIndex } from "./index-tree";
import { eventLabel } from "./labels";
import { dateSpan } from "./life";
import { peopleOf } from "./lists";
import type { EventType, Id, Place, Tree } from "./tree";

export const MAP_KINDS = {
  birth: msg("Births and baptisms"), marriage: msg("Marriages"), death: msg("Deaths and burials"), home: msg("Homes, work and school"), move: msg("Emigration and immigration"), other: msg("Other facts"),
} as const;
export type MapKind = keyof typeof MAP_KINDS;
const KIND: Partial<Record<EventType, MapKind>> = {
  birth: "birth", christening: "birth", baptism: "birth", marriage: "marriage", engagement: "marriage", marriage_banns: "marriage", marriage_contract: "marriage", marriage_license: "marriage", marriage_settlement: "marriage",
  death: "death", burial: "death", cremation: "death", residence: "home", census: "home", occupation: "home", education: "home", graduation: "home", property: "home",
  emigration: "move", immigration: "move", naturalization: "move",
};

export interface MapPlace {
  id: Id; chain: string; lat: number; long: number;
  /** Only roughly there: marked so, or shown where the place it lies in is. */
  rough?: true;
}
export interface MapFact {
  /** Number in `places`. */ p: number;
  k: MapKind;
  /** Number in `labels`: "Birth", "Residence". */ l: number;
  /** The years it may have been in; missing when it has no date that can be read. */ y?: [number, number];
  /** yyyymmdd, for sorting. */ s?: number;
  date?: string;
  /** Numbers in `people`. */ who: number[];
}
export interface MapFacts {
  places: MapPlace[]; labels: string[]; people: Id[]; facts: MapFact[];
  /** Facts whose place has no position yet. */ missing: number;
}

export function mapFacts(t: Tree, ix: TreeIndex): MapFacts {
  const out: MapFacts = { places: [], labels: [], people: [], facts: [], missing: 0 };
  const number = <T>(list: T[]) => { const seen = new Map<T, number>(); return (v: T) => { let n = seen.get(v); if (n === undefined) seen.set(v, (n = list.push(v) - 1)); return n; }; };
  const label = number(out.labels), person = number(out.people);

  // how many levels of places lie in a place: a state or county has at least two
  const levels = new Map<Id, number>();
  const depth = (id: Id, left = 8): number => {
    let d = levels.get(id);
    if (d === undefined) { levels.set(id, 0); d = left ? Math.max(0, ...(ix.placeChildren.get(id) ?? []).map((c) => 1 + depth(c, left - 1))) : 0; levels.set(id, d); }
    return d;
  };
  const isCountry = (p: Place) => !p.enclosedBy.length && !!(countryCode(p.name) || formerCountry(p.name));
  const up = (p: Place) => t.places.get((p.enclosedBy.find((l) => !l.date) ?? p.enclosedBy[0])?.placeId ?? "");
  const known = new Map<Id, number | undefined>();
  const placeOf = (id: Id): number | undefined => {
    if (known.has(id)) return known.get(id);
    const own = t.places.get(id);
    let p = own, n: number | undefined;
    // without a position of its own: that of the nearest place around it, but not of a whole county or country
    for (let i = 0; p && p.lat === undefined && i < 20; i++) { p = up(p); if (p && (isCountry(p) || depth(p.id) > 1)) p = undefined; }
    if (own && p?.lat !== undefined && p.long !== undefined) n = out.places.push({ id, chain: placeChain(t, id).join(", "), lat: p.lat, long: p.long, ...((p !== own || p.approx) && { rough: true as const }) }) - 1;
    known.set(id, n);
    return n;
  };

  for (const e of t.events.values()) {
    if (!e.placeId) continue;
    const p = placeOf(e.placeId);
    if (p === undefined) { out.missing++; continue; }
    const span = dateSpan(e.date), date = e.date && dateText(e.date);
    out.facts.push({
      p, k: KIND[e.type] ?? "other", l: label(eventLabel(e)), who: peopleOf(t, ix, e.id).who.map(person),
      // the end of a span is the first moment after it
      ...(span && { y: [Math.floor(span[0]), Math.max(Math.floor(span[0]), Math.ceil(span[1]) - 1)] as [number, number] }), ...(e.date?.sort && { s: e.date.sort }), ...(date && { date }),
    });
  }
  return out;
}
