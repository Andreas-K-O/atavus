// The tree as someone sees it who may not see the living: a copy in which
// living people are only "Living". They keep their place in the family, so
// that it hangs together, and nothing else: no name, dates, notes, photos or
// sources. Whatever is marked private isn't in it at all, and nothing says
// that something was left out. Someone private is taken out of the family;
// only when others would lose each other do they stay, as someone unknown.
// Whoever may see the living gets the same copy with the living in it.
//
// Everything such a person is sent is made from this copy, so nothing that is
// built later can show what isn't in it.

import { t as t_, msg } from "./words";
import type { TreeIndex } from "./index-tree";
import { surnameText } from "./labels";
import { holders, isMain, isPart } from "./parts";
import { withOpenPlaces } from "./open-places";
import { forEachRef } from "./refs";
import { notePlain } from "./richtext";
import { copyOf, livingPeople, prune } from "./select";
import { COLLECTIONS, type Citation, type Collection, type Family, type Id, type Person, type Tree } from "./tree";

export const LEFT_OUT = "[Left out: names a living person]"; // not shown as it is: keptWord
/** What can say things about people; places, sources and repositories are about more. */
const TELLING: ReadonlySet<Collection> = new Set(["events", "notes", "citations", "media"]);

/** What was found in each record, for one set of names. */
export interface ReadNotes { names?: string; found: WeakMap<object, unknown> }
type AnyRecord = { id: Id; private?: boolean };

/** `hidden`: the people who are only "Living" in the copy, and the private ones. `tells`: a text names one of them. `whole` is not touched; records that stay as they are, are shared with it. */
export function hideLiving(whole: Tree, ix: TreeIndex, opts: { livingAge?: number; year?: number; /** Only what is private is hidden. */ showLiving?: boolean; /** Kept by the caller from one time to the next, so that notes that stay the same are not read again. */ read?: ReadNotes } = {}): { tree: Tree; hidden: Set<Id>; tells: (s: string) => boolean } {
  const t = withOpenPlaces(whole);
  const alive: ReadonlySet<Id> = opts.showLiving ? new Set() : livingPeople(t, ix, opts.year, opts.livingAge), hidden = new Set(alive), secret = new Set<Id>();
  for (const p of t.persons.values()) if (p.private && !hidden.has(p.id)) { hidden.add(p.id); secret.add(p.id); }
  const away = canGo(t, ix, secret);
  const partners = (f: Family) => [f.fatherId, f.motherId].filter((x): x is Id => !!x);
  const closed = new Set<Id>(); // families with no more than who is in them
  for (const f of t.families.values()) if (f.private || partners(f).some((id) => hidden.has(id))) closed.add(f.id);

  // 1. what belongs to the hidden is gone, also where others use it too; a source they share stays, without its words
  const words = new Names(t, hidden, secret, opts.read), gone = new Set<Id>(), wordless = new Set<Id>(), queue: [Collection, Id][] = [];
  const take = (c: Collection, id: Id) => {
    if (!TELLING.has(c) || gone.has(id) || wordless.has(id)) return;
    (c === "citations" ? wordless : gone).add(id);
    queue.push([c, id]);
  };
  const takeAll = (c: Collection, o: unknown) => forEachRef(c, o, (target, id) => { if (target !== "events") take(target, id); });
  for (const id of hidden) { const p = t.persons.get(id)!; takeAll("persons", p); 
    // their own; a witness or godparent only took part
    for (const r of p.eventRefs) if (isMain(r.role) || (!isPart(r.role) && holders(t, ix, r.eventId).main.some((m) => m.id === id))) take("events", r.eventId); }
  for (const id of closed) { const f = t.families.get(id)!; takeAll("families", f); for (const r of f.eventRefs) take("events", r.eventId); }
  for (const f of t.families.values()) for (const c of f.children) if (hidden.has(c.personId)) { for (const id of c.noteIds ?? []) take("notes", id); for (const id of c.citationIds ?? []) take("citations", id); }
  for (const m of t.media.values()) if (words.in(m.title) || words.in(m.originalPath)) take("media", m.id); // they are likely in it
  while (queue.length) { const [c, id] = queue.pop()!, o = t[c].get(id); if (o) takeAll(c, o); }
  for (const c of TELLING) for (const o of t[c].values()) if ((o as AnyRecord).private) gone.add(o.id);
  for (const o of t.repositories.values()) if (o.private) gone.add(o.id); // private places and sources are gone already

  // 2. the rest, reached from the people and families that are shown
  const out = { meta: { ...t.meta } } as Tree;
  delete out.meta.homePersonId; delete out.meta.importedFrom;
  for (const c of COLLECTIONS) (out as unknown as Record<string, Map<Id, unknown>>)[c] = new Map();
  const put = (c: Collection, o: AnyRecord) => { (out[c] as Map<Id, unknown>).set(o.id, o); };
  const todo: [Collection, Id][] = [];
  const seen = new Set<Id>();
  const follow = (c: Collection, o: unknown) => forEachRef(c, o, (target, id) => {
    if (target === "persons" || target === "families" || gone.has(id) || seen.has(id)) return;
    seen.add(id);
    todo.push([target, id]);
  });
  for (const p of t.persons.values()) {
    if (away.has(p.id)) continue;
    if (hidden.has(p.id)) { put("persons", bare(p, alive.has(p.id), ix)); continue; }
    const q = words.clean(withoutPrivate(shownLinks(p, hidden)));
    follow("persons", q);
    put("persons", q);
  }
  for (const whole of t.families.values()) {
    const f = without(whole, away);
    if (!f) continue;
    const q = closed.has(f.id) ? shell(f, hidden) : words.clean(withoutPrivate(f.children.some((c) => hidden.has(c.personId)) ? { ...f, children: children(f, hidden) } : f));
    follow("families", q);
    put("families", q);
  }
  while (todo.length) {
    const [c, id] = todo.pop()!, o = t[c].get(id) as AnyRecord | undefined;
    if (!o) continue;
    let q = words.clean(withoutPrivate(o));
    if (wordless.has(id)) { const { text: _, attributes: __, ...rest } = q as unknown as Citation; q = { ...rest, noteIds: [], mediaRefs: [] } as Citation; }
    if (c === "notes" && q !== o && !notePlain((q as unknown as { text: string }).text).trim()) continue; // it was all about someone private
    follow(c, q);
    put(c, q);
  }

  // 3. no links to what isn't there
  for (const c of COLLECTIONS) for (const o of [...out[c].values()] as AnyRecord[]) {
    let cut = false;
    forEachRef(c, o, (target, id) => { cut ||= !out[target].has(id); });
    if (!cut) continue;
    const own = copyOf(o);
    prune(c, own, out, true);
    put(c, own);
  }
  return { tree: out, hidden, tells: (s) => words.in(s) };
}

