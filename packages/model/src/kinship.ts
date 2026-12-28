// How two people are related: every way by blood (or adoption), and the
// nearest way through marriages, each as the steps from one to the other and
// in words. "Ways" is what makes it useful in farm districts, where cousins
// married and most people are related several times over.

import { kinInWords } from "./kin-words";
import { packCode, t as t_ } from "./words";
import type { TreeIndex } from "./index-tree";
import { surnameText } from "./labels";
import type { ChildRelation, Family, Id, Person, Tree } from "./tree";

/** A link between child and parent that is not by birth. */
export type SocialLink = "adopted" | "step" | "foster";
export interface KinStep {
  id: Id;
  /** How this person follows from the one before: their parent, child or partner. Not on the first. */
  by?: "up" | "down" | "partner";
  social?: SocialLink;
  /** At the turn from up to down: the other parent both lines share. */
  with?: Id;
  /** At the turn: only one parent is shared. */
  half?: true;
  /** Partner: not known to be married, or no longer. */
  bond?: "partner" | "former";
  /** What this person is to the first: "great-grandmother". And the parent beside them. */
  words?: string; withWords?: string;
}
export interface KinWay {
  /** By descent, by a child link that isn't by birth, or through a marriage. */
  kind: "blood" | "social" | "marriage";
  steps: KinStep[];
  /** What the second is to the first ("second cousin once removed"), and the other way round. */
  words: string; back: string;
  /** The same as whole phrases, with names: "Kari's second cousin once removed", "the wife of Kari's second cousin". */
  said: string; saidBack: string;
  /** Generations up from each to who they share (not for marriages). */
  up?: [number, number];
}
export interface Kinship { ways: KinWay[]; /** There are more ways than are listed. */ more?: true }

const MAX_WAYS = 50;
/** Crossing lines to look for a detour around; each costs a walk through the ancestors. */
const MAX_DETOURS = 100;
/** A marriage counts as this many steps when looking for the nearest way. */
const MARRIAGE = 3;

// ---------------------------------------------------------------- the links

interface Link { id: Id; family: Family; social?: SocialLink }
const social = (r?: ChildRelation): SocialLink | undefined => (r === "adopted" || r === "step" || r === "foster" ? r : undefined);

function links(t: Tree, ix: TreeIndex) {
  const parents = (id: Id): Link[] => {
    const out: Link[] = [];
    for (const fid of ix.parentFamilies.get(id) ?? []) {
      const f = t.families.get(fid), c = f?.children.find((x) => x.personId === id);
      if (!f || !c) continue;
      for (const [pid, rel] of [[f.fatherId, c.fatherRel], [f.motherId, c.motherRel]] as const) if (pid && pid !== id && t.persons.has(pid)) out.push({ id: pid, family: f, social: social(rel) });
    }
    return out;
  };
  const children = (id: Id): Link[] => (ix.partnerFamilies.get(id) ?? []).flatMap((fid) => {
    const f = t.families.get(fid)!;
    return f.children.filter((c) => c.personId !== id && t.persons.has(c.personId)).map((c) => ({ id: c.personId, family: f, social: social(f.fatherId === id ? c.fatherRel : c.motherRel) }));
  });
  const partners = (id: Id): { id: Id; family: Family }[] => (ix.partnerFamilies.get(id) ?? []).flatMap((fid) => {
    const f = t.families.get(fid)!, other = f.fatherId === id ? f.motherId : f.fatherId;
    return other && other !== id && t.persons.has(other) ? [{ id: other, family: f }] : [];
  });
  return { parents, children, partners };
}
type Links = ReturnType<typeof links>;

// ---------------------------------------------------------------- lines up

