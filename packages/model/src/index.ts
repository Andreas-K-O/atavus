// The family graph the tree and the charts are drawn from: people and families, and little else.
// The records themselves are in tree.ts.

import { nameMatcher, type NameMatch } from "./names";
import { sayYear } from "./dates";
import type { ChildRelation } from "./tree";
import { t as t_ } from "./words";

export type GraphSex = "M" | "F" | "U";

/** A person as the layout and search see them: display fields and links only. */
export interface GraphPerson {
  id: string;
  given: string;
  surname: string;
  sex: GraphSex;
  /** Display text for the year part, e.g. "1850", "abt. 1850". Empty if unknown. */
  birth: string;
  death: string;
  /** True if a death (or burial) event exists, even without a date. */
  deceased: boolean;
  /** Families this person is a child in, preferred (birth) family first. */
  childOf: string[];
  /** Families this person is a partner in, in order. */
  partnerIn: string[];
  photo?: string;
}

export interface GraphFamily {
  id: string;
  partners: string[]; // 0–2 person ids
  children: string[];
  /** Relation of each child to this family, keyed by child id. Missing = birth. */
  relation?: Record<string, ChildRelation>;
}

export interface FamilyGraph {
  persons: Map<string, GraphPerson>;
  families: Map<string, GraphFamily>;
}

export function emptyGraph(): FamilyGraph {
  return { persons: new Map(), families: new Map() };
}

export function displayName(p: GraphPerson): string {
  const n = `${p.given} ${p.surname}`.trim();
  return n || t_("(no name)");
}

export function years(p: GraphPerson): string {
  if (!p.birth && !p.death) return p.deceased ? t_("Deceased") : "";
  if (!p.deceased && !p.death) return sayYear(p.birth);
  return `${sayYear(p.birth)}–${sayYear(p.death)}`;
}

/** Parents of a person through their first (preferred) family, or through `familyId` if they are a child in it. */
export function parentsOf(g: FamilyGraph, id: string, familyId?: string): { family?: GraphFamily; father?: string; mother?: string } {
  const p = g.persons.get(id);
  const famId = familyId && p?.childOf.includes(familyId) ? familyId : p?.childOf[0];
  const family = famId ? g.families.get(famId) : undefined;
  if (!family) return {};
  let father: string | undefined;
  let mother: string | undefined;
  for (const pid of family.partners) {
    const sex = g.persons.get(pid)?.sex;
    if (sex === "F" && !mother) mother = pid;
    else if (!father) father = pid;
    else mother ??= pid;
  }
  return { family, father, mother };
}

export function partnerIn(f: GraphFamily, id: string): string | undefined {
  return f.partners.find((p) => p !== id);
}

// ---------- search ----------

export interface SearchIndex {
  ids: string[];
  keys: string[]; // lowercase "given surname"
  /** Names of places, and which of them each person has (person-places.ts). */
  places?: string[][];
  within?: Record<number, string>;
  at?: (number[] | undefined)[];
}

export function buildSearchIndex(g: FamilyGraph): SearchIndex {
  const ids: string[] = [];
  const keys: string[] = [];
  for (const p of g.persons.values()) {
    ids.push(p.id);
    keys.push(`${p.given} ${p.surname}`.toLowerCase());
  }
  return { ids, keys };
}

/** place: where they lived, when that is what was found. */
export interface SearchHit { id: string; match: NameMatch; place?: string }

/**
 * People whose name has every word typed. Names written that way come first,
 * then other spellings (Kristian/Christian) and the same father's name
 * (Olsen/Olsdatter).
 */
export function searchNames(ix: SearchIndex, query: string, limit = 20): SearchHit[] {
  if (!query.trim()) return [];
  const match = nameMatcher(query);
  const by: SearchHit[][] = [[], [], [], []];
  for (let i = 0; i < ix.keys.length && by[0]!.length < limit; i++) {
    const m = match(ix.keys[i]!);
    if (m !== undefined && by[m]!.length < limit) by[m]!.push({ id: ix.ids[i]!, match: m });
  }
  const named = by.flat().slice(0, limit);
  if (!ix.places) return named;
  // many can have a farm's name as their surname: a third of the list is kept for who lived there
  const there = inPlaces(ix, query, new Set(named.map((h) => h.id)), Math.max(limit - named.length, Math.floor(limit / 3)));
  return [...named.slice(0, limit - there.length), ...there];
}

