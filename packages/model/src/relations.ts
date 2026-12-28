// Edits to who is related to whom: add a relative, connect two
// people already in the tree, take a link away, remove a person, change how a
// child is related to its parents. Families are where these links live
// (Family.fatherId/motherId/children), so every command here comes down to
// putting people into families, or taking them out.
//
// Rules kept by every command:
// - nobody becomes their own ancestor, partner or child;
// - a family left with fewer than two people means nothing any more and goes,
//   with its own events and notes (the change records them, so undo brings
//   them back); people and shared records (places, sources, photos) stay;
// - a person's ordering hints (preferred parents, order of families) never
//   point at a family they are no longer in.

import { t as t_, did } from "./words";
import { dropIfUnused, EditError, personName, run, str, type EditCommand, type PlaceInput, type Tx } from "./edit";
import { dropLinks } from "./links";
import { mapRefs } from "./refs";
import { citeAll, type CiteInput } from "./sources";
import { newId, type ChildRef, type ChildRelation, type Collection, type Family, type FamilyType, type Id, type Person, type Sex } from "./tree";

export type Relation = "father" | "mother" | "parent" | "partner" | "child" | "sibling";
export const RELATIONS: Relation[] = ["father", "mother", "parent", "partner", "child", "sibling"];

/** How a new link is made, beyond who and as what. */
export interface LinkOptions {
  /**
   * Adding a child: the child's other parent, anyone in the tree. Goes into the family the
   * two already share, or a new one for them. Not with `familyId`.
   */
  otherParentId?: Id;
  /**
   * How the child is related: for a child or sibling, to both parents of the family it goes
   * into; for a parent, to that parent. Left out = birth.
   */
  rel?: ChildRelation;
}

/** The quick-add form: the basics only; everything else goes on the profile. */
export interface NewPersonInput {
  given?: string;
  surname?: string;
  sex: Sex;
  birthDate?: string;
  birthPlace?: PlaceInput;
  deathDate?: string;
  deathPlace?: PlaceInput;
  /** Living or deceased, as the user said; left out = worked out from the dates. */
  living?: boolean;
  /** Where this is from: put on the birth and death made here; without those, on the person. */
  cites?: CiteInput[];
}

const CHILD_RELATIONS: ChildRelation[] = ["birth", "adopted", "step", "foster", "sponsored", "unknown"];
const FAMILY_TYPES: FamilyType[] = ["married", "unmarried", "civil", "unknown"];
const SEXES: Sex[] = ["M", "F", "U", "X"];

const word = (sex: Sex | undefined, m: string, f: string, u: string) => (sex === "M" ? m : sex === "F" ? f : u);

const hasAlready = (as: string, values: { name: string; other: string }) => (as === "parent" ? t_("{name} already has two parents here ({other}). Take that link away first, or add other parents.", values)
  : as === "father" ? t_("{name} already has a father here ({other}). Take that link away first, or add other parents.", values) : t_("{name} already has a mother here ({other}). Take that link away first, or add other parents.", values));
/** "father", "daughter", "partner", … for a person of this sex in this relation. */
export function relationWord(as: Relation, sex: Sex | undefined): string {
  switch (as) {
    case "father": case "mother": case "parent": return word(sex, "father", "mother", "parent");
    case "partner": return "partner";
    case "child": return word(sex, "son", "daughter", "child");
    case "sibling": return word(sex, "brother", "sister", "sibling");
  }
}

const nameOf = (tx: Tx, id: Id | undefined) => personName(tx.peek<Person>("persons", id));

/** "Ola Hansen and Kari Hansen", or one of them, or "unknown parents". */
function coupleName(tx: Tx, f: Family): string {
  const names = [f.fatherId, f.motherId].filter(Boolean).map((id) => nameOf(tx, id));
  return names.length ? names.join(" and ") : did("unknown parents");
}

// ---------------------------------------------------------------- family helpers

/** A new family. Partners go in as father/mother by sex where it tells (a woman second), else in the order given. */
function newFamily(tx: Tx, partners: Id[], children: Id[]): Family {
  const f = tx.create<Family>("families", {
    id: newId(), type: "unknown", children: children.map((personId) => ({ personId })),
    eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [],
  });
  const sex = (id: Id) => tx.peek<Person>("persons", id)?.sex;
  let [a, b] = partners;
  if (a && b && sex(a) === "F" && sex(b) !== "F") [a, b] = [b, a];
  if (a && !b && sex(a) === "F") { f.motherId = a; return f; }
  if (a) f.fatherId = a;
  if (b) f.motherId = b;
  return f;
}