/** Everyone above a person: how far, and the next one down towards them. */
type Up = Map<Id, { far: number; down?: Id; social?: SocialLink }>;
function above(l: Links, from: Id, birthOnly: boolean, avoid?: ReadonlySet<Id>): Up {
  const up: Up = new Map([[from, { far: 0 }]]);
  for (let gen = [from]; gen.length; ) {
    const next: Id[] = [];
    // birth links first, so that the same generation is reached by birth when it can be
    for (const pass of birthOnly ? [false] : [false, true]) for (const id of gen) for (const p of l.parents(id)) {
      if (!!p.social !== pass || up.has(p.id) || avoid?.has(p.id)) continue;
      up.set(p.id, { far: up.get(id)!.far + 1, down: id, ...(p.social ? { social: p.social } : {}) });
      next.push(p.id);
    }
    gen = next;
  }
  return up;
}
/** From the person at the bottom up to `top`. */
function line(up: Up, top: Id): KinStep[] {
  const out: KinStep[] = [];
  for (let at: Id | undefined = top; at !== undefined; ) {
    const u: { down?: Id; social?: SocialLink } = up.get(at)!;
    out.push({ id: at, ...(u.down !== undefined ? { by: "up" as const } : {}), ...(u.social ? { social: u.social } : {}) });
    at = u.down;
  }
  return out.reverse();
}

/** What two siblings (or half-siblings) share. */
function shared(l: Links, a: Id, b: Id, birthOnly: boolean) {
  const ok = (p: Link) => !birthOnly || !p.social;
  const of = new Map(l.parents(b).filter(ok).map((p) => [p.id, p]));
  const both = l.parents(a).filter((p, i, all) => ok(p) && of.has(p.id) && all.findIndex((x) => x.id === p.id) === i);
  // one parent known and the same family: brothers and sisters as far as anyone knows
  const oneKnown = both.length === 1 && !(both[0]!.family.fatherId && both[0]!.family.motherId) && of.get(both[0]!.id)!.family === both[0]!.family;
  return { both, of, half: both.length === 1 && !oneKnown };
}

function byDescent(l: Links, a: Id, b: Id, birthOnly: boolean): { ways: { steps: KinStep[]; up: [number, number]; key: string }[]; more: boolean } {
  const A = above(l, a, birthOnly), B = above(l, b, birthOnly);
  // where the lines can meet: someone above both, reached through two different children (or one of the two themselves)
  const pairs = new Map<string, { a?: Id; b?: Id; top: Id; far: number }>();
  for (const top of A.keys()) {
    if (!B.has(top)) continue;
    const kids = [...new Set(l.children(top).filter((c) => !birthOnly || !c.social).map((c) => c.id))];
    const ka = top === a ? [undefined] : kids.filter((k) => A.has(k)), kb = top === b ? [undefined] : kids.filter((k) => B.has(k));
    for (const x of ka) for (const y of kb) {
      if (x === y) continue;
      const key = x && y ? `${x}|${y}` : `${x ?? ""}|${y ?? ""}|${top}`;
      if (!pairs.has(key)) pairs.set(key, { a: x, b: y, top, far: (x ? A.get(x)!.far + 1 : 0) + (y ? B.get(y)!.far + 1 : 0) });
    }
  }
  const ways: { steps: KinStep[]; up: [number, number]; key: string }[] = [];
  const sorted = [...pairs].sort(([, p], [, q]) => p.far - q.far);
  let detours = 0;
  for (const [key, p] of sorted) {
    if (ways.length >= MAX_WAYS) return { ways, more: true };
    // the two lines may not share anyone below the top: then it is a nearer way with a detour
    let la = p.a ? line(A, p.a) : [], lb = p.b ? line(B, p.b) : [];
    const meet = () => { const s = new Set(la.map((x) => x.id)); return lb.some((x) => s.has(x.id)) || s.has(p.top) || lb.some((x) => x.id === p.top); };
    if (meet()) {
      if (++detours > MAX_DETOURS) return { ways, more: true };
      const tryB = p.b && above(l, b, birthOnly, new Set([...la.map((x) => x.id), p.top]));
      const tryA = p.a && above(l, a, birthOnly, new Set([...lb.map((x) => x.id), p.top]));
      if (tryB && tryB.has(p.b!) && !la.some((x) => x.id === b)) lb = line(tryB, p.b!);
      else if (tryA && tryA.has(p.a!) && !lb.some((x) => x.id === a)) la = line(tryA, p.a!);
      if (meet()) continue;
    }
    // one line through him and the other through her, from a couple both descend from: that they were
    // related themselves is between the two of them, not another way for everyone after them
    const isParent = (x: Id, kid: Id) => l.parents(kid).some((q) => q.id === x);
    const onB = new Map(lb.map((s, i) => [s.id, i]));
    if (la.some((s, i) => i > 0 && l.parents(la[i - 1]!.id).some((q) => { const j = q.id === s.id ? undefined : onB.get(q.id); return !!j && isParent(s.id, lb[j - 1]!.id); }))) continue;
    const linkOf = (kid: Id, top: Id) => l.parents(kid).filter((x) => x.id === top && (!birthOnly || !x.social)).sort((x, y) => Number(!!x.social) - Number(!!y.social))[0]?.social;
    let top: KinStep = { id: p.top };
    let downSocial: SocialLink | undefined;
    if (p.a && p.b) {
      const s = shared(l, p.a, p.b, birthOnly);
      // the parent both have by birth goes first
      const [one, two] = [...s.both].sort((x, y) => Number(!!x.social || !!s.of.get(x.id)!.social) - Number(!!y.social || !!s.of.get(y.id)!.social));
      top = { id: one!.id, by: "up", ...(two ? { with: two.id } : {}), ...(s.half ? { half: true as const } : {}) };
      const up = linkOf(p.a, top.id);
      if (up) top.social = up;
      downSocial = linkOf(p.b, top.id);
    } else if (p.a) { top.by = "up"; const up = linkOf(p.a, p.top); if (up) top.social = up; }
    else if (p.b) downSocial = linkOf(p.b, p.top);
    ways.push({ key, up: [la.length, lb.length], steps: [...la, top, ...downwards(lb, downSocial)] });
  }
  return { ways, more: false };
}
/** A line up, walked the other way: each link belongs to the child, who now comes after the parent. */
function downwards(up: KinStep[], first?: SocialLink): KinStep[] {
  return up.map((s, i) => ({ id: s.id, by: "down" as const, ...((i === up.length - 1 ? first : up[i + 1]!.social) ? { social: i === up.length - 1 ? first! : up[i + 1]!.social! } : {}) })).reverse();
}

