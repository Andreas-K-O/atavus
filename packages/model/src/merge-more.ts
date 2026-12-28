// Merging two families, and merging two sources. Like merging two people:
// everything of the one that goes moves to the one that stays, nothing is
// thrown away without a choice, and it is one change with one undo.

import { say, t as t_, msg, did, type Marked } from "./words";
import { dateText } from "./dates";
import { dropIfUnused, EditError, personName, type Tx } from "./edit";
import { placeChain, type TreeIndex } from "./index-tree";
import { eventLabel, familyTypeLabel } from "./labels";
import { mergeAnnotations, mergeFamily, repoint } from "./merge";
import { same } from "./same";
import { newId, type Citation, type Family, type FamilyType, type Id, type Note, type Person, type Source, type Tree } from "./tree";

export type FamilyMergeCommand = {
  cmd: "family.merge";
  keepId: Id;
  mergeId: Id;
  /** Married, unmarried, …; default: keep's, or the other's when keep's is not known. */
  type?: FamilyType;
  /** Facts (event ids) of either family to leave out. */
  dropEventIds?: Id[];
};
/** Fields of a source that can come from either. */
export const SOURCE_FIELDS = ["title", "author", "pubInfo", "abbrev", "text"] as const;
export type SourceField = (typeof SOURCE_FIELDS)[number];
export type SourceMergeCommand = {
  cmd: "source.merge";
  keepId: Id;
  mergeId: Id;
  /** Fields to take from the one that goes, where both have one. What is not taken is kept in a note. */
  take?: SourceField[];
};

const quote = (s: string) => `“${s}”`;
const partnersOf = (f: { fatherId?: Id; motherId?: Id }) => [f.fatherId, f.motherId].filter((x): x is Id => !!x);

// ---------------------------------------------------------------- families

/** Why two families can't be one; undefined when they can. For the graph in the browser and for the tree. */
export function familiesApart(a: { partners: Id[]; children: Id[] }, b: { partners: Id[]; children: Id[] }): "partners" | "children" | undefined {
  const partners = new Set([...a.partners, ...b.partners]);
  if (partners.size > 2) return "partners";
  return [...a.children, ...b.children].some((c) => partners.has(c)) ? "children" : undefined;
}

export function familyMerge(tx: Tx, c: FamilyMergeCommand): string {
  if (c.keepId === c.mergeId) throw new EditError(t_("Choose two different families."));
  const keep = tx.get<Family>("families", c.keepId, "family"), from = tx.get<Family>("families", c.mergeId, "family");
  const name = (id: Id) => { const p = tx.peek<Person>("persons", id); return p ? personName(p) : "someone"; };
  const side = (f: Family) => ({ partners: partnersOf(f), children: f.children.map((x) => x.personId) }), why = familiesApart(side(keep), side(from));
  if (why === "partners") {
    const [x, y] = [partnersOf(keep).find((p) => !partnersOf(from).includes(p))!, partnersOf(from).find((p) => !partnersOf(keep).includes(p))!];
    throw new EditError(t_("{name} and {name2} are two people, so these are two families. If they are the same person, merge the two people first.", { name: name(x), name2: name(y) }));
  }
  if (why) throw new EditError(t_("Someone would become their own parent, so these can't be one family."));
  const all = [...new Set([...partnersOf(keep), ...partnersOf(from)])];
  if (all.length === 2 && all.some((p, i) => tx.familiesOf(p, "child").some((f) => partnersOf(tx.peek<Family>("families", f)!).includes(all[1 - i]!)))) {
    throw new EditError(t_("{name} and {name2} are parent and child, so they can't be a couple.", { name: name(all[0]!), name2: name(all[1]!) }));
  }
  if (c.type !== undefined && !["married", "unmarried", "civil", "unknown"].includes(c.type)) throw new EditError(t_("Unknown kind of partnership."));

  // the partner only the other family has takes the free place, their own when it is free
  for (const as of ["fatherId", "motherId"] as const) {
    const id = from[as];
    if (!id || partnersOf(keep).includes(id)) continue;
    if (!keep[as]) keep[as] = id; else keep[as === "fatherId" ? "motherId" : "fatherId"] = id;
  }
  const drop = new Set(c.dropEventIds ?? []);
  keep.eventRefs = keep.eventRefs.filter((r) => !drop.has(r.eventId));
  from.eventRefs = from.eventRefs.filter((r) => !drop.has(r.eventId));
  mergeFamily(tx, keep, from);
  if (c.type) keep.type = c.type;
  for (const id of drop) dropIfUnused(tx, "events", id);
  return did("Merged two families of {whose}", { whose: all.length ? all.map(name).join(" and ") : did("unknown parents") });
}