/** People by where they lived: every word is in the name or in a place, one at least in a place. */
function inPlaces(ix: SearchIndex, query: string, had: Set<string>, limit: number): SearchHit[] {
  const words = query.split(/[\s,]+/).filter(Boolean).map((w) => {
    const match = nameMatcher(w), places = new Set<number>();
    if (w.length >= 3) ix.places!.forEach((names, i) => { if (names.some((n) => { const m = match(n.toLowerCase()); return m === 0 || m === 2; })) places.add(i); });
    return { match, places };
  });
  const by: SearchHit[][] = [[], []];
  if (!words.some((w) => w.places.size)) return [];
  for (let i = 0; i < ix.keys.length && by[0]!.length < limit; i++) {
    const at = ix.at![i];
    if (!at || had.has(ix.ids[i]!)) continue;
    let where: number | undefined, named = 0;
    const ok = words.every((w) => {
      const m = words.length > 1 ? w.match(ix.keys[i]!) : undefined;
      if (m !== undefined && m < 3) { named++; return true; }
      const n = at.find((x) => w.places.has(x));
      if (n !== undefined) where ??= n;
      return n !== undefined;
    });
    // with a part of the name in it first
    if (ok && where !== undefined) by[named ? 0 : 1]!.push({ id: ix.ids[i]!, match: 3, place: [ix.places![where]![0]!, ix.within?.[where]].filter(Boolean).join(", ") });
  }
  return by.flat().slice(0, limit);
}

export const search = (ix: SearchIndex, query: string, limit = 20): string[] => searchNames(ix, query, limit).map((h) => h.id);

export interface GraphStats {
  persons: number;
  families: number;
  withPhoto: number;
  noName: number;
}

export function stats(g: FamilyGraph): GraphStats {
  let withPhoto = 0;
  let noName = 0;
  for (const p of g.persons.values()) {
    if (p.photo) withPhoto++;
    if (!p.given && !p.surname) noName++;
  }
  return { persons: g.persons.size, families: g.families.size, withPhoto, noName };
}

// ---------- full model ----------

export * from "./tree";
export * from "./person-places";
export * from "./dates";
export { asGregorian, GEDCOM_MONTHS } from "./calendars";
export * from "./refs";
export * from "./index-tree";
export * from "./check";
export * from "./places";
export * from "./report";
export * from "./wire";
export * from "./labels";
export * from "./names";
export * from "./lists";
export * from "./richtext";
export * from "./profile";
export * from "./life-short";
export * from "./date-input";
export { monthLanguages } from "./date-words";
export * from "./edit";
export * from "./relations";
export * from "./parts";
export { type LinkCommand, type PartInput } from "./links";
export * from "./sources";
export * from "./place-edit";
export * from "./media-edit";
export * from "./photo-tags";
export * from "./photo-family";
export * from "./words";
export * from "./join";
export * from "./faces";
export * from "./merge";
export * from "./match-trees";
export * from "./match-facts";
export * from "./aside";
export * from "./aside-memory";
export * from "./bring-in";
export * from "./consistency";
export * from "./bulk";
export * from "./fields";
export * from "./replace";
export * from "./gaps";
export * from "./repair";
export * from "./kinship";
export * from "./select";
export { openPlace, withOpenPlaces } from "./open-places";
export { hasPrivate, hideLiving, LEFT_OUT } from "./hide-living";
export { same } from "./same";
export { ChangedSince, meet, refit, touched, type ConflictRow, type Met } from "./together";
export { familiesApart, familySide, SOURCE_FIELDS, type FamilySide, type SourceField } from "./merge-more";
export { alikeIndex, alikePeople, type Alike, type AlikeResult, type NewPerson } from "./alike";
export * from "./countries";
export * from "./locale";
export * from "./writing";
export * from "./example";
export * from "./match-files";
export { AREA_WORDS, bareArea, foldPlace, JOIN_WORDS } from "./area-words";
export * from "./map-facts";
export * from "./life";
export * from "./search-sites";
export * from "./person-search";
export * from "./worth";
export * from "./record-kinds";
export * from "./lines-known";
export * from "./todo";
export * from "./marked";
export { tagKey, tagList, type TagCommand, type TagCount } from "./tags";
export * from "./filters";
export * from "./suggest";
export * from "./scan";
export * from "./suggest-many";
export { hasRecord, recordUrl, siteName, type RecordCommand } from "./record";
export { generationName } from "./reports/lines";
export { calendarToFollow } from "./reports/whole";
import type { Family, Person, Tree } from "./tree";
import { surnameText } from "./labels";

/** All surnames of a name in order, with prefixes and connectors: "Olsen Haugen", "van Berg". */
import { yearText } from "./dates";
import { buildIndex, type Changed, type TreeIndex } from "./index-tree";

/**
 * The slim graph the layout and search work on, derived from the full tree.
 * Cheap to rebuild (a few ms for 16,000 people).
 */