const partnersOf = (f: Family) => [f.fatherId, f.motherId].filter((x): x is Id => !!x);
const inFamily = (f: Family, id: Id) => f.fatherId === id || f.motherId === id || f.children.some((c) => c.personId === id);

/** The person and everyone above them. */
function ancestorsOf(tx: Tx, id: Id): Set<Id> {
  const seen = new Set<Id>([id]);
  const todo = [id];
  while (todo.length) {
    const x = todo.pop()!;
    for (const fid of tx.familiesOf(x, "child")) {
      for (const p of partnersOf(tx.peek<Family>("families", fid)!)) if (!seen.has(p)) { seen.add(p); todo.push(p); }
    }
  }
  return seen;
}

/** Becoming a partner in `f` makes `x` a parent of its children: none of them may be `x` or above `x`. */
function checkParent(tx: Tx, f: Family, x: Id) {
  if (!f.children.length) return;
  const up = ancestorsOf(tx, x);
  const c = f.children.find((ch) => up.has(ch.personId));
  if (c) throw new EditError(c.personId === x
    ? t_("{name} can't be their own parent.", { name: nameOf(tx, x) })
    : t_("{name} descends from {name2}: that would make them their own ancestor.", { name: nameOf(tx, x), name2: nameOf(tx, c.personId) }));
}

/** Becoming a child in `f`: `x` may not be one of its partners or above them. */
function checkChild(tx: Tx, f: Family, x: Id) {
  for (const p of partnersOf(f)) {
    if (p === x) throw new EditError(t_("{name} can't be their own child.", { name: nameOf(tx, x) }));
    if (ancestorsOf(tx, p).has(x)) throw new EditError(t_("{name} descends from {name2}: that would make {name2} their own ancestor.", { name: nameOf(tx, p), name2: nameOf(tx, x) }));
  }
}

function familyFor(tx: Tx, familyId: Id, personId: Id, as: "partner" | "child"): Family {
  const f = tx.get<Family>("families", familyId, "family");
  const ok = as === "partner" ? f.fatherId === personId || f.motherId === personId : f.children.some((c) => c.personId === personId);
  if (!ok) throw new EditError(t_("That family changed meanwhile: reload."));
  return f;
}

