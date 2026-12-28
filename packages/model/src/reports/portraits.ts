// Portraits: a page or more about each of some people, with a large photo,
// their biography and notes, their families and photos. A chapter of a book.

import { relationLabel } from "../labels";
import { t as t_, lower } from "../words";
import type { TreeIndex } from "../index-tree";
import type { Id, Tree } from "../tree";
import type { Block, Cell, Line, ReportDoc } from "./doc";
import { couple, facts, notes } from "./lines";
import { caption, listed, ReportMaker, word, type ReportLiving, type ReportParts } from "./maker";
import { personPeople } from "./person";

export interface PortraitValues { every: boolean; /** How many photos besides the portrait. */ photos: number; /** Everyone starts on a new page. */ apart: boolean }

/** Told in the lines by the photo, so not again among all the facts. */
const TOLD = new Set(["birth", "death", "occupation"]);

export function portraitsReport(t: Tree, ix: TreeIndex, people: Id[], living: ReportLiving, parts: ReportParts, v: PortraitValues, livingAge?: number, year?: number): ReportDoc {
  const who = people.filter((id) => t.persons.has(id)), blocks: Block[] = [];
  const m = new ReportMaker(t, ix, who.flatMap((id) => personPeople(t, ix, id)), living, parts, livingAge, year);
  who.forEach((id, i) => {
    const p = m.profile(id), hidden = m.hidden.has(id), photo = m.portrait(id), lines: Line[] = facts(m, id, false);
    m.mention([id], `h${blocks.length}`);
    // someone who may not be named is not to be known by their family either
    const nameless = hidden && living === "none";
    for (const up of nameless ? [] : p.parents) {
      const both = [up.father, up.mother].flatMap((x) => (x ? [x.id] : [])), rel = up.relation?.split(" / ").find((r) => r && r !== relationLabel("birth"));
      const of = listed(both.map((x) => m.name(x)));
      if (both.length) lines.push({ anchor: m.mention(both), text: word(p.sex, t_("Son of {parents}", { parents: of }), t_("Daughter of {parents}", { parents: of }), t_("Child of {parents}", { parents: of })) + (rel ? ` (${lower(rel)})` : "") });
    }
    for (const f of nameless ? [] : p.families) lines.push(...couple(m, id, f.familyId, f.partner?.id));
    blocks.push({ kind: "portrait", name: m.name(id), soft: hidden ? "" : p.person.years, photo, lines, ...(v.apart && i > 0 && { apart: true }) }, ...notes(m, id));

    const more = v.every && !hidden ? p.events.filter((e) => e.kind === "own" && (!TOLD.has(e.type) || !!e.role)) : [];
    if (more.length) blocks.push({ kind: "lines", lines: [{ text: t_("More about the life"), look: "strong" }] }, { kind: "table", look: "facts", rows: m.factRows(p, more) });
    for (const f of p.families) {
      if (nameless || !f.children.length) continue;
      const rows = f.children.map((c): Cell[] => [[], [{ text: m.name(c.id), look: "strong", anchor: m.mention([c.id]) }, { text: c.relation ? lower(c.relation) : "", look: "soft" }], m.vital(c.id, "birth"), m.vital(c.id, "death")]);
      blocks.push({ kind: "table", look: "grid", head: ["", f.partner ? t_("Children with {name}", { name: m.name(f.partner.id) }) : t_("Children"), t_("Born"), t_("Died")], rows });
    }
    // the photo the portrait is cut from can still show the others in it
    const photos = p.media.filter((x) => m.isPicture(x.id) && (x.id !== photo?.mediaId || !!photo.region)).slice(0, v.photos);
    if (photos.length) blocks.push({ kind: "photos", items: photos.map((x) => ({ mediaId: x.id, caption: [caption(x.title), x.date].filter(Boolean).join(", ") })) });
  });
  return { title: t_("Portraits"), lead: [], blocks, sources: m.sources, mentions: m.mentions, leftOut: m.leftOut() };
}
