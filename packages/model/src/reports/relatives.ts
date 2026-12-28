// Relatives of one person: everyone, by how they are related. First the
// ancestors and the descendants, then those who come down from the parents,
// the grandparents and so on.

import { relativesOf, kinWords, type KinStep, type Relative } from "../kinship";
import { listOf } from "../join";
import { t as t_, tn } from "../words";
import type { TreeIndex } from "../index-tree";
import type { Id, Tree } from "../tree";
import type { Block, Cell, ReportDoc } from "./doc";
import { generationName } from "./lines";
import { upper, type ReportMaker } from "./maker";

const FAR = 999;
const partnersOf = (t: Tree, ix: TreeIndex, id: Id): Id[] => [...new Set((ix.partnerFamilies.get(id) ?? []).flatMap((f) => [t.families.get(f)!.fatherId, t.families.get(f)!.motherId]).filter((x): x is Id => !!x && x !== id))];

/** Everyone who is to be in it, as the tree given knows them. */
function around(t: Tree, ix: TreeIndex, id: Id, v: Record<string, number>) {
  const blood = relativesOf(t, ix, id, v.up || FAR, v.down || FAR), met = new Set([id, ...blood.map((r) => r.id)]), partners = partnersOf(t, ix, id);
  /** The partner's own family, who are not also relatives. */
  const inLaws = v.inlaws ? partners.flatMap((p) => relativesOf(t, ix, p, 1, 1, [{ id }, { id: p, by: "partner" }]).filter((r) => r.up && !met.has(r.id) && !!met.add(r.id))) : [];
  return { blood, partners, inLaws };
}

export function relativePeople(t: Tree, ix: TreeIndex, id: Id, v: Record<string, number>): Id[] {
  const { blood, partners, inLaws } = around(t, ix, id, v);
  // the other parent too: without them, half brothers and sisters look like whole ones
  return [id, ...partners, ...inLaws.map((r) => r.id), ...blood.flatMap((r) => [r.id, ...(v.partners || (r.up && !r.down) ? partnersOf(t, ix, r.id) : [])])];
}

export function relativesReport(m: ReportMaker, id: Id, v: Record<string, number>): ReportDoc {
  const t = m.tree, { blood, partners, inLaws } = around(t, m.ix, id, v), blocks: Block[] = [];
  const row = (x: Id, steps: KinStep[], beside: boolean): Cell[] => {
    const with_ = beside ? partnersOf(t, m.ix, x) : [];
    return [[{ text: upper(kinWords(t, steps)) }], [{ text: m.name(x), look: "strong" }, ...(with_.length ? [{ text: t_("with {name}", { name: listOf(with_.map((p) => m.name(p))) }), look: "soft" as const }] : [])], m.vital(x, "birth"), m.vital(x, "death")];
  };
  const table = (title: string, rows: Cell[][]) => { if (rows.length) blocks.push({ kind: "heading", text: title, soft: tn(rows.length, "{n} person", "{n} people") }, { kind: "table", look: "list", widths: [4, 5, 4, 4], head: ["", t_("Name"), t_("Born"), t_("Died")], rows }); };
  const rows = (list: Relative[], beside = !!v.partners) => list.map((r) => row(r.id, r.steps, beside));

  table(t_("Partners"), partners.map((p) => row(p, [{ id }, { id: p, by: "partner" }], false)));
  table(t_("Descendants"), rows(blood.filter((r) => !r.up)));
  table(t_("Ancestors"), rows(blood.filter((r) => r.up && !r.down), false));
  for (let g = 1; g <= Math.max(0, ...blood.map((r) => r.up)); g++) table(g < 2 ? t_("Brothers and sisters, and their descendants") : t_("{generation}: their other descendants", { generation: generationName(g, "parents") }), rows(blood.filter((r) => r.up === g && r.down)));
  table(t_("The partner's family"), rows(inLaws, false));

  const n = new Set([...blood, ...inLaws].map((r) => r.id)).size + partners.length;
  if (!n) blocks.push({ kind: "lines", lines: [{ text: t_("No relatives to show with these choices.") }] });
  return { title: m.name(id), soft: m.years(id), lead: n ? [{ text: tn(n, "{n} person", "{n} people"), look: "soft" }] : [], blocks, sources: m.sources, leftOut: m.leftOut(false) };
}
