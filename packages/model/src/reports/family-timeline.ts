// The timeline of a family: what happened to all of them, in order.

import { yearIn } from "../dates";
import { placeChain, type TreeIndex } from "../index-tree";
import { t as t_, tn } from "../words";
import type { Event, Id, Tree } from "../tree";
import type { Block, ReportDoc } from "./doc";
import { factRow, kindOf } from "./facts";
import { listed, type ReportMaker } from "./maker";

/** With more facts than this, each ten years get a heading. */
const LONG = 30;
const couple = (t: Tree, fid: Id) => [t.families.get(fid)?.fatherId, t.families.get(fid)?.motherId].filter((x): x is Id => !!x);

/** The couple and those descended from them, so many generations down. */
function members(t: Tree, ix: TreeIndex, fid: Id, down: number): Id[] {
  const out = new Set(couple(t, fid));
  let row = [fid];
  for (let n = 0; n < down; n++) row = row.flatMap((f) => (t.families.get(f)?.children ?? []).flatMap((c) => (out.has(c.personId) ? [] : (out.add(c.personId), ix.partnerFamilies.get(c.personId) ?? []))));
  return [...out];
}
/** Them, and whom they married. */
export function timelinePeople(t: Tree, ix: TreeIndex, fid: Id, v: Record<string, number>): Id[] {
  return members(t, ix, fid, v.down!).flatMap((id) => [id, ...(ix.partnerFamilies.get(id) ?? []).flatMap((f) => couple(t, f))]);
}

export function familyTimeline(m: ReportMaker, fid: Id, v: Record<string, number>): ReportDoc {
  const t = m.tree, people = members(t, m.ix, fid, v.down!), found = new Map<Id, { e: Event; who: Id[] }>(), blocks: Block[] = [];
  const add = (refs: { eventId: Id; role: string }[], who: Id[], own: boolean) => { for (const r of refs) { const e = !own || r.role === "primary" ? t.events.get(r.eventId) : undefined; if (e && v[kindOf(e)] && !found.has(e.id)) found.set(e.id, { e, who }); } };
  for (const id of people) {
    add(m.person(id).eventRefs, [id], true);
    for (const f of m.ix.partnerFamilies.get(id) ?? []) add(t.families.get(f)!.eventRefs, couple(t, f), false);
  }
  const time = (e: Event) => e.date?.sort || Infinity;
  const rows = [...found.values()].sort((a, b) => { const x = time(a.e), y = time(b.e); return x === y ? 0 : x - y; });
  const ten = (e: Event) => { const y = yearIn(e.date), from = Math.floor((y ?? 0) / 10) * 10; return time(e) === Infinity ? t_("Without a date") : y === undefined || e.date?.start?.bc ? "" : `${from}–${from + 9}`; };
  const parts: { name: string; rows: typeof rows }[] = [];
  for (const r of rows) {
    const name = rows.length > LONG || time(r.e) === Infinity ? ten(r.e) : "", last = parts.at(-1);
    if (last?.name === name) last.rows.push(r); else parts.push({ name, rows: [r] });
  }
  for (const p of parts) {
    if (p.name) blocks.push({ kind: "heading", text: p.name });
    blocks.push({ kind: "table", look: "facts", rows: p.rows.map(({ e, who }) => factRow(m, e, who, { where: placeChain(t, e.placeId).join(", "), notes: !!v.notes, ages: true })) });
  }
  if (!rows.length) blocks.push({ kind: "lines", lines: [{ text: t_("Nothing to show about this family with these choices.") }] });
  const years = rows.flatMap((r) => yearIn(r.e.date) ?? []);
  return {
    title: listed(couple(t, fid).map((id) => m.name(id))) || t_("A family"), soft: [...new Set([years[0], years.at(-1)])].filter(Boolean).join("–"),
    lead: rows.length ? [{ text: t_("{facts} about {people}", { facts: tn(rows.length, "{n} fact", "{n} facts"), people: tn(new Set(rows.flatMap((r) => r.who)).size, "{n} person", "{n} people") }), look: "soft" }] : [],
    blocks, sources: m.sources, leftOut: m.leftOut(false),
  };
}