// ---------------------------------------------------------------- through marriages

function bondOf(t: Tree, f: Family): KinStep["bond"] {
  const kinds = new Set(f.eventRefs.map((r) => t.events.get(r.eventId)?.type));
  if (kinds.has("divorce") || kinds.has("annulment")) return "former";
  return f.type === "married" || f.type === "civil" || kinds.has("marriage") ? undefined : "partner";
}

/** The nearest way with at least one marriage in it, going up and then down between marriages. */
function byMarriage(t: Tree, l: Links, a: Id, b: Id, below: number): KinStep[] | undefined {
  // where we are: the person, whether we are going down, and whether a marriage has been passed
  interface At { id: Id; down: boolean; wed: boolean; from?: At; by?: KinStep["by"]; social?: SocialLink; family?: Family }
  // the nearest each has been reached, in each of the four ways of being there: what comes later and isn't nearer changes nothing
  const near = [0, 1, 2, 3].map(() => new Map<Id, number>()), done = [0, 1, 2, 3].map(() => new Set<Id>()), way = (down: boolean, wed: boolean) => (down ? 1 : 0) + (wed ? 2 : 0);
  const queue: At[][] = [[{ id: a, down: false, wed: false }]];
  for (let far = 0; far < queue.length && far < below; far++) {
    for (const at of queue[far] ?? []) {
      const passed = done[way(at.down, at.wed)]!;
      if (passed.has(at.id)) continue;
      passed.add(at.id);
      if (at.id === b && at.wed) {
        const steps: KinStep[] = [];
        for (let x: At | undefined = at; x; x = x.from) { const bond = x.by === "partner" ? bondOf(t, x.family!) : undefined; steps.push({ id: x.id, ...(x.by ? { by: x.by } : {}), ...(x.social ? { social: x.social } : {}), ...(bond ? { bond } : {}) }); }
        steps.reverse();
        for (let i = 1; i < steps.length - 1; i++) {
          if (steps[i]!.by !== "up" || steps[i + 1]!.by !== "down") continue;
          const s = shared(l, steps[i - 1]!.id, steps[i + 1]!.id, false), other = s.both.find((x) => x.id !== steps[i]!.id);
          if (other) steps[i]!.with = other.id;
          if (s.half) steps[i]!.half = true;
        }
        return steps;
      }
      const go = (id: Id, cost: number, down: boolean, wed: boolean, by: KinStep["by"], social?: SocialLink, family?: Family) => {
        const seen = near[way(down, wed)]!, had = seen.get(id);
        if (had !== undefined && had <= far + cost) return;
        seen.set(id, far + cost);
        (queue[far + cost] ??= []).push({ id, down, wed, from: at, by, social, family });
      };
      if (!at.down) for (const p of l.parents(at.id)) go(p.id, p.social ? 2 : 1, false, at.wed, "up", p.social);
      for (const c of l.children(at.id)) if (c.id !== at.from?.id) go(c.id, c.social ? 2 : 1, true, at.wed, "down", c.social);
      for (const p of l.partners(at.id)) if (p.id !== at.from?.id) go(p.id, MARRIAGE, false, true, "partner", undefined, p.family);
    }
  }
  return undefined;
}

