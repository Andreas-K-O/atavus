// How complete the home person's ancestry is: generation by generation, how
// many ancestors are known of those there could be, and what is missing about
// them. For all of them, and for the line of each grandparent. What counts as
// missing is what "What to look for" lists, so the two always agree.

import type { TreeIndex } from "./index-tree";
import { named, WORTH_KINDS, type WorthKind, type WorthList } from "./worth";
import type { Id, Tree } from "./tree";

/** The way from the home person to where a line begins: "" everyone, "fm" the father's mother. */
export const LINES = ["", "ff", "fm", "mf", "mm"] as const;
export type AncestorLine = (typeof LINES)[number];
/** Further back than any real line: only a loop in the data gets here. */
const MOST = 80;

export interface LineRow {
  /** 1 is the parents. */ gen: number;
  /** Places filled of the places there are. Someone who is an ancestor in two ways fills two. */ known: number; could: number;
  /** Different people among them. */ different: number;
  /** Those who are looked for: not the living, and only with a name. */ people: number;
  missing: Record<WorthKind, number>;
}
export interface LineKnown { line: AncestorLine; /** Who it begins with. */ name?: string; /** Different people in all of it. */ known: number; rows: LineRow[] }
export interface LinesKnown { home?: string; lines: LineKnown[] }

const parentsOf = (t: Tree, ix: TreeIndex, id: Id) => { const f = t.families.get(ix.parentFamilies.get(id)?.[0] ?? ""); return [f?.fatherId, f?.motherId] as const; };

/** The ancestors on a line by generation, each with the number of places they fill. */
export function lineage(t: Tree, ix: TreeIndex, line: AncestorLine): { gen: number; at: Map<Id, number> }[] {
  let id = t.meta.homePersonId;
  if (!id || !t.persons.has(id)) return [];
  for (const step of line) { id = parentsOf(t, ix, id)[step === "f" ? 0 : 1]; if (!id) return []; }
  const out: { gen: number; at: Map<Id, number> }[] = [];
  let row = new Map([[id, 1]]);
  for (let gen = line.length; row.size && gen < MOST; gen++) {
    if (gen) out.push({ gen, at: row });
    const next = new Map<Id, number>();
    for (const [x, n] of row) for (const p of parentsOf(t, ix, x)) if (p && t.persons.has(p)) next.set(p, (next.get(p) ?? 0) + n);
    row = next;
  }
  return out;
}

export function linesKnown(t: Tree, ix: TreeIndex, list: WorthList): LinesKnown {
  const nameOf = (id: Id | undefined) => { const n = id ? t.persons.get(id)?.names[0] : undefined; return n && [n.given, ...n.surnames.map((s) => s.name)].filter(Boolean).join(" "); };
  const lacks = new Map<Id, WorthKind[]>();
  for (const w of list.all) (lacks.get(w.id) ?? lacks.set(w.id, []).get(w.id)!).push(w.kind);
  const home = t.meta.homePersonId;
  if (!home || !t.persons.has(home)) return { lines: [] };
  return {
    home: nameOf(home),
    lines: LINES.map((line) => {
      const everyone = new Set<Id>();
      const gens = lineage(t, ix, line), rows = gens.map(({ gen, at }): LineRow => {
        const missing = Object.fromEntries(Object.keys(WORTH_KINDS).map((k) => [k, 0])) as Record<WorthKind, number>;
        let known = 0, people = 0, different = 0;
        for (const [id, n] of at) {
          if (named(t.persons.get(id))) { known += n; different++; everyone.add(id); } // "NN" holds a place in the tree, but isn't known
          if (list.asked.has(id)) people++;
          for (const k of lacks.get(id) ?? []) missing[k]++;
        }
        return { gen, known, different, could: 2 ** (gen - line.length), people, missing };
      });
      while (rows.length && !rows.at(-1)!.known) rows.pop();
      const first = line && gens[0] ? nameOf([...gens[0].at.keys()][0]) : undefined;
      return { line, ...(first && rows.length && { name: first }), known: everyone.size, rows };
    }),
  };
}
