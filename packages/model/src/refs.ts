// The one list of every link between records. If a record type gets a new
// field that points at another record, add it here, and only here: the index
// (who uses what), the checker, delete and merge all go through mapRefs.

import type { Annotated, Attribute, Citation, Collection, Event, EventRef, Family, Id, Person, Place, Source } from "./tree";

/**
 * Called for each link in a record: `target` is the collection it points into,
 * `field` a readable path for messages. Return the id to keep (or a new id to
 * repoint the link, as merging does).
 */
export type RefFn = (target: Collection, id: Id, field: string) => Id;

function list(ids: Id[] | undefined, target: Collection, field: string, fn: RefFn) {
  if (!ids) return;
  for (let i = 0; i < ids.length; i++) ids[i] = fn(target, ids[i]!, field);
}

function annotated(o: Partial<Annotated>, fn: RefFn) {
  list(o.noteIds, "notes", "noteIds", fn);
  list(o.citationIds, "citations", "citationIds", fn);
  for (const m of o.mediaRefs ?? []) {
    m.mediaId = fn("media", m.mediaId, "mediaRefs");
    list(m.noteIds, "notes", "mediaRefs.noteIds", fn);
    list(m.citationIds, "citations", "mediaRefs.citationIds", fn);
    attributes(m.attributes, "mediaRefs.attributes", fn);
  }
  attributes(o.attributes, "attributes", fn);
}

function attributes(attrs: Attribute[] | undefined, field: string, fn: RefFn) {
  for (const a of attrs ?? []) {
    list(a.noteIds, "notes", `${field}.noteIds`, fn);
    list(a.citationIds, "citations", `${field}.citationIds`, fn);
  }
}

function eventRefs(refs: EventRef[], fn: RefFn) {
  for (const r of refs) {
    r.eventId = fn("events", r.eventId, "eventRefs");
    list(r.noteIds, "notes", "eventRefs.noteIds", fn);
    list(r.citationIds, "citations", "eventRefs.citationIds", fn);
    attributes(r.attributes, "eventRefs.attributes", fn);
  }
}

/** Visit (and optionally rewrite) every link in one record. */
export function mapRefs(c: Collection, obj: unknown, fn: RefFn): void {
  switch (c) {
    case "persons": {
      const p = obj as Person;
      annotated(p, fn);
      for (const n of p.names) {
        list(n.noteIds, "notes", "names.noteIds", fn);
        list(n.citationIds, "citations", "names.citationIds", fn);
      }
      eventRefs(p.eventRefs, fn);
      if (p.preferredParentFamilyId) p.preferredParentFamilyId = fn("families", p.preferredParentFamilyId, "preferredParentFamilyId");
      list(p.familyOrder, "families", "familyOrder", fn);
      for (const l of p.links ?? []) {
        l.personId = fn("persons", l.personId, "links");
        list(l.noteIds, "notes", "links.noteIds", fn);
        list(l.citationIds, "citations", "links.citationIds", fn);
      }
      return;
    }
    case "families": {
      const f = obj as Family;
      annotated(f, fn);
      if (f.fatherId) f.fatherId = fn("persons", f.fatherId, "fatherId");
      if (f.motherId) f.motherId = fn("persons", f.motherId, "motherId");
      for (const ch of f.children) {
        ch.personId = fn("persons", ch.personId, "children");
        list(ch.noteIds, "notes", "children.noteIds", fn);
        list(ch.citationIds, "citations", "children.citationIds", fn);
      }
      eventRefs(f.eventRefs, fn);
      return;
    }
    case "events": {
      const e = obj as Event;
      annotated(e, fn);
      if (e.placeId) e.placeId = fn("places", e.placeId, "placeId");
      return;
    }
    case "places": {
      const p = obj as Place;
      annotated(p, fn);
      for (const l of p.enclosedBy) l.placeId = fn("places", l.placeId, "enclosedBy");
      return;
    }
    case "sources": {
      const s = obj as Source;
      annotated(s, fn);
      for (const r of s.repositoryRefs) r.repositoryId = fn("repositories", r.repositoryId, "repositoryRefs");
      return;
    }
    case "citations": {
      const ci = obj as Citation;
      annotated(ci, fn);
      if (ci.sourceId) ci.sourceId = fn("sources", ci.sourceId, "sourceId");
      return;
    }
    case "repositories":
    case "media":
      annotated(obj as Annotated, fn);
      return;
    case "notes":
      return; // notes link to nothing
  }
}

/** Read-only walk over the links of one record. */
export function forEachRef(c: Collection, obj: unknown, cb: (target: Collection, id: Id, field: string) => void): void {
  mapRefs(c, obj, (t, id, f) => { cb(t, id, f); return id; });
}
