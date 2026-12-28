// The page about a file that is held against the tree: who is
// here, may be or is new, who of the new comes in, and what differs; with the
// answers of the user, which are kept with the file. Nothing is in the tree yet.

import { t as t_, msg, say, type Marked } from "./words";
import { displayName, years, type FamilyGraph } from "./index";
import type { TreeIndex } from "./index-tree";
import { compareFacts, type Choice, type FactRow } from "./match-facts";
import { factKey, type AsideSince } from "./aside-memory";
import { matchTrees, type PairAnswers, type TreeMatch } from "./match-trees";
import type { Id, Sex, Tree } from "./tree";

export interface AsideAnswers extends PairAnswers {
  /** New people who stay out. */ leave: Id[];
  /** People connected to nobody here who come in all the same. */ take: Id[];
  /** What to do where a fact differs, by "person key"; ours stays when it isn't there. */ choices: Record<string, Choice>;
  /** Who has been brought in: in the file, and here. */ brought: [Id, Id][];
}
export const noAnswers = (): AsideAnswers => ({ same: [], not: [], leave: [], take: [], choices: {}, brought: [] });

export type AsideAnswer =
  | { do: "same"; a: Id; b: Id }
  | { do: "not"; a: Id; b: Id }
  /** Take back what was said about a pair. */
  | { do: "forget"; a: Id; b: Id }
  | { do: "tick"; ids: Id[]; on: boolean }
  | { do: "choose"; ids: string[]; as: Choice };

/** The file and the tree, with everything worked out about them. */
export interface AsideWork { file: Tree; fileIx: TreeIndex; graph: FamilyGraph; match: TreeMatch; to: Map<Id, Id>; facts: Map<Id, FactRow[]>; /** Photos of the file that are here too: which one. */ photos: ReadonlyMap<Id, Id> }

export function asideWork(file: Tree, fileIx: TreeIndex, graph: FamilyGraph, tree: Tree, treeIx: TreeIndex, answers: PairAnswers, photos: ReadonlyMap<Id, Id> = new Map()): AsideWork {
  const match = matchTrees(file, fileIx, tree, treeIx, answers), to = new Map(match.here.map((p) => [p.a, p.b]));
  return { file, fileIx, graph, match, to, photos, facts: new Map(match.here.map((p) => [p.a, compareFacts(file, fileIx, tree, treeIx, p.a, p.b, to, photos)])) };
}

/** `cut`: links that are not made (otherParents). */
function kin(g: FamilyGraph, id: Id, cut?: Cut): Id[] {
  const p = g.persons.get(id), out = new Set<Id>();
  for (const f of [...(p?.childOf ?? []), ...(p?.partnerIn ?? [])]) { const x = g.families.get(f), not = cut?.no.get(f); if (not?.has(id) || cut?.wait.has(f)) continue; for (const y of [...(x?.partners ?? []), ...(x?.children ?? [])]) if (y !== id && g.persons.has(y) && !not?.has(y)) out.add(y); }
  return [...out];
}

interface Cut { no: Map<Id, Set<Id>>; both: Map<Id, Set<Id>>; /** Families with a father or mother who has not been answered yet: their children would come in with the other one only. */ wait: Set<Id> }
/** Fathers and mothers in the file who are others than here: `no`, by family, those that are not brought in as such; `both`, by family, the children who get them as well. */
export function otherParents({ file, fileIx, facts, to, match }: AsideWork, choices: AsideAnswers["choices"]): Cut {
  const no = new Map<Id, Set<Id>>(), both = new Map<Id, Set<Id>>(), put = (m: Map<Id, Set<Id>>, f: Id, p: Id) => { const s = m.get(f); if (s) s.add(p); else m.set(f, new Set([p])); };
  const up = (id: Id) => file.families.get(file.persons.get(id)?.preferredParentFamilyId ?? fileIx.parentFamilies.get(id)?.[0] ?? "");
  for (const [a, rows] of facts) for (const r of rows) if (r.key === "fatherId" || r.key === "motherId") {
    const f = up(a), p = f?.[r.key];
    if (!f || !p) continue;
    // right for another child of theirs, or wanted for one
    const fine = f.children.some((c) => to.has(c.personId) && (facts.get(c.personId)?.some((x) => x.key === r.key) ? choices[`${c.personId} ${r.key}`] === "both" : up(c.personId) === f));
    if (choices[`${a} ${r.key}`] === "both") put(both, f.id, a); else if (!fine) put(no, f.id, p);
  }
  return { no, both, wait: new Set(match.look.flatMap((p) => fileIx.partnerFamilies.get(p.a) ?? [])) };
}

