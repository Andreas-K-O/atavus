// People and other people who aren't family: who else took part in a fact, and
// links such as neighbour, employer or friend. Neither is ever drawn in the
// tree or on a chart; both show on the profiles of the people they are about.
//
// A link is kept on one of the two, as Gramps does it: "B is A's employer" is
// on A. B's profile shows it from the other side ("Employer of A").

import { t, msg, did } from "./words";
import { dropIfUnused, EditError, personName, str, type EditCommand, type Tx } from "./edit";
import { roleLabel } from "./labels";
import { holdersOf, isMain, isPart, namedPart, partDetail, type NamedPart } from "./parts";
import { personNew, type NewPersonInput } from "./relations";
import { citationSave, type CiteInput } from "./sources";
import { newId, type Event, type EventRef, type EventRole, type Family, type Id, type Note, type Person, type PersonLink } from "./tree";

/** Someone who took part in a fact: a person in the tree, or a name. */
export interface PartInput { personId?: Id; name?: string; role: EventRole; customRole?: string }

export type LinkCommand =
  /** `otherId` (or a new person) is the `relation` of `personId`. `was`: the relation it had, to change a link that is there. */
  | {
      cmd: "link.save"; personId: Id; otherId?: Id; person?: NewPersonInput; relation: string; was?: string;
      /** Plain text; empty takes the note away, left out keeps it. */ note?: string; cites?: CiteInput[];
    }
  | { cmd: "link.remove"; personId: Id; otherId: Id; relation: string };

/** What a link hangs on goes with it. */
function dropParts(tx: Tx, parts: { noteIds?: Id[]; citationIds?: Id[]; attributes?: { noteIds?: Id[]; citationIds?: Id[] }[] }[]) {
  for (const x of parts) {
    for (const id of x.noteIds ?? []) dropIfUnused(tx, "notes", id);
    for (const id of x.citationIds ?? []) dropIfUnused(tx, "citations", id);
    if (x.attributes) dropParts(tx, x.attributes);
  }
}

// ---------------------------------------------------------------- who took part in a fact

/** Everyone who took part in an event, all of them: one left out is taken off. */
export function setParts(tx: Tx, e: Event, people: PartInput[]) {
  if (!Array.isArray(people) || people.length > 200) throw new EditError(t("The people must be a list."));
  const h = holdersOf(e.id, tx.usersOf(e.id), (c, id) => tx.peek(c, id)), owners = new Set<Id>();
  for (const m of h.main) {
    if (m.c === "persons") owners.add(m.id);
    else { const f = tx.peek<Family>("families", m.id)!; for (const id of [f.fatherId, f.motherId]) if (id) owners.add(id); }
  }
  const wanted = new Map<Id, { role: EventRole; customRole?: string }[]>(), names: NamedPart[] = [];
  for (const p of people) {
    if (!isPart(p?.role) && p?.role !== "custom") throw new EditError(t("Unknown role."));
    const customRole = p.role === "custom" ? str(p.customRole, t("Role"), 100) : undefined, name = str(p.name, t("Name"), 300);
    if (p.role === "custom" && !customRole) throw new EditError(t("Say what part they had."));
    const as = { role: p.role, ...(customRole && { customRole }) };
    if (!p.personId) {
      if (!name) throw new EditError(t("Give the name of who took part."));
      names.push({ name, ...as });
      continue;
    }
    const who = personName(tx.get<Person>("persons", p.personId, "person")), list = wanted.get(p.personId) ?? [];
    if (owners.has(p.personId)) throw new EditError(t("{who} is whose fact it is already.", { who }));
    if (list.some((x) => x.role === as.role && x.customRole === as.customRole)) throw new EditError(t("{who} is there twice as {name}.", { who, name: roleLabel(as.role, customRole).toLowerCase() }));
    list.push(as);
    wanted.set(p.personId, list);
  }

  // in the tree: a link from the person. Those who stay keep what else is on theirs (age, notes, sources)
  const before = new Map<Id, EventRef[]>(), gone: EventRef[] = [];
  for (const o of h.others) before.set(o.id, [...(before.get(o.id) ?? []), o.ref]);
  for (const id of new Set([...before.keys(), ...wanted.keys()])) {
    const want = wanted.get(id) ?? [], had = before.get(id) ?? [];
    if (want.length === had.length && want.every((w, i) => w.role === had[i]!.role && w.customRole === had[i]!.customRole)) continue;
    const p = tx.get<Person>("persons", id), refs = p.eventRefs.filter((r) => r.eventId === e.id && !isMain(r.role)), out: EventRef[] = [];
    for (const r of p.eventRefs) {
      const i = refs.indexOf(r), w = want[i];
      if (i < 0) { out.push(r); continue; }
      if (!w) { gone.push(r); continue; }
      r.role = w.role;
      if (w.customRole) r.customRole = w.customRole; else delete r.customRole;
      out.push(r);
    }
    for (const w of want.slice(refs.length)) out.push({ eventId: e.id, ...w });
    p.eventRefs = out;
  }
  dropParts(tx, gone);

  // by name: a detail of the event; one that is still there keeps its sources
  const old = (e.attributes ?? []).filter((a) => !a.private && namedPart(a)), rest = (e.attributes ?? []).filter((a) => !old.includes(a));
  const next = names.map((n) => {
    const d = partDetail(n), i = old.findIndex((a) => a.value.trim() === d.value && a.type.toLowerCase() === d.type.toLowerCase());
    return i < 0 ? d : old.splice(i, 1)[0]!;
  });
  if (rest.length + next.length) e.attributes = [...rest, ...next]; else delete e.attributes;
  dropParts(tx, old);
}

