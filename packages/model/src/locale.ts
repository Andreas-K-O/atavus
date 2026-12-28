// The country most of the tree is from decides what differs from one country
// to the next and can't be told otherwise: the order of the alphabet, whether
// 3/4/1850 is in March or April, and month words that mean different months in
// different languages. Which country counts: writing.ts.

import { countryCode } from "./countries";
import { placeChain } from "./index-tree";
import type { Id, Tree } from "./tree";
import { writing } from "./writing";

export const treeCountry = () => writing().country;
export const treeLanguage = () => writing().language;
/** Whether 3/4/1850 is March 4: as the tree writes dates itself, or else as in its country. */
export const monthFirst = () => { const { dates, country: c } = writing(); return dates === "monthSlashed" || (dates !== "slashed" && (c === "US" || c === "PH")); };
/** For sorting names and places: the alphabet of the tree's country. */
export function compareText(a: string, b: string): number {
  const w = writing();
  return (w.collator ??= new Intl.Collator(w.language, { numeric: true })).compare(a, b);
}

/** The country where most of the tree's facts are, or "" when no place says so. */
export function mainCountry(t: Tree): string {
  const of = new Map<Id, string>(), n = new Map<string, number>();
  for (const e of t.events.values()) {
    if (!e.placeId) continue;
    let c = of.get(e.placeId);
    if (c === undefined) of.set(e.placeId, (c = countryCode(placeChain(t, e.placeId).at(-1)) ?? ""));
    if (c) n.set(c, (n.get(c) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? "";
}
