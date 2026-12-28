// What someone is to someone else, in other languages than English (kinship.ts
// has the English). Languages differ in what they have a word for: Norwegian
// has one for a father's father and none for "twice removed". So the whole
// words are translated, not pieces of them, and there are more of them than
// English needs. When one that is needed is missing, all of it is in English;
// those marked "if there is a word for it" are only for languages that tell more apart.

import type { KinPart } from "./kinship";
import type { Id, Sex } from "./tree";
import { has, msg, say, type Marked } from "./words";
import { writing } from "./writing";

type Words = readonly [male: Marked, female: Marked, other: Marked];
/**
 * How many times "great", in the texts with {n}: also one and two fewer, for languages that count from another word. {away} is
 * how many generations there are to the ancestor or descendant, for those that have no such word (Swedish).
 */
const numbers = (n: number) => ({ n: String(n), less: String(n - 1), lesser: String(n - 2), away: String(n + 2) });

const PARENT: Words = [msg("father", "kinship"), msg("mother", "kinship"), msg("parent", "kinship")];
const GRANDPARENT: Record<"M" | "F" | "U", Words> = {
  M: [msg("father's father", "kinship"), msg("father's mother", "kinship"), msg("father's parent", "kinship")],
  F: [msg("mother's father", "kinship"), msg("mother's mother", "kinship"), msg("mother's parent", "kinship")],
  U: [msg("grandfather", "kinship"), msg("grandmother", "kinship"), msg("grandparent", "kinship")],
};
/** Three generations, four, and more. */
const UP: Words[] = [
  [msg("great-grandfather", "kinship"), msg("great-grandmother", "kinship"), msg("great-grandparent", "kinship")],
  [msg("great-great-grandfather", "kinship"), msg("great-great-grandmother", "kinship"), msg("great-great-grandparent", "kinship")],
  [msg("{n}× great-grandfather", "kinship"), msg("{n}× great-grandmother", "kinship"), msg("{n}× great-grandparent", "kinship")],
];
const DOWN: Words[] = [
  [msg("son", "kinship"), msg("daughter", "kinship"), msg("child", "kinship")],
  [msg("grandson", "kinship"), msg("granddaughter", "kinship"), msg("grandchild", "kinship")],
  [msg("great-grandson", "kinship"), msg("great-granddaughter", "kinship"), msg("great-grandchild", "kinship")],
  [msg("great-great-grandson", "kinship"), msg("great-great-granddaughter", "kinship"), msg("great-great-grandchild", "kinship")],
  [msg("{n}× great-grandson", "kinship"), msg("{n}× great-granddaughter", "kinship"), msg("{n}× great-grandchild", "kinship")],
];
const SIBLING: Words = [msg("brother", "kinship"), msg("sister", "kinship"), msg("sibling", "kinship")], HALF_SIBLING: Words = [msg("half-brother", "kinship"), msg("half-sister", "kinship"), msg("half-sibling", "kinship")];
const UNCLE: Words[] = [
  [msg("uncle", "kinship"), msg("aunt", "kinship"), msg("aunt or uncle", "kinship")],
  [msg("great-uncle", "kinship"), msg("great-aunt", "kinship"), msg("great-aunt or uncle", "kinship")],
  [msg("great-great-uncle", "kinship"), msg("great-great-aunt", "kinship"), msg("great-great-aunt or uncle", "kinship")],
  [msg("3× great-uncle", "kinship"), msg("3× great-aunt", "kinship"), msg("3× great-aunt or uncle", "kinship")],
  [msg("{n}× great-uncle", "kinship"), msg("{n}× great-aunt", "kinship"), msg("{n}× great-aunt or uncle", "kinship")],
];
const NEPHEW: Words[] = [
  [msg("nephew", "kinship"), msg("niece", "kinship"), msg("niece or nephew", "kinship")],
  [msg("great-nephew", "kinship"), msg("great-niece", "kinship"), msg("great-niece or nephew", "kinship")],
  [msg("great-great-nephew", "kinship"), msg("great-great-niece", "kinship"), msg("great-great-niece or nephew", "kinship")],
  [msg("3× great-nephew", "kinship"), msg("3× great-niece", "kinship"), msg("3× great-niece or nephew", "kinship")],
  [msg("{n}× great-nephew", "kinship"), msg("{n}× great-niece", "kinship"), msg("{n}× great-niece or nephew", "kinship")],
];
// Words that some languages have and others don't. Without one, the general word above is used.
type Side = Record<"M" | "F", readonly [male: Marked, female: Marked]>;
/** A brother or sister of the father, and of the mother: farbror, faster, morbror, moster. */
const UNCLE_OF: Side = { M: [msg("father's brother", "kinship, if there is a word for it"), msg("father's sister", "kinship, if there is a word for it")], F: [msg("mother's brother", "kinship, if there is a word for it"), msg("mother's sister", "kinship, if there is a word for it")] };
const NEPHEW_OF: Side = { M: [msg("brother's son", "kinship, if there is a word for it"), msg("brother's daughter", "kinship, if there is a word for it")], F: [msg("sister's son", "kinship, if there is a word for it"), msg("sister's daughter", "kinship, if there is a word for it")] };
const GRANDCHILD_OF: Side = { M: [msg("son's son", "kinship, if there is a word for it"), msg("son's daughter", "kinship, if there is a word for it")], F: [msg("daughter's son", "kinship, if there is a word for it"), msg("daughter's daughter", "kinship, if there is a word for it")] };
const HALF_UNCLE: Words = [msg("half-uncle", "kinship"), msg("half-aunt", "kinship"), msg("half-aunt or uncle", "kinship")], HALF_NEPHEW: Words = [msg("half-nephew", "kinship"), msg("half-niece", "kinship"), msg("half-niece or nephew", "kinship")];
const HALF_COUSIN = msg("half {cousin}", "kinship"), HALF_OTHER = msg("{relative}, by half blood", "kinship");

