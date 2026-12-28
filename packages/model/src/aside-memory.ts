// What was said about a relative's file, kept for when a newer one comes from
// them: who is who, who was left out, and where ours was
// kept with what theirs said then. A newer file is often written with new ids
// all over, so everyone is found again by the mark or number their program
// gave them, checked against the name, or else by name and dates.

import { noAnswers, whoComes, type AsideAnswers, type AsideWork } from "./aside";
import { gedcomDateText } from "./dates";
import { placeChain } from "./index-tree";
import { surnameText } from "./labels";
import type { Choice, FactRow } from "./match-facts";
import { nameWord } from "./names";
import type { Id, Person, Tree } from "./tree";

/** Someone in a file, so that they can be found in the next one. `sig`: first names|surnames|born|died. */
export interface AsideKey { id: Id; ref?: string; uid?: string; sig: string }
export interface AsideKnown extends AsideKey {
  /** Who they are here, and how that is known. */ is?: Id; as?: "said" | "in";
  /** Not these here. */ not?: Id[];
  /** Did not come in: left out, or connected to nobody or only to someone left out. */ out?: "left" | "seen";
  /** Comes in though connected to nobody here. */ take?: true;
  /** Which fact, what theirs said, and what was chosen. */ facts?: [string, string, Choice][];
}
/** One for each relative. */
export interface AsideMemory { id: string; file: string; /** Another tree of this server. */ from?: string; /** When it was read. */ at: string; people: number; /** Some of the people in it, to know the next file by. */ marks: AsideKey[]; known: AsideKnown[] }
/** What was used for the file that is here now. */
export interface AsideSince { id: string; file: string; at: string; /** New people who were there last time and stayed out. */ seen: Id[]; /** "person fact words": what was chosen. */ facts: Record<string, Choice>; /** The answers that came from it. */ answers: AsideAnswers }

const MARKS = 200;
const words = (s: string) => [...new Set(s.split(/[\s-]+/).map(nameWord).filter(Boolean))].join(" ");
function keyOf(t: Tree, p: Person): AsideKey {
  const year = (types: string[]) => { for (const r of p.eventRefs) { const e = r.role === "primary" ? t.events.get(r.eventId) : undefined; if (e && types.includes(e.type) && e.date?.start?.y) return String(e.date.start.y); } return ""; };
  const n = p.names[0];
  return { id: p.id, ...(p.ref && { ref: p.ref }), ...(p.uid && { uid: p.uid }), sig: [words(n?.given ?? ""), words(n ? surnameText(n) : ""), year(["birth", "baptism", "christening"]), year(["death", "burial", "cremation"])].join("|") };
}
/** By name and dates alone: only when there is enough to go by. */
const enough = (sig: string) => { const [g, s, b, d] = sig.split("|"); return !!g && !!(b || d || s); };
/** The same number in both files: is it still the same person? */
function near(x: string, y: string): boolean {
  if (x === y) return true;
  const [g, s, b, d] = x.split("|"), [h, u, c, e] = y.split("|"), clash = (p?: string, q?: string) => !!p && !!q && Math.abs(Number(p) - Number(q)) > 5;
  if (clash(b, c) || clash(d, e)) return false;
  return g!.split(" ")[0] === h!.split(" ")[0] || (!!b && b === c && s === u);
}