/** Make `otherId` the `as` of `anchorId`. Returns the word for the relation ("father", "daughter"). */
function link(tx: Tx, anchorId: Id, as: Relation, otherId: Id, familyId: Id | "new" | undefined, o: LinkOptions = {}): string {
  if (!RELATIONS.includes(as)) throw new EditError(t_("Unknown relation."));
  if (anchorId === otherId) throw new EditError(t_("A person can't be their own relative."));
  if (o.rel !== undefined && !CHILD_RELATIONS.includes(o.rel)) throw new EditError(t_("Unknown kind of relation."));
  if (o.otherParentId !== undefined) {
    if (as !== "child") throw new EditError(t_("Only a child has another parent to choose."));
    if (familyId) throw new EditError(t_("Choose the family or the other parent, not both."));
    if (o.otherParentId === anchorId || o.otherParentId === otherId) throw new EditError(t_("Choose someone else as the other parent."));
    tx.get<Person>("persons", o.otherParentId, "person");
  }
  /** Set the relation on a child's link: one side, or both. */
  const relate = (ref: ChildRef, side?: "fatherRel" | "motherRel") => {
    if (!o.rel || o.rel === "birth") return;
    for (const k of side ? [side] : (["fatherRel", "motherRel"] as const)) ref[k] = o.rel;
  };
  tx.get<Person>("persons", anchorId, "person");
  const other = tx.get<Person>("persons", otherId, "person");
  const already = () => new EditError(t_("{name} is already in that family.", { name: nameOf(tx, otherId) }));

  if (as === "father" || as === "mother" || as === "parent") {
    let f: Family;
    if (familyId === "new") f = newFamily(tx, [], [anchorId]);
    else if (familyId) f = familyFor(tx, familyId, anchorId, "child");
    else {
      const fid = tx.familiesOf(anchorId, "child")[0];
      f = fid ? tx.get<Family>("families", fid) : newFamily(tx, [], [anchorId]);
    }
    if (f.fatherId === otherId || f.motherId === otherId) throw already();
    const slot: "fatherId" | "motherId" = as === "father" ? "fatherId" : as === "mother" ? "motherId"
      : other.sex === "F" ? (f.motherId ? "fatherId" : "motherId") : (f.fatherId ? "motherId" : "fatherId");
    if (f[slot]) {
      throw new EditError(hasAlready(as, { name: nameOf(tx, anchorId), other: nameOf(tx, f[slot]) }));
    }
    if (f.children.some((c) => c.personId === otherId)) throw new EditError(t_("{name} is a child in that family.", { name: nameOf(tx, otherId) }));
    checkParent(tx, f, otherId);
    f[slot] = otherId;
    relate(f.children.find((c) => c.personId === anchorId)!, slot === "fatherId" ? "fatherRel" : "motherRel");
    return relationWord(as, other.sex);
  }

  if (as === "partner") {
    if (o.rel) throw new EditError(t_("Partners have no child relation."));
    let f: Family;
    if (familyId && familyId !== "new") {
      f = familyFor(tx, familyId, anchorId, "partner");
      if (f.fatherId && f.motherId) throw new EditError(t_("That family already has two partners."));
      if (inFamily(f, otherId)) throw already();
      checkParent(tx, f, otherId);
      if (f.fatherId) f.motherId = otherId; else f.fatherId = otherId;
    } else {
      const both = tx.familiesOf(anchorId, "partner").some((fid) => partnersOf(tx.peek<Family>("families", fid)!).includes(otherId));
      if (both) throw new EditError(t_("{name} and {name2} are already partners.", { name: nameOf(tx, otherId), name2: nameOf(tx, anchorId) }));
      newFamily(tx, [anchorId, otherId], []);
    }
    return relationWord(as, other.sex);
  }

  // child or sibling: into a family as a child
  let f: Family;
  if (as === "child") {
    if (o.otherParentId) {
      const op = o.otherParentId;
      const shared = tx.familiesOf(anchorId, "partner").find((fid) => partnersOf(tx.peek<Family>("families", fid)!).includes(op));
      if (shared) f = tx.get<Family>("families", shared);
      else {
        if (ancestorsOf(tx, op).has(anchorId) || ancestorsOf(tx, anchorId).has(op))
          throw new EditError(t_("{name} and {name2} descend one from the other: they can't be a child's two parents.", { name: nameOf(tx, op), name2: nameOf(tx, anchorId) }));
        f = newFamily(tx, [anchorId, op], []);
      }
    } else if (familyId === "new") f = newFamily(tx, [anchorId], []);
    else if (familyId) f = familyFor(tx, familyId, anchorId, "partner");
    else {
      const fams = tx.familiesOf(anchorId, "partner");
      if (fams.length > 1) throw new EditError(t_("Choose which partner the child is with."));
      f = fams[0] ? tx.get<Family>("families", fams[0]) : newFamily(tx, [anchorId], []);
    }
  } else {
    if (familyId === "new") throw new EditError(t_("Siblings share parents: choose them."));
    if (familyId) f = familyFor(tx, familyId, anchorId, "child");
    else {
      const fid = tx.familiesOf(anchorId, "child")[0];
      f = fid ? tx.get<Family>("families", fid) : newFamily(tx, [], [anchorId]); // parents not known yet
    }
  }
  if (inFamily(f, otherId)) throw already();
  checkChild(tx, f, otherId);
  const ref: ChildRef = { personId: otherId };
  relate(ref);
  f.children.push(ref);
  return relationWord(as, other.sex);
}

/** Delete a record, and the events, notes and citations that only it used (places, sources and photos stay). */
function dropRecord(tx: Tx, c: Collection, id: Id) {
  const rec = tx.peek(c, id);
  if (!rec) return;
  tx.remove(c, id);
  const used: [Collection, Id][] = [];
  mapRefs(c, structuredClone(rec), (target, ref) => {
    if (target === "events" || target === "notes" || target === "citations") used.push([target, ref]);
    return ref;
  });
  for (const [t, ref] of used) dropIfUnused(tx, t, ref);
}