const COUSIN: Words = [msg("first cousin (a man)", "kinship"), msg("first cousin (a woman)", "kinship"), msg("first cousin", "kinship")];
/** From the second on. */
const COUSINS = [msg("second cousin", "kinship"), msg("third cousin", "kinship"), msg("fourth cousin", "kinship"), msg("fifth cousin", "kinship"), msg("sixth cousin", "kinship"), msg("seventh cousin", "kinship"), msg("eighth cousin", "kinship"), msg("ninth cousin", "kinship"), msg("tenth cousin", "kinship")];
/** For languages where a man and a woman have words of their own: Großcousin, Großcousine. */
const COUSINS_BY_SEX: (readonly [male: Marked, female: Marked])[] = [
  [msg("second cousin (a man)", "kinship, if there is a word for it"), msg("second cousin (a woman)", "kinship, if there is a word for it")],
  [msg("third cousin (a man)", "kinship, if there is a word for it"), msg("third cousin (a woman)", "kinship, if there is a word for it")],
  [msg("fourth cousin (a man)", "kinship, if there is a word for it"), msg("fourth cousin (a woman)", "kinship, if there is a word for it")],
  [msg("fifth cousin (a man)", "kinship, if there is a word for it"), msg("fifth cousin (a woman)", "kinship, if there is a word for it")],
  [msg("sixth cousin (a man)", "kinship, if there is a word for it"), msg("sixth cousin (a woman)", "kinship, if there is a word for it")],
  [msg("seventh cousin (a man)", "kinship, if there is a word for it"), msg("seventh cousin (a woman)", "kinship, if there is a word for it")],
  [msg("eighth cousin (a man)", "kinship, if there is a word for it"), msg("eighth cousin (a woman)", "kinship, if there is a word for it")],
  [msg("ninth cousin (a man)", "kinship, if there is a word for it"), msg("ninth cousin (a woman)", "kinship, if there is a word for it")],
  [msg("tenth cousin (a man)", "kinship, if there is a word for it"), msg("tenth cousin (a woman)", "kinship, if there is a word for it")],
];
const NTH_BY_SEX: readonly [male: Marked, female: Marked] = [msg("{n}th cousin (a man)", "kinship, if there is a word for it"), msg("{n}th cousin (a woman)", "kinship, if there is a word for it")];
/** {next}: one more than {n}, as some count from the brothers and sisters. */
const NTH_COUSIN = msg("{n}th cousin", "kinship");
/** A cousin of an ancestor: of a parent, a grandparent, and further up. */
const THEIR_COUSIN: Record<"M" | "F" | "U", Marked> = { M: msg("father's {cousin}", "kinship"), F: msg("mother's {cousin}", "kinship"), U: msg("parent's {cousin}", "kinship") };
const FURTHER_UP = [msg("grandparent's {cousin}", "kinship"), msg("great-grandparent's {cousin}", "kinship"), msg("great-great-grandparent's {cousin}", "kinship"), msg("{n}× great-grandparent's {cousin}", "kinship")];
/** A child of a cousin, a grandchild, and further down. */
const COUSINS_CHILD: Words[] = [
  [msg("{cousin}'s son", "kinship"), msg("{cousin}'s daughter", "kinship"), msg("{cousin}'s child", "kinship")],
  [msg("{cousin}'s grandson", "kinship"), msg("{cousin}'s granddaughter", "kinship"), msg("{cousin}'s grandchild", "kinship")],
  [msg("{cousin}'s great-grandson", "kinship"), msg("{cousin}'s great-granddaughter", "kinship"), msg("{cousin}'s great-grandchild", "kinship")],
  [msg("{cousin}'s great-great-grandson", "kinship"), msg("{cousin}'s great-great-granddaughter", "kinship"), msg("{cousin}'s great-great-grandchild", "kinship")],
  [msg("{cousin}'s {n}× great-grandson", "kinship"), msg("{cousin}'s {n}× great-granddaughter", "kinship"), msg("{cousin}'s {n}× great-grandchild", "kinship")],
];

