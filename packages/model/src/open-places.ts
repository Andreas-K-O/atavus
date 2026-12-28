// What others see where a place or a source is marked private. A private place
// is left out and what lies in it, or happened there, is shown at the nearest
// place around it that isn't private: "Oslo" instead of the address there. A
// private source goes with its citations: a page number without its source
// would say that something was left out.

import { dateText } from "./dates";
import type { Id, Place, PlaceLink, Tree } from "./tree";

const upFrom = (p: Place | undefined) => (p?.enclosedBy.find((l) => !l.date) ?? p?.enclosedBy[0])?.placeId;

/** The place itself, or the nearest one around it, that isn't private. */
export function openPlace(t: Tree, id: Id | undefined): Id | undefined {
  for (const seen = new Set<Id>(); id && !seen.has(id); id = upFrom(t.places.get(id))) { if (!t.places.get(id)?.private) return id; seen.add(id); }
  return undefined;
}

/** What a place lies in, past those that are private. */
function openLinks(t: Tree, links: PlaceLink[], past: ReadonlySet<Id> = new Set()): PlaceLink[] {
  const out: PlaceLink[] = [];
  for (const l of links) {
    const p = t.places.get(l.placeId);
    const found = !p?.private ? [l] : past.has(p.id) ? [] : openLinks(t, p.enclosedBy, new Set([...past, p.id])).map((x) => (l.date ? { ...x, date: l.date } : x));
    for (const x of found) if (!out.some((o) => o.placeId === x.placeId && dateText(o.date) === dateText(x.date))) out.push(x);
  }
  return out;
}

/** The tree without its private places and sources; the tree itself when it has none. Records that stay as they are, are shared with it. */
export function withOpenPlaces(t: Tree): Tree {
  const closed = new Set<Id>(), secret = new Set<Id>();
  for (const p of t.places.values()) if (p.private) closed.add(p.id);
  for (const s of t.sources.values()) if (s.private) secret.add(s.id);
  if (!closed.size && !secret.size) return t;
  const out: Tree = { ...t };
  if (closed.size) {
    out.places = new Map(); out.events = new Map(t.events);
    for (const p of t.places.values()) if (!p.private) out.places.set(p.id, p.enclosedBy.some((l) => closed.has(l.placeId)) ? { ...p, enclosedBy: openLinks(t, p.enclosedBy) } : p);
    for (const e of t.events.values()) if (e.placeId && closed.has(e.placeId)) {
      const { placeId, ...rest } = e, at = openPlace(t, placeId);
      out.events.set(e.id, at ? { ...rest, placeId: at } : rest);
    }
  }
  if (secret.size) {
    out.sources = new Map([...t.sources].filter(([id]) => !secret.has(id)));
    out.citations = new Map([...t.citations].filter(([, c]) => !c.sourceId || !secret.has(c.sourceId)));
  }
  return out;
}
