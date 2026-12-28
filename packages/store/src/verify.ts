// Checks an export by reading it back. The written file is imported again
// with Atavus's own importers and compared with what was meant to go in: counts
// per kind, then person by person (names, sex, events with dates and places,
// parents, partners, children and how they are related), family by family,
// note texts and source titles. What the format can't hold is not counted as
// a difference: the writers list those as losses.
// Messages hold ids and counts only, never names.

import { asGregorian, buildIndex, isMain, placeChain, placeKey, roleName, type Collection, type DateValue, type Event, type EventRef, type Id, type Tree, COLLECTIONS, did, didN } from "@atavus/model";

export type VerifyFormat = "gedcom551" | "gedcom7" | "gramps" | "atavus";

export interface VerifyCheck { what: string; expected: number; found: number; ok: boolean; note?: string }
export interface VerifyDifference { what: string; count: number; examples: string[] }
export interface MediaCheck { expected: number; found: number; damaged: string[]; missing: string[] }

export interface VerifyReport {
  ok: boolean;
  checks: VerifyCheck[];
  differences: VerifyDifference[];
  media?: MediaCheck;
  ms: number;
}

export interface VerifyInput {
  format: VerifyFormat;
  /** What was meant to be written (the selection). */
  expected: Tree;
  /** What reading the file back gave. */
  found: Tree;
  /** Record id in `expected` → id in `found`. */
  idMap: (c: Collection, id: Id) => Id | undefined;
  /** Count of events and citations as written (GEDCOM writes shared ones once per use). */
  writes?: { events: Map<Id, number>; citations: Map<Id, number> };
  media?: MediaCheck;
}

