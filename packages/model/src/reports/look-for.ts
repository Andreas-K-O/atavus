// What to look for, to take to an archive: where someone's lines stop, what
// else is missing about the ancestors, and the to-do list.

import { compareText } from "../locale";
import { placeChain, type TreeIndex } from "../index-tree";
import { kinWords, relativesOf } from "../kinship";
import { todosOf } from "../todo";
import { t as t_, tn } from "../words";
import type { Id, Tree } from "../tree";
import { WORTH_FROM, worthKey, worthLooking, type Worth } from "../worth";
import type { Block, Cell, Line, ReportDoc } from "./doc";
import { upper, type ReportMaker } from "./maker";

const FAR = 999;
/** Whose lines they are, the ancestors, and with who = 1 their brothers and sisters: the nearest first. */
const asked = (t: Tree, ix: TreeIndex, id: Id, who: number) => [{ id, up: 0, down: 0, steps: [{ id }] }, ...relativesOf(t, ix, id, FAR, who ? 1 : 0).filter((r) => r.up).sort((a, b) => a.up - b.up || a.down - b.down)];
const open = (t: Tree, id: Id) => todosOf(t, t.persons.get(id)!).filter((x) => !x.done);

/** Them, and their parents, partners and children, which say about when they lived. */
export function lookPeople(t: Tree, ix: TreeIndex, id: Id, v: Record<string, number>): Id[] {
  const out = asked(t, ix, id, v.who!).flatMap((r) => [r.id, ...[...(ix.parentFamilies.get(r.id) ?? []), ...(ix.partnerFamilies.get(r.id) ?? [])].flatMap((f) => { const x = t.families.get(f)!; return [x.fatherId, x.motherId, ...x.children.map((c) => c.personId)]; })]).filter((x): x is Id => !!x);
  return v.todos === 2 ? [...out, ...[...t.persons.keys()].filter((x) => open(t, x).length)] : out;
}
/** What is missing in the whole tree, without what was put aside: in the copy a report is made from, things are missing that may only not be shown. */
export function missingIn(t: Tree, ix: TreeIndex, living: ReadonlySet<Id>, aside: Record<string, string> = {}): Set<string> {
  return new Set(worthLooking(t, ix, living).all.map(worthKey).filter((k) => !Object.hasOwn(aside, k)));
}

export function lookReport(m: ReportMaker, id: Id, missing: ReadonlySet<string>, v: Record<string, number>): ReportDoc {
  const t = m.tree, people = asked(t, m.ix, id, v.who!), blocks: Block[] = [], found = new Map<Id, Worth[]>(), old = new Set<Id>();
  for (const w of worthLooking(t, m.ix, m.hidden).all) {
    if (!v[w.kind] || !missing.has(worthKey(w))) continue;
    if (w.old && !v.old) { old.add(w.id); continue; }
    const had = found.get(w.id);
    if (had) had.push(w); else found.set(w.id, [w]);
  }
  const who = (x: Id, words = ""): Cell => [{ text: m.name(x), look: "strong" }, ...[words, m.years(x)].filter(Boolean).map((text) => ({ text, look: "soft" as const }))];
  const table = (rows: Cell[][], head: string) => blocks.push({ kind: "table", look: "list", widths: v.room ? [3, 4, 4] : [3, 5], head: [t_("Who"), head, ...(v.room ? [t_("What I found")] : [])], ...(v.room && { fill: true as const }), rows: v.room ? rows.map((r) => [...r, []]) : rows });
  const rows = people.flatMap((r) => {
    const list = found.get(r.id);
    if (!list) return [];
    // one record can tell several things
    const hints = new Map<string, string[]>();
    for (const w of list) hints.set(w.hint, [...(hints.get(w.hint) ?? []), w.missing]);
    const what = [...hints].flatMap(([hint, miss]): Line[] => [{ text: hint }, { text: miss.join(". "), look: "soft" }]);
    return [{ line: !r.down && list.some((w) => w.kind === "parents"), at: list.find((w) => w.at)?.at, cells: [who(r.id, r.steps.length > 1 ? upper(kinWords(t, r.steps)) : ""), what] }];
  });
  if (v.by) {
    // by what the farm lies in: that is where the records are kept
    const places = new Map<string, Cell[][]>();
    for (const r of rows) { const chain = placeChain(t, r.at), k = (chain.length > 2 ? chain.slice(1) : chain).join(", "); places.set(k, [...(places.get(k) ?? []), r.cells]); }
    for (const [k, list] of [...places].sort(([a], [b]) => Number(!a) - Number(!b) || compareText(a, b))) { blocks.push({ kind: "heading", text: k || t_("No place known"), soft: tn(list.length, "{n} person", "{n} people") }); table(list, t_("Look for")); }
  } else for (const [title, list] of [[t_("Where the lines stop"), rows.filter((r) => r.line)], [t_("What else is missing"), rows.filter((r) => !r.line)]] as const) {
    if (list.length) { blocks.push({ kind: "heading", text: title, soft: tn(list.length, "{n} person", "{n} people") }); table(list.map((r) => r.cells), t_("Look for")); }
  }
  const todo = (v.todos === 2 ? [...new Set([...people.map((r) => r.id), ...t.persons.keys()])] : v.todos ? people.map((r) => r.id) : []).flatMap((x) => { const list = m.hidden.has(x) ? [] : open(t, x); return list.length ? [[who(x), list.map((y): Line => ({ text: y.text }))]] : []; });
  if (todo.length) { blocks.push({ kind: "heading", text: t_("To do") }); table(todo, t_("What to do")); }
  if (!blocks.length) blocks.push({ kind: "lines", lines: [{ text: t_("Nothing to look for with these choices.") }] });
  return {
    title: m.name(id), soft: m.years(id),
    lead: rows.length ? [{ text: tn(rows.length, "{n} person to look for something about", "{n} people to look for something about"), look: "soft" }] : [],
    blocks, sources: [], leftOut: [...(old.size ? [t_("{old} born before {year} are left out: there are few records of them.", { old: old.size, year: WORTH_FROM })] : []), ...m.leftOut(false)],
  };
}
