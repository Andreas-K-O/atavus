// Gramps XML importer (the `data.gramps` inside a .gpkg, Gramps XML 1.7.x).
// Maps every Gramps record onto the model (docs/DATA-MODEL.md). Anything not
// mapped is kept as raw data on its record and counted in the report. The
// report also compares every link in the file with every link imported.

import { buildIndex, checkTree, COLLECTIONS, emptyTree, forEachRef, gedcomDateText, newId, PlaceBuilder, sortKey, summarize, treeCounts, type Attribute, type Calendar, type ChildRelation, type Citation, type Collection, type Confidence, type DatePart, type DateValue, type Event, type EventRef, type EventRole, type EventType, type Family, type FamilyType, type ImportCheck, type ImportReportBase, type Media, type MediaRef, type Note, type NoteStyle, type Person, type PersonLink, type PersonName, type Place, type RawTag, type Repository, type Sex, type Source, type Surname, type Tree, did, didN } from "@atavus/model";
import { kid, kids, parseXml, type XmlEl } from "./xml";

export interface GrampsImportReport extends ImportReportBase {
  format: "gramps";
  xmlVersion: string;
  /** Gramps' base media folder, from the header. */
  mediaPath: string;
  /** Gramps places that were flat titles, and how they were split and merged. */
  places: { grampsPlaces: number; hierarchical: boolean; recordsAfterSplit: number; mergedDuplicates: number };
}

export interface GrampsImportResult {
  tree: Tree;
  report: GrampsImportReport;
  /** Gramps handle → new id. */
  idOf: Map<string, string>;
}

// ---------------------------------------------------------------- value maps

const EVENT_TYPES: Record<string, EventType> = {
  Birth: "birth", Death: "death", Burial: "burial", Cremation: "cremation", Baptism: "baptism",
  Christening: "christening", Adopted: "adoption", Confirmation: "confirmation", "First Communion": "first_communion",
  Ordination: "ordination", Residence: "residence", Occupation: "occupation", Education: "education",
  Graduation: "graduation", Retirement: "retirement", "Military Service": "military", Emigration: "emigration",
  Immigration: "immigration", Naturalization: "naturalization", Census: "census", Probate: "probate", Will: "will",
  Property: "property", "Nobility Title": "nobility_title", Religion: "religion", Marriage: "marriage",
  "Marriage Banns": "marriage_banns", "Marriage Contract": "marriage_contract", "Marriage License": "marriage_license",
  "Marriage Settlement": "marriage_settlement", Engagement: "engagement", Divorce: "divorce",
  "Divorce Filing": "divorce_filed", Annulment: "annulment",
};
const ROLES: Record<string, EventRole> = {
  Primary: "primary", Family: "family", Witness: "witness", Informant: "informant", Clergy: "clergy",
  Celebrant: "celebrant", Aide: "aide", Bride: "bride", Groom: "groom", Unknown: "unknown", Godparent: "godparent",
};
const CHILD_REL: Record<string, ChildRelation | undefined> = {
  Birth: undefined, Adopted: "adopted", Stepchild: "step", Foster: "foster", Sponsored: "sponsored",
  Unknown: "unknown", None: "unknown",
};
const FAMILY_TYPES: Record<string, FamilyType> = {
  Married: "married", Unmarried: "unmarried", "Civil Union": "civil", Unknown: "unknown",
};
const NAME_TYPES: Record<string, PersonName["type"]> = {
  "Birth Name": "birth", "Married Name": "married", "Also Known As": "aka", Unknown: undefined,
};
const CALENDARS: Record<string, Calendar> = {
  Julian: "julian", Hebrew: "hebrew", "French Republican": "french", Islamic: "islamic", Swedish: "swedish",
};
const DATE_MODS: Record<string, DateValue["mod"]> = { about: "about", before: "before", after: "after", from: "from", to: "to" };

// ---------------------------------------------------------------- dates

function gPart(v: string | undefined): DatePart | undefined {
  const m = /^(-?)(\d+)(?:-(\d\d?))?(?:-(\d\d?))?$/.exec((v ?? "").trim());
  if (!m || Number(m[2]) === 0) return undefined;
  const p: DatePart = { y: Number(m[2]) };
  if (m[1]) p.bc = true;
  if (m[3] && Number(m[3])) p.m = Number(m[3]);
  if (m[4] && Number(m[4])) p.d = Number(m[4]);
  return p;
}