type Why = /** Left out by the user. */ "out" | /** May be here: not answered yet. */ "look" | /** Another parent than here. */ "parent";
/** Who of the new people comes in. Whoever is left out, or not answered yet, takes those along who are connected to the tree only through them. */
export function whoComes(w: AsideWork, { leave, take, choices }: Pick<AsideAnswers, "leave" | "take" | "choices">): { comes: Set<Id>; /** Left out because of this one. */ through: Map<Id, { id: Id; why: Why }> } {
  const { graph: g, match: m } = w, cut = otherParents(w, choices);
  const out = new Set(leave), taken = new Set(take), fresh = new Set(m.fresh), comes = new Set<Id>();
  const edge = [...m.here.map((p) => p.a), ...m.fresh.filter((id) => taken.has(id) && !out.has(id))];
  for (const id of edge) if (fresh.has(id)) comes.add(id);
  for (let i = 0; i < edge.length; i++) for (const id of kin(g, edge[i]!, cut)) if (fresh.has(id) && !out.has(id) && !comes.has(id)) { comes.add(id); edge.push(id); }
  for (const id of m.loose) if (taken.has(id) && !out.has(id)) comes.add(id);
  const through = new Map<Id, { id: Id; why: Why }>(), by = new Map<Id, { id: Id; why: Why }>(), next: Id[] = [];
  const from = (id: Id, why: Why) => { if (!by.has(id)) { by.set(id, { id, why }); next.push(id); } };
  for (const id of m.fresh) if (out.has(id)) from(id, "out");
  for (const l of cut.no.values()) for (const id of l) if (fresh.has(id) && !comes.has(id)) { if (!by.has(id)) through.set(id, { id, why: "parent" }); from(id, "parent"); }
  for (const p of m.look) from(p.a, "look");
  for (let i = 0; i < next.length; i++) for (const id of kin(g, next[i]!)) if (fresh.has(id) && !comes.has(id) && !by.has(id)) { by.set(id, by.get(next[i]!)!); through.set(id, by.get(id)!); next.push(id); }
  return { comes, through };
}

/** Everyone of `among` who is connected to someone, through each other. */
function group(g: FamilyGraph, id: Id, among: ReadonlySet<Id>): Id[] {
  const seen = new Set([id]), out = [id];
  for (let i = 0; i < out.length; i++) for (const y of kin(g, out[i]!)) if (among.has(y) && !seen.has(y)) { seen.add(y); out.push(y); }
  return out;
}

const samePair = (a: Id, b: Id) => ([x, y]: [Id, Id]) => x === a && y === b;

/** The answers with one more; nothing that was there is changed. Throws a sentence for the user when it can't be. */
export function answerAside(w: AsideWork, tree: Tree, was: AsideAnswers, x: AsideAnswer): AsideAnswers {
  const n: AsideAnswers = { same: [...was.same], not: [...was.not], leave: [...was.leave], take: [...was.take], choices: { ...was.choices }, brought: was.brought };
  if (x.do === "same" || x.do === "not" || x.do === "forget") {
    if (!w.file.persons.has(x.a)) throw new Error(t_("That person is not in the file."));
    if (x.do !== "forget" && !tree.persons.has(x.b)) throw new Error(t_("That person is no longer in the tree."));
    const is = samePair(x.a, x.b);
    if (x.do === "same") {
      const other = n.same.find(([a, b]) => b === x.b && a !== x.a);
      if (other) throw new Error(t_("You said that this is {name} in the file. Take that back first.", { name: displayName(w.graph.persons.get(other[0])!) }));
    }
    n.same = n.same.filter((p) => !is(p) && !(x.do === "same" && p[0] === x.a));
    n.not = n.not.filter((p) => !is(p));
    if (x.do !== "forget") n[x.do].push([x.a, x.b]);
    if (x.do === "same") { n.leave = n.leave.filter((id) => id !== x.a); n.take = n.take.filter((id) => id !== x.a); }
  } else if (x.do === "choose") {
    for (const id of x.ids) if (x.as === "mine") delete n.choices[id]; else n.choices[id] = x.as;
  } else {
    const fresh = new Set(w.match.fresh), loose = new Set(w.match.loose), ids = x.ids.filter((id) => fresh.has(id) || loose.has(id));
    const leave = new Set(n.leave), take = new Set(n.take);
    if (!x.on) for (const id of ids) leave.add(id);
    else {
      for (const id of ids) leave.delete(id);
      // someone connected to nobody here brings the others they belong with
      for (const id of ids) if (loose.has(id) && !take.has(id)) for (const y of group(w.graph, id, loose)) take.add(y);
      // connected only through someone who is left out: then they come too
      let { comes } = whoComes(w, { leave: [...leave], take: [...take], choices: n.choices });
      const cut = otherParents(w, n.choices);
      for (const id of ids) {
        if (!fresh.has(id) || comes.has(id)) continue;
        const from = new Map<Id, Id | undefined>([[id, undefined]]), queue = [id];
        let end: Id | undefined;
        for (let i = 0; i < queue.length && end === undefined; i++) for (const y of kin(w.graph, queue[i]!, cut)) {
          if (from.has(y)) continue;
          from.set(y, queue[i]);
          if (w.to.has(y) || comes.has(y)) { end = y; break; }
          if (!fresh.has(y)) continue; // to be looked at first
          queue.push(y);
        }
        for (let y = end; y !== undefined; y = from.get(y)) leave.delete(y);
        ({ comes } = whoComes(w, { leave: [...leave], take: [...take], choices: n.choices }));
      }
      const [id] = ids, t = ids.length === 1 && !comes.has(id!) ? whoComes(w, { leave: [...leave], take: [...take], choices: n.choices }).through.get(id!) : undefined;
      if (t) {
        const name = displayName(w.graph.persons.get(t.id)!);
        throw new Error(t.why === "look" ? t_("They are connected only through {name}, who may be here already. Answer that first.", { name }) : t_("{name} is another parent than the one here. Choose Both under Differs first.", { name }));
      }
    }
    n.leave = [...leave]; n.take = [...take];
  }
  return n;
}

