// What is worth looking for: people with something important missing that a
// record could tell, the direct line of the home person first. From the tree
// alone. People who may be living are left out, and those without a first name:
// there is nothing to search for them with.

import { t as t_, msg } from "./words";
import { dateText } from "./dates";
import { placeChain, type TreeIndex } from "./index-tree";
import { kinWords, type KinStep } from "./kinship";
import { dateSpan } from "./life";
import { lookedFor, type Looked } from "./person-search";
import { lineage, type AncestorLine } from "./lines-known";
import { todosOf } from "./todo";
import type { Event, EventType, Id, Person, Tree } from "./tree";

export const WORTH_KINDS = { parents: msg("Parents"), birth: msg("Date of birth"), place: msg("Place of birth"), death: msg("Date of death"), source: msg("A source") } as const;
export type WorthKind = keyof typeof WORTH_KINDS;
export const WORTH_GROUPS = { line: msg("Direct line"), siblings: msg("Brothers and sisters of the direct line"), blood: msg("Other blood relatives"), other: msg("Married in, and others") } as const;
export type WorthGroup = keyof typeof WORTH_GROUPS;
export const WORTH_VIEWS = { fresh: msg("To look for"), searched: msg("Searched before"), aside: msg("Put aside", "those who are") } as const;
export type WorthView = keyof typeof WORTH_VIEWS;
/** Before this there are few records of ordinary people anywhere: not listed unless asked for. */
export const WORTH_FROM = 1600;

export interface Worth {
  id: Id; kind: WorthKind; group: WorthGroup; /** Smaller is closer, within the group. */ near: number;
  /** What is missing: "No mother". */ missing: string;
  /** What to try: "Baptism or birth record, 3 May 1850, Østby". */ hint: string;
  /** The place in the hint. */ at?: Id;
  /** Born before WORTH_FROM, by what is known of them and their family. */ old?: true;
  looked?: { sites: number; last: Looked };
}
export interface WorthRow extends Worth { /** What they are to the home person. */ words?: string; /** There is a to-do for it. */ listed?: true }
/** What the to-do for it says. */
export const worthTodo = (w: Pick<Worth, "hint" | "missing">) => `${w.hint} (${w.missing.toLowerCase()})`;
/** `via`: for everyone with a way to the home person, who comes before them on it. */
export interface WorthList { all: Worth[]; via: Map<Id, Id>; /** Everyone who was looked at: not the living, and only with a name. */ asked: Set<Id> }
export interface WorthPage {
  /** Everyone of a kind, in this view; and of the kind chosen, in each group. */ kinds: Record<WorthKind, number>; groups: Record<WorthGroup, number>;
  views: Record<WorthView, number>; /** Left out as too long ago. */ old: number;
  total: number; rows: WorthRow[]; home?: string;
}
export interface WorthAsk { kind: WorthKind; view: WorthView; group?: WorthGroup; old?: boolean; count?: number; /** Only the home person's ancestors on this line, and of this generation. */ line?: AncestorLine; gen?: number }
/** Under this name someone is put aside in the marks. */
export const worthKey = (w: Pick<Worth, "id" | "kind">) => `${w.kind}:${w.id}`;

const BIRTH: EventType[] = ["birth", "christening", "baptism"], DEATH: EventType[] = ["death", "burial", "cremation"];
const NOBODY = /^(n\.?\s?n\.?|[?.\-–_\s…]*|unknown)$/i;
export const named = (p: Person | undefined) => !!p?.names.some((n) => !NOBODY.test(n.given.trim()));
const ownEvents = (t: Tree, p: Person) => p.eventRefs.flatMap((r) => (r.role === "primary" ? t.events.get(r.eventId) ?? [] : []));
const year = (e: Event | undefined) => { const s = dateSpan(e?.date); return s && Math.floor((s[0] + s[1]) / 2); };

/** Parents, partners and children, each with how many years earlier or later they were born, roughly. */
function* relatives(t: Tree, ix: TreeIndex, id: Id): Generator<[Id, number]> {
  for (const fid of ix.parentFamilies.get(id) ?? []) { const f = t.families.get(fid); for (const x of [f?.fatherId, f?.motherId]) if (x) yield [x, -28]; }
  for (const fid of ix.partnerFamilies.get(id) ?? []) {
    const f = t.families.get(fid);
    for (const x of [f?.fatherId, f?.motherId]) if (x && x !== id) yield [x, 0];
    for (const c of f?.children ?? []) yield [c.personId, 28];
  }
}

