// The places of a tree against the registers of the countries they are in.

import { countryCode, formerCountry, placeChain, type Id, type Tree } from "@atavus/model";
import { Matcher, type PlaceMatch } from "./match";
import { placeKey, shorter } from "./names";
import type { Register } from "./register";

export interface TreePlace { id: Id; /** Smallest first, without the country. */ names: string[]; country?: string; /** The country is no more: those that lie there now. */ maybe?: string[]; holds: boolean }

/** Every place that is not a country. */
export function placesOf(t: Tree): TreePlace[] {
  const holds = new Set<Id>();
  for (const p of t.places.values()) for (const l of p.enclosedBy) holds.add(l.placeId);
  return [...t.places.values()].flatMap((p): TreePlace[] => {
    const names = placeChain(t, p.id), country = countryCode(names.at(-1)), maybe = country ? undefined : formerCountry(names.at(-1));
    if (maybe) names.pop();
    // the country may be there twice: "Norge, Norway"
    if (country) while (names.length && countryCode(names.at(-1)) === country) names.pop();
    return names.length ? [{ id: p.id, names, ...(country && { country }), ...(maybe && { maybe }), holds: holds.has(p.id) }] : [];
  });
}
/** The names to look for in the register of a country, or in any for those without one. */
export function wantedIn(places: readonly TreePlace[], country: string): Set<string> {
  const out = new Set<string>();
  for (const p of places) if (mayBeIn(p, country)) for (const n of p.names) { const { key } = placeKey(n), s = shorter(key); if (key.length > 1 && key.length < 60) for (const k of [key, ...(s.house ? [s.house] : []), ...s.less]) out.add(k); }
  return out;
}

/** The places a register may know, matched. Those without a country only when the largest name is a region there. */
export function matchIn(places: readonly TreePlace[], reg: Register): Map<Id, PlaceMatch> {
  const m = new Matcher(reg), out = new Map<Id, PlaceMatch>();
  const region = (names: readonly string[]) => reg.find(placeKey(names.at(-1)!).key).some((h) => !h.close && h.spot.kind === "region");
  for (const p of places) if (p.country ? p.country === reg.country : p.maybe ? p.maybe.includes(reg.country) : region(p.names)) out.set(p.id, m.match(p.names, p.holds));
  return out;
}

export type Found = PlaceMatch & { country?: string };
/** What the registers say together: a place whose country is not written is never clear. */
export function together(places: readonly TreePlace[], by: ReadonlyMap<string, ReadonlyMap<Id, PlaceMatch>>): Map<Id, Found> {
  const out = new Map<Id, Found>();
  for (const p of places) {
    if (p.country) { out.set(p.id, { ...(by.get(p.country)?.get(p.id) ?? { verdict: "none" }), country: p.country }); continue; }
    const all = [...by].flatMap(([country, m]): Found[] => { const x = m.get(p.id); return x ? [{ ...x, country }] : []; }), good = all.filter((x) => x.verdict === "clear" || x.verdict === "check");
    // a region of two countries: no telling which; a country that is no more: the parts of it are looked through
    if (!p.maybe && all.length > 1) { out.set(p.id, { verdict: "none" }); continue; }
    const one = good.length === 1 ? good[0]! : undefined;
    if (one) out.set(p.id, one.verdict === "clear" ? { ...one, verdict: "check", why: "country guessed" } : one);
    else if (good.length) out.set(p.id, { verdict: "several", spot: good[0]!.spot!, others: good.slice(1).map((x) => x.spot!), why: "country guessed" });
    else out.set(p.id, all.find((x) => x.verdict === "several") ?? all.find((x) => x.verdict === "around") ?? { verdict: "none" });
  }
  return out;
}
export const matchPlaces = (places: readonly TreePlace[], registers: readonly Register[]) => together(places, new Map(registers.map((r) => [r.country, matchIn(places, r)])));

/** Whether a register may know a place. */
export const mayBeIn = (p: TreePlace, country: string) => (p.country ? p.country === country : !p.maybe || p.maybe.includes(country));
