// Gramps XML writer (Gramps XML 1.7.2, what Gramps 5.2 and 6 read and write).
// The model follows Gramps, so nearly everything has a place: names with
// several surnames, event roles, shared events and citations, the place
// hierarchy with dates, photo crops, note formatting. What has no place in
// Gramps is counted in `losses`. Data kept from a Gramps import that wasn't
// understood (raw) is written back as it was.
//
// Written from the published format (the DTD), not from Gramps' code.

import { buildIndex, type Attribute, type ChildRelation, type DatePart, type DateValue, type EventRef, type Id, type Media, type MediaRef, type PersonName, type RawTag, type Tree, did } from "@atavus/model";

export const GRAMPS_XML_VERSION = "1.7.2";

export interface GrampsWriteOptions {
  /** The `src` written for a media record (a path in the package, or where the file is). */
  mediaSrc?: (m: Media) => string;
  /** MD5 of the media file, if known (Gramps checks it). */
  mediaChecksum?: (m: Media) => string | undefined;
  program?: string;
}

export interface GrampsWriteResult {
  xml: string;
  /** Record id → the Gramps ID it got (its ref, unless that was taken or missing). */
  refOf: Map<Id, string>;
  /** Record id → handle in the file. */
  handleOf: Map<Id, string>;
  /** What could not be written, by kind, with how often. */
  losses: Record<string, number>;
}

const EVENT_NAMES: Record<string, string> = {
  birth: "Birth", death: "Death", burial: "Burial", cremation: "Cremation", baptism: "Baptism", christening: "Christening",
  adoption: "Adopted", confirmation: "Confirmation", first_communion: "First Communion", ordination: "Ordination",
  residence: "Residence", occupation: "Occupation", education: "Education", graduation: "Graduation", retirement: "Retirement",
  military: "Military Service", emigration: "Emigration", immigration: "Immigration", naturalization: "Naturalization",
  census: "Census", probate: "Probate", will: "Will", property: "Property", nobility_title: "Nobility Title", religion: "Religion",
  marriage: "Marriage", marriage_banns: "Marriage Banns", marriage_contract: "Marriage Contract", marriage_license: "Marriage License",
  marriage_settlement: "Marriage Settlement", engagement: "Engagement", divorce: "Divorce", divorce_filed: "Divorce Filing",
  annulment: "Annulment",
};
const ROLE_NAMES: Record<string, string> = {
  primary: "Primary", family: "Family", witness: "Witness", informant: "Informant", clergy: "Clergy", celebrant: "Celebrant",
  aide: "Aide", bride: "Bride", groom: "Groom", unknown: "Unknown", godparent: "Godparent",
};
const CHILD_REL: Record<ChildRelation, string> = {
  birth: "Birth", adopted: "Adopted", step: "Stepchild", foster: "Foster", sponsored: "Sponsored", unknown: "Unknown",
};
const FAMILY_TYPES: Record<string, string> = { married: "Married", unmarried: "Unmarried", civil: "Civil Union", unknown: "Unknown" };
const NAME_TYPES: Record<string, string> = { birth: "Birth Name", married: "Married Name", aka: "Also Known As" };
const CALENDARS: Record<string, string> = { julian: "Julian", hebrew: "Hebrew", french: "French Republican", islamic: "Islamic", swedish: "Swedish" };
const PREFIX: Record<string, string> = {
  persons: "I", families: "F", events: "E", places: "P", sources: "S", citations: "C", repositories: "R", notes: "N", media: "O",
};