// ---------------------------------------------------------------- in words

type Words = [male: string, female: string, other: string];
const greats = (n: number) => (n <= 0 ? "" : n <= 2 ? "great-".repeat(n) : `${n}× great-`);
const NUMBERS = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const nth = (n: number) => NUMBERS[n] ?? `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const each = (w: Words, f: (s: string) => string): Words => [f(w[0]), f(w[1]), f(w[2])];
const PARENT: Words = ["father", "mother", "parent"], CHILD: Words = ["son", "daughter", "child"], SIBLING: Words = ["brother", "sister", "sibling"];

/** Someone `up` generations up and then `down` generations down. */
function kin(up: number, down: number, half = false): Words {
  if (!down) return up === 1 ? PARENT : each(PARENT, (s) => `${greats(up - 2)}grand${s}`);
  if (!up) return down === 1 ? CHILD : each(CHILD, (s) => `${greats(down - 2)}grand${s}`);
  const h = half ? "half-" : "";
  if (up === 1 && down === 1) return each(SIBLING, (s) => h + s);
  if (down === 1) return each(["uncle", "aunt", "aunt or uncle"], (s) => h + greats(up - 2) + s);
  if (up === 1) return each(["nephew", "niece", "niece or nephew"], (s) => h + greats(down - 2) + s);
  const apart = Math.abs(up - down);
  const s = `${half ? "half " : ""}${nth(Math.min(up, down) - 1)} cousin${apart ? ` ${times(apart)} removed` : ""}`;
  return [s, s, s];
}

export interface KinPart { up: number; down: number; half: boolean; social?: SocialLink; bond?: KinStep["bond"]; wed: boolean; end: Id; /** Everyone on the way: first those going up, then those going down. */ way: Id[] }
type Part = KinPart;
/** The steps in pieces: each marriage on its own, and the descent between them. */
function parts(steps: KinStep[]): Part[] {
  const out: Part[] = [];
  let open: Part | undefined;
  steps.forEach((s, i) => {
    if (!s.by) return;
    if (s.by === "partner") { out.push({ up: 0, down: 0, half: false, wed: true, bond: s.bond, end: s.id, way: [] }); open = undefined; return; }
    if (!open) { open = { up: 0, down: 0, half: false, wed: false, end: s.id, way: [] }; out.push(open); }
    if (s.by === "up") open.up++; else open.down++;
    if (s.by === "up" && s.half && steps[i + 1]?.by === "down") open.half = true;
    open.social ??= s.social;
    open.end = s.id;
    open.way.push(s.id);
  });
  return out;
}
const pick = (t: Tree, id: Id, w: Words) => { const sex = t.persons.get(id)?.sex; return w[sex === "M" ? 0 : sex === "F" ? 1 : 2]; };
const BY: Record<SocialLink, string> = { adopted: "by adoption", step: "through a step-parent", foster: "by fostering" };

function term(t: Tree, p: Part): string {
  if (p.wed) return `${p.bond === "former" ? "former " : ""}${p.bond === "partner" ? "partner" : pick(t, p.end, ["husband", "wife", "partner"])}`;
  if (p.social && p.up + p.down === 1) return pick(t, p.end, each(kin(p.up, p.down), (s) => (p.social === "step" ? `step${s}` : `${p.social === "adopted" ? (p.up ? "adoptive" : "adopted") : "foster"} ${s}`)));
  if (p.social === "step" && p.up === 1 && p.down === 1) return pick(t, p.end, each(SIBLING, (s) => `step${s}`));
  // a link by adoption is not half anything
  return pick(t, p.end, kin(p.up, p.down, p.half && !p.social)) + (p.social ? ` ${BY[p.social]}` : "");
}

/** Two pieces that English has one word for. */
function inLaw(t: Tree, [x, y]: Part[]): string | undefined {
  if (!x || !y || x.wed === y.wed || x.social || y.social || x.bond === "former" || y.bond === "former") return undefined;
  const [k, end] = [x.wed ? y : x, y.end], is = (up: number, down: number) => k.up === up && k.down === down;
  const word = (w: Words, f: (s: string) => string) => pick(t, end, each(w, f));
  if (is(1, 1)) return word(SIBLING, (s) => `${s}-in-law`);
  if (x.wed) return is(1, 0) ? word(PARENT, (s) => `${s}-in-law`) : is(0, 1) ? word(CHILD, (s) => `step${s}`) : is(1, 2) ? word(["nephew", "niece", "niece or nephew"], (s) => `${s} by marriage`) : undefined;
  return is(0, 1) ? word(CHILD, (s) => `${s}-in-law`) : is(1, 0) ? word(PARENT, (s) => `step${s}`) : is(2, 1) ? word(["uncle", "aunt", "aunt or uncle"], (s) => `${s} by marriage`) : undefined;
}

/** What the last person is to the first, in words; with `owner`, "Kari's great-grandfather" (or "the wife of Kari's second cousin"). */
export function kinWords(t: Tree, steps: KinStep[], owner?: string): string {
  const ps = parts(steps);
  const theirs = packCode() === "en" ? undefined : kinInWords((id) => t.persons.get(id)?.sex ?? "U", ps, owner);
  if (theirs) return theirs;
  const one = ps.length === 2 ? inLaw(t, ps) : undefined;
  const words = one ? [one] : ps.map((p) => term(t, p));
  let out = owner ? `${owner}'s ${words[0] ?? ""}` : words[0] ?? "", simple = !/\s/.test(words[0] ?? ""), of = false; // English only
  for (const w of words.slice(1)) {
    if (simple && !of) out = `${out}'s ${w}`; // English only
    else { out = `${w} of ${of || owner ? (of ? "the " : "") : /^[aeiou]/i.test(out) ? "an " : "a "}${out}`; of = true; }
    simple = !/\s/.test(w);
  }
  return of && owner ? `the ${out}` : out;
}

