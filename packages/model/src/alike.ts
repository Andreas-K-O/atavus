// "This might be … (b. 1842)": while someone new is being filled in, whoever
// is in the tree already and may be the same person. Works on the graph, so
// the browser can do it at every letter typed.

import type { FamilyGraph, GraphPerson } from "./index";
import { t, tn } from "./words";
import { nameMatcher, nameWord } from "./names";
import type { Relation } from "./relations";
import type { Sex } from "./tree";

export interface NewPerson {
  given: string;
  surname: string;
  sex: Sex;
  /** Years; `about`: the date typed is not an exact one. */
  born?: number;
  bornAbout?: boolean;
  died?: number;
  /** Who they are added to, and as what. */
  anchorId?: string;
  as?: Relation;
}
export interface Alike {
  id: string;
  score: number;
  /** "same name", "born the same year". */
  reasons: string[];
  /** They are that relative of the anchor already. */
  already: boolean;
}
/** `likely`: something besides the name fits. `named`: only the name does, and nothing speaks against it. */
export interface AlikeResult { likely: Alike[]; named: Alike[] }
export type AlikeIndex = Map<string, string[]>;

const words = (s: string) => s.split(/[\s-]+/).map(nameWord).filter(Boolean);
/** People by each of their given names, however they are spelled. */
export function alikeIndex(g: FamilyGraph): AlikeIndex {
  const ix: AlikeIndex = new Map();
  for (const p of g.persons.values()) for (const w of new Set(words(p.given))) { const l = ix.get(w); if (l) l.push(p.id); else ix.set(w, [p.id]); }
  return ix;
}

const yearOf = (text: string) => { const m = /\d{3,4}/.exec(text); return m ? Number(m[0]) : undefined; };
/** "abt. 1850", "1850–1855": not a year to hold someone to. */
const loose = (text: string) => !/^\d{3,4}$/.test(text.trim());

/** Years between someone and a relative of theirs that can be: a parent is 12 to 80 years older. */
const GAP: Record<Relation, [number, number]> = { father: [-80, -12], mother: [-60, -12], parent: [-80, -12], child: [12, 80], partner: [-45, 45], sibling: [-40, 40] };

/** Relatives of someone, by what they are to them. */
function around(g: FamilyGraph, id: string) {
  const parents = new Set<string>(), siblings = new Set<string>(), partners = new Set<string>(), children = new Set<string>(), p = g.persons.get(id);
  for (const f of p?.childOf ?? []) { const fam = g.families.get(f); fam?.partners.forEach((x) => parents.add(x)); fam?.children.forEach((x) => x !== id && siblings.add(x)); }
  for (const f of p?.partnerIn ?? []) { const fam = g.families.get(f); fam?.partners.forEach((x) => x !== id && partners.add(x)); fam?.children.forEach((x) => children.add(x)); }
  return { parents, siblings, partners, children };
}
/** Everyone up to three steps away. */
function near(g: FamilyGraph, id: string): Set<string> {
  const seen = new Set([id]);
  let edge = [id];
  for (let i = 0; i < 3; i++) {
    const next: string[] = [];
    for (const x of edge) for (const set of Object.values(around(g, x))) for (const y of set) if (!seen.has(y)) { seen.add(y); next.push(y); }
    edge = next;
  }
  return seen;
}

export function alikePeople(g: FamilyGraph, ix: AlikeIndex, n: NewPerson): AlikeResult {
  const given = words(n.given), sur = n.surname.trim().split(/\s+/).filter(Boolean), surWords = sur.map(nameWord), surLike = sur.map((w) => nameMatcher(w));
  if (!given.length) return { likely: [], named: [] };
  const anchor = n.anchorId ? g.persons.get(n.anchorId) : undefined, kin = anchor && around(g, anchor.id), close = anchor ? near(g, anchor.id) : new Set<string>();
  const same = kin && n.as && (n.as === "child" ? kin.children : n.as === "partner" ? kin.partners : n.as === "sibling" ? kin.siblings : kin.parents);
  const anchorBorn = anchor && yearOf(anchor.birth);
  const likely: Alike[] = [], named: Alike[] = [];

  const look = (p: GraphPerson) => {
    if (p.id === anchor?.id || ((n.sex === "M" || n.sex === "F") && p.sex !== "U" && n.sex !== p.sex)) return;
    const already = !!same?.has(p.id);
    // a parent, partner or child of theirs is not also the brother being added
    if (!already && kin && Object.values(kin).some((s) => s.has(p.id))) return;
    const theirs = words(p.given);
    if (!theirs.includes(given[0]!) && !given.includes(theirs[0]!)) return;
    const wholeGiven = theirs.join(" ") === given.join(" ");

    const pSur = words(p.surname), known = pSur.length > 0 && sur.length > 0;
    const wholeSur = known && surWords.every((w) => pSur.includes(w)), likeSur = wholeSur || (known && surLike.some((m) => m(p.surname) !== undefined));

    const born = yearOf(p.birth), died = yearOf(p.death);
    let fits = 0;
    const reasons = [wholeGiven && wholeSur ? t("same name") : t("similar name")];
    if (n.born !== undefined && born !== undefined) {
      const off = Math.abs(n.born - born);
      if (off > (n.bornAbout || loose(p.birth) ? 5 : 2)) return;
      fits += off === 0 ? 3 : off <= 2 ? 2 : 1;
      reasons.push(off === 0 ? t("born the same year") : tn(off, "born {n} year apart", "born {n} years apart"));
    }
    if (n.died !== undefined && died !== undefined) {
      const off = Math.abs(n.died - died);
      if (off > (loose(p.death) ? 5 : 2)) return;
      fits += off === 0 ? 3 : 1;
      reasons.push(off === 0 ? t("died the same year") : tn(off, "died {n} year apart", "died {n} years apart"));
    }
    if ((n.born !== undefined && died !== undefined && died < n.born) || (n.died !== undefined && born !== undefined && born > n.died)) return;
    if (!already && n.as && anchorBorn !== undefined && born !== undefined) { const [lo, hi] = GAP[n.as], gap = born - anchorBorn; if (gap < lo || gap > hi) return; }
    const family = close.has(p.id);
    if (family && !already) reasons.push(anchor!.given ? t("close family of {name}", { name: anchor!.given }) : t("close family of theirs"));

    // another surname, as with a married woman: only when both the year and the family say so
    if (known && !likeSur && !(fits >= 2 && (family || already))) return;
    const score = (wholeGiven ? 2 : 1) + (wholeSur ? 2 : likeSur ? 1 : 0) + fits + (family ? 2 : 0) + (already ? 3 : 0);
    const hit = { id: p.id, score, reasons, already };
    if (already || (fits && score >= 5) || (family && score >= 5)) likely.push(hit);
    else if (known && score >= 3) named.push(hit);
  };
  for (const id of new Set(given.flatMap((w) => ix.get(w) ?? []))) look(g.persons.get(id)!);
  const order = (a: Alike, b: Alike) => b.score - a.score;
  return { likely: likely.sort(order), named: named.sort(order) };
}
