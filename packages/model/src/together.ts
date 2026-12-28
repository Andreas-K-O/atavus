// Several people changing one tree. Two things come from that:
// - Undoing a change that is not the last one: only what that change did is
//   taken back, field by field, and what others did since stays (`refit`).
// - Saving a form that was opened before someone else saved: what only one of
//   them changed is kept from both; what both changed is asked about (`meet`).

import { t as t_, msg, say, type Marked } from "./words";
import { dateText } from "./dates";
import { EditError, type Change, type Op } from "./edit";
import { placeChain, type TreeIndex } from "./index-tree";
import { surnameText, keptWord } from "./labels";
import { same } from "./same";
import { forEachRef } from "./refs";
import { notePlain } from "./richtext";
import type { Attribute, DateValue, Id, PersonName, Tree } from "./tree";

/** Fields that are lists of links: two people can each add their own. */
const LINKS: ReadonlySet<string> = new Set(["eventRefs", "noteIds", "citationIds", "mediaRefs", "children", "enclosedBy", "repositoryRefs", "links", "tags"]);
type Fields = Record<string, unknown>;

const differing = (a: Fields, b: Fields) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(a[k], b[k]));
const put = (o: Fields, k: string, v: unknown) => { if (v === undefined) delete o[k]; else o[k] = v; };

// ---------------------------------------------------------------- undoing something that is not the last change

/** Someone changed the same thing later. `ids`: which records. */
export class ChangedSince extends EditError { constructor(readonly ids: Id[]) { super(t_("This was changed again later, so it can't be taken back by itself.")); } }

/**
 * What to write to take back (or put back) a change in the tree as it is now.
 * `last`: nothing was changed since, so there is nothing to look out for.
 */
export function refit(t: Tree, ix: TreeIndex, ops: Op[], direction: "do" | "undo", last: boolean): Op[] {
  const steps = (direction === "do" ? ops : [...ops].reverse()).map((o) => (direction === "do" ? { ...o, from: o.before, to: o.after } : { ...o, from: o.after, to: o.before }));
  const out: Op[] = [], stop = (id: Id): never => { throw new ChangedSince([id]); };
  for (const { c, id, from, to } of steps) {
    const now = (t[c] as Map<Id, unknown>).get(id) ?? null;
    if (last || same(now, from)) { out.push({ c, id, before: now, after: to }); continue; }
    if (now === null && to === null) continue; // gone already
    if (now === null || from === null || to === null) return stop(id);
    const was = from as Fields, will = to as Fields, next = structuredClone(now) as Fields;
    for (const k of differing(was, will)) {
      if (same(next[k], was[k])) put(next, k, structuredClone(will[k]));
      else if (LINKS.has(k)) {
        const a = (was[k] ?? []) as unknown[], b = (will[k] ?? []) as unknown[], list = [...((next[k] ?? []) as unknown[])];
        for (const x of a) if (!b.some((y) => same(x, y))) { const i = list.findIndex((y) => same(x, y)); if (i < 0) return stop(id); list.splice(i, 1); }
        b.forEach((x, i) => { if (!a.some((y) => same(x, y)) && !list.some((y) => same(x, y))) list.splice(Math.min(i, list.length), 0, structuredClone(x)); });
        next[k] = list;
      } else return stop(id);
    }
    out.push({ c, id, before: now, after: next });
  }
  if (last) return out;
  // nothing may point at what goes away, or at what is no longer there
  const after = new Map(out.map((o) => [o.id, o]));
  for (const o of out) {
    if (o.after === null) { for (const u of ix.usedBy.get(o.id) ?? []) if (!after.has(u.id)) stop(u.id); continue; }
    const had = new Set<Id>();
    if (o.before) forEachRef(o.c, o.before, (_, id) => had.add(id));
    forEachRef(o.c, o.after, (target, id) => { const there = after.has(id) ? after.get(id)!.after !== null : t[target].has(id); if (!there && (!had.has(id) || after.has(id))) stop(id); });
  }
  return out;
}

// ---------------------------------------------------------------- saving after someone else

export interface ConflictRow { what: string; theirs: string; mine: string }
/** `change` without what its maker did not touch themself; `both`: what they and someone else changed. */
export interface Met { change: Change; both: { id: Id; rows: ConflictRow[]; removed?: "theirs" | "mine" }[] }