/** A Gramps date element (dateval, daterange, datespan, datestr) → DateValue. */
export function grampsDate(el: XmlEl): DateValue | undefined {
  const a = el.attrs;
  const finish = (v: Omit<DateValue, "text" | "sort">): DateValue => {
    const out: DateValue = { ...v, text: gedcomDateText(v), sort: sortKey(v.start) };
    const cal = a.cformat ? CALENDARS[a.cformat] : undefined;
    if (cal) { out.calendar = cal; out.sort = sortKey(v.start, cal); out.text = gedcomDateText(out); }
    if (a.quality === "estimated" || a.quality === "calculated") out.quality = a.quality;
    if (a.newyear && a.newyear !== "Jan1") out.newYear = a.newyear;
    if (a.dualdated === "1" && out.start?.y) out.start.dualYear = (out.start.y + 1) % 100;
    return out;
  };
  switch (el.name) {
    case "datestr": return { mod: "text", text: a.val ?? "", sort: 0 };
    case "dateval": {
      const start = gPart(a.val);
      if (!start) return a.val ? { mod: "text", text: a.val, sort: 0 } : undefined;
      let mod: DateValue["mod"] = a.type ? DATE_MODS[a.type] ?? "exact" : "exact";
      if (mod === "exact" && a.quality === "estimated") mod = "estimated";
      if (mod === "exact" && a.quality === "calculated") mod = "calculated";
      return finish({ mod, start });
    }
    case "daterange":
    case "datespan": {
      const start = gPart(a.start), end = gPart(a.stop);
      if (!start || !end) return { mod: "text", text: `${a.start ?? ""}–${a.stop ?? ""}`, sort: 0 };
      return finish({ mod: el.name === "daterange" ? "between" : "fromTo", start, end });
    }
  }
  return undefined;
}
const DATE_ELS = new Set(["dateval", "daterange", "datespan", "datestr"]);

// ---------------------------------------------------------------- importer

