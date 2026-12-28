// The person report: everything about one person, to print.

import { relationLabel } from "../labels";
import { listOf } from "../join";
import { t as t_, lower } from "../words";
import { holders, linkLabel } from "../parts";
import { notesOf } from "../profile";
import { notePlain } from "../richtext";
import type { TreeIndex } from "../index-tree";
import type { Id, Tree } from "../tree";
import type { Block, Cell, Line, ReportDoc } from "./doc";
import { caption, word, type ReportMaker } from "./maker";

/** Everyone named in it: parents, brothers and sisters (half ones too), partners and their parents, children, who took part in the facts, and people who aren't family. */
export function personPeople(t: Tree, ix: TreeIndex, id: Id): Id[] {
  const out: (Id | undefined)[] = [id];
  const family = (fid: Id) => { const f = t.families.get(fid)!; return { partners: [f.fatherId, f.motherId], children: f.children.map((c) => c.personId) }; };
  for (const fid of ix.parentFamilies.get(id) ?? []) {
    const f = family(fid);
    out.push(...f.partners, ...f.children);
    for (const p of f.partners) if (p) for (const o of ix.partnerFamilies.get(p) ?? []) out.push(...family(o).children);
  }
  for (const fid of ix.partnerFamilies.get(id) ?? []) {
    const f = family(fid);
    out.push(...f.partners, ...f.children);
    for (const p of f.partners) if (p && p !== id) for (const o of ix.parentFamilies.get(p) ?? []) out.push(...family(o).partners);
  }
  const p = t.persons.get(id);
  for (const r of [...(p?.eventRefs ?? []), ...(ix.partnerFamilies.get(id) ?? []).flatMap((fid) => t.families.get(fid)!.eventRefs)]) {
    const h = holders(t, ix, r.eventId);
    // a wedding comes with its couple
    out.push(...h.others.map((o) => o.id), ...h.main.flatMap((m) => (m.c === "persons" ? [m.id] : family(m.id).partners)));
  }
  out.push(...(p?.links ?? []).map((l) => l.personId), ...(ix.usedBy.get(id) ?? []).flatMap((u) => (u.field === "links" ? [u.id] : [])));
  return out.filter((x): x is Id => !!x);
}