/**
 * A change made from what the tree was before `others` (oldest first) changed
 * it. A form sends all its fields, also those nobody touched: they are what
 * they were, and must not put back what someone else has corrected since.
 */
export function meet(t: Tree, change: Change, others: Op[][]): Met {
  const start = new Map<string, Fields | null>(), theirs = new Map<string, Set<string>>(), key = (o: Op) => `${o.c}:${o.id}`;
  for (const ops of others) for (const o of ops) {
    const k = key(o);
    if (!start.has(k)) { start.set(k, o.before as Fields | null); theirs.set(k, new Set()); }
    for (const f of differing((o.before ?? {}) as Fields, (o.after ?? {}) as Fields)) theirs.get(k)!.add(f);
  }
  const both: Met["both"] = [], ops: Op[] = [];
  for (const o of change.ops) {
    const k = key(o), was = start.get(k);
    if (!was || !o.before) { ops.push(o); continue; } // untouched by others, or new
    if (!o.after) { if (theirs.get(k)!.size) both.push({ id: o.id, rows: [], removed: "mine" }); ops.push(o); continue; }
    const before = o.before as Fields, after = { ...(o.after as Fields) }, rows: ConflictRow[] = [];
    let clash = false;
    for (const f of differing(before, after)) {
      if (!theirs.get(k)!.has(f) || LINKS.has(f)) continue;
      if (same(after[f], was[f])) { put(after, f, before[f]); continue; } // as it was when the form was opened: theirs stays
      clash = true;
      const what = FIELD[f], [a, b] = [inWords(t, f, before[f]), inWords(t, f, after[f])];
      if (what && a !== b) rows.push({ what: say(what), theirs: a, mine: b });
    }
    if (clash) both.push({ id: o.id, rows });
    if (!same(before, after)) ops.push({ ...o, after });
  }
  return { change: { ...change, ops }, both };
}

const FIELD: Record<string, Marked> = {
  names: msg("Name"), sex: msg("Sex"), living: msg("Living"), date: msg("Date"), placeId: msg("Place"), description: msg("Description"), cause: msg("Cause"), agency: msg("Agency"), type: msg("Kind"), customType: msg("Kind"), private: msg("Private"),
  text: msg("Text"), attributes: msg("Details"), title: msg("Title"), author: msg("Author"), pubInfo: msg("Publication"), abbrev: msg("Short title"), page: msg("Page"), confidence: msg("How sure"), name: msg("Name"), altNames: msg("Other names"),
  lat: msg("Position"), long: msg("Position"), address: msg("Address"), sourceId: msg("Source"), fatherId: msg("Partner"), motherId: msg("Partner"),
};
const nameOf = (n: PersonName | undefined) => (n ? [n.title, n.given, surnameText(n), n.suffix].filter(Boolean).join(" ") : "");
/** A field as something to read; never long. */
function inWords(t: Tree, field: string, v: unknown): string {
  const text = (() => {
    if (v === undefined || v === null || v === "") return t_("(empty)");
    switch (field) {
      case "names": return (v as PersonName[]).map(nameOf).join(" · ");
      case "sex": return v === "M" ? t_("Male") : v === "F" ? t_("Female") : v === "X" ? t_("Other") : t_("Unknown");
      case "private": return t_("Yes");
      case "living": return v ? t_("Living") : t_("Deceased");
      case "date": return dateText(v as DateValue) || (v as DateValue).text;
      case "placeId": return placeChain(t, v as Id).join(", ");
      case "sourceId": return t.sources.get(v as Id)?.title ?? "";
      case "fatherId": case "motherId": return nameOf(t.persons.get(v as Id)?.names[0]);
      case "attributes": return (v as Attribute[]).map((a) => `${keptWord(a.type)}: ${a.value}`).join(" · ");
      case "altNames": return (v as { name: string }[]).map((n) => n.name).join(" · ");
      case "text": return notePlain(String(v));
      default: return typeof v === "object" ? "" : String(v);
    }
  })();
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

/** Which records a change is about, to find who else changed them. */
export const touched = (ops: Op[]): Set<Id> => new Set(ops.map((o) => o.id));