/** About when everyone was born: their own dates, else those of the nearest relatives with any. */
function birthYears(t: Tree, ix: TreeIndex): Map<Id, number> {
  const out = new Map<Id, number>();
  for (const p of t.persons.values()) {
    const all = ownEvents(t, p), of = (types: EventType[]) => all.flatMap((e) => (types.includes(e.type) ? year(e) ?? [] : []))[0];
    const born = of(BIRTH), other = all.flatMap((e) => (DEATH.includes(e.type) || e.type === "probate" ? [] : year(e) ?? [])), died = of(DEATH);
    const y = born ?? (other.length ? Math.min(...other) - 25 : died !== undefined ? died - 60 : undefined);
    if (y !== undefined) out.set(p.id, y);
  }
  for (const [id, y] of out) for (const [x, d] of relatives(t, ix, id)) if (!out.has(x)) out.set(x, y + d); // those added are walked through too
  return out;
}

/** How everyone stands to the home person: the direct line, those descended from it, and the rest by the number of links. */
function closeness(t: Tree, ix: TreeIndex, home: Id | undefined, via: Map<Id, Id>): Map<Id, [WorthGroup, number]> {
  const out = new Map<Id, [WorthGroup, number]>();
  if (!home || !t.persons.has(home)) return out;
  const parents = (id: Id) => [...relatives(t, ix, id)].filter(([, d]) => d < 0).map(([x]) => x), children = (id: Id) => [...relatives(t, ix, id)].filter(([, d]) => d > 0).map(([x]) => x);
  const walk = (next: (id: Id) => Id[]) => { let row = [home]; for (let n = 1; row.length; n++) { row = row.flatMap((id) => next(id).filter((x) => !out.has(x) && out.set(x, ["line", n]) && via.set(x, id))); } };
  out.set(home, ["line", 0]);
  walk(parents);
  // the brothers and sisters of the line, then their descendants, the closest generation first
  let row = [...out].map(([id, [, up]]) => ({ id, up }));
  walk(children);
  for (let off = 1; row.length; off++) {
    row = row.sort((a, b) => a.up - b.up).flatMap(({ id, up }) => children(id).flatMap((c) => (out.has(c) ? [] : (out.set(c, [off === 1 ? "siblings" : "blood", off === 1 ? up : up + 2 * off]), via.set(c, id), [{ id: c, up }]))));
  }
  let far = [...out.keys()];
  for (let n = 1; far.length; n++) far = far.flatMap((id) => [...relatives(t, ix, id)].flatMap(([x]) => (out.has(x) ? [] : (out.set(x, ["other", n]), via.set(x, id), [x]))));
  return out;
}

/** How close everyone is to the home person, and who comes before them on the way there. */
export function nearness(t: Tree, ix: TreeIndex) { const via = new Map<Id, Id>(); return { close: closeness(t, ix, t.meta.homePersonId, via), via }; }

const hasSource = (t: Tree, p: Person) => [p, ...p.names, ...p.eventRefs, ...(p.attributes ?? []), ...ownEvents(t, p)].some((x) => x.citationIds?.length);

/** Everyone with something worth looking for, the closest first. */
export function worthLooking(t: Tree, ix: TreeIndex, living: ReadonlySet<Id>): WorthList {
  const { via, close } = nearness(t, ix), born = birthYears(t, ix), out: Worth[] = [], asked = new Set<Id>();
  for (const p of t.persons.values()) {
    if (living.has(p.id) || !named(p)) continue;
    asked.add(p.id);
    const own = ownEvents(t, p), wed = (ix.partnerFamilies.get(p.id) ?? []).flatMap((f) => t.families.get(f)?.eventRefs ?? []).flatMap((r) => t.events.get(r.eventId) ?? []).filter((e) => e.type === "marriage");
    const dated = (list: Event[], types: EventType[]) => list.find((e) => types.includes(e.type) && dateSpan(e.date));
    const birth = dated(own, BIRTH), death = dated(own, DEATH), marriage = dated(wed, ["marriage"]);
    const [group, near] = close.get(p.id) ?? ["other", 1e6], y = born.get(p.id);
    const say = (what: string, when: string | undefined, ...list: (Event | undefined)[]) => { const at = [...list, ...own, ...wed].find((e) => e?.placeId)?.placeId; return { hint: [what, when, placeChain(t, at).slice(0, 2).join(", ")].filter(Boolean).join(", "), ...(at && { at }) }; };
    const looked = lookedFor(t, p), base = {
      id: p.id, group, near, ...(y !== undefined && y < WORTH_FROM && { old: true as const }),
      ...(looked.length && { looked: { sites: new Set(looked.map((l) => l.site)).size, last: looked[0]! } }),
    };
    const about = y === undefined ? undefined : t_("about {date}", { date: String(y) });
    const atBirth = birth ? say(t_("Baptism or birth record"), dateText(birth.date), birth) : undefined, atWedding = marriage ? say(t_("Marriage record"), dateText(marriage.date), marriage) : undefined;
    const families = (ix.parentFamilies.get(p.id) ?? []).map((f) => t.families.get(f)), father = families.some((f) => named(t.persons.get(f?.fatherId ?? ""))), mother = families.some((f) => named(t.persons.get(f?.motherId ?? "")));
    if (!father || !mother) out.push({ ...base, kind: "parents", missing: father ? t_("No mother") : mother ? t_("No father") : t_("No parents"), ...(atBirth ?? atWedding ?? say(t_("Baptism or birth record"), about)) });
    if (!birth) out.push({ ...base, kind: "birth", missing: t_("No date of birth"), ...(say(t_("Baptism or birth record"), about)) });
    if (!own.some((e) => BIRTH.includes(e.type) && e.placeId)) out.push({ ...base, kind: "place", missing: t_("No place of birth"), ...(atBirth ?? atWedding ?? say(t_("Baptism or birth record"), about)) });
    if (!death) {
      const seen = [...own, ...wed].flatMap((e) => year(e) ?? []);
      out.push({ ...base, kind: "death", missing: t_("No date of death"), ...(say(t_("Burial or death record"), seen.length ? t_("after {date}", { date: String(Math.max(...seen)) }) : about && t_("born {date}", { date: about }))) });
    }
    if (!hasSource(t, p)) out.push({ ...base, kind: "source", missing: t_("No source"), ...(atBirth ?? atWedding ?? (death ? say(t_("Burial or death record"), dateText(death.date), death) : say(t_("Baptism or birth record"), about))) });
  }
  const groups = Object.keys(WORTH_GROUPS);
  // of those equally close the latest first: there is more about them to find
  const all = out.sort((a, b) => groups.indexOf(a.group) - groups.indexOf(b.group) || a.near - b.near || (born.get(b.id) ?? -9999) - (born.get(a.id) ?? -9999) || (a.id < b.id ? -1 : 1));
  return { all, via, asked };
}