// ---------------------------------------------------------------- everyone around someone

export interface Relative { id: Id; /** Generations up from the one asked about, then down. */ up: number; down: number; /** The way there, from the one asked about. */ steps: KinStep[] }

/** Everyone related by descent (or adoption), up to so many generations up and down: the nearest first, each by the nearest way. from: the steps to `id`, when that is not where the words start. */
export function relativesOf(t: Tree, ix: TreeIndex, id: Id, up: number, down: number, from: KinStep[] = [{ id }]): Relative[] {
  const l = links(t, ix), out: Relative[] = [], seen = new Set<Id>(from.map((s) => s.id));
  let top: Relative[] = [{ id, up: 0, down: 0, steps: from }];
  for (let g = 0; top.length; g++) {
    // down from this generation: whoever is nearer by another way has been met already
    for (let row = top, n = 1; row.length && n <= down; n++) {
      row = row.flatMap((r) => l.children(r.id).flatMap((c): Relative[] => {
        if (seen.has(c.id)) return [];
        seen.add(c.id);
        const steps = [...r.steps], turn = steps.at(-1)!;
        if (turn.by === "up") {
          const s = shared(l, steps.at(-2)!.id, c.id, false), other = s.both.find((x) => x.id !== r.id);
          steps[steps.length - 1] = { ...turn, ...(other && { with: other.id }), ...(s.half && { half: true as const }) };
        }
        return [{ id: c.id, up: g, down: n, steps: [...steps, { id: c.id, by: "down", ...(c.social && { social: c.social }) }] }];
      }));
      out.push(...row);
    }
    if (g >= up) break;
    top = top.flatMap((r) => l.parents(r.id).sort((a, b) => Number(!!a.social) - Number(!!b.social)).flatMap((p): Relative[] => {
      if (seen.has(p.id)) return [];
      seen.add(p.id);
      return [{ id: p.id, up: g + 1, down: 0, steps: [...r.steps, { id: p.id, by: "up", ...(p.social && { social: p.social }) }] }];
    }));
    out.push(...top);
  }
  return out;
}