// ---------------------------------------------------------------- links

const linkAt = (p: Person, otherId: Id, relation: string) => (p.links ?? []).findIndex((l) => l.personId === otherId && l.relation === relation);

export function linkSave(tx: Tx, c: Extract<EditCommand, { cmd: "link.save" }>): string {
  const p = tx.get<Person>("persons", c.personId, "person"), relation = str(c.relation, t("What they are"), 100);
  if (!relation) throw new EditError(t("Say what they are to each other."));
  if (!c.otherId && !c.person) throw new EditError(t("Choose a person."));
  let otherId = c.otherId, l: PersonLink;
  if (c.was !== undefined) {
    const i = otherId ? linkAt(p, otherId, c.was) : -1;
    if (i < 0) throw new EditError(t("That link is not there any more: reload."));
    l = p.links![i]!;
  } else {
    if (otherId) tx.get<Person>("persons", otherId, "person");
    else otherId = personNew(tx, c.person!).id;
    l = { personId: otherId, relation };
  }
  if (otherId === p.id) throw new EditError(t("Choose someone else."));
  const who = personName(tx.peek<Person>("persons", otherId));
  if ((p.links ?? []).some((x) => x !== l && x.personId === otherId && x.relation === relation)) throw new EditError(t("{who} is there as {relation} already.", { who, relation: relation.toLowerCase() }));
  l.relation = relation;
  if (c.was === undefined) (p.links ??= []).push(l);
  if (c.note !== undefined) {
    const text = str(c.note, t("Note"), 100_000), had = l.noteIds?.[0];
    if (text && had) { const n = tx.get<Note>("notes", had, "note"); if (n.text !== text) { n.text = text; delete n.format; delete n.styles; } }
    else if (text) l.noteIds = [tx.create<Note>("notes", { id: newId(), text }).id];
    else if (had) { l.noteIds = l.noteIds!.slice(1); if (!l.noteIds.length) delete l.noteIds; dropIfUnused(tx, "notes", had); }
  }
  if (c.cites !== undefined) {
    if (!Array.isArray(c.cites) || c.cites.length > 50) throw new EditError(t("Sources must be a list."));
    for (const { source, page, date, confidence, text, reuse } of c.cites) {
      citationSave(tx, { cmd: "citation.save", target: { kind: "person", id: p.id, link: { to: otherId!, relation } }, source, page, date, confidence, text, reuse });
    }
  }
  return c.was === undefined ? did("Added {name} as {what} of {whose}", { name: who, what: relation.toLowerCase(), whose: personName(p) }) : did("Changed {name} as {what} of {whose}", { name: who, what: relation.toLowerCase(), whose: personName(p) });
}

export function linkRemove(tx: Tx, c: Extract<EditCommand, { cmd: "link.remove" }>): string {
  const p = tx.get<Person>("persons", c.personId, "person"), i = linkAt(p, c.otherId, c.relation);
  if (i < 0) throw new EditError(t("That link is not there any more: reload."));
  dropLinks(tx, p, (l) => l === p.links![i]);
  return did("Removed {name} as {what} of {whose}", { name: personName(tx.peek<Person>("persons", c.otherId)), what: c.relation.toLowerCase(), whose: personName(p) });
}

/** Take links off a person, with the notes and sources only they had. */
export function dropLinks(tx: Tx, p: Person, which: (l: PersonLink) => boolean) {
  const gone = (p.links ?? []).filter(which);
  if (!gone.length) return;
  p.links = p.links!.filter((l) => !gone.includes(l));
  if (!p.links.length) delete p.links;
  dropParts(tx, gone);
}

/** After two people became one: no link to oneself, and none twice. */
export function tidyLinks(tx: Tx, personId: Id) {
  const ids = new Set([personId, ...tx.usersOf(personId).filter((u) => u.c === "persons").map((u) => u.id)]);
  for (const id of ids) {
    const p = tx.peek<Person>("persons", id);
    if (!p?.links?.some((l) => l.personId === personId || id === personId)) continue;
    const w = tx.get<Person>("persons", id), seen = new Map<string, PersonLink>(), twice = new Set<PersonLink>();
    for (const l of w.links!) {
      const k = `${l.personId} ${l.relation}`, first = seen.get(k);
      if (l.personId === id) twice.add(l);
      else if (!first) seen.set(k, l);
      else {
        for (const f of ["noteIds", "citationIds"] as const) if (l[f]?.length) first[f] = [...new Set([...(first[f] ?? []), ...l[f]!])];
        twice.add(l);
      }
    }
    dropLinks(tx, w, (l) => twice.has(l));
  }
}