/** What someone is to the home person, by the way they were reached. Nothing when it goes through more than one marriage. */
export function wordsFor(t: Tree, ix: TreeIndex, via: Map<Id, Id>, id: Id): string | undefined {
  const ids = [id];
  for (let x = via.get(id); x; x = via.get(x)) ids.unshift(x);
  if (ids.length < 2) return undefined;
  const parents = (x: Id) => [...relatives(t, ix, x)].filter(([, d]) => d < 0).map(([y]) => y);
  const steps = ids.map((x, i): KinStep => {
    if (!i) return { id: x };
    const d = [...relatives(t, ix, ids[i - 1]!)].find(([y]) => y === x)?.[1] ?? 0;
    return { id: x, by: d < 0 ? "up" : d > 0 ? "down" : "partner" };
  });
  steps.forEach((s, i) => {
    if (s.by !== "down" || steps[i - 1]!.by !== "up") return;
    const a = parents(steps[i - 2]!.id), b = parents(s.id); // half: both have another parent, not the same one
    if (a.length > 1 && b.length > 1 && a.filter((x) => b.includes(x)).length === 1) s.half = true;
  });
  return steps.filter((s) => s.by === "partner").length > 1 ? undefined : kinWords(t, steps);
}

/** One screenful of it. `aside`: the marks of those put aside. */
export function worthPage(t: Tree, ix: TreeIndex, { all, via }: WorthList, aside: Record<string, string>, ask: WorthAsk): WorthPage {
  const none = <K extends string>(o: Record<K, unknown>) => Object.fromEntries(Object.keys(o).map((k) => [k, 0])) as Record<K, number>;
  const kinds = none(WORTH_KINDS), groups = none(WORTH_GROUPS), views = none(WORTH_VIEWS), rows: Worth[] = [];
  let old = 0;
  const only = ask.line === undefined ? undefined : new Set(lineage(t, ix, ask.line).flatMap((g) => (ask.gen === undefined || g.gen === ask.gen ? [...g.at.keys()] : [])));
  for (const w of all) {
    if (only && !only.has(w.id)) continue;
    const view: WorthView = Object.hasOwn(aside, worthKey(w)) ? "aside" : w.looked ? "searched" : "fresh", mine = view === ask.view;
    // what was searched or put aside is shown whatever its age
    if (w.old && !ask.old && view === "fresh") { if (mine && w.kind === ask.kind) old++; continue; }
    if (mine) kinds[w.kind]++;
    if (w.kind !== ask.kind) continue;
    views[view]++;
    if (!mine) continue;
    groups[w.group]++;
    if (!ask.group || w.group === ask.group) rows.push(w);
  }
  const homeId = t.meta.homePersonId, home = homeId ? t.persons.get(homeId)?.names[0] : undefined;
  return {
    kinds, groups, views, old, total: rows.length, ...(home && { home: home.call || home.given.trim().split(/\s+/)[0] || undefined }),
    rows: rows.slice(0, ask.count ?? 50).map((w) => { const words = wordsFor(t, ix, via, w.id); const say = worthTodo(w), listed = todosOf(t, t.persons.get(w.id)!).some((x) => !x.done && x.text === say); return { ...w, ...(words && { words }), ...(listed && { listed: true as const }) }; }),
  };
}
