// The sources, and what is known from each: of the whole tree, of one person
// or of the ancestors; or one source alone.

import { dateText } from "../dates";
import type { TreeIndex, UsedBy } from "../index-tree";
import { compareText } from "../locale";
import { holders } from "../parts";
import { notesOf } from "../profile";
import { notePlain } from "../richtext";
import { useOf } from "../sources";
import { t as t_, tn } from "../words";
import type { Citation, Id, Tree } from "../tree";
import type { Block, Cell, Line, ReportDoc } from "./doc";
import { ancestorPeople } from "./lines";
import type { ReportMaker } from "./maker";

const citationsOf = (t: Tree, ix: TreeIndex, source: Id) => (ix.usedBy.get(source) ?? []).flatMap((u) => (u.collection === "citations" ? t.citations.get(u.id) ?? [] : []));
/** Whom something cited is about. */
function owners(t: Tree, ix: TreeIndex, u: UsedBy): Id[] {
  const couple = (f: Id) => { const x = t.families.get(f), ps = [x?.fatherId, x?.motherId].filter((y): y is Id => !!y); return ps.length ? ps : x?.children.map((c) => c.personId) ?? []; };
  return u.collection === "persons" ? [u.id] : u.collection === "families" ? couple(u.id) : u.collection === "events" ? holders(t, ix, u.id).main.flatMap((x) => (x.c === "persons" ? [x.id] : couple(x.id))) : [];
}
const chosen = (t: Tree, ix: TreeIndex, person: Id, who: number): Id[] | undefined => (who === 1 ? [person] : who === 2 ? ancestorPeople(t, ix, person, 0, false) : undefined);

export function sourcePeople(t: Tree, ix: TreeIndex, person: Id, source: Id | undefined, v: Record<string, number>): Id[] {
  const who = chosen(t, ix, person, v.who!), around = (id: Id) => [id, ...(ix.partnerFamilies.get(id) ?? []).flatMap((f) => [t.families.get(f)!.fatherId, t.families.get(f)!.motherId]).filter((x): x is Id => !!x)];
  if (who) return who.flatMap(around);
  return source ? citationsOf(t, ix, source).flatMap((c) => (ix.usedBy.get(c.id) ?? []).flatMap((u) => owners(t, ix, u))) : [...t.persons.keys()];
}

export function sourcesReport(m: ReportMaker, person: Id, source: Id | undefined, v: Record<string, number>): ReportDoc {
  const t = m.tree, blocks: Block[] = [], who = chosen(t, m.ix, person, v.who!), mine = who && new Set(who);
  let shown = 0, all = 0;
  const uses = (c: Citation): Line[] => (m.ix.usedBy.get(c.id) ?? []).filter((u) => !mine || owners(t, m.ix, u).some((id) => mine.has(id))).map((u) => {
    const e = u.collection === "events" ? t.events.get(u.id) : undefined, date = e && dateText(e.date), place = e?.placeId && t.places.get(e.placeId)?.name;
    return { text: [useOf(t, m.ix, u).label, date, place].filter(Boolean).join(", ") };
  });
  const list = (source ? [t.sources.get(source)] : [...t.sources.values()]).flatMap((s) => (s ? [s] : [])).sort((a, b) => compareText(a.title, b.title));
  for (const s of list) {
    // the same place in the source may be cited many times over
    const rows = new Map<string, { page: string; where: Line[]; facts: Map<string, Line> }>();
    for (const c of citationsOf(t, m.ix, s.id)) {
      const facts = uses(c);
      if (!facts.length) continue;
      const page = notePlain(c.page ?? ""), text = v.texts && c.text ? notePlain(c.text) : "", date = dateText(c.date), key = JSON.stringify([page, date, text]);
      let r = rows.get(key);
      if (!r) rows.set(key, (r = { page, facts: new Map(), where: [{ text: page || t_("No page or entry given"), look: page ? "strong" : "soft" }, ...[date, text].filter(Boolean).map((x) => ({ text: x, look: "soft" as const }))] }));
      for (const f of facts) r.facts.set(f.text, f);
    }
    if (!rows.size) continue;
    const n = [...rows.values()].reduce((x, r) => x + r.facts.size, 0), repo = s.repositoryRefs[0], held = repo && t.repositories.get(repo.repositoryId);
    shown++; all += n;
    if (!source) blocks.push({ kind: "heading", text: notePlain(s.title) || t_("(untitled source)"), soft: tn(n, "{n} fact", "{n} facts") });
    const about: Line[] = [s.author, s.pubInfo, held && [held.name, repo!.callNumber].filter(Boolean).join(", "), v.texts ? s.text : ""].map((x) => notePlain(x ?? "")).filter(Boolean).map((text) => ({ text, look: "soft" }));
    if (about.length) blocks.push({ kind: "lines", lines: about });
    if (v.notes) blocks.push(...m.notes(notesOf(t, s.noteIds)));
    if (v.facts) blocks.push({ kind: "table", look: "list", widths: [2, 3], head: [t_("Where in the source"), t_("What is known from it")], rows: [...rows.values()].sort((a, b) => Number(!a.page) - Number(!b.page) || compareText(a.page, b.page)).map((r): Cell[] => [r.where, [...r.facts.values()].sort((a, b) => compareText(a.text, b.text))]) });
  }
  if (!shown) blocks.push({ kind: "lines", lines: [{ text: t_("No sources to show with these choices.") }] });
  const one = source ? t.sources.get(source) : undefined, name = who ? m.name(person) : "";
  return {
    title: one && shown ? notePlain(one.title) || t_("(untitled source)") : name || t_("The whole tree"),
    lead: [
      ...(one && shown && name ? [{ text: name }] : []), ...(v.who === 2 ? [{ text: t_("With all the ancestors") }] : []),
      ...(shown ? [{ text: one ? tn(all, "{n} fact", "{n} facts") : `${tn(shown, "{n} source", "{n} sources")}, ${tn(all, "{n} fact", "{n} facts")}`, look: "soft" as const }] : []),
    ],
    blocks, sources: [], leftOut: m.leftOut(false),
  };
}