/** Forget a family in a person's ordering hints. */
function unhint(tx: Tx, personId: Id, familyId: Id) {
  const p = tx.peek<Person>("persons", personId);
  if (!p || (p.preferredParentFamilyId !== familyId && !p.familyOrder?.includes(familyId))) return;
  const w = tx.get<Person>("persons", personId);
  if (w.preferredParentFamilyId === familyId) delete w.preferredParentFamilyId;
  if (w.familyOrder) {
    w.familyOrder = w.familyOrder.filter((x) => x !== familyId);
    if (!w.familyOrder.length) delete w.familyOrder;
  }
}

/** A family with fewer than two people left goes, with what only it used. Returns true if it went. */
function tidy(tx: Tx, familyId: Id): boolean {
  const f = tx.peek<Family>("families", familyId);
  if (!f) return false;
  const members = [...partnersOf(f), ...f.children.map((c) => c.personId)];
  if (members.length >= 2) return false;
  for (const m of members) unhint(tx, m, familyId);
  dropRecord(tx, "families", familyId);
  return true;
}

/** Take a person out of a family; the family goes if it is left with fewer than two people. */
function takeOut(tx: Tx, f: Family, personId: Id): "partner" | "child" {
  let role: "partner" | "child";
  if (f.fatherId === personId) { delete f.fatherId; role = "partner"; }
  else if (f.motherId === personId) { delete f.motherId; role = "partner"; }
  else {
    const i = f.children.findIndex((c) => c.personId === personId);
    if (i < 0) throw new EditError(t_("That link is not there any more: reload."));
    f.children.splice(i, 1);
    role = "child";
  }
  unhint(tx, personId, f.id);
  tidy(tx, f.id);
  return role;
}

// ---------------------------------------------------------------- commands

type Cmd<K extends EditCommand["cmd"]> = Extract<EditCommand, { cmd: K }>;

/** A new person with the basics, linked to no one yet. */
export function personNew(tx: Tx, n: NewPersonInput): Person {
  const given = str(n.given, t_("Given name"), 300) ?? "";
  const surname = str(n.surname, t_("Surname"), 200);
  if (!given && !surname) throw new EditError(t_("Give a first or last name."));
  if (!SEXES.includes(n.sex)) throw new EditError(t_("Unknown sex."));
  const p = tx.create<Person>("persons", {
    id: newId(), sex: n.sex, names: [{ given, surnames: surname ? [{ name: surname }] : [] }],
    eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [],
  });
  if (typeof n.living === "boolean") p.living = n.living;
  const owner = { kind: "person" as const, id: p.id };
  if (str(n.birthDate, t_("Birth date"), 200) || n.birthPlace) run(tx, { cmd: "event.save", owner, type: "birth", date: n.birthDate, place: n.birthPlace });
  if (str(n.deathDate, t_("Death date"), 200) || n.deathPlace) run(tx, { cmd: "event.save", owner, type: "death", date: n.deathDate, place: n.deathPlace });
  if (n.cites) citeAll(tx, p.eventRefs.length ? p.eventRefs.map((r) => ({ kind: "event" as const, id: r.eventId })) : [owner], n.cites);
  return p;
}

export function personAdd(tx: Tx, c: Cmd<"person.add">): string {
  const p = personNew(tx, c.person ?? ({} as NewPersonInput)), name = personName(p);
  if (!c.relative) return did("Added {name}", { name });
  const r = c.relative;
  const w = link(tx, r.personId, r.as, p.id, r.familyId, r);
  return did("Added {name} as {what} of {whose}", { name, what: `${relWord(r.rel)}${w}`, whose: nameOf(tx, r.personId) });
}

export function relationAdd(tx: Tx, c: Cmd<"relation.add">): string {
  const w = link(tx, c.personId, c.as, c.relativeId, c.familyId, c);
  return did("Linked {name} as {what} of {whose}", { name: nameOf(tx, c.relativeId), what: `${relWord(c.rel)}${w}`, whose: nameOf(tx, c.personId) });
}

/** "adopted ", "step", … before the relation word in labels; nothing for birth. */
const relWord = (r: ChildRelation | undefined) => (!r || r === "birth" ? "" : r === "step" ? "step" : `${r} `);

