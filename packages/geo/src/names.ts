// Comparing place names, whatever the language. Nothing here is about one
// country: words for kinds of places come from a list with many languages.

import { AREA_WORDS, foldPlace, JOIN_WORDS as JOIN } from "@atavus/model";

export const fold = foldPlace;

// Words for an area, or a town. Without them the name means the same area.
const AREA = [...AREA_WORDS, "town", "city", "village", "state", "stadt", "comunidad", "shire council"];
const after = new RegExp(`(?<=\\S)(?: (?:${AREA.join("|")}))+$`), before = new RegExp(`^(?:the )?(?:${AREA.join("|")})(?: (?:${JOIN.join("|")}))? (?=\\S)`);
// A building or estate that is called after the place it stands in.
const HOUSE = ["kirke", "kyrkje", "kyrka", "kirkegard", "kyrkjegard", "gravlund", "kapell", "kapel", "domkirke", "domkyrka", "prestegard", "prastgard", "slott", "slot", "borg", "gard", "gods", "hovedgard", "kloster", "sykehus", "sjukehus", "sentrum", "church", "churchyard", "cemetery", "chapel", "cathedral", "castle", "abbey", "priory", "monastery", "hospital", "manor", "hall", "farm", "station", "homestead", "kirche", "friedhof", "dom", "schloss", "burg", "krankenhaus", "hof", "eglise", "cimetiere", "cathedrale", "chateau", "abbaye", "hopital", "kerk", "kerkhof", "kasteel", "ziekenhuis", "chiesa", "cimitero", "castello", "abbazia", "iglesia", "cementerio", "castillo", "catedral", "igreja", "cemiterio", "castelo", "kosciol", "cmentarz", "zamek", "kostel", "hrbitov", "hrad", "temple", "mandir", "masjid", "mosque", "gurdwara", "fort"];
const houseAfter = new RegExp(`(?<=\\S)(?: (?:${HOUSE.join("|")}))+$`), houseBefore = new RegExp(`^(?:the )?(?:${HOUSE.join("|")})(?: (?:${JOIN.join("|")}|at|in|i|zu|le|la))? (?=\\S)`);

/** Names to try when a place is not found by its own: what it is called after, and without its first or last word. */
export function shorter(key: string): { house?: string; less: string[] } {
  const h = key.replace(houseAfter, "").replace(houseBefore, ""), w = key.split(" ");
  return { ...(h !== key && { house: h }), less: w.length > 1 ? [w.slice(1).join(" "), w.slice(0, -1).join(" ")].filter((x) => x.length >= 4) : [] };
}
// A number at the end is a holding, a house or a post code: the place is what is before it.
const number = /(?<=\S) (?:(?:bn|bnr|br ?nr|gn|gnr|lnr|nr|no|num|lot|plot|unit) ?)?#?\d[\d /]*[a-z]?$/;

export interface PlaceKey { key: string; /** A holding or house of this place: the place itself is as near as it gets. */ part: boolean }
/** What to look a name up by. */
export function placeKey(name: string): PlaceKey {
  let k = fold(name);
  const n = k.replace(number, "").trim(), part = n !== k && !!n;
  if (part) k = n;
  return { key: k.replace(after, "").replace(before, "") || k, part };
}

/** A name with one letter left out, each way there is: names that share one of these differ by a letter. */
export function lessOne(k: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < k.length; i++) if (i === 0 || k[i] !== k[i - 1]) out.push(k.slice(0, i) + k.slice(i + 1));
  return out;
}
/** Shorter names differ by a letter from too many others. */
export const FUZZY = 5;
/** One letter more, less or different, or two swapped. */
export function nearly(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, x = a.length, y = b.length;
  while (i < x && i < y && a[i] === b[i]) i++;
  while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; }
  return (x - i <= 1 && y - i <= 1) || (x - i === 2 && y - i === 2 && a[i] === b[i + 1] && a[i + 1] === b[i]);
}
