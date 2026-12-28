// Whose a fact is, and who only took part in it. A baptism is the child's; the
// godparents were there. A wedding is the couple's; the witnesses signed. Both
// are links from a person to the event (EventRef), told apart by the role.
//
// Someone who took part but isn't in the tree is known by name only: a detail
// on the event ("Witness: Ada Example"), which is how Gramps keeps them too.

import { keptWord, roleName } from "./labels";
import { msg, t as t_ } from "./words";
import type { TreeIndex } from "./index-tree";
import type { Attribute, Collection, EventRef, EventRole, Family, Id, Person, Tree } from "./tree";

/** Roles of those who only took part, in the order they are offered. */
export const PART_ROLES: EventRole[] = ["witness", "godparent", "informant", "clergy", "celebrant", "aide"];
const PARTS: ReadonlySet<EventRole> = new Set(PART_ROLES);
const MAIN: ReadonlySet<EventRole> = new Set(["primary", "family", "bride", "groom"]);
export const isPart = (r: EventRole) => PARTS.has(r);
export const isMain = (r: EventRole) => MAIN.has(r);

export interface Holders {
  /** Whose fact it is. */
  main: { c: "persons" | "families"; id: Id }[];
  /** Who took part, once for each role. */
  others: { id: Id; ref: EventRef }[];
}

/** Everyone with a part in an event. `users`: the records that link to it; `get`: those records. */
export function holdersOf(eventId: Id, users: { c: Collection; id: Id }[], get: (c: Collection, id: Id) => unknown): Holders {
  const main = new Map<Id, Holders["main"][number]>(), others: Holders["others"] = [], unsure: Holders["others"] = [], seen = new Set<Id>();
  for (const { c, id } of users) {
    if ((c !== "persons" && c !== "families") || seen.has(id)) continue;
    seen.add(id);
    for (const ref of (get(c, id) as Person | Family | undefined)?.eventRefs ?? []) {
      if (ref.eventId !== eventId) continue;
      if (c === "families" || MAIN.has(ref.role)) main.set(id, { c, id });
      else (PARTS.has(ref.role) ? others : unsure).push({ id, ref });
    }
  }
  // a role of its own, or an unknown one, doesn't say: the fact is theirs when it is nobody else's
  if (main.size) others.push(...unsure); else for (const { id } of unsure) main.set(id, { c: "persons", id });
  return { main: [...main.values()], others };
}
export const holders = (t: Tree, ix: TreeIndex, eventId: Id): Holders =>
  holdersOf(eventId, (ix.usedBy.get(eventId) ?? []).map((u) => ({ c: u.collection, id: u.id })), (c, id) => t[c].get(id));

/** The one to name an event after: whose it is, else someone who took part. */
export function eventOwner(h: Holders): Holders["main"][number] | undefined {
  return h.main[0] ?? (h.others[0] && { c: "persons", id: h.others[0].id });
}

/** A record has this fact or photo privately: the mark is on its link to it. */
export const privateUse = (o: unknown, id: Id) => { const r = o as { eventRefs?: { eventId: Id; private?: boolean }[]; mediaRefs?: { mediaId: Id; private?: boolean }[] } | null | undefined; return !!r?.eventRefs?.some((x) => x.private && x.eventId === id) || !!r?.mediaRefs?.some((x) => x.private && x.mediaId === id); };
export const usesPrivately = (t: Tree, ix: TreeIndex, id: Id) => (ix.usedBy.get(id) ?? []).some((u) => privateUse(t[u.collection].get(u.id), id));

/** The same from both sides: a neighbour's neighbour. For the rest the other side is "Employer of". */
const MUTUAL: ReadonlySet<string> = new Set(["Friend", "Neighbour", "Colleague", "Business partner", "Housemate", "Fellow traveller", "Namesake"]); // not shown: kept in the tree
export const linkLabel = (l: { relation: string; of?: true }) => (l.of && !MUTUAL.has(l.relation) ? t_("{relation} of", { relation: keptWord(l.relation) }) : keptWord(l.relation));

// ---------------------------------------------------------------- known by name only

/** A role that has no word of its own here: "Took part: Ada Example (Flower girl)". */
const TOOK_PART = "Took part"; // not shown: kept in the tree
export interface NamedPart { name: string; role: EventRole; customRole?: string }

export function namedPart(a: Attribute): NamedPart | undefined {
  const type = a.type.trim().toLowerCase(), role = PART_ROLES.find((r) => r === type);
  if (role) return a.value.trim() ? { name: a.value.trim(), role } : undefined;
  if (type !== TOOK_PART.toLowerCase()) return undefined;
  const m = /^(.*\S)\s*\(([^()]+)\)$/s.exec(a.value.trim());
  return m ? { name: m[1]!, role: "custom", customRole: m[2]!.trim() } : a.value.trim() ? { name: a.value.trim(), role: "custom" } : undefined;
}
export const partDetail = (p: NamedPart): Attribute =>
  p.role === "custom" ? { type: TOOK_PART, value: p.customRole ? `${p.name} (${p.customRole})` : p.name } : { type: roleName(p.role), value: p.name };
