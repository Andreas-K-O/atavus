// Facts of many people in one table: when, what, and who it happened to.

import { ageAt, dateText } from "../dates";
import { listOf } from "../join";
import { eventLabel, keptWord } from "../labels";
import { notesOf } from "../profile";
import { notePlain } from "../richtext";
import { t as t_ } from "../words";
import type { Event, Id } from "../tree";
import type { Cell, Line } from "./doc";
import { word, type ReportMaker } from "./maker";

export const BIRTH: ReadonlySet<string> = new Set(["birth", "christening", "baptism"]);
const DEATH = new Set(["death", "burial", "cremation"]);
export const kindOf = (e: Event) => (BIRTH.has(e.type) ? "births" : DEATH.has(e.type) ? "deaths" : e.type === "marriage" ? "weddings" : "others");

/** years: after the names. parents: of those born. ages: at everything, not only at death. */
export function factRow(m: ReportMaker, e: Event, people: Id[], show: { where: string; notes: boolean; years?: boolean; parents?: boolean; ages?: boolean }): Cell[] {
  const t = m.tree, born = BIRTH.has(e.type), id = people[0]!;
  const lines: Line[] = [{ text: listOf(people.map((x) => { const y = show.years && !born ? m.years(x) : ""; return y ? `${m.name(x)} (${y})` : m.name(x); })), look: "strong" }];
  if (born && show.parents) {
    const f = t.families.get(m.ix.parentFamilies.get(id)?.[0] ?? ""), ps = [f?.fatherId, f?.motherId].filter((x): x is Id => !!x).map((x) => m.name(x));
    if (ps.length) lines.push({ text: word(m.person(id).sex, t_("Son of {parents}", { parents: listOf(ps) }), t_("Daughter of {parents}", { parents: listOf(ps) }), t_("Child of {parents}", { parents: listOf(ps) })) });
  }
  const age = e.type === "death" || (show.ages && !born && people.length === 1 && kindOf(e) !== "deaths") ? ageAt(m.first(id, "birth")?.date, e.date) : undefined;
  if (age && /\d/.test(age)) lines.push({ text: t_("aged {age}", { age: age.replace(/^(\d+)y$/, "$1") }) });
  for (const text of [e.description, e.cause && t_("Cause: {cause}", { cause: notePlain(e.cause) }), e.agency, ...(e.attributes ?? []).map((a) => `${keptWord(a.type)}: ${a.value}`)]) if (text) lines.push({ text: notePlain(text) });
  if (show.where) lines.push({ text: show.where, look: "soft" });
  if (show.notes) for (const n of notesOf(t, e.noteIds)) { const text = notePlain(n.html); if (text) lines.push({ text, look: "soft" }); }
  return [[{ text: dateText(e.date) }], [{ text: eventLabel(e), look: "strong", cites: m.cite(e.citationIds) }], lines];
}