/** The private people the family hangs together without: nobody loses a relative who is shown. */
function canGo(t: Tree, ix: TreeIndex, secret: ReadonlySet<Id>): Set<Id> {
  const away = new Set<Id>(), there = (id?: Id) => !!id && !away.has(id);
  for (let more = secret.size > 0; more;) {
    more = false;
    for (const id of secret) {
      if (away.has(id)) continue;
      const own = (ix.partnerFamilies.get(id) ?? []).map((fid) => t.families.get(fid)!).filter((f) => f.children.some((c) => there(c.personId)));
      const up = (ix.parentFamilies.get(id) ?? []).some((fid) => { const f = t.families.get(fid)!; return there(f.fatherId) || there(f.motherId) || f.children.some((c) => c.personId !== id && there(c.personId)); });
      const other = own[0] && (own[0].fatherId === id ? own[0].motherId : own[0].fatherId);
      if (!own.length || (!up && own.length === 1 && (there(other) || own[0]!.children.filter((c) => there(c.personId)).length === 1))) { away.add(id); more = true; }
    }
  }
  return away;
}
/** A family without those who are taken out; nothing when it no longer joins anyone. */
function without(f: Family, away: ReadonlySet<Id>): Family | undefined {
  const gone = (id?: Id) => !!id && away.has(id);
  if (!gone(f.fatherId) && !gone(f.motherId) && !f.children.some((c) => gone(c.personId))) return f;
  const q: Family = { ...f, children: f.children.filter((c) => !gone(c.personId)) };
  if (gone(q.fatherId)) delete q.fatherId;
  if (gone(q.motherId)) delete q.motherId;
  return (q.fatherId ? 1 : 0) + (q.motherId ? 1 : 0) + q.children.length > 1 ? q : undefined;
}

