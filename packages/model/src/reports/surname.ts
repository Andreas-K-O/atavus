// Everyone with a surname: when and where they lived, and which of them belong together.

import { yearIn } from "../dates";
import { placeChain, type TreeIndex } from "../index-tree";
import { listOf } from "../join";
import { surnameText } from "../labels";
import { compareText } from "../locale";
import { nameWord } from "../names";
import { t as t_, tn } from "../words";
import type { Id, Person, Tree } from "../tree";
import type { Block, Cell, ReportDoc } from "./doc";
import type { ReportMaker } from "./maker";

const PLACES = 20;

/** Who has one of the names, typed with commas between them. */
function bearers(t: Tree, asked: string, v: Record<string, number>): Id[] {
  const form = (s: string) => { const words = s.toLowerCase().normalize("NFC").split(/[\s-]+/).filter(Boolean); return (v.similar ? words.map((w) => nameWord(w) || w) : words).join(" "); };
  const wanted = new Set(asked.split(/[,;]/).map(form).filter(Boolean));
  const has = (p: Person) => (v.other ? p.names : p.names.slice(0, 1)).some((n) => [surnameText(n), ...n.surnames.map((s) => s.name)].some((s) => wanted.has(form(s))));
  return [...t.persons.values()].filter(has).map((p) => p.id);
}
const parentsOf = (t: Tree, ix: TreeIndex, id: Id) => { const f = t.families.get(ix.parentFamilies.get(id)?.[0] ?? ""); return [f?.fatherId, f?.motherId].filter((x): x is Id => !!x); };

export function surnamePeople(t: Tree, ix: TreeIndex, asked: string, v: Record<string, number>): Id[] {
  return bearers(t, asked, v).flatMap((id) => [id, ...parentsOf(t, ix, id)]);
}

export function surnameReport(m: ReportMaker, asked: string, v: Record<string, number>): ReportDoc {
  // looked for again in what may be shown: a name that may not be is no reason to be here
  const t = m.tree, ids = bearers(t, asked, v), mine = new Set(ids), blocks: Block[] = [];
  const born = (id: Id) => m.first(id, "birth")?.date?.sort || m.first(id, "death")?.date?.sort || Infinity, name = (id: Id) => m.person(id).names[0]?.given ?? "";
  const byBirth = (a: Id, b: Id) => { const x = born(a), y = born(b); return (x === y ? 0 : x - y) || compareText(name(a), name(b)); };
  ids.sort(v.by === 2 ? (a, b) => compareText(name(a), name(b)) || byBirth(a, b) : byBirth);

  // when they were born, 50 years at a time, and where anything is known about them
  const when = new Map<number, number>(), where = new Map<Id, { people: Set<Id>; years: number[] }>();
  let first = Infinity, last = -Infinity;
  for (const id of ids) {
    const b = m.first(id, "birth")?.date, y = b?.start?.bc ? undefined : yearIn(b);
    if (y) { const k = Math.floor(y / 50) * 50; when.set(k, (when.get(k) ?? 0) + 1); }
    for (const r of [...m.person(id).eventRefs, ...(m.ix.partnerFamilies.get(id) ?? []).flatMap((f) => t.families.get(f)!.eventRefs)]) {
      const e = r.role === "primary" || r.role === "family" ? t.events.get(r.eventId) : undefined, at = e?.date?.start?.bc ? undefined : yearIn(e?.date);
      if (at) { first = Math.min(first, at); last = Math.max(last, at); }
      if (!e?.placeId) continue;
      let p = where.get(e.placeId);
      if (!p) where.set(e.placeId, (p = { people: new Set(), years: [] }));
      p.people.add(id);
      if (at) p.years.push(at);
    }
  }
  const span = (a: number, b: number) => (a === b ? String(a) : `${a}–${b}`);
  if (v.when && when.size > 1) {
    const ks = [...when.keys()], from = Math.min(...ks), to = Math.max(...ks);
    // a mistyped year far from the rest must not make a page of empty rows
    const rows = (to - from) / 50 > 30 ? ks.sort((a, b) => a - b) : Array.from({ length: (to - from) / 50 + 1 }, (_, i) => from + 50 * i);
    blocks.push({ kind: "heading", text: t_("When they were born") }, { kind: "bars", rows: rows.map((k) => ({ label: `${k}–${k + 49}`, value: when.get(k) ?? 0, text: String(when.get(k) ?? 0) })) });
  }
  if (v.where && where.size) {
    const rows = [...where].map(([id, p]) => ({ name: placeChain(t, id).join(", "), n: p.people.size, years: p.years.length ? span(Math.min(...p.years), Math.max(...p.years)) : "" })).sort((a, b) => b.n - a.n || compareText(a.name, b.name));
    blocks.push({ kind: "heading", text: t_("Where they are found") }, { kind: "table", look: "list", widths: [6, 2, 2], head: [t_("Place"), t_("People"), t_("Years")], rows: rows.slice(0, PLACES).map((r): Cell[] => [[{ text: r.name }], [{ text: String(r.n) }], [{ text: r.years }]]) });
    if (rows.length > PLACES) blocks.push({ kind: "lines", lines: [{ text: tn(rows.length - PLACES, "and {n} more place", "and {n} more places"), look: "soft" }] });
  }

  const table = (list: Id[]): Block => ({
    kind: "table", look: "list", widths: [5, 4, 4, ...(v.parents ? [4] : [])], head: [t_("Name"), t_("Born"), t_("Died"), ...(v.parents ? [t_("Parents")] : [])],
    rows: list.map((id): Cell[] => [[{ text: m.name(id), look: "strong" }], m.vital(id, "birth"), m.vital(id, "death"), ...(v.parents ? [[{ text: listOf(parentsOf(t, m.ix, id).map((x) => m.name(x))) }]] : [])]),
  });
  if (v.by || !ids.length) blocks.push(...(ids.length ? [{ kind: "heading" as const, text: t_("People") }, table(ids)] : [{ kind: "lines" as const, lines: [{ text: t_("No one with that name can be shown.") }] }]));
  else {
    // branches: parents, children, brothers, sisters and couples with the name
    const branch = new Map<Id, Id[]>();
    for (const start of ids) {
      if (branch.has(start)) continue;
      const all = [start];
      branch.set(start, all);
      for (const id of all) for (const fid of [...(m.ix.parentFamilies.get(id) ?? []), ...(m.ix.partnerFamilies.get(id) ?? [])]) {
        const f = t.families.get(fid)!;
        for (const x of [f.fatherId, f.motherId, ...f.children.map((c) => c.personId)]) if (x && mine.has(x) && !branch.has(x)) { branch.set(x, all); all.push(x); }
      }
    }
    const groups = [...new Set(branch.values())], alone = groups.filter((g) => g.length === 1).flat();
    for (const g of groups.filter((x) => x.length > 1).sort((a, b) => b.length - a.length)) {
      g.sort(byBirth);
      blocks.push({ kind: "heading", text: t_("The family of {name}", { name: m.name(g[0]!) }), soft: tn(g.length, "{n} person", "{n} people") }, table(g));
    }
    if (alone.length) blocks.push({ kind: "heading", text: alone.length < ids.length ? t_("Not connected to others with the name") : t_("People"), soft: tn(alone.length, "{n} person", "{n} people") }, table(alone));
  }
  return {
    title: asked.split(/[,;]/).map((s) => s.trim()).filter(Boolean).join(", "), soft: first <= last ? span(first, last) : "",
    lead: [{ text: tn(ids.length, "{n} person", "{n} people"), look: "soft" }], blocks, sources: m.sources, leftOut: m.leftOut(false),
  };
}
