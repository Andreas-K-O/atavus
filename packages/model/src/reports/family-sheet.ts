// The family group sheet: a couple, their parents and their children.

import { relationLabel } from "../labels";
import { t as t_, lower } from "../words";
import type { TreeIndex } from "../index-tree";
import { notesOf } from "../profile";
import type { Id, Tree } from "../tree";
import type { Block, Cell, ReportDoc } from "./doc";
import { listed, word, type ReportMaker } from "./maker";

const MAIN = new Set(["birth", "christening", "baptism", "occupation", "death", "burial", "cremation"]);

/** The family asked for if the person is in it, else their own first one, else their parents'. */
export function familyFor(ix: TreeIndex, id: Id, asked?: Id): Id | undefined {
  const all = [...(ix.partnerFamilies.get(id) ?? []), ...(ix.parentFamilies.get(id) ?? [])];
  return asked && all.includes(asked) ? asked : all[0];
}

/** Everyone named in it: the couple, their parents and other partners, the children and theirs. */
export function sheetPeople(t: Tree, ix: TreeIndex, fid: Id): Id[] {
  const f = t.families.get(fid)!, out: (Id | undefined)[] = [];
  const partners = (list: Id[] = []) => { for (const x of list) out.push(t.families.get(x)!.fatherId, t.families.get(x)!.motherId); };
  for (const p of [f.fatherId, f.motherId]) if (p) { out.push(p); partners(ix.parentFamilies.get(p)); partners(ix.partnerFamilies.get(p)); }
  for (const c of f.children) { out.push(c.personId); partners(ix.partnerFamilies.get(c.personId)); }
  return out.filter((x): x is Id => !!x);
}

export function familySheet(m: ReportMaker, fid: Id, every: boolean): ReportDoc {
  const f = m.tree.families.get(fid), couple = [f?.fatherId, f?.motherId].filter((x): x is Id => !!x), blocks: Block[] = [];
  const heading = (text: string) => blocks.push({ kind: "heading", text });

  const joint = couple[0] ? m.familyEvents(couple[0], fid) : [];
  if (joint.length) {
    heading(t_("The couple"));
    // ages differ between the two, and who it was with is said in the title
    blocks.push({ kind: "table", look: "facts", rows: m.factRows(m.profile(couple[0]!), joint.map((e) => ({ ...e, relative: undefined, age: undefined }))) });
  }

  for (const id of couple) {
    const p = m.profile(id), hidden = m.hidden.has(id);
    blocks.push({ kind: "heading", text: m.name(id), soft: hidden ? "" : p.person.years, photo: m.portrait(id) });
    m.mention([id], `h${blocks.length - 1}`);
    const rows = m.factRows(p, p.events.filter((e) => e.kind === "own" && (every || (MAIN.has(e.type) && !e.role))));
    for (const up of p.parents) {
      const names = [up.father, up.mother].flatMap((x) => (x ? [{ anchor: m.mention([x.id]), text: [m.name(x.id), x.years && `(${x.years})`].filter(Boolean).join(" ") }] : []));
      const rel = (up.relation ?? "").split(" / ").find((r) => r && r !== relationLabel("birth"));
      if (names.length) rows.push([[], [{ text: rel ? t_("Parents ({rel})", { rel: lower(rel) }) : t_("Parents"), look: "strong" }], names]);
    }
    const others = p.families.filter((x) => x.familyId !== fid && x.partner).map((x) => {
      const e = m.familyEvents(id, x.familyId).find((y) => y.type === "marriage");
      return { anchor: m.mention([x.partner!.id]), text: [m.name(x.partner!.id), e?.date && t_("married {when}", { when: e.date })].filter(Boolean).join(", ") };
    });
    if (others.length) rows.push([[], [{ text: others.length > 1 ? t_("Other partners") : t_("Other partner"), look: "strong" }], others]);
    if (hidden) rows.push([[], [{ text: t_("Details"), look: "strong" }], [{ text: t_("not shown"), look: "soft" }]]);
    if (rows.length) blocks.push({ kind: "table", look: "facts", rows });
  }

  if (f?.children.length) {
    heading(t_("Children"));
    blocks.push({ kind: "table", look: "grid", head: ["", t_("Name"), t_("Born"), t_("Married"), t_("Died")], rows: f.children.map((c, i): Cell[] => {
      const id = c.personId, p = m.profile(id), rel = [c.fatherRel, c.motherRel].find((r) => r && r !== "birth");
      const married = p.families.filter((x) => x.partner).flatMap((x): Cell => {
        const e = m.familyEvents(id, x.familyId).find((y) => y.type === "marriage");
        return [{ text: m.name(x.partner!.id), anchor: m.mention([x.partner!.id]), cites: e ? m.citesOf(p, e.cites) : [] }, { text: [e?.date, e?.place].filter(Boolean).join(", "), look: "soft" as const }].filter((l) => l.text);
      });
      return [[{ text: `${i + 1} ${word(p.sex, t_("Son"), t_("Daughter"), t_("Child"))}` }], [{ text: m.name(id), look: "strong", anchor: m.mention([id]) }, { text: rel ?? "", look: "soft" }], m.vital(id, "birth"), married, m.vital(id, "death")];
    }) });
  }

  const notes = m.notes([...notesOf(m.tree, f?.noteIds), ...couple.flatMap((id) => (every ? m.profile(id).notes : []))]);
  if (notes.length) { heading(t_("Notes")); blocks.push(...notes); }
  const cites = m.cite(f?.citationIds);
  return { title: listed(couple.map((id) => m.name(id))) || t_("A family"), lead: cites.length ? [{ text: t_("Sources for the family"), look: "soft", cites }] : [], blocks, sources: m.sources, mentions: m.mentions, leftOut: m.leftOut() };
}