/** Who they are in this file; `strong`: how many by more than name and dates. */
export function findKeys<K extends AsideKey>(file: Tree, keys: readonly K[]): { to: Map<K, Id>; strong: number } {
  const now = [...file.persons.values()].map((p) => keyOf(file, p)), once = (of: (k: AsideKey) => string | undefined) => {
    const m = new Map<string, AsideKey | null>();
    for (const k of now) { const v = of(k); if (v) m.set(v, m.has(v) ? null : k); }
    return m;
  };
  const uids = once((k) => k.uid), refs = once((k) => k.ref), sigs = once((k) => (enough(k.sig) ? k.sig : undefined));
  const byRef = keys.flatMap((k) => { const f = k.ref ? refs.get(k.ref) : undefined; return f ? [near(k.sig, f.sig)] : []; });
  // some programs number everyone afresh each time
  const numbered = byRef.filter(Boolean).length * 2 >= byRef.length;
  const to = new Map<K, Id>(), used = new Set<Id>();
  let strong = 0;
  const pass = (of: (k: K) => Id | undefined, sure: boolean) => { for (const k of keys) { if (to.has(k)) continue; const id = of(k); if (id && !used.has(id)) { to.set(k, id); used.add(id); if (sure) strong++; } } };
  pass((k) => (k.id.length === 36 && file.persons.has(k.id) ? k.id : undefined), true);
  pass((k) => (k.uid ? uids.get(k.uid)?.id : undefined), true);
  if (numbered) pass((k) => { const f = k.ref ? refs.get(k.ref) : undefined; return f && near(k.sig, f.sig) ? f.id : undefined; }, true);
  const twice = new Set<string>(), one = new Set<string>();
  for (const k of keys) if (one.has(k.sig)) twice.add(k.sig); else one.add(k.sig);
  pass((k) => (twice.has(k.sig) ? undefined : sigs.get(k.sig)?.id), false);
  return { to, strong };
}

/** The relative this file is from, when it is one of these: most of the people are the same records, or nearly all have the same name and dates. */
export function sameRelative(file: Tree, from: string | undefined, all: readonly AsideMemory[]): AsideMemory | undefined {
  if (from) return all.find((m) => m.from === from);
  let best: { m: AsideMemory; n: number } | undefined;
  for (const m of all) {
    if (m.from || !m.marks.length) continue;
    const { to, strong } = findKeys(file, m.marks), n = to.size / m.marks.length;
    if ((strong * 2 >= m.marks.length || n >= 0.8) && n > (best?.n ?? 0)) best = { m, n };
  }
  return best?.m;
}

/** Which fact it is, also in the next file. */
const slotOf = (r: FactRow) => { const k = r.family ? r.key.slice(r.family[0].length + 1) : r.key; return r.from && k.endsWith(`:${r.from}`) ? k.slice(0, -r.from.length - 1) : k; };
/** What theirs says, the same in every language. */
function saysOf(file: Tree, a: Id, r: FactRow): string {
  if (r.key === "sex") return file.persons.get(a)!.sex;
  const e = r.from ? file.events.get(r.from) : undefined;
  return e ? [e.date ? gedcomDateText(e.date) : "", placeChain(file, e.placeId).join(", "), e.description ?? "", e.cause ?? ""].join("|") : r.theirs;
}
const isOpen = (r: FactRow) => r.state === "differs" || r.state === "better";
export const factKey = (file: Tree, a: Id, r: FactRow) => `${a} ${slotOf(r)} ${saysOf(file, a, r)}`;

/** Something was said that is worth keeping. */
export const anySaid = (a: AsideAnswers) => !!(a.same.length || a.not.length || a.leave.length || a.take.length || a.brought.length || Object.keys(a.choices).length);

/**
 * All that is known about this file now. `all`: also what was not answered,
 * as settled: what differs stays ours, and who did not come in stays out.
 * `was`: the memory of an earlier file from them; those who are not in this file are kept.
 */
export function rememberAside(w: AsideWork, tree: Tree, answers: AsideAnswers, about: { id: string; file: string; from?: string; at: string }, all: boolean, was?: AsideMemory): AsideMemory {
  const { file } = w, by = new Map<Id, AsideKnown>(), left = new Set(answers.leave);
  const put = (id: Id): AsideKnown => { let k = by.get(id); if (!k) by.set(id, (k = keyOf(file, file.persons.get(id)!))); return k; };
  const there = ([a, b]: [Id, Id]) => file.persons.has(a) && tree.persons.has(b);
  for (const [a, b] of answers.brought.filter(there)) Object.assign(put(a), { is: b, as: "in" });
  for (const [a, b] of answers.same.filter(there)) Object.assign(put(a), { is: b, as: "said" });
  for (const [a, b] of answers.not.filter(there)) (put(a).not ??= []).push(b);
  const { comes, through } = whoComes(w, answers), loose = new Set(w.match.loose);
  for (const id of [...w.match.fresh, ...w.match.loose]) {
    if (left.has(id)) put(id).out = "left";
    else if (comes.has(id)) { if (loose.has(id)) put(id).take = true; }
    else if (all && through.get(id)?.why !== "look") put(id).out = "seen";
  }
  for (const [a, rows] of w.facts) for (const r of rows) if (isOpen(r)) {
    const choice = answers.choices[`${a} ${r.key}`];
    if (choice || all) (put(a).facts ??= []).push([slotOf(r), saysOf(file, a, r), choice ?? "mine"]);
  }
  const old = was?.known ?? [], found = findKeys(file, old).to, ids = [...file.persons.keys()], step = Math.max(1, ids.length / MARKS);
  const known = [...by.values(), ...old.filter((k) => !found.has(k))];
  return { ...about, people: ids.length, marks: Array.from({ length: Math.min(MARKS, ids.length) }, (_, i) => keyOf(file, file.persons.get(ids[Math.floor(i * step)]!)!)), known };
}