// ---------------------------------------------------------------- as it is shown

export interface FilePerson { id: Id; name: string; years: string; sex: Sex }
export interface AsidePair { a: FilePerson; b: Id; reasons: string[]; said?: true; /** Facts it would add to them here. */ adds?: number; /** Facts that differ. */ differs?: number }
export interface AsideNew extends FilePerson { /** Whom they belong to: "son of Arthur Hartwell". */ of?: string; /** That one is in the tree already. */ known?: true; comes: boolean; /** Not in because of this one, and why; "parent" can be themselves. */ through?: string; why?: Why; /** Connected to nobody here; with how many they belong together. */ loose?: number; /** Was in the last file from them too, and stayed out. */ before?: true }
export interface AsideDiffers extends FactRow { /** "person key" */ id: string; a: Id; b: Id; name: string; choice: Choice; /** Theirs said the same last time, and ours was kept. */ before?: true }
export interface AsideView { people: number; here: AsidePair[]; look: AsidePair[]; fresh: AsideNew[]; differs: AsideDiffers[]; said: { a: FilePerson; b: Id; same: boolean }[]; /** Those brought in from the file who are here; not from an earlier one. */ brought: Id[] }

type Kin = "parents" | "partners" | "children" | "siblings";
const AS: Record<Kin, [m: Marked, f: Marked, u: Marked]> = {
  parents: [msg("son of {name}"), msg("daughter of {name}"), msg("child of {name}")],
  partners: [msg("husband of {name}"), msg("wife of {name}"), msg("partner of {name}")],
  children: [msg("father of {name}"), msg("mother of {name}"), msg("parent of {name}")],
  siblings: [msg("brother of {name}"), msg("sister of {name}"), msg("sibling of {name}")],
};
const filePerson = (g: FamilyGraph, id: Id): FilePerson => { const p = g.persons.get(id)!; return { id, name: displayName(p), years: years(p), sex: p.sex }; };