// XML 1.0 can't hold most control characters, even escaped
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
const esc = (s: string) => clean(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const attr = (s: string) => esc(s).replace(/"/g, "&quot;").replace(/\n/g, "&#10;").replace(/\r/g, "&#13;").replace(/\t/g, "&#9;");

function gVal(p: DatePart): string {
  const y = `${p.bc ? "-" : ""}${String(p.y ?? 0).padStart(4, "0")}`;
  if (!p.m && !p.d) return y;
  const m = String(p.m ?? 0).padStart(2, "0");
  return p.d ? `${y}-${m}-${String(p.d).padStart(2, "0")}` : `${y}-${m}`;
}

/** A DateValue as a Gramps date element. */
export function grampsDateXml(d: DateValue): string {
  if (d.mod === "text" || !d.start?.y) return `<datestr val="${attr(d.text)}"/>`;
  const extra = [
    d.quality ? ` quality="${d.quality}"` : d.mod === "estimated" ? ` quality="estimated"` : d.mod === "calculated" ? ` quality="calculated"` : "",
    d.calendar && CALENDARS[d.calendar] ? ` cformat="${CALENDARS[d.calendar]}"` : "",
    d.start.dualYear !== undefined ? ` dualdated="1"` : "",
    d.newYear ? ` newyear="${attr(d.newYear)}"` : "",
  ].join("");
  if (d.mod === "between" || d.mod === "fromTo") {
    return `<${d.mod === "between" ? "daterange" : "datespan"} start="${gVal(d.start)}" stop="${gVal(d.end ?? d.start)}"${extra}/>`;
  }
  const type = d.mod === "about" || d.mod === "before" || d.mod === "after" || d.mod === "from" || d.mod === "to" ? ` type="${d.mod}"` : "";
  return `<dateval val="${gVal(d.start)}"${type}${extra}/>`;
}

export function writeGrampsXml(t: Tree, opts: GrampsWriteOptions = {}): GrampsWriteResult {
  const ix = buildIndex(t);
  const losses: Record<string, number> = {};
  const lose = (what: string, n = 1) => { if (n) losses[what] = (losses[what] ?? 0) + n; };
  const handleOf = new Map<Id, string>();
  const refOf = new Map<Id, string>();
  const h = (id: Id) => handleOf.get(id) ?? `_${id.replace(/-/g, "")}`;

  // Gramps IDs: the record's own ref where it is free, otherwise the next free one
  for (const [c, prefix] of Object.entries(PREFIX) as [keyof typeof PREFIX & string, string][]) {
    const map = t[c as "persons"] as Map<Id, { id: Id; ref?: string }>;
    const used = new Set<string>();
    const later: Id[] = [];
    for (const o of map.values()) {
      handleOf.set(o.id, `_${o.id.replace(/-/g, "")}`);
      const r = o.ref?.trim();
      if (r && !/\s/.test(r) && !used.has(r)) { used.add(r); refOf.set(o.id, r); } else later.push(o.id);
    }
    let n = 0;
    for (const id of later) {
      let r: string;
      do r = `${prefix}${String(n++).padStart(4, "0")}`; while (used.has(r));
      used.add(r);
      refOf.set(id, r);
    }
  }

  const out: string[] = [];
  const w = (s: string) => out.push(s);
  const recAttrs = (o: { id: Id; changed?: string; private?: boolean }) => {
    const ch = o.changed ? Math.floor(Date.parse(o.changed.endsWith("Z") ? o.changed : `${o.changed}Z`) / 1000) : NaN;
    return ` handle="${h(o.id)}"${Number.isFinite(ch) ? ` change="${ch}"` : ""} id="${attr(refOf.get(o.id) ?? "")}"${o.private ? ` priv="1"` : ""}`;
  };
  const ref = (el: string, id: Id) => `<${el} hlink="${h(id)}"/>`;
  const notes = (ids?: Id[]) => (ids ?? []).map((id) => ref("noteref", id)).join("");
  const cites = (ids?: Id[]) => (ids ?? []).map((id) => ref("citationref", id)).join("");
  const attribute = (a: Attribute, el = "attribute") => {
    const inner = cites(a.citationIds) + notes(a.noteIds);
    if (a.raw?.length && !a.type && !a.value) return rawXml(a.raw); // an unmapped element kept as an attribute
    return `<${el}${a.private ? ` priv="1"` : ""} type="${attr(a.type)}" value="${attr(a.value)}"${inner ? `>${inner}</${el}>` : "/>"}`;
  };
  const attributes = (list?: Attribute[], el = "attribute") => (list ?? []).map((a) => attribute(a, el)).join("");
  const objref = (m: MediaRef) => {
    if (m.mark) lose(did("Where people are in photos (Gramps has only the crop)"));
    if (m.raw?.length) lose(did("GEDCOM details kept from an import (Gramps XML can't hold them)"));
    const inner = (m.region ? `<region corner1_x="${m.region[0]}" corner1_y="${m.region[1]}" corner2_x="${m.region[2]}" corner2_y="${m.region[3]}"/>` : "") +
      attributes(m.attributes) + cites(m.citationIds) + notes(m.noteIds);
    return `<objref hlink="${h(m.mediaId)}"${m.private ? ` priv="1"` : ""}${inner ? `>${inner}</objref>` : "/>"}`;
  };
  const objrefs = (list?: MediaRef[]) => (list ?? []).map(objref).join("");

  /** Data kept from a Gramps import: written back as the elements they were. Data from GEDCOM can't go into Gramps XML. */
  function rawXml(list?: RawTag[]): string {
    let s = "";
    for (const r of list ?? []) {
      if (r.tag.startsWith("@")) continue;
      if (!/^[a-z][a-z0-9_]*$/.test(r.tag)) { lose(did("GEDCOM details kept from an import (Gramps XML can't hold them)")); continue; }
      const attrs = r.children.filter((c) => c.tag.startsWith("@"));
      // a link to something this file doesn't have (tags, for one) would break the import in Gramps
      if (attrs.some((a) => a.tag === "@hlink")) { lose(r.tag === "tagref" ? did("Gramps tags") : did("Gramps links kept from an import ({tag})", { tag: r.tag })); continue; }
      const kids = rawXml(r.children.filter((c) => !c.tag.startsWith("@")));
      const a = attrs.map((x) => ` ${x.tag.slice(1)}="${attr(x.value)}"`).join("");
      const body = esc(r.value) + kids;
      s += body ? `<${r.tag}${a}>${body}</${r.tag}>` : `<${r.tag}${a}/>`;
    }
    return s;
  }
  const date = (d?: DateValue) => (d ? grampsDateXml(d) : "");

  w(`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE database PUBLIC "-//Gramps//DTD Gramps XML ${GRAMPS_XML_VERSION}//EN"\n"http://gramps-project.org/xml/${GRAMPS_XML_VERSION}/grampsxml.dtd">\n`);
  w(`<database xmlns="http://gramps-project.org/xml/${GRAMPS_XML_VERSION}/">\n`);
  w(`<header><created date="${new Date().toISOString().slice(0, 10)}" version="${attr(opts.program ?? "Atavus")}"/><researcher></researcher></header>\n`);

  // ---------- tags, which Gramps keeps as records with a colour
  const tagOf = new Map<string, string>();
  for (const p of t.persons.values()) for (const x of p.tags ?? []) if (!tagOf.has(x)) tagOf.set(x, `_tag${tagOf.size.toString(16).padStart(8, "0")}`);
  if (tagOf.size) w(`<tags>\n${[...tagOf].map(([name, handle], i) => `<tag handle="${handle}" change="${Math.floor(Date.now() / 1000)}" name="${attr(name)}" color="#000000000000" priority="${i}"/>\n`).join("")}</tags>\n`);

  // ---------- events
  w("<events>\n");
  for (const e of t.events.values()) {
    const type = e.type === "custom" ? e.customType ?? "" : EVENT_NAMES[e.type] ?? e.type;
    w(`<event${recAttrs(e)}>${type ? `<type>${esc(type)}</type>` : ""}${date(e.date)}${e.placeId ? ref("place", e.placeId) : ""}` +
      `${e.description !== undefined ? `<description>${esc(e.description)}</description>` : ""}` +
      `${e.cause !== undefined ? `<attribute type="Cause" value="${attr(e.cause)}"/>` : ""}${e.agency !== undefined ? `<attribute type="Agency" value="${attr(e.agency)}"/>` : ""}` +
      `${attributes(e.attributes)}${notes(e.noteIds)}${cites(e.citationIds)}${objrefs(e.mediaRefs)}${rawXml(e.raw)}</event>\n`);
  }
  w("</events>\n");

  // ---------- people
  const eventref = (r: EventRef) => {
    const role = r.role === "custom" ? r.customRole ?? "Unknown" : ROLE_NAMES[r.role] ?? "Unknown";
    const inner = (r.age !== undefined ? `<attribute type="Age" value="${attr(r.age)}"/>` : "") + attributes(r.attributes) + notes(r.noteIds) + cites(r.citationIds) + rawXml(r.raw);
    return `<eventref hlink="${h(r.eventId)}"${r.private ? ` priv="1"` : ""} role="${attr(role)}"${inner ? `>${inner}</eventref>` : "/>"}`;
  };
  const nameXml = (n: PersonName, alt: boolean) => {
    const type = n.type ? NAME_TYPES[n.type] : undefined;
    if (n.type && !type) lose(did("Name types Gramps doesn't have ({type}): written as \"other\"", { type: n.type }));
    const sort = n.raw?.find((r) => r.tag === "@sort"), display = n.raw?.find((r) => r.tag === "@display");
    const prim = Math.max(0, n.surnames.findIndex((s) => s.primary));
    const surnames = n.surnames.map((s, i) =>
      `<surname${s.prefix ? ` prefix="${attr(s.prefix)}"` : ""} prim="${i === prim ? 1 : 0}"${s.origin ? ` derivation="${attr(s.origin)}"` : ""}${s.connector ? ` connector="${attr(s.connector)}"` : ""}>${esc(s.name)}</surname>`).join("");
    return `<name${alt ? ` alt="1"` : ""} type="${attr(type ?? (n.type ? n.type[0]!.toUpperCase() + n.type.slice(1) : "Unknown"))}"` +
      `${sort ? ` sort="${attr(sort.value)}"` : ""}${display ? ` display="${attr(display.value)}"` : ""}>` +
      `${n.given ? `<first>${esc(n.given)}</first>` : ""}${n.call ? `<call>${esc(n.call)}</call>` : ""}${surnames}` +
      `${n.suffix ? `<suffix>${esc(n.suffix)}</suffix>` : ""}${n.title ? `<title>${esc(n.title)}</title>` : ""}${n.nickname ? `<nick>${esc(n.nickname)}</nick>` : ""}` +
      `${n.group ? `<group>${esc(n.group)}</group>` : ""}${date(n.date)}${notes(n.noteIds)}${cites(n.citationIds)}${rawXml(n.raw)}</name>`;
  };
  const home = t.meta.homePersonId && t.persons.has(t.meta.homePersonId) ? ` home="${h(t.meta.homePersonId)}"` : "";
  w(`<people${home}>\n`);
  for (const p of t.persons.values()) {
    if (p.living !== undefined) lose(did("\"Living\" marks set by hand (Gramps works it out itself)"));
    w(`<person${recAttrs(p)}><gender>${p.sex === "X" ? "X" : p.sex}</gender>` +
      p.names.map((n, i) => nameXml(n, i > 0)).join("") +
      p.eventRefs.map(eventref).join("") + objrefs(p.mediaRefs) +
      (p.uid ? `<attribute type="_UID" value="${attr(p.uid)}"/>` : "") + attributes(p.attributes) +
      (ix.parentFamilies.get(p.id) ?? []).map((f) => ref("childof", f)).join("") +
      (ix.partnerFamilies.get(p.id) ?? []).map((f) => ref("parentin", f)).join("") +
      (p.links ?? []).map((l) => {
        const inner = cites(l.citationIds) + notes(l.noteIds) + rawXml(l.raw);
        return `<personref hlink="${h(l.personId)}"${l.private ? ` priv="1"` : ""} rel="${attr(l.relation)}"${inner ? `>${inner}</personref>` : "/>"}`;
      }).join("") +
      notes(p.noteIds) + cites(p.citationIds) + rawXml(p.raw) + (p.tags ?? []).map((x) => `<tagref hlink="${tagOf.get(x)}"/>`).join("") + "</person>\n");
  }
  w("</people>\n");

  // ---------- families
  w("<families>\n");
  for (const f of t.families.values()) {
    w(`<family${recAttrs(f)}><rel type="${FAMILY_TYPES[f.type] ?? "Unknown"}"/>` +
      (f.fatherId ? ref("father", f.fatherId) : "") + (f.motherId ? ref("mother", f.motherId) : "") +
      f.eventRefs.map(eventref).join("") + objrefs(f.mediaRefs) +
      f.children.map((c) => {
        const inner = cites(c.citationIds) + notes(c.noteIds);
        const rels = `${c.motherRel ? ` mrel="${CHILD_REL[c.motherRel]}"` : ""}${c.fatherRel ? ` frel="${CHILD_REL[c.fatherRel]}"` : ""}`;
        return `<childref hlink="${h(c.personId)}"${rels}${inner ? `>${inner}</childref>` : "/>"}`;
      }).join("") +
      (f.uid ? `<attribute type="_UID" value="${attr(f.uid)}"/>` : "") + attributes(f.attributes) +
      notes(f.noteIds) + cites(f.citationIds) + rawXml(f.raw) + "</family>\n");
  }
  w("</families>\n");

  // ---------- citations and sources
  w("<citations>\n");
  for (const c of t.citations.values()) {
    if (c.text) lose(did("Citation text (Gramps keeps it as a note: not written)"));
    w(`<citation${recAttrs(c)}>${date(c.date)}${c.page !== undefined ? `<page>${esc(c.page)}</page>` : ""}<confidence>${c.confidence ?? 2}</confidence>` +
      `${notes(c.noteIds)}${objrefs(c.mediaRefs)}${attributes(c.attributes, "srcattribute")}${c.sourceId ? ref("sourceref", c.sourceId) : ""}${rawXml(c.raw)}</citation>\n`);
    if (c.citationIds?.length) lose(did("Citations of citations"));
  }
  w("</citations>\n<sources>\n");
  for (const s of t.sources.values()) {
    if (s.text) lose(did("Source text (Gramps has no field for it)"));
    w(`<source${recAttrs(s)}><stitle>${esc(s.title)}</stitle>${s.author ? `<sauthor>${esc(s.author)}</sauthor>` : ""}` +
      `${s.pubInfo ? `<spubinfo>${esc(s.pubInfo)}</spubinfo>` : ""}${s.abbrev ? `<sabbrev>${esc(s.abbrev)}</sabbrev>` : ""}` +
      `${notes(s.noteIds)}${objrefs(s.mediaRefs)}${attributes(s.attributes, "srcattribute")}` +
      s.repositoryRefs.map((r) => `<reporef hlink="${h(r.repositoryId)}"${r.callNumber ? ` callno="${attr(r.callNumber)}"` : ""}/>`).join("") +
      `${rawXml(s.raw)}</source>\n`);
    if (s.citationIds?.length) lose(did("Citations on sources"));
  }
  w("</sources>\n");

  // ---------- places
  w("<places>\n");
  for (const p of t.places.values()) {
    const title = p.altNames?.find((n) => n.lang === "x-gramps-title");
    const names = [`<pname value="${attr(p.name)}"/>`, ...(p.altNames ?? []).filter((n) => n !== title).map((n) =>
      `<pname value="${attr(n.name)}"${n.lang ? ` lang="${attr(n.lang)}"` : ""}${n.date ? `>${grampsDateXml(n.date)}</pname>` : "/>"}`)];
    const coord = p.lat !== undefined && p.long !== undefined ? `<coord long="${p.long}" lat="${p.lat}"/>` : "";
    w(`<placeobj${recAttrs(p)} type="${attr(p.type ?? "Unknown")}">${title ? `<ptitle>${esc(title.name)}</ptitle>` : ""}${names.join("")}${coord}` +
      p.enclosedBy.map((l) => `<placeref hlink="${h(l.placeId)}"${l.date ? `>${grampsDateXml(l.date)}</placeref>` : "/>"}`).join("") +
      `${objrefs(p.mediaRefs)}${notes(p.noteIds)}${cites(p.citationIds)}${rawXml(p.raw)}</placeobj>\n`);
    if (p.approx) lose(did("Marks on places that are only roughly on the map"));
    if (p.attributes?.length) lose(did("Place attributes"), p.attributes.length);
  }
  w("</places>\n");

  // ---------- media
  w("<objects>\n");
  for (const m of t.media.values()) {
    const src = opts.mediaSrc?.(m) ?? m.originalPath ?? m.path ?? "";
    const sum = opts.mediaChecksum?.(m) ?? m.checksum;
    w(`<object${recAttrs(m)}><file src="${attr(src)}" mime="${attr(m.mime ?? "")}"${sum ? ` checksum="${sum}"` : ""} description="${attr(m.title ?? "")}"/>` +
      `${attributes(m.attributes)}${notes(m.noteIds)}${date(m.date)}${cites(m.citationIds)}${rawXml(m.raw)}</object>\n`);
    if (m.mediaRefs?.length) lose(did("Photos on photos"));
  }
  w("</objects>\n");

  // ---------- repositories and notes
  w("<repositories>\n");
  const ADDR = ["street", "locality", "city", "county", "state", "country", "postal"];
  for (const r of t.repositories.values()) {
    const lines = (r.address ?? "").split("\n").filter(Boolean);
    if (lines.length > ADDR.length) lose(did("Address lines past the seventh"));
    const addr = lines.length ? `<address>${lines.slice(0, ADDR.length).map((l, i) => `<${ADDR[i]}>${esc(l)}</${ADDR[i]}>`).join("")}</address>` : "";
    w(`<repository${recAttrs(r)}><rname>${esc(r.name)}</rname><type>${esc(r.type ?? "Unknown")}</type>${addr}` +
      `${(r.urls ?? []).map((u) => `<url href="${attr(u)}" type="Web Home"/>`).join("")}${notes(r.noteIds)}${rawXml(r.raw)}</repository>\n`);
    if (r.citationIds?.length || r.mediaRefs?.length) lose(did("Sources or photos on repositories"));
  }
  w("</repositories>\n<notes>\n");
  for (const n of t.notes.values()) {
    if (n.format === "html" || n.format === "markdown") lose(did("Note formats Gramps doesn't have ({format})", { format: n.format }));
    w(`<note${recAttrs(n)}${n.format === "preformatted" ? ` format="1"` : ""} type="${attr(n.type ?? "General")}"><text>${esc(n.text)}</text>` +
      (n.styles ?? []).map((s) => `<style name="${attr(s.name)}"${s.value !== undefined ? ` value="${attr(s.value)}"` : ""}>${s.ranges.map(([a, b]) => `<range start="${a}" end="${b}"/>`).join("")}</style>`).join("") +
      `${rawXml(n.raw)}</note>\n`);
  }
  w("</notes>\n</database>\n");
  return { xml: out.join(""), refOf, handleOf, losses };
}
