// The list of people: everyone who fits a filter, with the columns one chooses.

import { ageAt } from "../dates";
import { listOf } from "../join";
import { compareText } from "../locale";
import { t as t_, tn } from "../words";
import type { TreeIndex } from "../index-tree";
import { surnameText } from "../labels";
import type { Id, Tree } from "../tree";
import type { Cell, ReportDoc } from "./doc";
import { word, type ReportMaker } from "./maker";

/** Who a list is about. */
export interface ChosenPeople { ids: Id[]; /** What it is called, unless someone gives it a title. */ name?: string; /** What was asked for, in words. */ said?: string[] }

const couples = (t: Tree, fids: Id[] | undefined) => (fids ?? []).map((f) => t.families.get(f)!).map((f) => [f.fatherId, f.motherId].filter((x): x is Id => !!x));

/** Them, and who is named beside them. */
export function listPeople(t: Tree, ix: TreeIndex, ids: Id[]): Id[] {
  return ids.flatMap((id) => [id, ...couples(t, ix.parentFamilies.get(id)?.slice(0, 1)).flat(), ...couples(t, ix.partnerFamilies.get(id)).flat()]);
}

/** More columns than this need the paper on its side. */
const UPRIGHT = 5;

export function peopleList(m: ReportMaker, who: ChosenPeople, title: string | undefined, v: Record<string, number>): ReportDoc {
  const t = m.tree, nameless = m.living === "none", ids = who.ids.filter((id) => t.persons.has(id) && !(nameless && m.hidden.has(id)));
  const rows = ids.map((id) => {
    const n = m.person(id).names[0], surname = n ? surnameText(n) : "", given = [n?.title, n?.given, n?.suffix].filter(Boolean).join(" ");
    return { id, surname, given, born: m.first(id, "birth")?.date, died: m.first(id, "death")?.date };
  });
  type Row = (typeof rows)[number];
  const last = (x?: number) => x || Infinity, name = (a: Row, b: Row) => compareText(a.surname, b.surname) || compareText(a.given, b.given), born = (a: Row, b: Row) => { const x = last(a.born?.sort), y = last(b.born?.sort); return x === y ? 0 : x - y; };
  rows.sort(v.sort === 1 ? (a, b) => compareText(a.given, b.given) || compareText(a.surname, b.surname) || born(a, b) : v.sort === 2 ? (a, b) => born(a, b) || name(a, b) : v.sort === 3 ? (a, b) => { const x = last(a.died?.sort), y = last(b.died?.sort); return (x === y ? 0 : x - y) || name(a, b); } : (a, b) => name(a, b) || born(a, b));

  const cols: { head: string; width: number; cell(r: Row): Cell }[] = [
    { head: t_("Name"), width: 5, cell: (r) => [{ text: v.sort === 0 && r.surname && r.given ? `${r.surname}, ${r.given}` : [r.given, r.surname].filter(Boolean).join(" ") || t_("(no name)"), look: "strong" }] },
    ...(v.sex ? [{ head: t_("Sex"), width: 2, cell: (r: Row): Cell => [{ text: word(m.person(r.id).sex, t_("Man"), t_("Woman"), "") }] }] : []),
    ...(v.born ? [{ head: t_("Born"), width: 4, cell: (r: Row) => m.vital(r.id, "birth") }] : []),
    ...(v.died ? [{ head: t_("Died"), width: 4, cell: (r: Row) => m.vital(r.id, "death") }] : []),
    ...(v.age ? [{ head: t_("Age"), width: 2, cell: (r: Row): Cell => [{ text: ageAt(r.born, r.died)?.replace(/^(\d+)y$/, "$1") ?? "" }] }] : []),
    ...(v.work ? [{ head: t_("Occupation"), width: 3, cell: (r: Row): Cell => [{ text: [...new Set(m.person(r.id).eventRefs.flatMap((x) => { const e = t.events.get(x.eventId); return x.role === "primary" && e?.type === "occupation" && e.description ? [e.description.trim()] : []; }))].join(", ") }] }] : []),
    ...(v.parents ? [{ head: t_("Parents"), width: 4, cell: (r: Row): Cell => [{ text: listOf(couples(t, m.ix.parentFamilies.get(r.id)?.slice(0, 1)).flat().map((x) => m.name(x))) }] }] : []),
    ...(v.partners ? [{ head: t_("Partners"), width: 4, cell: (r: Row): Cell => [...new Set(couples(t, m.ix.partnerFamilies.get(r.id)).flat().filter((x) => x !== r.id))].map((x) => ({ text: m.name(x) })) }] : []),
    ...(v.children ? [{ head: t_("Children"), width: 2, cell: (r: Row): Cell => [{ text: m.hidden.has(r.id) ? "" : String(m.childrenInTree(r.id) || "") }] }] : []),
    ...(v.room ? [{ head: "", width: 5, cell: (): Cell => [] }] : []),
  ];
  const left = who.ids.length - ids.length;
  return {
    title: title?.trim() || who.name || t_("People"), ...(cols.length > UPRIGHT && { side: true as const }),
    lead: [...(who.said ?? []).map((text) => ({ text })), { text: tn(rows.length, "{n} person", "{n} people"), look: "soft" }],
    blocks: rows.length ? [{ kind: "table", look: "list", head: cols.map((c) => c.head), widths: cols.map((c) => c.width), ...(v.room && { fill: true as const }), rows: rows.map((r) => cols.map((c) => c.cell(r))) }] : [{ kind: "lines", lines: [{ text: t_("No one fits.") }] }],
    sources: m.sources, leftOut: nameless ? (left ? [t_("Living people are left out.")] : m.leftOut(false)) : m.leftOut(false),
  };
}
