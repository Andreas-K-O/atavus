// Questions for a relative: what is known about someone's closest family, with
// room to fill in the rest by hand. What is marked private is never in it, not
// even as something to ask about by name.

import { t as t_, msg, say, type Marked } from "../words";
import { listOf } from "../join";
import type { TreeIndex } from "../index-tree";
import type { Event, Id, Tree } from "../tree";
import type { Block, Cell, ReportDoc } from "./doc";
import { word, type ReportMaker } from "./maker";

const couple = (t: Tree, fid?: Id): (Id | undefined)[] => { const f = fid ? t.families.get(fid) : undefined; return [f?.fatherId, f?.motherId]; };
const kids = (t: Tree, fid: Id) => t.families.get(fid)!.children.map((c) => c.personId);

/** Themselves, parents, grandparents, brothers and sisters, partners, children, and the partners and children of those. */
export function questionPeople(t: Tree, ix: TreeIndex, id: Id): Id[] {
  const out = new Set<Id | undefined>([id]), add = (xs: (Id | undefined)[]) => { for (const x of xs) out.add(x); return xs.filter((x): x is Id => !!x); };
  const own = (x: Id) => (ix.partnerFamilies.get(x) ?? []).flatMap((f) => { add(couple(t, f)); return add(kids(t, f)); });
  const near = [...own(id)];
  for (const f of ix.parentFamilies.get(id) ?? []) for (const p of add(couple(t, f))) { near.push(...own(p)); add(couple(t, ix.parentFamilies.get(p)?.[0])); }
  for (const x of new Set(near)) own(x);
  return [...out].filter((x): x is Id => !!x && (x === id || !t.persons.get(x)?.private));
}

const ASK: Marked[] = [
  msg("Where did the family live, and why did they move?"),
  msg("What did they do for a living?"),
  msg("What were the grandparents like, and what did they tell about their own parents?"),
  msg("Which stories are told in the family?"),
  msg("Who has old photos, letters or papers?"),
  msg("Who else may know something?"),
];

