// The place report: everyone who was born, married, lived or died at a farm,
// in a village or in a parish, year by year.

import { yearIn } from "../dates";
import { listOf } from "../join";
import { compareText } from "../locale";
import { t as t_, tn } from "../words";
import { placeChain, type TreeIndex } from "../index-tree";
import { holders } from "../parts";
import { notesOf } from "../profile";
import type { Event, Family, Id, Tree } from "../tree";
import type { Block, Line, ReportDoc } from "./doc";
import { BIRTH, factRow, kindOf } from "./facts";
import type { ReportMaker } from "./maker";

const parents = (f: Family | undefined) => [f?.fatherId, f?.motherId].filter((x): x is Id => !!x);

/** The place, and with `inside` all that lies in it. */
function area(ix: TreeIndex, place: Id, inside: boolean): Set<Id> {
  const out = new Set([place]);
  if (inside) for (const id of out) for (const k of ix.placeChildren.get(id) ?? []) out.add(k);
  return out;
}
/** What happened there, with whom it happened to. */
function facts(t: Tree, ix: TreeIndex, place: Id, v: Record<string, number>): { e: Event; people: Id[] }[] {
  return [...area(ix, place, !!v.inside)].flatMap((p) => ix.usedBy.get(p) ?? []).flatMap((u) => {
    const e = u.collection === "events" ? t.events.get(u.id) : undefined;
    if (!e || !v[kindOf(e)]) return [];
    const people = holders(t, ix, e.id).main.flatMap((x) => { if (x.c === "persons") return [x.id]; const f = t.families.get(x.id); return parents(f).length ? parents(f) : f?.children.map((c) => c.personId) ?? []; });
    return people.length ? [{ e, people: [...new Set(people)] }] : [];
  });
}

/** Whom it happened to, and the parents of those born there. */
export function placePeople(t: Tree, ix: TreeIndex, place: Id, v: Record<string, number>): Id[] {
  return facts(t, ix, place, v).flatMap(({ e, people }) => [...people, ...(BIRTH.has(e.type) ? people.flatMap((id) => parents(t.families.get(ix.parentFamilies.get(id)?.[0] ?? ""))) : [])]);
}

export function placeReport(m: ReportMaker, place: Id, chain: string[], v: Record<string, number>): ReportDoc {
  const t = m.tree, found = t.places.has(place) ? facts(t, m.ix, place, v) : [], blocks: Block[] = [];
  const time = (e: Event) => e.date?.sort || Infinity;
  found.sort((a, b) => { const x = time(a.e), y = time(b.e); return x === y ? 0 : x - y; });
  const row = ({ e, people }: (typeof found)[number], where: boolean) => factRow(m, e, people, { years: true, parents: true, notes: !!v.notes, where: where && e.placeId !== place ? placeChain(t, e.placeId).slice(0, -chain.length || undefined).join(", ") || t.places.get(e.placeId!)!.name : "" });

  const p = t.places.get(place), about = p && v.notes ? m.notes(notesOf(t, p.noteIds)) : [];
  if (about.length) blocks.push({ kind: "heading", text: t_("About the place") }, ...about);
  const groups = new Map<string, typeof found>();
  if (v.by) for (const f of found) { const k = f.e.placeId!; const g = groups.get(k); if (g) g.push(f); else groups.set(k, [f]); }
  else for (const f of found) { const y = yearIn(f.e.date), c = y === undefined ? NaN : Math.floor(y / 100) * 100, k = f.e.date?.start?.bc || Number.isNaN(c) ? (time(f.e) === Infinity ? t_("Without a date") : "") : `${c}–${c + 99}`; const g = groups.get(k); if (g) g.push(f); else groups.set(k, [f]); }
  const parts = [...groups].map(([k, rows]) => ({ k, rows, name: v.by ? (k === place ? chain[0]! : placeChain(t, k).slice(0, -chain.length || undefined).join(", ") || t.places.get(k)!.name) : k }));
  if (v.by) parts.sort((a, b) => Number(b.k === place) - Number(a.k === place) || compareText(a.name, b.name));
  for (const x of parts) {
    if (x.name && !(parts.length === 1 && x.k === place)) blocks.push({ kind: "heading", text: x.name, soft: tn(x.rows.length, "{n} fact", "{n} facts") });
    blocks.push({ kind: "table", look: "facts", rows: x.rows.map((f) => row(f, !v.by)) });
  }
  if (!found.length) blocks.push({ kind: "lines", lines: [{ text: t_("Nothing to show about this place with these choices.") }] });

  const people = new Set(found.flatMap((f) => f.people)).size, years = found.map((f) => yearIn(f.e.date)).filter((y): y is number => y !== undefined), other = [...new Set((p?.altNames ?? []).map((n) => n.name))];
  const lead: Line[] = [
    ...(chain.length > 1 ? [{ text: chain.slice(1).join(", ") }] : []),
    ...(other.length ? [{ text: t_("Also called {names}", { names: listOf(other) }) }] : []),
    ...(found.length ? [{ text: t_("{facts} about {people}", { facts: tn(found.length, "{n} fact", "{n} facts"), people: tn(people, "{n} person", "{n} people") }), look: "soft" as const }] : []),
  ];
  return {
    title: chain[0]!, soft: years.length ? [...new Set([years[0], years.at(-1)])].join("–") : "", lead, blocks, sources: m.sources,
    leftOut: m.hidden.size ? [t_("Facts about living people are left out.")] : [],
  };
}