export function personReport(m: ReportMaker, id: Id): ReportDoc {
  const p = m.profile(id), blocks: Block[] = [];
  const heading = (text: string, soft?: string) => blocks.push({ kind: "heading", text, soft });
  const who = (x: Id, soft = ""): Cell => [{ text: m.name(x), look: "strong", anchor: m.mention([x]) }, ...(soft ? [{ text: soft, look: "soft" as const }] : [])];
  const row = (rel: string, x: Id): Cell[] => [[{ text: rel }], who(x), m.vital(x, "birth"), m.vital(x, "death")];
  // the person's own sources first: they have the lowest numbers
  m.mention([id], "");
  const own = m.citesOf(p, p.cites), nameCites = m.citesOf(p, p.names[0]?.cites ?? []);

  if (p.biography) { heading(t_("Life")); blocks.push({ kind: "note", html: p.biography.html }); }

  const facts = p.events.filter((e) => e.kind !== "relative");
  if (facts.length) { heading(t_("Facts")); blocks.push({ kind: "table", look: "facts", rows: m.factRows(p, facts) }); }

  for (const f of p.parents) {
    const [fr, mr] = (f.relation ?? "").split(" / ").map((r) => (r && r !== relationLabel("birth") ? ` (${lower(r)})` : ""));
    const rows: Cell[][] = [];
    if (f.father) rows.push(row(word(f.father.sex, t_("Father"), t_("Mother"), t_("Parent")) + (fr ?? ""), f.father.id));
    if (f.mother) rows.push(row(word(f.mother.sex, t_("Father"), t_("Mother"), t_("Parent")) + (mr ?? ""), f.mother.id));
    for (const s of f.siblings) rows.push(row(word(s.sex, t_("Brother"), t_("Sister"), t_("Sibling")), s.id));
    for (const s of f.halfSiblings ?? []) rows.push(row(word(s.sex, t_("Half-brother"), t_("Half-sister"), t_("Half-sibling")), s.id));
    if (!rows.length) continue;
    heading(rows.length > (f.father ? 1 : 0) + (f.mother ? 1 : 0) ? t_("Parents, brothers and sisters") : t_("Parents"));
    blocks.push({ kind: "table", look: "grid", head: ["", t_("Name"), t_("Born"), t_("Died")], rows });
  }

  for (const f of p.families) {
    const cites = m.cite(m.tree.families.get(f.familyId)?.citationIds);
    heading(f.partner ? t_("Family with {name}", { name: m.name(f.partner.id) }) : t_("Children"), f.partner && !m.hidden.has(f.partner.id) ? f.partner.years : "");
    const lines: Line[] = [];
    if (f.partner) {
      m.mention([f.partner.id], `h${blocks.length - 1}`);
      const say = (label: string, c: Cell) => { if (c.length && !m.hidden.has(f.partner!.id)) lines.push({ text: `${label} ${c.map((l) => l.text).filter(Boolean).join(", ")}`, cites: c.flatMap((l) => l.cites ?? []) }); };
      say(t_("Born"), m.vital(f.partner.id, "birth"));
      say(t_("Died"), m.vital(f.partner.id, "death"));
      const up = m.profile(f.partner.id).parents[0], ps = [up?.father, up?.mother].flatMap((x) => (x ? [m.name(x.id)] : []));
      if (ps.length) lines.push({ text: word(f.partner.sex, t_("Son of {parents}", { parents: listOf(ps) }), t_("Daughter of {parents}", { parents: listOf(ps) }), t_("Child of {parents}", { parents: listOf(ps) })) });
    }
    if (cites.length) lines.push({ text: t_("This family"), cites });
    if (lines.length) blocks.push({ kind: "lines", lines });
    if (f.children.length) blocks.push({ kind: "table", look: "grid", head: ["", t_("Child"), t_("Born"), t_("Died")], rows: f.children.map((c, i) => [[{ text: String(i + 1) }], who(c.id, c.relation && lower(c.relation)), m.vital(c.id, "birth"), m.vital(c.id, "death")]) });
    blocks.push(...m.notes(notesOf(m.tree, m.tree.families.get(f.familyId)?.noteIds)));
  }

  if (p.links.length) {
    heading(t_("Other people"));
    blocks.push({ kind: "table", look: "facts", rows: p.links.map((l): Cell[] => [[{ text: linkLabel(l), cites: m.citesOf(p, l.cites) }],
      [...who(l.person.id, m.hidden.has(l.person.id) ? "" : l.person.years), ...l.notes.map((n) => ({ text: notePlain(n.html) })).filter((x) => x.text)]]) });
  }

  const more: Cell[][] = [
    ...p.names.slice(1).map((n): Cell[] => [[{ text: n.type }], [{ text: [n.full, n.date].filter(Boolean).join(", "), cites: m.citesOf(p, n.cites) }]]),
    ...p.names.slice(0, 1).flatMap((n): Cell[][] => [[t_("Called"), n.call], [t_("Nickname"), n.nickname]].flatMap(([k, v]) => (v ? [[[{ text: k! }], [{ text: v }]]] : []))),
    ...p.attributes.map((a): Cell[] => [[{ text: a.type }], [{ text: a.value, cites: m.citesOf(p, a.cites) }]]),
  ];
  if (more.length) { heading(t_("Names and details")); blocks.push({ kind: "table", look: "facts", rows: more }); }

  const notes = m.notes(p.notes);
  if (notes.length) { heading(t_("Notes")); blocks.push(...notes); }

  const pictures = p.media.filter((x) => m.isPicture(x.id)), papers = p.media.filter((x) => !m.isPicture(x.id));
  if (pictures.length) { heading(t_("Photos")); blocks.push({ kind: "photos", items: pictures.map((x) => ({ mediaId: x.id, caption: [caption(x.title), x.date].filter(Boolean).join(", ") })) }); }
  if (papers.length) { heading(t_("Documents")); blocks.push({ kind: "lines", lines: papers.map((x) => ({ text: [x.title ?? t_("Untitled"), x.date].filter(Boolean).join(", ") })) }); }

  const lead: Line[] = [];
  if (nameCites.length || own.length) lead.push({ text: t_("Sources for the person and the name"), look: "soft", cites: [...new Set([...own, ...nameCites])].sort((a, b) => a - b) });
  if (m.hidden.has(id)) lead.push({ text: t_("Details are not shown."), look: "soft" });
  return { title: m.name(id), soft: m.hidden.has(id) ? "" : p.person.years, photo: m.portrait(id), lead, blocks, sources: m.sources, mentions: m.mentions, leftOut: m.leftOut() };
}
