// How two people are related: the line between them, with everyone in it.

import { kinship, type KinStep, type KinWay } from "../kinship";
import { listOf } from "../join";
import { t as t_, tn } from "../words";
import type { TreeIndex } from "../index-tree";
import type { Id, Tree } from "../tree";
import type { Block, Cell, ReportDoc } from "./doc";
import { upper, type ReportMaker } from "./maker";

/** So many ways at most: more say little that is new. */
const MOST = 12;
const ways = (t: Tree, ix: TreeIndex, a: Id, b: Id, v: Record<string, number>) => kinship(t, ix, a, b).ways.slice(0, v.ways ? MOST : 1);

/** Everyone on the way, and the other parent at the top. */
export function relatedPeople(t: Tree, ix: TreeIndex, a: Id, b: Id, v: Record<string, number>): Id[] {
  return [a, b, ...ways(t, ix, a, b, v).flatMap((w) => w.steps.flatMap((s) => (s.with ? [s.id, s.with] : [s.id])))];
}

export function relatedReport(m: ReportMaker, a: Id, b: Id, v: Record<string, number>): ReportDoc {
  const t = m.tree, found = ways(t, m.ix, a, b, v), blocks: Block[] = [];
  const who = (s: KinStep | undefined): Cell => (s ? [{ text: m.name(s.id), look: "strong" }, ...(s.words ? [{ text: upper(s.words), look: "soft" as const }] : []), ...m.lived(s.id)] : []);

  const way = (w: KinWay, i: number) => {
    const at = w.up?.[0] ?? 0, top = w.steps[at];
    if (found.length > 1) blocks.push({ kind: "heading", text: `${i + 1}. ${upper(w.words)}` });
    if (w.up && w.up[0] && w.up[1] && top) {
      const both = [top.id, ...(top.with ? [top.with] : [])];
      blocks.push({ kind: "heading", text: t_("Both descend from") });
      blocks.push({ kind: "table", look: "list", widths: both.map(() => 1), rows: [both.map((id): Cell => [{ text: m.name(id), look: "strong" }, ...m.lived(id)])] });
      // the two lines beside each other, from the top down
      const one = w.steps.slice(0, at).reverse(), two = w.steps.slice(at + 1);
      blocks.push({ kind: "table", look: "list", widths: [1, 1], head: [t_("The line to {name}", { name: m.name(a) }), t_("The line to {name}", { name: m.name(b) })], rows: Array.from({ length: Math.max(one.length, two.length) }, (_, n) => [who(one[n]), who(two[n])]) });
      return;
    }
    // straight down, or through marriages: one after the other
    blocks.push({ kind: "table", look: "list", widths: [4, 5, 4, 4], head: ["", t_("Name"), t_("Born"), t_("Died")], rows: w.steps.map((s): Cell[] => [[{ text: s.words ? upper(s.words) : "" }], [{ text: m.name(s.id), look: "strong" }], m.vital(s.id, "birth"), m.vital(s.id, "death")]) });
  };
  found.forEach(way);

  const first = found[0], names = { name: m.name(a), name2: m.name(b) };
  return {
    title: listOf([m.name(a), m.name(b)]),
    lead: !first ? [{ text: t_("No way from {name} to {name2} is known that can be shown here.", names) }] : [
      { text: t_("{name} is {said}.", { name: m.name(b), said: first.said }), look: "strong" },
      ...(first.words !== first.back ? [{ text: t_("{name} is {relative}.", { name: m.name(a), relative: first.saidBack }) }] : []),
      ...(found.length > 1 ? [{ text: tn(found.length, "Related in {n} way.", "Related in {n} ways."), look: "soft" as const }] : []),
    ],
    blocks, sources: m.sources, leftOut: m.leftOut(false),
  };
}