const SPOUSE: Words = [msg("husband", "kinship"), msg("wife", "kinship"), msg("partner", "kinship")], FORMER: Words = [msg("former husband", "kinship"), msg("former wife", "kinship"), msg("former partner", "kinship")];
const SOCIAL_PARENT = {
  step: [msg("stepfather", "kinship"), msg("stepmother", "kinship"), msg("stepparent", "kinship")], adopted: [msg("adoptive father", "kinship"), msg("adoptive mother", "kinship"), msg("adoptive parent", "kinship")], foster: [msg("foster father", "kinship"), msg("foster mother", "kinship"), msg("foster parent", "kinship")],
} as const satisfies Record<string, Words>;
const SOCIAL_CHILD = {
  step: [msg("stepson", "kinship"), msg("stepdaughter", "kinship"), msg("stepchild", "kinship")], adopted: [msg("adopted son", "kinship"), msg("adopted daughter", "kinship"), msg("adopted child", "kinship")], foster: [msg("foster son", "kinship"), msg("foster daughter", "kinship"), msg("foster child", "kinship")],
} as const satisfies Record<string, Words>;
const STEP_SIBLING: Words = [msg("stepbrother", "kinship"), msg("stepsister", "kinship"), msg("stepsibling", "kinship")];
const BY = { adopted: msg("{relative} by adoption", "kinship"), step: msg("{relative} through a step-parent", "kinship"), foster: msg("{relative} by fostering", "kinship") };
const SIBLING_IN_LAW: Words = [msg("brother-in-law", "kinship"), msg("sister-in-law", "kinship"), msg("sibling-in-law", "kinship")], PARENT_IN_LAW: Words = [msg("father-in-law", "kinship"), msg("mother-in-law", "kinship"), msg("parent-in-law", "kinship")], CHILD_IN_LAW: Words = [msg("son-in-law", "kinship"), msg("daughter-in-law", "kinship"), msg("child-in-law", "kinship")];
const UNCLE_BY_MARRIAGE: Words = [msg("uncle by marriage", "kinship"), msg("aunt by marriage", "kinship"), msg("aunt or uncle by marriage", "kinship")], NEPHEW_BY_MARRIAGE: Words = [msg("nephew by marriage", "kinship"), msg("niece by marriage", "kinship"), msg("niece or nephew by marriage", "kinship")];