export function questionsReport(m: ReportMaker, id: Id, v: Record<string, number>): ReportDoc {
  const t = m.tree, blocks: Block[] = [], room = v.room!, hidden: Cell = [{ text: t_("not shown"), look: "soft" }];
  const heading = (text: string, soft = "") => blocks.push({ kind: "heading", text, soft });
  const open = (fid: Id) => !t.families.get(fid)?.private;
  const label = (text: string): Cell => [{ text, look: "soft" }], text = (s?: string): Cell => (s?.trim() ? [{ text: s.trim() }] : []);
  const event = (e: Event | undefined, asked: string): Cell[] => { const [when = [], where = []] = e ? [m.when(e), m.where(e)] : []; return [label(asked), when, label(t_("Where")), where]; };
  const own = (x: Id, type: Event["type"]) => m.person(x).eventRefs.flatMap((r) => { const e = t.events.get(r.eventId); return r.role === "primary" && e?.type === type && !e.private && !r.private ? [e] : []; });
  const form = (rows: Cell[][]) => blocks.push({ kind: "table", look: "form", rows });

  /** All there is to ask about one person; without one, everything is empty. */
  const person = (x: Id | undefined, dead: boolean) => {
    if (x && m.hidden.has(x)) { form([[label(t_("Name")), text(m.name(x)), label(t_("Born")), hidden]]); return; }
    const n = x ? m.person(x).names[0] : undefined, all = (type: Event["type"], of: (e: Event) => string | undefined) => (x ? listOf([...new Set(own(x, type).map(of).filter((s): s is string => !!s))]) : "");
    form([
      [label(t_("Name")), text(x && m.name(x)), label(t_("Called")), text(n?.call || n?.nickname)],
      event(x ? m.first(x, "birth", true) : undefined, t_("Born")),
      ...(dead || (x && m.first(x, "death", true)) ? [event(x ? m.first(x, "death", true) : undefined, t_("Died"))] : []),
      [label(t_("Occupation")), text(all("occupation", (e) => e.description)), label(t_("Lived at")), text(all("residence", (e) => m.where(e)[0]?.text))],
    ]);
  };
  const wedding = (fid: Id | undefined) => form([event(fid && open(fid) ? t.families.get(fid)!.eventRefs.map((r) => t.events.get(r.eventId)).find((e) => e?.type === "marriage" && !e.private) : undefined, t_("Married"))]);
  /** Known ones on a line each, and empty lines for the rest. */
  const table = (list: Id[]) => blocks.push({
    kind: "table", look: "list", fill: true, widths: [4, 3, 3, 5], head: [t_("Name"), t_("Born"), t_("Died"), t_("Partner and children")],
    rows: [
      ...list.map((x): Cell[] => {
        const with_: Cell = (m.ix.partnerFamilies.get(x) ?? []).filter(open).flatMap((f) => { const p = couple(t, f).find((y) => y && y !== x), c = kids(t, f); return [...(p ? [{ text: m.name(p) }] : []), ...(c.length ? [{ text: listOf(c.map((y) => m.person(y).names[0]?.given || m.name(y))), look: "soft" as const }] : [])]; });
        return [[{ text: m.name(x), look: "strong" }], m.hidden.has(x) ? hidden : m.vital(x, "birth", true), m.vital(x, "death", true), with_];
      }),
      ...Array.from({ length: room }, (): Cell[] => [[], [], [], []]),
    ],
  });
  const title = (known: string, x: Id | undefined) => heading(known, x && !m.hidden.has(x) ? m.years(x, true) : "");

  person(id, false);

  const families = (m.ix.parentFamilies.get(id) ?? []).filter(open), [father, mother] = couple(t, families[0]);
  title(word(father ? m.person(father).sex : "M", t_("Father"), t_("Mother"), t_("Parent")), father); person(father, true);
  title(word(mother ? m.person(mother).sex : "F", t_("Father"), t_("Mother"), t_("Parent")), mother); person(mother, true);
  heading(t_("The parents' wedding")); wedding(families[0]);

  if (v.siblings) {
    const all = new Set(families.flatMap((f) => [...kids(t, f), ...couple(t, f).flatMap((p) => (p ? (m.ix.partnerFamilies.get(p) ?? []).filter(open).flatMap((o) => kids(t, o)) : []))]));
    all.delete(id);
    heading(t_("Brothers and sisters")); table([...all]);
  }
  if (v.partners) {
    const mine = (m.ix.partnerFamilies.get(id) ?? []).filter(open);
    for (const f of mine.length ? mine : [undefined]) {
      const p = f && couple(t, f).find((x) => x && x !== id);
      title(t_("Partner"), p || undefined); person(p || undefined, false); wedding(f);
    }
    heading(t_("Children")); table([...new Set(mine.flatMap((f) => kids(t, f)))]);
  }
  if (v.grandparents) {
    const [ff, fm] = couple(t, father && (m.ix.parentFamilies.get(father) ?? []).find(open)), [mf, mm] = couple(t, mother && (m.ix.parentFamilies.get(mother) ?? []).find(open));
    for (const [name, x] of [[t_("Father's father"), ff], [t_("Father's mother"), fm], [t_("Mother's father"), mf], [t_("Mother's mother"), mm]] as const) { title(name, x); person(x, true); }
  }
  if (v.stories) {
    heading(t_("What you remember"));
    for (const q of ASK) blocks.push({ kind: "write", label: say(q), lines: room });
    blocks.push({ kind: "write", label: t_("Anything else, or something that is wrong here"), lines: room * 2 });
  }
  form([[label(t_("Filled in by")), [], label(t_("Date")), []]]);
  return {
    title: m.name(id), soft: m.years(id, true),
    lead: [{ text: t_("Fill in what you know, and correct what is wrong. A guess is a help too: write “about” in front of it, or a question mark after.") }],
    blocks, sources: [], leftOut: m.leftOut(false),
  };
}