export function parentsPrefer(tx: Tx, c: Cmd<"parents.prefer">): string {
  const f = familyFor(tx, c.familyId, c.personId, "child");
  const p = tx.get<Person>("persons", c.personId, "person");
  p.preferredParentFamilyId = f.id;
  return did("Made {parents} the main parents of {whose}", { parents: coupleName(tx, f), whose: personName(p) });
}

export function relationRemove(tx: Tx, c: Cmd<"relation.remove">): string {
  const f = tx.get<Family>("families", c.familyId, "family");
  const other = f.fatherId === c.personId ? f.motherId : f.motherId === c.personId ? f.fatherId : undefined;
  const parents = coupleName(tx, f);
  const role = takeOut(tx, f, c.personId);
  const name = nameOf(tx, c.personId);
  if (role === "child") return did("Removed {name} as child of {whose}", { name, whose: parents });
  return other ? did("Unlinked partners {name} and {other}", { name, other: nameOf(tx, other) }) : did("Removed {name} from a family", { name });
}

export function childRelationSet(tx: Tx, c: Cmd<"child.set">): string {
  const f = tx.get<Family>("families", c.familyId, "family");
  const ch = f.children.find((x) => x.personId === c.personId);
  if (!ch) throw new EditError(t_("That link is not there any more: reload."));
  const want = { fatherRel: c.fatherRel, motherRel: c.motherRel };
  if (c.parent) {
    if (f.fatherId === c.parent.id) want.fatherRel = c.parent.rel;
    else if (f.motherId === c.parent.id) want.motherRel = c.parent.rel;
    else throw new EditError(t_("That family changed meanwhile: reload."));
  }
  for (const k of ["fatherRel", "motherRel"] as const) {
    const v = want[k];
    if (v === undefined) continue;
    if (!CHILD_RELATIONS.includes(v)) throw new EditError(t_("Unknown kind of relation."));
    if (v === "birth") delete ch[k]; else ch[k] = v;
  }
  return did("Changed how {name} is related to {whose}", { name: nameOf(tx, c.personId), whose: coupleName(tx, f) });
}

export function childMove(tx: Tx, c: Cmd<"child.move">): string {
  if (c.fromFamilyId === c.toFamilyId) throw new EditError(t_("That is the same family."));
  const from = familyFor(tx, c.fromFamilyId, c.personId, "child");
  const to = tx.get<Family>("families", c.toFamilyId, "family");
  if (inFamily(to, c.personId)) throw new EditError(t_("{name} is already in that family.", { name: nameOf(tx, c.personId) }));
  checkChild(tx, to, c.personId);
  const i = from.children.findIndex((x) => x.personId === c.personId);
  const ref: ChildRef = from.children.splice(i, 1)[0]!;
  to.children.push(ref);
  const p = tx.peek<Person>("persons", c.personId);
  if (p?.preferredParentFamilyId === from.id) tx.get<Person>("persons", c.personId).preferredParentFamilyId = to.id;
  tidy(tx, from.id);
  return did("Moved {name} to be child of {whose}", { name: nameOf(tx, c.personId), whose: coupleName(tx, to) });
}

export function familyUpdate(tx: Tx, c: Cmd<"family.update">): string {
  const f = tx.get<Family>("families", c.familyId, "family");
  if (!FAMILY_TYPES.includes(c.type)) throw new EditError(t_("Unknown kind of partnership."));
  f.type = c.type;
  return did("Changed the partnership of {whose}", { whose: coupleName(tx, f) });
}

export function personRemove(tx: Tx, c: Cmd<"person.remove">): string {
  const p = tx.get<Person>("persons", c.personId, "person");
  const name = personName(p);
  for (const fid of [...tx.familiesOf(p.id, "partner"), ...tx.familiesOf(p.id, "child")]) {
    const f = tx.find<Family>("families", fid);
    if (f && inFamily(f, p.id)) takeOut(tx, f, p.id);
  }
  for (const u of tx.usersOf(p.id)) if (u.c === "persons") dropLinks(tx, tx.get<Person>("persons", u.id), (l) => l.personId === p.id);
  dropRecord(tx, "persons", p.id);
  return did("Removed {name} from the tree", { name });
}