const OF_NAME = msg("{name}'s {relative}", "kinship"), OF_NAME_S = msg("{name}'s {relative}", "kinship, a name that ends in s, x or z");
/**
 * "Of the brother", "of the sister": many languages have another word for "of the" before a man than before a woman. Where
 * these are translated, {of} can be used in place of {whose}, and of {cousin} in what a cousin's children are: "Ehefrau {of}", "Ehefrau vom Bruder".
 */
const OF: Words = [msg("of {whose} (a man)", "kinship, if there is a word for it"), msg("of {whose} (a woman)", "kinship, if there is a word for it"), msg("of {whose}", "kinship, if there is a word for it")];
const PARTNER = [msg("partner (a man)", "kinship, if there is a word for it"), msg("partner (a woman)", "kinship, if there is a word for it")] as const;
const OF_ONE = msg("{whose}'s {relative}", "kinship"), OF_SOME = msg("{relative} of a {whose}", "kinship"), OF_THIS = msg("the {relative} of {whose}", "kinship");

class Missing extends Error {}

/** In the reader's language; undefined when it lacks one of the words. */
export function kinInWords(sexOf: (id: Id) => Sex, ps: KinPart[], owner?: string): string | undefined {
  const pack = writing().pack;
  if (!pack) return undefined;
  const put = (m: Marked, values?: Record<string, string>): string => { if (pack.texts[m as unknown as string] === undefined) throw new Missing(); return say(m, values); };
  const mf = (id: Id) => { const s = sexOf(id); return s === "M" || s === "F" ? s : "U"; };
  const pick = (w: Words, id: Id): Marked => w[{ M: 0, F: 1, U: 2 }[mf(id)]]!;
  /** The word for just this one, if the language has it. */
  const own = (w: readonly [male: Marked, female: Marked] | undefined, id: Id): Marked | undefined => { const s = mf(id), m = w && s !== "U" ? w[s === "M" ? 0 : 1] : undefined; return m && has(m) ? m : undefined; };
  const side = (w: Side, id: Id) => { const s = mf(id); return s === "U" ? undefined : w[s]; };
  /** For {of}. A few German words have another form after it: "vom Neffen". */
  const of = (whose: string, id: Id): string => { const m = pick(OF, id); return has(m) ? put(m, { whose: pack.code === "de" ? whose.replace(/^\S*neffe(?=\s|$)/i, "$&n") : whose }) : whose; };
  /** `list` begins with this many generations; the last in it is for all that are further. */
  const far = (list: readonly Words[], i: number, id: Id, n: number, more?: Record<string, string>) => put(pick(list[Math.min(i, list.length - 1)]!, id), { ...numbers(n), ...more });

  const cousin = (n: number, id: Id, half: boolean): string => {
    const c = n === 1 ? put(pick(COUSIN, id)) : COUSINS[n - 2] ? put(own(COUSINS_BY_SEX[n - 2], id) ?? COUSINS[n - 2]!) : put(own(NTH_BY_SEX, id) ?? NTH_COUSIN, { ...numbers(n), next: String(n + 1) });
    return half ? put(HALF_COUSIN, { cousin: c }) : c;
  };
  const descent = ({ up, down, half, end, way }: KinPart): string => {
    if (!down) return up === 1 ? put(pick(PARENT, end)) : up === 2 ? put(pick(GRANDPARENT[mf(way[0]!)], end)) : far(UP, up - 3, end, up - 2);
    if (down === 2 && !up) return put(own(side(GRANDCHILD_OF, way[0]!), end) ?? pick(DOWN[1]!, end));
    if (!up) return far(DOWN, down - 1, end, down - 2);
    if (up === 1 && down === 1) return put(pick(half ? HALF_SIBLING : SIBLING, end));
    if (down === 1 || up === 1) {
      const n = Math.max(up, down) - 2; // how many times "great"
      if (half && !n) return put(pick(down === 1 ? HALF_UNCLE : HALF_NEPHEW, end));
      const near = n ? undefined : own(down === 1 ? side(UNCLE_OF, way[0]!) : side(NEPHEW_OF, way[1]!), end);
      if (near) return put(near);
      const relative = far(down === 1 ? UNCLE : NEPHEW, n, end, n, { away: String(n + 1) });
      return half ? put(HALF_OTHER, { relative }) : relative;
    }
    const apart = up - down, n = Math.min(up, down) - 1;
    if (!apart) return cousin(n, end, half);
    if (apart > 0) {
      const values = { ...numbers(apart - 2), cousin: cousin(n, end, half) };
      return put(apart === 1 ? THEIR_COUSIN[mf(way[0]!)] : FURTHER_UP[Math.min(apart - 2, FURTHER_UP.length - 1)]!, values);
    }
    const parent = way[2 * up - 1]!, theirs = cousin(n, parent, half);
    return far(COUSINS_CHILD, -apart - 1, end, -apart - 2, { cousin: theirs, of: of(theirs, parent) });
  };
  const term = (p: KinPart): string => {
    if (p.wed) return put(p.bond === "former" ? pick(FORMER, p.end) : p.bond === "partner" ? (own(PARTNER, p.end) ?? SPOUSE[2]) : pick(SPOUSE, p.end));
    if (p.social && p.up + p.down === 1) return put(pick((p.up ? SOCIAL_PARENT : SOCIAL_CHILD)[p.social], p.end));
    if (p.social === "step" && p.up === 1 && p.down === 1) return put(pick(STEP_SIBLING, p.end));
    const relative = descent(p.social ? { ...p, half: false } : p);
    return p.social ? put(BY[p.social], { relative }) : relative;
  };
  /** Two pieces that there is one word for. */
  const one = ([x, y]: KinPart[]): Words | undefined => {
    if (!x || !y || x.wed === y.wed || x.social || y.social || x.bond === "former" || y.bond === "former") return undefined;
    const k = x.wed ? y : x, is = (up: number, down: number) => k.up === up && k.down === down;
    if (is(1, 1)) return SIBLING_IN_LAW;
    if (x.wed) return is(1, 0) ? PARENT_IN_LAW : is(0, 1) ? SOCIAL_CHILD.step : is(1, 2) ? NEPHEW_BY_MARRIAGE : undefined;
    return is(0, 1) ? CHILD_IN_LAW : is(1, 0) ? SOCIAL_PARENT.step : is(2, 1) ? UNCLE_BY_MARRIAGE : undefined;
  };

  try {
    const both = ps.length === 2 ? one(ps) : undefined, words = both ? [put(pick(both, ps[1]!.end))] : ps.map(term), first = words[0] ?? "";
    let out = owner ? put(/[sxzß]$/i.test(owner) ? OF_NAME_S : OF_NAME, { name: owner, relative: first }) : first, simple = !/\s/.test(first), chain = false;
    for (const [i, relative] of words.slice(1).entries()) {
      const values = { whose: out, of: of(out, ps[i]!.end), relative };
      if (simple && !chain) out = put(OF_ONE, values);
      else { out = put(chain || owner ? OF_THIS : OF_SOME, values); chain = true; }
      simple = !/\s/.test(relative);
    }
    return out;
  } catch (e) { if (e instanceof Missing) return undefined; throw e; }
}