export interface FamilySide {
  id: Id; type: FamilyType; typeLabel: string;
  partners: { id: Id; name: string }[]; children: { id: Id; name: string }[];
  events: { id: Id; label: string; date: string; place?: string; description?: string }[];
  notes: number; sources: number; photos: number;
}
/** What a family has, to compare it with another. */
export function familySide(t: Tree, _ix: TreeIndex, id: Id): FamilySide | undefined {
  const f = t.families.get(id);
  if (!f) return undefined;
  const who = (pid: Id) => { const p = t.persons.get(pid); return { id: pid, name: p ? personName(p) : "unknown" }; };
  return {
    id, type: f.type, typeLabel: familyTypeLabel(f.type), partners: partnersOf(f).map(who), children: f.children.map((c) => who(c.personId)),
    events: f.eventRefs.flatMap((r) => { const e = t.events.get(r.eventId); return e ? [{ id: e.id, label: eventLabel(e), date: dateText(e.date), ...(e.placeId && { place: placeChain(t, e.placeId).join(", ") }), ...(e.description && { description: e.description }) }] : []; }),
    notes: f.noteIds.length, sources: new Set([...f.citationIds, ...f.eventRefs.flatMap((r) => t.events.get(r.eventId)?.citationIds ?? [])]).size, photos: f.mediaRefs.length,
  };
}

// ---------------------------------------------------------------- sources

const LABEL: Record<SourceField, Marked> = { title: msg("Title"), author: msg("Author"), pubInfo: msg("Publication"), abbrev: msg("Short title"), text: msg("Text") };

export function sourceMerge(tx: Tx, c: SourceMergeCommand): string {
  if (c.keepId === c.mergeId) throw new EditError(t_("Choose two different sources."));
  const keep = tx.get<Source>("sources", c.keepId, "source"), from = tx.get<Source>("sources", c.mergeId, "source");
  const names = [from.title || "(untitled source)", keep.title || "(untitled source)"], take = new Set(c.take ?? []), left: string[] = [];
  for (const f of SOURCE_FIELDS) {
    const mine = keep[f]?.trim(), other = from[f]?.trim();
    if (!other || other === mine) continue;
    if (!mine) { keep[f] = from[f]!; continue; }
    left.push(`${say(LABEL[f])}: ${take.has(f) ? mine : other}`);
    if (take.has(f)) keep[f] = from[f]!;
  }
  if (left.length) {
    const n = tx.create<Note>("notes", { id: newId(), type: t_("Merged source"), format: "plain", text: t_("Also recorded as\n{list}", { list: left.join("\n") }) });
    keep.noteIds.push(n.id);
  }
  for (const r of from.repositoryRefs) {
    const there = keep.repositoryRefs.find((x) => x.repositoryId === r.repositoryId);
    if (!there) keep.repositoryRefs.push(r); else there.callNumber ??= r.callNumber;
  }
  mergeAnnotations(keep, from);
  const moved = tx.usersOf(from.id).filter((u) => u.c === "citations").map((u) => u.id);
  tx.remove("sources", from.id);
  repoint(tx, from.id, keep.id);
  citedOnce(tx, moved, keep);
  return names[0] === names[1] ? did("Merged two records of the source {source}", { source: quote(names[1]!) }) : did("Merged the source {from} into {to}", { from: quote(names[0]!), to: quote(names[1]!) });
}

/**
 * Where one thing now has two citations that say exactly the same, one is
 * enough. Those of other things are left alone. A source can have thousands,
 * so who uses a citation is looked up as it was: that has not changed.
 */
function citedOnce(tx: Tx, moved: Id[], keep: Source) {
  const content = (id: Id) => { const x = tx.peek<Citation>("citations", id); if (!x) return undefined; const { id: _id, changed: _changed, ...rest } = x; return rest; };
  for (const id of moved) {
    const mine = content(id);
    if (!mine) continue;
    const spare = (list: unknown): list is Id[] => Array.isArray(list) && list.includes(id) && list.some((o: Id) => o !== id && same(content(o), mine));
    /** Every list of citations in a record that has this one and its twin. */
    const lists = (x: unknown): Id[][] => !x || typeof x !== "object" ? [] : Object.entries(x).flatMap(([k, v]) => (k === "citationIds" ? (spare(v) ? [v] : []) : lists(v)));
    let cut = false, left = false;
    for (const u of [...(tx.ix.usedBy.get(id) ?? []).map((x) => ({ c: x.collection, id: x.id })), { c: "sources" as const, id: keep.id }]) {
      if (lists(tx.peek(u.c, u.id)).length) { for (const l of lists(tx.get(u.c, u.id))) l.splice(l.indexOf(id), 1); cut = true; }
      left ||= !!JSON.stringify(tx.peek(u.c, u.id) ?? null).includes(`"${id}"`);
    }
    if (!cut || left) continue;
    const gone = tx.peek<Citation>("citations", id)!;
    tx.remove("citations", id);
    for (const n of gone.noteIds) dropIfUnused(tx, "notes", n);
    for (const n of gone.citationIds) dropIfUnused(tx, "citations", n);
  }
}