export function importGramps(xml: string, opts: { name?: string } = {}): GrampsImportResult {
  const t0 = performance.now();
  const db = parseXml(xml);
  if (db.name !== "database") throw new Error(`Not a Gramps XML file (root is <${db.name}>)`);
  const ns = db.attrs.xmlns ?? "";
  const tree = emptyTree(opts.name ?? "Family tree");
  const warnings: string[] = [];
  const warn = (w: string) => { if (warnings.length < 200) warnings.push(w); };
  const unmapped: Record<string, number> = {};
  const idOf = new Map<string, string>();
  const section = (name: string) => kid(db, name)?.children ?? [];

  const header = kid(db, "header");
  const created = header ? kid(header, "created") : undefined;
  tree.meta.sourceProgram = `Gramps ${created?.attrs.version ?? ""}`.trim();
  const mediaPath = (header && kid(header, "mediapath")?.text.trim()) ?? "";

  // handles → ids first, so links resolve in one pass
  const SECTIONS: [string, string, Collection][] = [
    ["people", "person", "persons"], ["families", "family", "families"], ["events", "event", "events"],
    ["places", "placeobj", "places"], ["sources", "source", "sources"], ["citations", "citation", "citations"],
    ["repositories", "repository", "repositories"], ["notes", "note", "notes"], ["objects", "object", "media"],
  ];
  const inFile: Record<string, number> = {};
  for (const [sec, el, coll] of SECTIONS) {
    for (const r of section(sec)) {
      if (r.name !== el) continue;
      inFile[coll] = (inFile[coll] ?? 0) + 1;
      if (r.attrs.handle) idOf.set(r.attrs.handle, newId());
    }
  }
  const handleKind = new Map<string, Collection>();
  for (const [sec, el, coll] of SECTIONS) for (const r of section(sec)) if (r.name === el && r.attrs.handle) handleKind.set(r.attrs.handle, coll);

  /** Resolve an hlink to an id of the expected kind; warn and return undefined otherwise. */
  const link = (el: XmlEl, kind: Collection, where: string): string | undefined => {
    const h = el.attrs.hlink;
    const id = h ? idOf.get(h) : undefined;
    if (!id || handleKind.get(h!) !== kind) { warn(did("{where}: <{name}> points at a missing {what}", { where, name: el.name, what: kind.replace(/s$/, "") })); return undefined; }
    return id;
  };

  // ---------- raw data for anything unmapped
  const toRaw = (el: XmlEl): RawTag => ({
    tag: el.name,
    value: el.text,
    children: [...Object.entries(el.attrs).map(([k, v]) => ({ tag: `@${k}`, value: v, children: [] })), ...el.children.map(toRaw)],
  });
  const keep = (obj: { raw?: RawTag[] }, el: XmlEl, path: string) => {
    (obj.raw ??= []).push(toRaw(el));
    unmapped[path] = (unmapped[path] ?? 0) + 1;
  };

  // ---------- shared sub-elements
  const changed = (r: XmlEl) => (r.attrs.change ? new Date(Number(r.attrs.change) * 1000).toISOString().slice(0, 19) : undefined);
  /** Gramps ID, change time and privacy, common to all records. */
  const base = (obj: { ref?: string; changed?: string; private?: boolean }, r: XmlEl) => {
    if (r.attrs.id) obj.ref = r.attrs.id;
    const ch = changed(r);
    if (ch) obj.changed = ch;
    if (r.attrs.priv === "1") obj.private = true;
  };
  type Linkable = { noteIds?: string[]; citationIds?: string[] };
  /** noteref / citationref on anything; returns false for other elements. */
  const refsOn = (obj: Linkable, c: XmlEl, where: string): boolean => {
    if (c.name === "noteref") { const id = link(c, "notes", where); if (id) (obj.noteIds ??= []).push(id); return true; }
    if (c.name === "citationref") { const id = link(c, "citations", where); if (id) (obj.citationIds ??= []).push(id); return true; }
    return false;
  };
  const attribute = (c: XmlEl, path: string): Attribute => {
    const a: Attribute = { type: c.attrs.type ?? "", value: c.attrs.value ?? "" };
    if (c.attrs.priv === "1") a.private = true;
    for (const x of c.children) if (!refsOn(a, x, path)) keep(a, x, `${path}.${x.name}`);
    return a;
  };
  const objref = (c: XmlEl, path: string): MediaRef | undefined => {
    const mediaId = link(c, "media", path);
    if (!mediaId) return undefined;
    const m: MediaRef = { mediaId };
    if (c.attrs.priv === "1") m.private = true;
    for (const x of c.children) {
      if (x.name === "region") {
        const n = (k: string) => Number(x.attrs[k] ?? 0);
        m.region = [n("corner1_x"), n("corner1_y"), n("corner2_x"), n("corner2_y")];
      } else if (x.name === "attribute") (m.attributes ??= []).push(attribute(x, `${path}.objref.attribute`));
      else if (!refsOn(m, x, path)) {
        (m.attributes ??= []).push({ type: "", value: "", raw: [toRaw(x)] });
        unmapped[`${path}.objref.${x.name}`] = (unmapped[`${path}.objref.${x.name}`] ?? 0) + 1;
      }
    }
    return m;
  };
  /** Children every primary object can have. */
  const common = (obj: { noteIds: string[]; citationIds: string[]; mediaRefs: MediaRef[]; attributes?: Attribute[] }, c: XmlEl, path: string): boolean => {
    if (refsOn(obj, c, path)) return true;
    if (c.name === "objref") { const m = objref(c, path); if (m) obj.mediaRefs.push(m); return true; }
    if (c.name === "attribute" || c.name === "srcattribute") { (obj.attributes ??= []).push(attribute(c, `${path}.${c.name}`)); return true; }
    return false;
  };

  // ---------- notes
  for (const r of section("notes")) {
    if (r.name !== "note") continue;
    const id = idOf.get(r.attrs.handle!)!;
    const n: Note = { id, text: kid(r, "text")?.text ?? "" };
    base(n, r);
    if (r.attrs.type) n.type = r.attrs.type;
    if (r.attrs.format === "1") n.format = "preformatted";
    for (const c of r.children) {
      if (c.name === "text") continue;
      if (c.name === "style") {
        const st: NoteStyle = { name: c.attrs.name ?? "", ranges: kids(c, "range").map((x) => [Number(x.attrs.start), Number(x.attrs.end)] as [number, number]) };
        if (c.attrs.value !== undefined) st.value = c.attrs.value;
        (n.styles ??= []).push(st);
      } else keep(n, c, `note.${c.name}`);
    }
    tree.notes.set(id, n);
  }

  // ---------- media
  for (const r of section("objects")) {
    if (r.name !== "object") continue;
    const id = idOf.get(r.attrs.handle!)!;
    const m: Media = { id, originalPath: "", noteIds: [], citationIds: [], mediaRefs: [] };
    base(m, r);
    for (const c of r.children) {
      if (c.name === "file") {
        m.originalPath = c.attrs.src ?? "";
        if (c.attrs.mime) m.mime = c.attrs.mime;
        if (c.attrs.description) m.title = c.attrs.description;
        if (c.attrs.checksum) m.checksum = c.attrs.checksum;
      } else if (DATE_ELS.has(c.name)) { const d = grampsDate(c); if (d) m.date = d; }
      else if (!common(m, c, "object")) keep(m, c, `object.${c.name}`);
    }
    tree.media.set(id, m);
  }

  // ---------- repositories and sources
  for (const r of section("repositories")) {
    if (r.name !== "repository") continue;
    const id = idOf.get(r.attrs.handle!)!;
    const rp: Repository = { id, name: kid(r, "rname")?.text ?? "", noteIds: [], citationIds: [], mediaRefs: [] };
    base(rp, r);
    for (const c of r.children) {
      if (c.name === "rname") continue;
      if (c.name === "type") { if (c.text && c.text !== "Unknown") rp.type = c.text; }
      else if (c.name === "url" && c.attrs.href) (rp.urls ??= []).push(c.attrs.href);
      else if (c.name === "address") rp.address = c.children.map((x) => x.text).filter(Boolean).join("\n");
      else if (!common(rp, c, "repository")) keep(rp, c, `repository.${c.name}`);
    }
    tree.repositories.set(id, rp);
  }
  for (const r of section("sources")) {
    if (r.name !== "source") continue;
    const id = idOf.get(r.attrs.handle!)!;
    const s: Source = { id, title: "", repositoryRefs: [], noteIds: [], citationIds: [], mediaRefs: [] };
    base(s, r);
    for (const c of r.children) {
      switch (c.name) {
        case "stitle": s.title = c.text; break;
        case "sauthor": s.author = c.text; break;
        case "spubinfo": s.pubInfo = c.text; break;
        case "sabbrev": s.abbrev = c.text; break;
        case "reporef": {
          const rid = link(c, "repositories", "source");
          if (rid) { const rr: Source["repositoryRefs"][number] = { repositoryId: rid }; if (c.attrs.callno) rr.callNumber = c.attrs.callno; s.repositoryRefs.push(rr); }
          for (const x of c.children) keep(s, x, `source.reporef.${x.name}`);
          if (c.attrs.medium) unmapped["source.reporef@medium"] = (unmapped["source.reporef@medium"] ?? 0) + 1;
          break;
        }
        default: if (!common(s, c, "source")) keep(s, c, `source.${c.name}`);
      }
    }
    tree.sources.set(id, s);
  }

  // ---------- citations
  for (const r of section("citations")) {
    if (r.name !== "citation") continue;
    const id = idOf.get(r.attrs.handle!)!;
    const ci: Citation = { id, noteIds: [], citationIds: [], mediaRefs: [] };
    base(ci, r);
    for (const c of r.children) {
      if (c.name === "page") ci.page = c.text;
      else if (c.name === "confidence") ci.confidence = Math.max(0, Math.min(4, Number(c.text) || 0)) as Confidence;
      else if (c.name === "sourceref") { const sid = link(c, "sources", "citation"); if (sid) ci.sourceId = sid; }
      else if (DATE_ELS.has(c.name)) { const d = grampsDate(c); if (d) ci.date = d; }
      else if (!common(ci, c, "citation")) keep(ci, c, `citation.${c.name}`);
    }
    tree.citations.set(id, ci);
  }

  // ---------- places
  const placeEls = section("places").filter((r) => r.name === "placeobj");
  const hierarchical = placeEls.some((r) => kid(r, "placeref"));
  const builder = new PlaceBuilder(tree);
  const placeOfHandle = new Map<string, string>();
  for (const r of placeEls) {
    const names = kids(r, "pname");
    // the name is what Gramps shows and exports; ptitle is an older, cached title that can be stale
    const ptitle = kid(r, "ptitle")?.text.trim() ?? "";
    const title = names[0]?.attrs.value?.trim() || ptitle;
    let p: Place;
    if (hierarchical) {
      // the tree already has a hierarchy: take it as it is
      const id = idOf.get(r.attrs.handle!)!;
      p = { id, name: names[0]?.attrs.value ?? title, enclosedBy: [], noteIds: [], citationIds: [], mediaRefs: [] };
      tree.places.set(id, p);
      for (const pr of kids(r, "placeref")) {
        const pid = link(pr, "places", "place");
        if (!pid) continue;
        const l: Place["enclosedBy"][number] = { placeId: pid };
        const d = pr.children.find((x) => DATE_ELS.has(x.name));
        const dv = d ? grampsDate(d) : undefined;
        if (dv) l.date = dv;
        p.enclosedBy.push(l);
      }
    } else {
      // flat titles ("Farm, Parish, …, Norge"): split into the shared hierarchy; equal titles become one place
      const id = builder.fromTitle(title) ?? builder.fromTitle("(no name)")!;
      p = tree.places.get(id)!;
    }
    placeOfHandle.set(r.attrs.handle!, p.id);
    if (r.attrs.id) {
      if (!p.ref) p.ref = r.attrs.id;
      else (p.attributes ??= []).push({ type: "Merged Gramps ID", value: r.attrs.id });
    }
    const ch = changed(r);
    if (ch && (!p.changed || ch > p.changed)) p.changed = ch;
    if (r.attrs.priv === "1") p.private = true;
    if (r.attrs.type && r.attrs.type !== "Unknown") p.type = r.attrs.type;
    for (const c of r.children) {
      switch (c.name) {
        case "placeref": break;
        case "ptitle":
          if (ptitle && ptitle !== title && ptitle !== p.name) (p.altNames ??= []).push({ name: ptitle, lang: "x-gramps-title" });
          break;
        case "pname": {
          const v = c.attrs.value ?? "";
          if (v === p.name || (!hierarchical && v === title)) break;
          if (hierarchical && c === names[0]) break;
          const an: NonNullable<Place["altNames"]>[number] = { name: v };
          if (c.attrs.lang) an.lang = c.attrs.lang;
          const d = c.children.find((x) => DATE_ELS.has(x.name));
          const dv = d ? grampsDate(d) : undefined;
          if (dv) an.date = dv;
          (p.altNames ??= []).push(an);
          break;
        }
        case "coord": {
          const lat = Number(c.attrs.lat), long = Number(c.attrs.long);
          if (Number.isFinite(lat) && Number.isFinite(long)) { p.lat = lat; p.long = long; }
          else keep(p, c, "placeobj.coord"); // Gramps allows text like "60°N"; kept as written
          break;
        }
        default: if (!common(p, c, "placeobj")) keep(p, c, `placeobj.${c.name}`);
      }
    }
  }
  // place hlinks resolve through placeOfHandle (several Gramps places can share one record)
  const placeLink = (el: XmlEl, where: string) => {
    const id = el.attrs.hlink ? placeOfHandle.get(el.attrs.hlink) : undefined;
    if (!id) warn(did("{where}: points at a missing place", { where }));
    return id;
  };

  // ---------- events
  for (const r of section("events")) {
    if (r.name !== "event") continue;
    const id = idOf.get(r.attrs.handle!)!;
    const typeText = kid(r, "type")?.text.trim() ?? "";
    const type = EVENT_TYPES[typeText] ?? "custom";
    const e: Event = { id, type, noteIds: [], citationIds: [], mediaRefs: [] };
    base(e, r);
    if (type === "custom" && typeText) e.customType = typeText;
    for (const c of r.children) {
      if (c.name === "type") continue;
      if (DATE_ELS.has(c.name)) { const d = grampsDate(c); if (d) e.date = d; }
      else if (c.name === "place") { const pid = placeLink(c, "event"); if (pid) e.placeId = pid; }
      else if (c.name === "description") e.description = c.text;
      else if (c.name === "cause") e.cause = c.text;
      else if (c.name === "attribute" && c.attrs.type === "Cause" && !c.children.length && e.cause === undefined) e.cause = c.attrs.value ?? "";
      else if (c.name === "attribute" && c.attrs.type === "Agency" && !c.children.length && e.agency === undefined) e.agency = c.attrs.value ?? "";
      else if (!common(e, c, "event")) keep(e, c, `event.${c.name}`);
    }
    tree.events.set(id, e);
  }

  const eventRef = (c: XmlEl, where: string): EventRef | undefined => {
    const eventId = link(c, "events", where);
    if (!eventId) return undefined;
    const roleText = c.attrs.role ?? "Primary";
    const role = ROLES[roleText] ?? "custom";
    const r: EventRef = { eventId, role };
    if (role === "custom") r.customRole = roleText;
    for (const x of c.children) {
      if (x.name === "attribute" && x.attrs.type === "Age" && !x.children.length && r.age === undefined) r.age = x.attrs.value ?? "";
      else if (x.name === "attribute") (r.attributes ??= []).push(attribute(x, `${where}.eventref.attribute`));
      else if (!refsOn(r, x, where)) keep(r, x, `${where}.eventref.${x.name}`);
    }
    if (c.attrs.priv === "1") r.private = true;
    return r;
  };

  // ---------- people
  /** Tags are only names here; those on other records than people are kept as they are. */
  const tagNames = new Map(section("tags").filter((r) => r.name === "tag" && r.attrs.handle).map((r) => [r.attrs.handle!, (r.attrs.name ?? "").replace(/\s+/g, " ").trim()]));
  const childOfOrder = new Map<string, string[]>(); // person → childof families, as Gramps orders them
  const parentInOrder = new Map<string, string[]>();
  for (const r of section("people")) {
    if (r.name !== "person") continue;
    const id = idOf.get(r.attrs.handle!)!;
    const p: Person = { id, sex: "U" as Sex, names: [], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] };
    base(p, r);
    const co: string[] = [], pi: string[] = [];
    for (const c of r.children) {
      switch (c.name) {
        case "gender": {
          const g = c.text.trim().toUpperCase();
          p.sex = g === "M" || g === "F" ? g : g === "X" || g === "O" ? "X" : "U";
          break;
        }
        case "name": {
          const n = nameOf(c);
          if (c.attrs.alt === "1") p.names.push(n);
          else p.names.unshift(n); // the primary name first
          break;
        }
        case "eventref": { const er = eventRef(c, "person"); if (er) p.eventRefs.push(er); break; }
        case "personref": {
          const other = link(c, "persons", "person");
          if (!other) break;
          const l: PersonLink = { personId: other, relation: c.attrs.rel?.trim() || "Associate" };
          if (c.attrs.priv === "1") l.private = true;
          for (const x of c.children) if (!refsOn(l, x, "person.personref")) keep(l, x, `person.personref.${x.name}`);
          (p.links ??= []).push(l);
          break;
        }
        case "tagref": {
          const x = tagNames.get(c.attrs.hlink ?? "");
          if (!x || x.length > 60) keep(p, c, "person.tagref"); else if (!p.tags?.includes(x)) (p.tags ??= []).push(x);
          break;
        }
        case "childof": { const f = link(c, "families", "person"); if (f) co.push(f); break; }
        case "parentin": { const f = link(c, "families", "person"); if (f) pi.push(f); break; }
        case "attribute":
          if (c.attrs.type === "_UID" && !c.children.length && !p.uid) { p.uid = c.attrs.value ?? ""; break; }
          (p.attributes ??= []).push(attribute(c, "person.attribute"));
          break;
        default: if (!common(p, c, "person")) keep(p, c, `person.${c.name}`);
      }
    }
    childOfOrder.set(id, co);
    parentInOrder.set(id, pi);
    tree.persons.set(id, p);
  }

  function nameOf(el: XmlEl): PersonName {
    const n: PersonName = { given: "", surnames: [] };
    const t = el.attrs.type;
    if (t) {
      const mapped = t in NAME_TYPES ? NAME_TYPES[t] : "other";
      if (mapped) n.type = mapped;
    }
    const extra: { raw?: RawTag[] } = {};
    for (const c of el.children) {
      switch (c.name) {
        case "first": n.given = c.text.trim(); break;
        case "call": n.call = c.text.trim(); break;
        case "title": n.title = c.text.trim(); break;
        case "suffix": n.suffix = c.text.trim(); break;
        case "nick": n.nickname = c.text.trim(); break;
        case "group": n.group = c.text.trim(); break;
        case "surname": {
          const s: Surname = { name: c.text.trim() };
          if (!s.name && !c.attrs.prefix && !c.attrs.connector) break; // Gramps keeps an empty surname on names that have none
          if (c.attrs.prefix) s.prefix = c.attrs.prefix;
          if (c.attrs.derivation && c.attrs.derivation !== "Unknown" && c.attrs.derivation !== "Given") s.origin = c.attrs.derivation;
          if (c.attrs.connector) s.connector = c.attrs.connector;
          if (c.attrs.prim !== "0") s.primary = true; // Gramps: prim defaults to 1
          n.surnames.push(s);
          break;
        }
        default:
          if (DATE_ELS.has(c.name)) { const d = grampsDate(c); if (d) n.date = d; }
          else if (!refsOn(n, c, "name")) keep(extra, c, `name.${c.name}`);
      }
    }
    // the model marks a primary only when it isn't the first surname
    const prim = n.surnames.findIndex((s) => s.primary);
    for (const s of n.surnames) delete s.primary;
    if (prim > 0) n.surnames[prim]!.primary = true;
    if (extra.raw) n.raw = extra.raw;
    for (const k of ["sort", "display"] as const) if (el.attrs[k]) (n.raw ??= []).push({ tag: `@${k}`, value: el.attrs[k]!, children: [] });
    return n;
  }

  // ---------- families
  for (const r of section("families")) {
    if (r.name !== "family") continue;
    const id = idOf.get(r.attrs.handle!)!;
    const f: Family = { id, type: "unknown" as FamilyType, children: [], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] };
    base(f, r);
    for (const c of r.children) {
      switch (c.name) {
        case "rel": f.type = FAMILY_TYPES[c.attrs.type ?? ""] ?? "unknown"; break;
        case "father": { const pid = link(c, "persons", "family"); if (pid) f.fatherId = pid; break; }
        case "mother": { const pid = link(c, "persons", "family"); if (pid) f.motherId = pid; break; }
        case "childref": {
          const pid = link(c, "persons", "family");
          if (!pid) break;
          if (f.children.some((x) => x.personId === pid)) { warn(did("Family {id}: child listed twice", { id: r.attrs.id! })); break; }
          const cr: Family["children"][number] = { personId: pid };
          const fr = CHILD_REL[c.attrs.frel ?? "Birth"], mr = CHILD_REL[c.attrs.mrel ?? "Birth"];
          if (fr) cr.fatherRel = fr;
          if (mr) cr.motherRel = mr;
          for (const x of c.children) if (!refsOn(cr, x, "childref")) keep(f, x, `family.childref.${x.name}`);
          f.children.push(cr);
          break;
        }
        case "eventref": { const er = eventRef(c, "family"); if (er) f.eventRefs.push(er); break; }
        case "attribute":
          if (c.attrs.type === "_UID" && !c.children.length && !f.uid) { f.uid = c.attrs.value ?? ""; break; }
          (f.attributes ??= []).push(attribute(c, "family.attribute"));
          break;
        default: if (!common(f, c, "family")) keep(f, c, `family.${c.name}`);
      }
    }
    if (f.fatherId && f.fatherId === f.motherId) { warn(did("Family {id}: same person as both partners; second removed", { id: r.attrs.id! })); delete f.motherId; }
    tree.families.set(id, f);
  }

  // ---------- person-side links: repair one-sided ones, keep Gramps' order as hints
  for (const p of tree.persons.values()) {
    for (const fid of childOfOrder.get(p.id) ?? []) {
      const f = tree.families.get(fid)!;
      if (!f.children.some((c) => c.personId === p.id)) { f.children.push({ personId: p.id }); warn(did("Person {ref}: child link only on the person side; added to the family", { ref: p.ref! })); }
    }
    for (const fid of parentInOrder.get(p.id) ?? []) {
      const f = tree.families.get(fid)!;
      if (f.fatherId !== p.id && f.motherId !== p.id) {
        if (!f.fatherId && p.sex !== "F") f.fatherId = p.id;
        else if (!f.motherId) f.motherId = p.id;
        else if (!f.fatherId) f.fatherId = p.id;
        else { warn(did("Person {ref}: partner in a family that already has two partners", { ref: p.ref! })); continue; }
        warn(did("Person {ref}: partner link only on the person side; added to the family", { ref: p.ref! }));
      }
    }
  }
  const ix = buildIndex(tree);
  for (const p of tree.persons.values()) {
    const co = childOfOrder.get(p.id) ?? [];
    const parents = ix.parentFamilies.get(p.id) ?? [];
    if (parents.length > 1 && co[0] && parents[0] !== co[0]) p.preferredParentFamilyId = co[0]; // Gramps' first = main parents
    const pi = (parentInOrder.get(p.id) ?? []).filter((fid) => ix.partnerFamilies.get(p.id)?.includes(fid));
    const partner = ix.partnerFamilies.get(p.id) ?? [];
    if (partner.length > 1 && pi.some((fid, i) => partner[i] !== fid)) p.familyOrder = pi;
  }

  // Gramps' home person: where the tree opens
  const home = kid(db, "people")?.attrs.home;
  const homeId = home ? idOf.get(home) : undefined;
  if (homeId && tree.persons.has(homeId)) tree.meta.homePersonId = homeId;

  // ---------- checks
  // every hlink in the file (except back-links Gramps stores twice) vs every link in the tree
  const LINK_ELS = new Set(["eventref", "childref", "father", "mother", "noteref", "citationref", "objref", "sourceref", "reporef", "place", "placeref", "personref"]);
  let linksInFile = 0;
  const countLinks = (el: XmlEl) => { if (el.attrs.hlink && LINK_ELS.has(el.name)) linksInFile++; for (const c of el.children) countLinks(c); };
  for (const [sec] of SECTIONS) for (const r of section(sec)) countLinks(r);
  let linksImported = 0, splitLinks = 0, hints = 0;
  for (const c of COLLECTIONS) for (const obj of tree[c].values()) forEachRef(c, obj, (_t, _id, field) => {
    if (c === "places" && field === "enclosedBy" && !hierarchical) splitLinks++;
    else if (field === "preferredParentFamilyId" || field === "familyOrder") hints++;
    else linksImported++;
  });
  const counts = treeCounts(tree);
  const placeRecords = new Set(placeOfHandle.values()).size;
  const merged = placeEls.length - placeRecords; // Gramps places that landed on the same record
  const checks: ImportCheck[] = [
    { what: did("People"), inFile: inFile.persons ?? 0, imported: counts.persons },
    { what: did("Families"), inFile: inFile.families ?? 0, imported: counts.families },
    { what: did("Events"), inFile: inFile.events ?? 0, imported: counts.events },
    { what: did("Notes"), inFile: inFile.notes ?? 0, imported: counts.notes },
    { what: did("Media"), inFile: inFile.media ?? 0, imported: counts.media },
    { what: did("Sources"), inFile: inFile.sources ?? 0, imported: counts.sources },
    { what: did("Citations"), inFile: inFile.citations ?? 0, imported: counts.citations },
    { what: did("Repositories"), inFile: inFile.repositories ?? 0, imported: counts.repositories },
    {
      what: did("Places (Gramps places → place records)"), inFile: inFile.places ?? 0, imported: placeRecords,
      ...(merged ? { note: didN(merged, "{n} had the same title as another (ignoring case and spacing) and was merged", "{n} had the same title as another (ignoring case and spacing) and were merged") } : {}),
    },
    { what: did("Links between records"), inFile: linksInFile, imported: linksImported },
  ];

  return {
    tree, idOf,
    report: {
      format: "gramps", sourceProgram: tree.meta.sourceProgram ?? "", xmlVersion: ns.split("/").filter(Boolean).pop() ?? "",
      mediaPath, checks, counts, unmapped, warnings, problems: summarize(checkTree(tree, buildIndex(tree))),
      places: { grampsPlaces: inFile.places ?? 0, hierarchical, recordsAfterSplit: counts.places, mergedDuplicates: merged },
      ms: Math.round(performance.now() - t0),
    },
  };
}