export function asideView(w: AsideWork, answers: AsideAnswers, since?: AsideSince | null): AsideView {
  const { graph: g, match: m, to } = w, who = (id: Id) => filePerson(g, id);
  const of = (id: Id): { of?: string; known?: true } => {
    const p = g.persons.get(id)!, up = p.childOf.map((f) => g.families.get(f)!), own = p.partnerIn.map((f) => g.families.get(f)!);
    const all: [Kin, Id[]][] = [["parents", up.flatMap((f) => f.partners)], ["partners", own.flatMap((f) => f.partners)], ["children", own.flatMap((f) => f.children)], ["siblings", up.flatMap((f) => f.children)]];
    let other: string | undefined;
    for (const [k, ids] of all) for (const x of ids) {
      if (x === id) continue;
      const text = say(AS[k][p.sex === "M" ? 0 : p.sex === "F" ? 1 : 2], { name: displayName(g.persons.get(x)!) });
      if (to.has(x)) return { of: text, known: true };
      other ??= text;
    }
    return other ? { of: other } : {};
  };
  const { comes, through } = whoComes(w, answers), loose = new Set(m.loose), size = new Map<Id, number>(), seen = new Set(since?.seen), earlier = new Set(since?.answers.brought.map(([, b]) => b));
  for (const id of m.loose) if (!size.has(id)) { const all = group(g, id, loose); for (const y of all) size.set(y, all.length); }
  const fresh = [...m.fresh, ...m.loose].map((id): AsideNew => {
    const t = through.get(id), n = size.get(id);
    return { ...who(id), ...of(id), comes: comes.has(id), ...(t && { through: displayName(g.persons.get(t.id)!), why: t.why }), ...(n !== undefined && { loose: n }), ...(seen.has(id) && !comes.has(id) && { before: true as const }) };
  });

  const differs: AsideDiffers[] = [];
  const here = m.here.map((p): AsidePair => {
    const rows = w.facts.get(p.a)!, adds = rows.filter((r) => r.state === "adds").length, a = who(p.a);
    let n = 0;
    for (const r of rows) if (r.state === "differs" || r.state === "better") { n++; const id = `${p.a} ${r.key}`; differs.push({ ...r, id, a: p.a, b: p.b, name: a.name, choice: answers.choices[id] ?? "mine", ...(since?.facts[factKey(w.file, p.a, r)] === "mine" && { before: true as const }) }); }
    return { a, b: p.b, reasons: p.reasons, ...(p.said && { said: true as const }), ...(adds && { adds }), ...(n && { differs: n }) };
  });
  differs.sort((x, y) => Number(y.state === "better") - Number(x.state === "better")); // a more exact date is the easiest to say yes to
  const known = (l: [Id, Id][], same: boolean) => l.filter(([a]) => g.persons.has(a)).map(([a, b]) => ({ a: who(a), b, same }));
  return { people: g.persons.size, here, look: m.look.map((p) => ({ a: who(p.a), b: p.b, reasons: p.reasons })), fresh, differs, said: [...known(answers.same, true), ...known(answers.not, false)], brought: answers.brought.flatMap(([a, b]) => (to.get(a) === b && !earlier.has(b) ? [b] : [])) };
}

export interface AsideKin { what: string; theirs: (FilePerson & { /** Also here, as a relative of the same kind. */ both?: true })[]; mine: (FilePerson & { both?: true })[] }
export interface AsideCompare { a: FilePerson; b?: FilePerson; facts: FactRow[]; kin: AsideKin[] }
/** Two people side by side, or only the one in the file. */
export function asideCompare(w: AsideWork, tree: Tree, treeIx: TreeIndex, treeGraph: FamilyGraph, a: Id, b?: Id): AsideCompare | undefined {
  if (!w.file.persons.has(a) || (b && !tree.persons.has(b))) return undefined;
  const list = (g: FamilyGraph, id: Id | undefined) => {
    const p = id ? g.persons.get(id) : undefined, up = (p?.childOf ?? []).map((f) => g.families.get(f)!), own = (p?.partnerIn ?? []).map((f) => g.families.get(f)!), but = (l: Id[]) => [...new Set(l)].filter((x) => x !== id && g.persons.has(x));
    return [but(up.flatMap((f) => f.partners)), but(own.flatMap((f) => f.partners)), but(own.flatMap((f) => f.children)), but(up.flatMap((f) => f.children))];
  };
  const x = list(w.graph, a), y = list(treeGraph, b);
  const kinRows = [t_("Parents"), t_("Partners"), t_("Children"), t_("Siblings")].map((what, i): AsideKin => {
    const found = new Set(x[i]!.map((id) => w.to.get(id)).filter((id) => id && y[i]!.includes(id)));
    return { what, theirs: x[i]!.map((id) => ({ ...filePerson(w.graph, id), ...(found.has(w.to.get(id)) && w.to.has(id) && { both: true as const }) })), mine: y[i]!.map((id) => ({ ...filePerson(treeGraph, id), ...(found.has(id) && { both: true as const }) })) };
  }).filter((r) => r.theirs.length || r.mine.length);
  const facts = b ? compareFacts(w.file, w.fileIx, tree, treeIx, a, b, w.to, w.photos) : compareFacts(w.file, w.fileIx, w.file, w.fileIx, a, a, new Map()).filter((f) => f.theirs && f.key !== "name").map((f): FactRow => ({ ...f, mine: "", state: "adds" }));
  return { a: filePerson(w.graph, a), ...(b && { b: filePerson(treeGraph, b) }), facts, kin: kinRows };
}
