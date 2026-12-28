// Who else may be in a photo: the close family of those who are in it, the
// likeliest first. Only who is related to whom and when they lived counts; the
// faces are not looked at. Those who can't have been there are left out.

import { listOf } from "./join";
import { t, msg, say } from "./words";
import { parseDateInput } from "./date-input";
import { asGregorian } from "./calendars";
import type { FamilyGraph, GraphPerson, GraphSex } from "./index";

/** The first and the last year something can have been; open where nothing is known. */
export type YearSpan = [number, number];
export interface Likely { id: string; /** "Daughter of Arthur and Clara". */ as: string }

/** Nobody gets older than this. */
const OLDEST = 110;
/** How far off "about" may be. */
const ABOUT = 10;
/** Younger than this, someone is not in a photo as a partner yet. */
const GROWN = 16;

const WORDS = {
  partner: [msg("Partner"), msg("Partner"), msg("Partner")], child: [msg("Son"), msg("Daughter"), msg("Child")], parent: [msg("Father"), msg("Mother"), msg("Parent")], sibling: [msg("Brother"), msg("Sister"), msg("Sibling")],
  half: [msg("Half-brother"), msg("Half-sister"), msg("Half-sibling")], grandchild: [msg("Grandson"), msg("Granddaughter"), msg("Grandchild")], grandparent: [msg("Grandfather"), msg("Grandmother"), msg("Grandparent")], inlaw: [msg("Son-in-law"), msg("Daughter-in-law"), msg("Child-in-law")],
} as const;
type Tie = keyof typeof WORDS | "self";
/** How likely each is; being close to several in the photo adds up. */
const WEIGHT: Record<Tie, number> = { self: 20, partner: 6, child: 5, parent: 5, sibling: 4, half: 2, grandchild: 2, grandparent: 2, inlaw: 2 };
const word = (tie: Exclude<Tie, "self">, sex: GraphSex) => say(WORDS[tie][sex === "M" ? 0 : sex === "F" ? 1 : 2]);

/** The years a date can mean, as it is written on the page. */
export function yearsOfDate(text: string): YearSpan | undefined {
  const v = parseDateInput(text.replace(/^(?:bet\.|from) (?=\d+–)/, "")).value; // as on the cards: "bet. 1900–1910"
  if (!v || v.mod === "text") return undefined;
  const d = asGregorian(v), a = d.start?.bc ? undefined : d.start?.y, b = d.end?.bc ? undefined : d.end?.y;
  if (!a) return undefined;
  switch (d.mod) {
    case "about": case "estimated": case "calculated": return [a - ABOUT, a + ABOUT];
    case "before": case "to": return [-Infinity, a];
    case "after": case "from": return [a, Infinity];
    case "between": case "fromTo": return [a, b ?? Infinity];
    default: return [a, a];
  }
}

/** When someone can have been alive, widely taken. */
function lifeOf(p: GraphPerson): YearSpan {
  const born = yearsOfDate(p.birth), died = yearsOfDate(p.death);
  return [born && born[0] > -Infinity ? born[0] : died && died[0] > -Infinity ? died[0] - OLDEST : -Infinity, Math.min(died?.[1] ?? Infinity, born ? born[1] + OLDEST : Infinity)];
}
const both = (a: YearSpan, b: YearSpan): YearSpan => [Math.max(a[0], b[0]), Math.min(a[1], b[1])];

/** `here` are in the photo; `about` it is linked to in another way (the couple of a wedding), and may be in it. */
export function likelyInPhoto(g: FamilyGraph, here: string[], o: { about?: string[]; date?: string } = {}): Likely[] {
  const inIt = new Set(here), anchors = [...new Set([...here, ...(o.about ?? [])])].filter((id) => g.persons.has(id));
  const found = new Map<string, { score: number; ties: { tie: Tie; of: string }[] }>();
  const add = (id: string | undefined, tie: Tie, of: string) => {
    if (!id || inIt.has(id) || (id === of && tie !== "self") || !g.persons.has(id)) return;
    const f = found.get(id) ?? { score: 0, ties: [] };
    if (f.ties.some((x) => x.of === of)) return; // the closest way counts
    f.score += WEIGHT[tie];
    f.ties.push({ tie, of });
    found.set(id, f);
  };
  const families = (ids: string[]) => ids.flatMap((id) => g.families.get(id) ?? []);
  for (const a of anchors) {
    const p = g.persons.get(a)!, own = families(p.partnerIn), born = families(p.childOf);
    if (!inIt.has(a)) add(a, "self", a);
    const children = own.flatMap((f) => f.children), parents = born.flatMap((f) => f.partners);
    for (const f of own) for (const x of f.partners) add(x, "partner", a);
    for (const x of children) add(x, "child", a);
    for (const x of parents) add(x, "parent", a);
    for (const f of born) for (const x of f.children) add(x, "sibling", a);
    for (const x of parents) for (const f of families(g.persons.get(x)?.partnerIn ?? [])) for (const y of f.children) add(y, "half", a);
    for (const x of children) for (const f of families(g.persons.get(x)?.partnerIn ?? [])) { for (const y of f.children) add(y, "grandchild", a); for (const y of f.partners) if (!children.includes(y)) add(y, "inlaw", a); }
    for (const x of parents) for (const f of families(g.persons.get(x)?.childOf ?? [])) for (const y of f.partners) add(y, "grandparent", a);
  }

  // when it can have been taken: its date, and while everyone in it was alive
  const dated = (o.date && yearsOfDate(o.date)) || ([-Infinity, Infinity] as YearSpan);
  const together = here.reduce<YearSpan>((s, id) => { const p = g.persons.get(id); return p ? both(s, lifeOf(p)) : s; }, dated);
  const when = together[0] <= together[1] ? together : dated; // a date is wrong somewhere: then only the photo's own
  const there = (id: string, ties: { tie: Tie }[]) => {
    const [from, to] = lifeOf(g.persons.get(id)!), wed = ties.every((x) => x.tie === "partner" || x.tie === "inlaw"), [a, b] = both(when, [wed ? from + GROWN : from, to]);
    return a <= b;
  };

  const nameOf = (id: string) => { const p = g.persons.get(id)!; return p.given || p.surname || t("someone without a name"); };
  return [...found].filter(([id, { ties }]) => there(id, ties)).sort((a, b) => b[1].score - a[1].score).map(([id, { ties }]) => {
    const { tie } = ties.reduce((x, y) => (WEIGHT[y.tie] > WEIGHT[x.tie] ? y : x)), of = ties.filter((x) => x.tie === tie).slice(0, 2).map((x) => nameOf(x.of));
    return { id, as: tie === "self" ? "" : t("{tie} of {list}", { tie: word(tie, g.persons.get(id)!.sex), list: listOf(of) }) };
  });
}