/** Is anything in the tree marked private? */
export function hasPrivate(t: Tree): boolean {
  for (const c of COLLECTIONS) for (const o of t[c].values() as Iterable<AnyRecord>) if (o.private || withoutPrivate(o) !== o) return true;
  return false;
}

const none = () => ({ noteIds: [], citationIds: [], mediaRefs: [] });

function bare(p: Person, living: boolean, ix: TreeIndex): Person {
  const parents = ix.parentFamilies.get(p.id) ?? [], own = ix.partnerFamilies.get(p.id) ?? [];
  return {
    id: p.id, sex: p.sex, names: [{ given: living ? t_("Living") : "", surnames: [] }], eventRefs: [], ...none(),
    ...(living && { living: true }),
    // the order they had, which came from dates and relations that are no longer there
    ...(parents.length > 1 && { preferredParentFamilyId: parents[0] }), ...(own.length > 1 && { familyOrder: [...own] }),
  };
}
/** Children who are hidden are only children: that someone is adopted is theirs to tell. */
const children = (f: Family, hidden: ReadonlySet<Id>) => f.children.map((c) => (hidden.has(c.personId) ? { personId: c.personId } : c));
const shell = (f: Family, hidden: ReadonlySet<Id>): Family => ({
  id: f.id, type: "unknown", ...(f.fatherId && { fatherId: f.fatherId }), ...(f.motherId && { motherId: f.motherId }), eventRefs: [], ...none(),
  children: children(f, hidden).map(({ personId, fatherRel, motherRel }) => ({ personId, ...(fatherRel && { fatherRel }), ...(motherRel && { motherRel }) })),
});

/** That someone hidden was a neighbour or an employer is theirs to tell too. */
function shownLinks(p: Person, hidden: ReadonlySet<Id>): Person {
  return p.links?.some((l) => hidden.has(l.personId)) ? { ...p, links: p.links.filter((l) => !hidden.has(l.personId)) } : p;
}

type Part = { private?: boolean; attributes?: unknown };
const PARTS = ["attributes", "mediaRefs", "eventRefs", "links"];
function has(v: unknown): boolean {
  if (Array.isArray(v)) for (const x of v as Part[]) if (typeof x === "object" && (x.private || has(x.attributes))) return true;
  return false;
}
/** The record without the parts of it that are marked private. */
function withoutPrivate<T extends AnyRecord>(o: T): T {
  const cut = (v: unknown): unknown => (v as { private?: boolean; attributes?: unknown }[]).filter((x) => !x.private).map((x) => (has(x.attributes) ? { ...x, attributes: cut(x.attributes) } : x));
  let out: Record<string, unknown> | undefined;
  // tags are notes to oneself
  if ("tags" in o) { out = { ...o }; delete out.tags; }
  for (const k of PARTS) { const v = (o as Record<string, unknown>)[k]; if (has(v)) (out ??= { ...o } as Record<string, unknown>)[k] = cut(v); }
  return (out as T | undefined) ?? o;
}