export function graphFromTree(t: Tree, ix: TreeIndex = buildIndex(t)): FamilyGraph {
  const g = emptyGraph();
  for (const p of t.persons.values()) g.persons.set(p.id, graphPerson(t, ix, p));
  for (const f of t.families.values()) g.families.set(f.id, graphFamily(f));
  return g;
}
function yearOfType(t: Tree, refs: { eventId: string; role: string }[], types: string[]) {
  for (const type of types) {
    for (const r of refs) {
      const e = t.events.get(r.eventId);
      if (e && e.type === type && (r.role === "primary" || r.role === "family")) return { found: true, year: yearText(e.date) };
    }
  }
  return { found: false, year: "" };
}
function graphPerson(t: Tree, ix: TreeIndex, p: Person): GraphPerson {
  const n = p.names[0];
  const b = yearOfType(t, p.eventRefs, ["birth"]);
  const bap = b.year ? b : yearOfType(t, p.eventRefs, ["baptism", "christening"]);
  const d = yearOfType(t, p.eventRefs, ["death"]);
  const bur = d.year ? d : yearOfType(t, p.eventRefs, ["burial", "cremation"]);
  const first = p.mediaRefs.find((r) => !r.paper), media = first && t.media.get(first.mediaId);
  return {
    id: p.id,
    given: n?.given ?? "",
    surname: n ? surnameText(n) : "",
    sex: p.sex === "M" || p.sex === "F" ? p.sex : "U",
    birth: b.year || (bap.year ? `bapt. ${bap.year}` : ""),
    death: d.year || (bur.year ? `bur. ${bur.year}` : ""),
    deceased: p.living === false || d.found || bur.found,
    childOf: [...(ix.parentFamilies.get(p.id) ?? [])],
    partnerIn: [...(ix.partnerFamilies.get(p.id) ?? [])],
    ...(media ? { photo: media.path ?? media.originalPath } : {}),
  };
}
function graphFamily(f: Family): GraphFamily {
  const relation: Record<string, ChildRelation> = {};
  for (const c of f.children) {
    const rel = [c.fatherRel, c.motherRel].find((r) => r && r !== "birth");
    if (rel) relation[c.personId] = rel === "sponsored" ? "unknown" : rel;
  }
  return {
    id: f.id,
    partners: [f.fatherId, f.motherId].filter((x): x is string => !!x),
    children: f.children.map((c) => c.personId),
    ...(Object.keys(relation).length ? { relation } : {}),
  };
}

/** What is different in a graph. Those in `gone` are taken out first: someone may be gone and back again, at the end. */
export interface GraphPatch { gone: { persons: string[]; families: string[] }; persons: GraphPerson[]; families: GraphFamily[] }
/** What a change does to the graph: `t` and `ix` have the change already. */
export function graphPatch(t: Tree, ix: TreeIndex, changes: Changed[]): GraphPatch {
  const out: GraphPatch = { gone: { persons: [], families: [] }, persons: [], families: [] }, people = new Set<string>(), families = new Set<string>();
  const using = (id: string) => { for (const u of ix.usedBy.get(id) ?? []) if (u.collection === "persons") people.add(u.id); };
  // people who are new first, in their own order: that is where they stand in the tree
  for (const { c, id, was, is } of changes) if (c === "persons") { people.add(id); if (was === null || is === null) out.gone.persons.push(id); }
  for (const { c, id, was, is } of changes) {
    if (c === "families") {
      families.add(id);
      if (was === null || is === null) out.gone.families.push(id);
    } else if (c === "events" || c === "media") using(id);
  }
  for (const { c, was, is } of changes) if (c === "families") for (const f of [was, is] as (Family | null)[]) if (f) for (const id of [f.fatherId, f.motherId, ...f.children.map((x) => x.personId)]) if (id) people.add(id);
  for (const id of people) { const p = t.persons.get(id); if (p) out.persons.push(graphPerson(t, ix, p)); }
  for (const id of families) { const f = t.families.get(id); if (f) out.families.push(graphFamily(f)); }
  return out;
}
/** A graph with a patch applied; the one given stays as it was. */
export function patchGraph(g: FamilyGraph, p: GraphPatch): FamilyGraph {
  const now: FamilyGraph = { ...g, persons: new Map(g.persons), families: new Map(g.families) };
  for (const id of p.gone.persons) now.persons.delete(id);
  for (const id of p.gone.families) now.families.delete(id);
  for (const x of p.persons) now.persons.set(x.id, x);
  for (const x of p.families) now.families.set(x.id, x);
  return now;
}
/** Several one after the other, as one. */
export function joinPatches(list: readonly GraphPatch[]): GraphPatch {
  const one = <T extends { id: string }>(gone: (p: GraphPatch) => string[], rows: (p: GraphPatch) => T[]) => {
    const out = new Set<string>(), now = new Map<string, T>();
    for (const p of list) { for (const id of gone(p)) { out.add(id); now.delete(id); } for (const x of rows(p)) now.set(x.id, x); }
    return { gone: [...out], rows: [...now.values()] };
  };
  const p = one((x) => x.gone.persons, (x) => x.persons), f = one((x) => x.gone.families, (x) => x.families);
  return { gone: { persons: p.gone, families: f.gone }, persons: p.rows, families: f.rows };
}
export * from "./reports/doc";
export * from "./reports/html";
export * from "./reports/list";
export type { ChosenPeople } from "./reports/people-list";
export * from "./reports/book";
export * from "./reports/word";
export * from "./reports/portraits";
export { caption as photoCaption } from "./reports/maker";
export type { ReportLiving } from "./reports/maker";