const norm = (s: string | undefined) => (s ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
const ALIAS: Record<string, string> = { militaryservice: "military", divorcefiling: "divorcefiled", adopted: "adoption" };
const typeKey = (e: Event) => {
  const k = (e.type === "custom" ? e.customType ?? "" : e.type).toLowerCase().replace(/[\s_]/g, "");
  return ALIAS[k] ?? k;
};

export function verifyExport(v: VerifyInput): VerifyReport {
  const t0 = performance.now();
  const A = v.expected, B = v.found;
  const ged = v.format === "gedcom551" || v.format === "gedcom7";
  const exact = v.format === "atavus";
  const ia = buildIndex(A), ib = buildIndex(B);
  const checks: VerifyCheck[] = [];
  const diffs = new Map<string, VerifyDifference>();
  const differ = (what: string, example: string) => {
    let d = diffs.get(what);
    if (!d) diffs.set(what, (d = { what, count: 0, examples: [] }));
    d.count++;
    if (d.examples.length < 5) d.examples.push(example);
  };
  const map = (c: Collection, id: Id | undefined) => (id ? v.idMap(c, id) : undefined);

  const dateKey = (was?: DateValue) => {
    const d = was && ged && was.calendar === "islamic" ? { ...was, ...asGregorian(was), calendar: undefined } : was;
    if (!d) return "";
    if (d.mod === "text" || !d.start?.y) return `t:${norm(d.text).toLowerCase()}`;
    const p = (x?: DateValue["start"]) => (x ? `${x.bc ? "-" : ""}${x.y}-${x.m ?? 0}-${x.d ?? 0}${v.format === "gedcom7" || !x.dualYear ? "" : `/${x.dualYear}`}` : "");
    const mod = d.mod === "exact" && d.quality && ged ? (d.quality === "estimated" ? "estimated" : "calculated") : d.mod;
    const cal = d.calendar === "swedish" ? (ged ? "" : d.calendar) : d.calendar ?? "";
    return `${mod}:${p(d.start)}:${p(d.end)}:${cal}`;
  };
  const eventKey = (t: Tree, id: Id, age?: string) => {
    const e = t.events.get(id);
    if (!e) return "?";
    const desc = ged && norm(e.description).toUpperCase() === "Y" && e.type !== "custom" ? "" : norm(e.description);
    return [typeKey(e), dateKey(e.date), placeChain(t, e.placeId).join(", ").toLowerCase(), desc, norm(e.cause), norm(e.agency), norm(age)].join("|");
  };
  const multiset = (xs: string[]) => xs.slice().sort().join("\n");

  // ---------- counts
  const count = (what: string, c: Collection, expected: number, note?: string) => {
    const found = B[c].size;
    checks.push({ what, expected, found, ok: expected === found, ...(note ? { note } : {}) });
  };
  const sum = (m?: Map<Id, number>) => [...(m?.values() ?? [])].reduce((a, b) => a + b, 0);
  const labels: Record<Collection, string> = {
    persons: did("People"), families: did("Families"), events: did("Events"), places: did("Places"), sources: did("Sources"), citations: did("Citations"),
    repositories: did("Repositories"), notes: did("Notes"), media: did("Photos and other media"),
  };
  for (const c of COLLECTIONS) {
    if (ged && c === "events") { count(labels[c], c, sum(v.writes?.events), did("shared events are written once for each person")); continue; }
    if (ged && c === "citations") { count(labels[c], c, sum(v.writes?.citations), did("shared citations are written once for each use")); continue; }
    if (ged && c === "places") {
      // GEDCOM has place names on events only; reading them back makes one place per distinct name, and per larger place in it
      const keys = new Set<string>();
      for (const [id] of v.writes?.events ?? []) {
        const chain = placeChain(A, A.events.get(id)?.placeId);
        for (let i = 0; i < chain.length; i++) keys.add(placeKey(chain.slice(i)));
      }
      count(labels[c], c, keys.size, did("places as named on events"));
      continue;
    }
    count(labels[c], c, A[c].size);
  }

  // ---------- people
  for (const a of A.persons.values()) {
    const bid = map("persons", a.id);
    const b = bid ? B.persons.get(bid) : undefined;
    const ex = a.ref ?? a.id.slice(0, 8);
    if (!b) { differ(did("Person missing after reading back"), ex); continue; }
    const sexA = v.format === "gedcom551" && a.sex === "X" ? "U" : a.sex;
    if (sexA !== b.sex) differ(did("Sex"), ex);
    if (a.names.length !== b.names.length) differ(did("Number of names"), ex);
    a.names.forEach((n, i) => {
      const m = b.names[i];
      if (!m) return;
      if (norm(n.given) !== norm(m.given)) differ(did("Given name"), ex);
      // GEDCOM separates surnames with commas: a surname with a comma in it comes back as two, with the same text
      const sur = (x: typeof n) => (ged ? x.surnames.map((s) => s.name).join(",").replace(/\s*,\s*/g, ",") : x.surnames.map((s) => s.name).join("|"));
      if (sur(n) !== sur(m)) differ(did("Surnames"), ex);
      if (norm(n.title) !== norm(m.title) || norm(n.suffix) !== norm(m.suffix) || norm(n.nickname) !== norm(m.nickname)) differ(did("Title, suffix or nickname"), ex);
      if (!ged && (norm(n.call) !== norm(m.call) || (n.type ?? "") !== (m.type ?? "") && !(v.format === "gramps" && !["birth", "married", "aka"].includes(n.type ?? "x")))) differ(did("Call name or name type"), ex);
    });
    const refsA = a.eventRefs.filter((r) => !ged || r.role === "primary");
    if (multiset(refsA.map((r) => eventKey(A, r.eventId, r.age))) !== multiset(b.eventRefs.filter((r) => !ged || r.role === "primary").map((r) => eventKey(B, r.eventId, r.age)))) differ(did("Events (kind, date, place, description or age)"), ex);
    if (!ged && multiset(refsA.map((r) => r.role)) !== multiset(b.eventRefs.map((r) => r.role))) differ(did("Event roles"), ex);
    if (ged) {
      // written with the event, as many times as that is; without one that has a main person there is no place for it
      const part = (t: Tree, r: EventRef) => `${eventKey(t, r.eventId)}|${roleName(r.role, r.customRole)}`;
      const partsA = a.eventRefs.filter((r) => !isMain(r.role)).flatMap((r) => Array<string>(v.writes?.events.get(r.eventId) ?? 0).fill(part(A, r)));
      if (multiset(partsA) !== multiset(b.eventRefs.filter((r) => r.role !== "primary").map((r) => part(B, r)))) differ(did("Parts in other people's events (witness, godparent)"), ex);
    }
    if (multiset((a.links ?? []).map((l) => `${map("persons", l.personId)} ${l.relation}`)) !== multiset((b.links ?? []).map((l) => `${l.personId} ${l.relation}`))) differ(did("Links to people who aren't family"), ex);
    const fams = (ids: Id[] | undefined) => (ids ?? []).map((f) => map("families", f) ?? "?").sort().join();
    if (fams(ia.parentFamilies.get(a.id)) !== (ib.parentFamilies.get(b.id) ?? []).slice().sort().join()) differ(did("Parents"), ex);
    if (fams(ia.partnerFamilies.get(a.id)) !== (ib.partnerFamilies.get(b.id) ?? []).slice().sort().join()) differ(did("Partners"), ex);
    if ((ia.parentFamilies.get(a.id)?.[0] && map("families", ia.parentFamilies.get(a.id)![0]) !== ib.parentFamilies.get(b.id)?.[0]) && !ged) differ(did("Main parents"), ex);
    if (a.mediaRefs?.length !== b.mediaRefs?.length) differ(did("Number of photos"), ex);
    if (JSON.stringify(a.mediaRefs.map((m) => m.region ?? null)) !== JSON.stringify(b.mediaRefs.map((m) => m.region ?? null))) differ(did("Photo crops"), ex);
    if (v.format !== "gramps" && JSON.stringify(a.mediaRefs.map((m) => [m.mark, m.cut])) !== JSON.stringify(b.mediaRefs.map((m) => [m.mark, m.cut]))) differ(did("Where people are in photos"), ex);
    if (a.noteIds?.length !== b.noteIds?.length) differ(did("Number of notes"), ex);
    if (a.citationIds?.length !== b.citationIds?.length) differ(did("Number of sources cited"), ex);
    if ((a.attributes?.length ?? 0) !== (b.attributes?.length ?? 0)) differ(did("Number of other facts (attributes)"), ex);
    if (multiset(a.tags ?? []) !== multiset(b.tags ?? [])) differ(did("Tags"), ex);
    if ((a.uid ?? "") !== (b.uid ?? "")) differ(did("Unique id (_UID)"), ex);
    if (exact && JSON.stringify(a) !== JSON.stringify(b)) differ(did("Person record not identical"), ex);
  }

  // ---------- families
  for (const f of A.families.values()) {
    const bid = map("families", f.id);
    const g = bid ? B.families.get(bid) : undefined;
    const ex = f.ref ?? f.id.slice(0, 8);
    if (!g) { differ(did("Family missing after reading back"), ex); continue; }
    if (map("persons", f.fatherId) !== g.fatherId || map("persons", f.motherId) !== g.motherId) differ(did("Partners of a family"), ex);
    const kids = (list: typeof f.children, m: (id: Id) => Id | undefined) => list.map((c) => `${m(c.personId)}:${c.fatherRel ?? "birth"}:${c.motherRel ?? "birth"}`).join();
    if (kids(f.children, (id) => map("persons", id)) !== kids(g.children, (id) => id)) differ(did("Children, their order or how they are related"), ex);
    if (!ged && f.type !== g.type) differ(did("Family type"), ex);
    const refsA = f.eventRefs.filter((r) => !ged || r.role === "family" || r.role === "primary");
    if (multiset(refsA.map((r) => eventKey(A, r.eventId, r.age))) !== multiset(g.eventRefs.map((r) => eventKey(B, r.eventId, r.age)))) differ(did("Family events"), ex);
    if (exact && JSON.stringify(f) !== JSON.stringify(g)) differ(did("Family record not identical"), ex);
  }

  // ---------- texts
  const texts = (t: Tree) => multiset([...t.notes.values()].map((n) => norm(n.text)));
  if (texts(A) !== texts(B)) differ(did("Note texts"), didN(A.notes.size, "{n} note", "{n} notes"));
  if (multiset([...A.sources.values()].map((s) => norm(s.title))) !== multiset([...B.sources.values()].map((s) => norm(s.title)))) differ(did("Source titles"), didN(A.sources.size, "{n} source", "{n} sources"));
  if (multiset([...A.citations.values()].map((c) => norm(c.page))) !== multiset([...B.citations.values()].map((c) => norm(c.page))) && !ged) differ(did("Citation pages"), didN(A.citations.size, "{n} citation", "{n} citations"));
  if (exact) {
    for (const c of COLLECTIONS) {
      if (c === "persons" || c === "families") continue;
      for (const [id, o] of A[c]) if (JSON.stringify(o) !== JSON.stringify(B[c].get(id))) differ(did("{change}: record not identical", { change: labels[c] }), id.slice(0, 8));
    }
    if (JSON.stringify(A.meta) !== JSON.stringify(B.meta)) differ(did("Tree details (name, home person)"), A.meta.name);
  }

  const differences = [...diffs.values()];
  const mediaOk = !v.media || (!v.media.damaged.length && !v.media.missing.length && v.media.expected === v.media.found);
  return {
    ok: checks.every((c) => c.ok) && !differences.length && mediaOk,
    checks, differences, ...(v.media ? { media: v.media } : {}),
    ms: Math.round(performance.now() - t0),
  };
}