const WORD = /[\p{L}\p{M}][\p{L}\p{M}'’]*/gu;
const wordsOf = (s: string) => (s.normalize("NFC").toLowerCase().replace(/_/g, " ").match(WORD) ?? []);

/**
 * The full names of the hidden, to find in what is written about others: "She
 * left the farm to her son …". A name that someone who is shown has too is not
 * looked for: in an old family that would take out much that is about them.
 */
class Names {
  private readonly byFirst = new Map<string, { w: string[]; secret: boolean }[]>();
  constructor(t: Tree, hidden: ReadonlySet<Id>, secret: ReadonlySet<Id>, private readonly read?: ReadNotes) {
    if (!hidden.size) return; // no one to look for
    const shown = new Set<string>(), theirs = new Set<string>(), secrets = new Set<string>();
    for (const p of t.persons.values()) for (const n of p.names) {
      const given = wordsOf(n.given), all = wordsOf(surnameText(n)), into = secret.has(p.id) ? secrets : hidden.has(p.id) ? theirs : shown;
      if (!given.length || !all.length) continue;
      const first = [given, [given[0]!], given.slice(-1), wordsOf(n.call ?? ""), wordsOf(n.nickname ?? "")].filter((x) => x.length);
      for (const g of first) for (const s of [all, ...n.surnames.map((x) => wordsOf(x.name))]) if (s.length) { into.add([...g, ...s].join(" ")); into.add([...s, ...g].join(" ")); }
    }
    for (const name of new Set([...theirs, ...secrets])) if (!shown.has(name)) { const w = name.split(" "), x = { w, secret: !theirs.has(name) }, had = this.byFirst.get(w[0]!); if (had) had.push(x); else this.byFirst.set(w[0]!, [x]); }
    if (!read) return;
    const names = [...this.byFirst.values()].flat().map((x) => `${x.w.join(" ")}${x.secret ? "!" : ""}`).sort().join("\n");
    if (read.names !== names) { read.names = names; read.found = new WeakMap(); }
  }
  in(s: string | undefined): boolean { return !!this.whose(s); }
  /** Whose name is in it: of the living it is said that something was left out, of the private it isn't. */
  private whose(s: string | undefined): "living" | "private" | undefined {
    if (!s || s.length < 3 || !this.byFirst.size) return undefined;
    // as it is written, and as it is read: "<b>Ada</b>&nbsp;Example"
    const found = [...this.inWords(wordsOf(s)), ...(/[<&]/.test(s) ? this.inWords(wordsOf(notePlain(s))) : [])];
    return found.length ? (found.some((x) => !x.secret) ? "living" : "private") : undefined;
  }
  private inWords(w: string[]) {
    return w.flatMap((x, i) => this.byFirst.get(x)?.filter((name) => name.w.every((n, k) => w[i + k] === n)) ?? []);
  }
  /** Whole lines are left out: what else is on one is about the same person. */
  private lines(s: string): string {
    const parts = s.split(/(\r?\n|<br\s*\/?>|<\/(?:p|li|div|tr|h\d)>)/i), out: string[] = [];
    for (let i = 0, last = false; i < parts.length; i += 2) {
      const whose = this.whose(parts[i]);
      if (whose === "private" || (whose && last)) continue; // several in a row: said once
      out.push(whose ? LEFT_OUT : parts[i]!, parts[i + 1] ?? "");
      last = !!whose || (last && !parts[i]!.trim());
    }
    // a name written over two lines
    const whole = out.join(""), still = this.whose(whole);
    return still ? (still === "living" ? LEFT_OUT : "") : whole;
  }

  /** The record without the lines that name someone hidden. */
  clean<T extends AnyRecord>(o: T): T {
    if (!this.byFirst.size) return o;
    const had = this.read?.found.get(o) as T | undefined;
    if (had) return had;
    const now = this.cleaned(o);
    this.read?.found.set(o, now);
    return now;
  }
  private cleaned<T extends AnyRecord>(o: T): T {
    let out: Record<string, unknown> | undefined;
    const set = (k: string, v: unknown) => { (out ??= { ...o } as Record<string, unknown>)[k] = v; }, r = o as unknown as Record<string, unknown>;
    for (const k of ["text", "description", "pubInfo", "address"]) if (typeof r[k] === "string" && this.in(r[k])) set(k, this.lines(r[k]));
    for (const k of ["title", "author", "abbrev", "page", "cause", "agency", "name"]) if (typeof r[k] === "string" && this.in(r[k])) set(k, this.whose(r[k]) === "living" ? LEFT_OUT : k === "title" || k === "name" ? "" : undefined);
    for (const k of ["altNames", "urls"]) if (Array.isArray(r[k])) { const v = r[k] as (string | { name: string })[], kept = v.filter((x) => !this.in(typeof x === "string" ? x : x.name)); if (kept.length < v.length) set(k, kept); }
    const attrs = (v: unknown) => (v as { value: string }[]).map((a) => (this.in(a.value) ? { ...a, value: this.lines(a.value) } : a)).filter((a) => a.value.trim() || a.value === undefined);
    const inAttrs = (v: unknown) => Array.isArray(v) && (v as { value: string }[]).some((a) => this.in(a.value));
    if (inAttrs(r.attributes)) set("attributes", attrs(r.attributes));
    for (const k of ["eventRefs", "mediaRefs"]) if (Array.isArray(r[k]) && (r[k] as { attributes?: unknown }[]).some((x) => inAttrs(x.attributes))) set(k, (r[k] as { attributes?: unknown }[]).map((x) => (inAttrs(x.attributes) ? { ...x, attributes: attrs(x.attributes) } : x)));
    if (out && "text" in out) delete out.styles; // they say where in the text
    return (out as T | undefined) ?? o;
  }
}