/** What was said last time, for the people of this file. The choices come later (`chooseAgain`): they need to know who is who. */
export function recallAside(m: AsideMemory, file: Tree, tree: Tree): AsideSince {
  const { to } = findKeys(file, m.known), a = noAnswers(), seen: Id[] = [], facts: Record<string, Choice> = {}, taken = new Set<Id>();
  for (const [k, id] of to) {
    if (k.is) {
      if (tree.persons.has(k.is) && !taken.has(k.is)) { taken.add(k.is); (k.as === "in" ? a.brought : a.same).push([id, k.is]); }
      else if (k.as === "in" && !tree.persons.has(k.is)) { a.leave.push(id); seen.push(id); } // came in, and was removed here since
    }
    for (const b of k.not ?? []) if (tree.persons.has(b)) a.not.push([id, b]);
    if (k.out === "left") a.leave.push(id);
    if (k.out) seen.push(id);
    if (k.take) a.take.push(id);
    for (const [slot, says, choice] of k.facts ?? []) facts[`${id} ${slot} ${says}`] = choice;
  }
  return { id: m.id, file: m.file, at: m.at, seen, facts, answers: a };
}

/** The answers with those from last time; what was said about this file itself goes first. */
export function withRecalled(own: AsideAnswers, back: AsideAnswers): AsideAnswers {
  const a = new Set([...own.brought, ...own.same].map(([x]) => x)), b = new Set([...own.brought, ...own.same].map(([, y]) => y)), pairs = new Set([...own.not, ...own.same].map((p) => p.join(" ")));
  const free = ([x, y]: [Id, Id]) => !a.has(x) && !b.has(y) && !pairs.has(`${x} ${y}`), both = (l: Id[], m: Id[]) => [...new Set([...l, ...m])];
  return {
    same: [...own.same, ...back.same.filter(free)], brought: [...own.brought, ...back.brought.filter(free)], not: [...own.not, ...back.not.filter((p) => !pairs.has(p.join(" ")))],
    leave: both(own.leave, back.leave.filter((x) => !own.take.includes(x))), take: both(own.take, back.take.filter((x) => !own.leave.includes(x))), choices: { ...back.choices, ...own.choices },
  };
}
/** Without those from last time. */
export function withoutRecalled(now: AsideAnswers, back: AsideAnswers): AsideAnswers {
  const pairs = (l: [Id, Id][], m: [Id, Id][]) => { const s = new Set(m.map((p) => p.join(" "))); return l.filter((p) => !s.has(p.join(" "))); }, ids = (l: Id[], m: Id[]) => { const s = new Set(m); return l.filter((x) => !s.has(x)); };
  return {
    same: pairs(now.same, back.same), not: pairs(now.not, back.not), brought: pairs(now.brought, back.brought), leave: ids(now.leave, back.leave), take: ids(now.take, back.take),
    choices: Object.fromEntries(Object.entries(now.choices).filter(([k, v]) => back.choices[k] !== v)),
  };
}
/** Theirs or both, chosen last time and never brought in, where they still say the same. */
export function chooseAgain(w: AsideWork, since: AsideSince): AsideAnswers["choices"] {
  const out: AsideAnswers["choices"] = {};
  for (const [a, rows] of w.facts) for (const r of rows) if (isOpen(r)) { const c = since.facts[factKey(w.file, a, r)]; if (c && c !== "mine" && r.can?.includes(c)) out[`${a} ${r.key}`] = c; }
  return out;
}
