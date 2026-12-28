// Lists › Marked private: everything in the tree that others can't see, and
// taking the mark off again. The marks sit on whole records and on parts of
// them: a detail, a link to someone, or (from Gramps) one use of a fact or a
// photo, which is shown here as the fact or the photo itself.

import { did, didN, t as t_ } from "./words";
import { dateText } from "./dates";
import { EditError, setPrivate, type Tx } from "./edit";
import { placeChain, type TreeIndex } from "./index-tree";
import { listOf } from "./join";
import { eventLabel, keptWord } from "./labels";
import { peopleOf, plainOf, recordLabel } from "./lists";
import { linkLabel } from "./parts";
import { COLLECTIONS, type Attribute, type Collection, type Id, type Person, type Tree } from "./tree";

export type MarkedKind = Collection | "details" | "links";
export interface MarkedRow {
  /** Says which mark it is, also for taking it off. */
  id: string;
  kind: MarkedKind;
  /** The record it is on, to open. */
  c: Collection; rec: Id;
  what: string;
  /** Whose it is, or where it is used. */
  on?: string;
  personId?: Id;
}
export type MarkedCommand = { cmd: "private.off"; marks: string[] };

type Step = string | number;
interface Mark { id: string; kind: MarkedKind; c: Collection; rec: Id; /** To the part of the record that is marked. */ path?: Step[] }
interface Part { private?: boolean; attributes?: Attribute[] }
type Holder = Part & { id: Id; eventRefs?: (Part & { eventId: Id })[]; mediaRefs?: (Part & { mediaId: Id })[]; links?: Person["links"] };

function marksOf(t: Tree): Map<string, Mark> {
  const out = new Map<string, Mark>();
  const add = (m: Omit<Mark, "id">, says = "") => { const id = [m.c, m.rec, ...(m.path ?? []), says].join(":"); if (!out.has(id)) out.set(id, { id, ...m }); };
  const record = (c: Collection, id: Id) => { if ((t[c] as Map<Id, unknown>).has(id)) add({ kind: c, c, rec: id }); };
  for (const c of COLLECTIONS) for (const o of t[c].values() as Iterable<Holder>) {
    // what it says is in the id: if it has changed since, the mark stays on
    const details = (list: Attribute[] | undefined, path: Step[]) => list?.forEach((a, i) => { if (a.private) add({ kind: "details", c, rec: o.id, path: [...path, i] }, `${a.type}=${a.value}`); });
    if (o.private) record(c, o.id);
    details(o.attributes, ["attributes"]);
    o.links?.forEach((l, i) => { if (l.private) add({ kind: "links", c, rec: o.id, path: ["links", i] }, `${l.relation}=${l.personId}`); });
    o.eventRefs?.forEach((r, i) => { if (r.private) record("events", r.eventId); details(r.attributes, ["eventRefs", i, "attributes"]); });
    o.mediaRefs?.forEach((r, i) => { if (r.private) record("media", r.mediaId); details(r.attributes, ["mediaRefs", i, "attributes"]); });
  }
  return out;
}
const follow = (o: unknown, path: Step[]) => path.reduce<unknown>((x, k) => (x as Record<Step, unknown> | undefined)?.[k], o);

const START = 120;
export function markedRows(t: Tree, ix: TreeIndex): MarkedRow[] {
  const label = (c: Collection, id: Id) => recordLabel(t, ix, c, id);
  const uses = (id: Id) => {
    const all = [...new Map((ix.usedBy.get(id) ?? []).map((u) => [u.id, u])).values()], shown = all.slice(0, 2).map((u) => label(u.collection, u.id));
    return { on: shown.map((x) => x.label).join(", ") + (all.length > 2 ? "…" : ""), personId: shown.find((x) => x.personId)?.personId };
  };
  const say = ({ kind, c, rec, path }: Mark): Pick<MarkedRow, "what" | "on" | "personId"> => {
    const own = () => { const l = label(c, rec); return { on: l.label, personId: l.personId }; };
    switch (kind) {
      case "details": { const a = follow(t[c].get(rec), path!) as Attribute; return { what: `${keptWord(a.type)}: ${a.value}`, ...own() }; }
      case "links": { const l = follow(t[c].get(rec), path!) as NonNullable<Person["links"]>[number]; return { what: `${linkLabel(l)}: ${label("persons", l.personId).label}`, ...own() }; }
      case "persons": return { what: label(c, rec).label, personId: rec };
      case "families": { const l = label(c, rec); return { what: l.label, personId: l.personId }; }
      case "events": { const e = t.events.get(rec)!, { who } = peopleOf(t, ix, rec); return { what: [eventLabel(e), e.date && dateText(e.date)].filter(Boolean).join(" "), on: listOf(who.slice(0, 2).map((id) => label("persons", id).label)), personId: who[0] }; }
      case "places": return { what: placeChain(t, rec).join(", ") };
      case "sources": return { what: t.sources.get(rec)!.title };
      case "repositories": return { what: t.repositories.get(rec)!.name };
      case "citations": { const x = t.citations.get(rec)!; return { what: [t.sources.get(x.sourceId ?? "")?.title, x.page].filter(Boolean).join(", "), ...uses(rec) }; }
      case "notes": { const text = plainOf(t.notes.get(rec)!).trim(); return { what: text.length > START ? `${text.slice(0, START)}…` : text || t_("(empty)"), ...uses(rec) }; }
      case "media": { const m = t.media.get(rec)!; return { what: m.title ?? m.originalPath.split(/[\\/]/).at(-1)!, ...uses(rec) }; }
    }
  };
  return [...marksOf(t).values()].map((m): MarkedRow => {
    const { what, on, personId } = say(m);
    return { id: m.id, kind: m.kind, c: m.c, rec: m.rec, what, ...(on && { on }), ...(personId && { personId }) };
  });
}

/** Take marks off: from then on everyone who can look sees it. */
export function privateOff(tx: Tx, c: MarkedCommand): string {
  if (!Array.isArray(c.marks) || !c.marks.length || c.marks.length > 100_000) throw new EditError(t_("Bad list."));
  const all = marksOf(tx.t), marks = [...new Set(c.marks)].map((id) => { const m = all.get(id); if (!m) throw new EditError(t_("Something in the list has changed. Look again.")); return m; });
  let one = "";
  for (const m of marks) {
    const o = tx.get<{ id: Id; private?: boolean }>(m.c, m.rec);
    // no link changes here, so the index says who uses it: asking the transaction thousands of times is slow
    if (!m.path) { setPrivate(tx, o, false, () => (tx.ix.usedBy.get(m.rec) ?? []).map((u) => ({ c: u.collection, id: u.id }))); one = recordLabel(tx.t, tx.ix, m.c, m.rec).label; continue; }
    const part = follow(o, m.path) as Part & { type?: string };
    delete part.private;
    one = did("{what} of {whose}", { what: part.type ?? did("a link to someone"), whose: recordLabel(tx.t, tx.ix, m.c, m.rec).label });
  }
  return !marks[1] ? did("{name} is no longer private", { name: one }) : didN(marks.length, "{n} thing is no longer private", "{n} things are no longer private");
}