// ---------------------------------------------------------------- all of it

/** The same way walked from the other end. */
function reverse(steps: KinStep[]): KinStep[] {
  return steps.map((s, i) => {
    const next = steps[i + 1], out: KinStep = { id: s.id };
    if (next) {
      out.by = next.by === "partner" ? "partner" : next.by === "up" ? "down" : "up";
      if (next.social) out.social = next.social;
      if (next.bond) out.bond = next.bond;
    }
    if (s.with) out.with = s.with;
    if (s.half) out.half = true;
    return out;
  }).reverse();
}

export function kinship(t: Tree, ix: TreeIndex, a: Id, b: Id): Kinship {
  if (a === b || !t.persons.has(a) || !t.persons.has(b)) return { ways: [] };
  const l = links(t, ix);
  const name = (id: Id, full: boolean) => { const n = t.persons.get(id)!.names[0]; const first = n?.call || n?.given.trim().split(/\s+/)[0]; return (full || !first ? n && `${n.given} ${surnameText(n)}`.trim() : first) || t_("this person"); };
  const same = name(a, false) === name(b, false);
  const make = (kind: KinWay["kind"], steps: KinStep[], up?: [number, number]): KinWay => ({
    kind, words: kinWords(t, steps), back: kinWords(t, reverse(steps)), said: kinWords(t, steps, name(a, same)), saidBack: kinWords(t, reverse(steps), name(b, same)), ...(up ? { up } : {}),
    steps: steps.map((s, i) => (i ? {
      ...s, words: kinWords(t, steps.slice(0, i + 1)), ...(s.with ? { withWords: kinWords(t, [...steps.slice(0, i), { ...s, id: s.with }]) } : {}),
    } : s)),
  });
  const blood = byDescent(l, a, b, true);
  const seen = new Set(blood.ways.map((w) => w.key));
  const other = byDescent(l, a, b, false);
  const ways = [
    ...blood.ways.map((w) => make("blood", w.steps, w.up)),
    ...other.ways.filter((w) => !seen.has(w.key) && w.steps.some((s) => s.social)).map((w) => make("social", w.steps, w.up)),
  ];
  const near = Math.min(Infinity, ...ways.map((w) => w.up![0] + w.up![1]));
  const wed = byMarriage(t, l, a, b, near === Infinity ? 1000 : near);
  // husband and wife come first, also when they are cousins as well
  const couple = l.partners(a).find((p) => p.id === b);
  const bond = couple && bondOf(t, couple.family);
  if (couple) ways.unshift(make("marriage", [{ id: a }, { id: b, by: "partner", ...(bond ? { bond } : {}) }]));
  else if (wed) ways.unshift(make("marriage", wed));
  return { ways, ...(blood.more || other.more ? { more: true as const } : {}) };
}
