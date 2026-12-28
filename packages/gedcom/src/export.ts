// GEDCOM writer: 5.5.1 (what nearly every program reads) and 7.0 (the newer
// standard). GEDCOM holds less than the model does: places are text on each
// event, shared events and citations are written once for each use, and some
// details have no tag. Everything that can't be written is counted in
// `losses`, so the export report can say what a re-import will not get back.
// Data kept from a GEDCOM import that wasn't understood (raw) is written back.

import { asGregorian, buildIndex, GEDCOM_MONTHS, gedcomDateText, holders, isMain, namedPart, placeChain, roleName, type Attribute, type ChildRelation, type Citation, type DatePart, type DateValue, type Event, type EventRef, type Id, type Media, type MediaRef, type Note, type PersonName, type RawTag, type Tree, did } from "@atavus/model";
import { roleOut } from "./asso";

export type GedcomVersion = "5.5.1" | "7.0";

export interface GedcomWriteOptions {
  version?: GedcomVersion;
  /** The FILE written for a media record (a path next to the GEDCOM file, or where the file is). */
  mediaFile?: (m: Media) => string;
  /** How large a photo is, in pixels, the right way up: other programs have squares in photos in pixels. */
  pixels?: (m: Media) => { w: number; h: number } | undefined;
  program?: string;
  programVersion?: string;
  /** Name of the file, for the header. */
  fileName?: string;
}

export interface GedcomWriteResult {
  text: string;
  /** Record id → its xref in the file (without @). */
  refOf: Map<Id, string>;
  /** What could not be written, by kind, with how often. */
  losses: Record<string, number>;
  /** How many times each event and citation was written (shared ones more than once). */
  writes: { events: Map<Id, number>; citations: Map<Id, number> };
}

const PERSON_TAGS: Record<string, string> = {
  birth: "BIRT", christening: "CHR", baptism: "BAPM", death: "DEAT", burial: "BURI", cremation: "CREM", adoption: "ADOP",
  confirmation: "CONF", first_communion: "FCOM", ordination: "ORDN", residence: "RESI", occupation: "OCCU", education: "EDUC",
  graduation: "GRAD", retirement: "RETI", emigration: "EMIG", immigration: "IMMI", naturalization: "NATU", census: "CENS",
  probate: "PROB", will: "WILL", property: "PROP", nobility_title: "TITL", religion: "RELI", military: "_MILT",
};
const FAMILY_TAGS: Record<string, string> = {
  marriage: "MARR", marriage_banns: "MARB", marriage_contract: "MARC", marriage_license: "MARL", marriage_settlement: "MARS",
  engagement: "ENGA", divorce: "DIV", divorce_filed: "DIVF", annulment: "ANUL", census: "CENS", residence: "RESI",
};
/** Event types by English name, for events written as EVEN with a TYPE. */
const TYPE_NAMES: Record<string, string> = {
  marriage: "Marriage", marriage_banns: "Marriage Banns", marriage_contract: "Marriage Contract", marriage_license: "Marriage License",
  marriage_settlement: "Marriage Settlement", engagement: "Engagement", divorce: "Divorce", divorce_filed: "Divorce Filing", annulment: "Annulment",
  birth: "Birth", death: "Death", burial: "Burial", christening: "Christening", baptism: "Baptism",
};
/** Tags whose line value is the content: the description goes there; other events take Y and a TYPE. */
const VALUE_TAGS = new Set(["OCCU", "EDUC", "PROP", "TITL", "RELI", "RESI"]);
/** Custom events the importer keeps under their own GEDCOM tag. */
const OWN_TAGS = new Set(["BARM", "BASM", "BLES", "CHRA"]);
const ATTRIBUTE_TAGS: Record<string, string> = {
  Description: "DSCR", "National Origin": "NATI", "Identification Number": "IDNO", "Social Security Number": "SSN",
  "Number of Children": "NCHI", "Number of Marriages": "NMR", Caste: "CAST",
};
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const FORM_OF: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/bmp": "bmp", "image/tiff": "tif", "image/webp": "webp",
  "application/pdf": "pdf", "video/mp4": "mp4", "audio/mpeg": "mp3", "text/plain": "txt",
};
const MIME_OF: Record<string, string> = Object.fromEntries(Object.entries(FORM_OF).map(([m, f]) => [f, m]));
MIME_OF.jpeg = "image/jpeg"; MIME_OF.tiff = "image/tiff";

const extOf = (path: string) => /\.([a-z0-9]{1,5})$/i.exec(path)?.[1]?.toLowerCase();
/** GEDCOM 7 wants a media type; 5.5.1 a file format word. */
export function mediaForm(m: Media, file: string, version: GedcomVersion): string {
  const ext = extOf(file) ?? extOf(m.originalPath);
  const mime = m.mime ?? (ext ? MIME_OF[ext] : undefined);
  if (version === "7.0") return mime ?? "application/octet-stream";
  return (mime && FORM_OF[mime]) ?? ext ?? "jpg";
}

/** Percent-encode what a GEDCOM 7 file reference (a URI) can't hold as it is. */
const uriPath = (p: string) => p.replace(/\\/g, "/").split("/").map((s) => encodeURIComponent(s).replace(/%3A/gi, ":")).join("/");

export function writeGedcom(t: Tree, opts: GedcomWriteOptions = {}): GedcomWriteResult {
  const v7 = opts.version === "7.0";
  const ix = buildIndex(t);
  const losses: Record<string, number> = {};
  const lose = (what: string, n = 1) => { if (n) losses[what] = (losses[what] ?? 0) + n; };
  const writes = { events: new Map<Id, number>(), citations: new Map<Id, number>() };
  const out: string[] = [];

  // ---------- xrefs: a record's own ref when it is a valid, unused xref
  const refOf = new Map<Id, string>();
  const used = new Set<string>();
  const assign = (prefix: string, objs: Iterable<{ id: Id; ref?: string }>) => {
    const later: Id[] = [];
    for (const o of objs) {
      const r = o.ref?.trim();
      if (r && /^[A-Za-z0-9_]{1,20}$/.test(r) && !used.has(r.toUpperCase())) { used.add(r.toUpperCase()); refOf.set(o.id, r); } else later.push(o.id);
    }
    return later;
  };
  const kinds: [string, Iterable<{ id: Id; ref?: string }>][] = [
    ["I", t.persons.values()], ["F", t.families.values()], ["S", t.sources.values()], ["R", t.repositories.values()],
    ["O", t.media.values()], ["N", t.notes.values()],
  ];
  const pending = kinds.map(([p, objs]) => [p, assign(p, objs)] as const);
  for (const [prefix, ids] of pending) {
    let n = 1;
    for (const id of ids) {
      let r: string;
      do r = `${prefix}${n++}`; while (used.has(r.toUpperCase()));
      used.add(r.toUpperCase());
      refOf.set(id, r);
    }
  }
  const x = (id: Id) => `@${refOf.get(id)}@`;

  // ---------- lines
  const escAt = (s: string) => (s.startsWith("@") ? `@${s}` : s);
  function line(level: number, tag: string, value?: string, xref?: string) {
    const head = `${level}${xref ? ` @${xref}@` : ""} ${tag}`;
    if (value === undefined || value === "") { out.push(head); return; }
    const parts = value.replace(/\r\n?/g, "\n").split("\n");
    parts.forEach((p, i) => {
      const lead = i === 0 ? head : `${level + 1} CONT`;
      const text = escAt(p.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ""));
      if (v7 || lead.length + 1 + text.length <= 255) { out.push(text ? `${lead} ${text}` : lead); return; }
      // 5.5.1: long lines go on in CONC lines, split between two letters (some programs trim spaces at the ends)
      let rest = text, first = true;
      while (rest.length) {
        const prefix = first ? lead : `${level + 1} CONC`;
        const max = 255 - prefix.length - 1;
        let cut = rest.length;
        if (rest.length > max) {
          cut = max;
          while (cut > max / 2 && (rest[cut] === " " || rest[cut - 1] === " ")) cut--;
          if (cut <= max / 2) cut = max;
        }
        out.push(`${prefix} ${rest.slice(0, cut)}`);
        rest = rest.slice(cut);
        first = false;
      }
    });
  }
  /** A pointer line ("1 FAMC @F1@"): the value must not be escaped. */
  const ptr = (level: number, tag: string, id: Id) => out.push(`${level} ${tag} ${x(id)}`);

  // ---------- shared parts
  const part = (p: DatePart, calendar?: DateValue["calendar"]): string => {
    const y = `${p.y}${!v7 && p.dualYear !== undefined ? `/${String(p.dualYear).padStart(2, "0")}` : ""}${p.bc ? (v7 ? " BCE" : " B.C.") : ""}`;
    return [p.m ? p.d : undefined, p.m ? ((calendar && GEDCOM_MONTHS[calendar]) ?? MONTHS)[p.m - 1] : undefined, y].filter((v) => v !== undefined).join(" ");
  };
  function date(level: number, was: DateValue | undefined) {
    if (!was) return;
    const d = was.calendar === "islamic" ? { ...asGregorian(was), quality: was.quality } : was;
    if (d.mod === "text" || !d.start?.y) {
      if (v7) { line(level, "DATE"); line(level + 1, "PHRASE", d.text); } else line(level, "DATE", d.text);
      return;
    }
    if (was.calendar === "islamic") lose(did("Dates in the Islamic calendar (written as the same day in the Gregorian)"));
    if (d.calendar === "swedish") lose(did("Dates in the swedish calendar (written without it)"));
    if (d.newYear) lose(did("The day the year began (25 March, …) in old dates"));
    if (v7 && (d.start.dualYear !== undefined || d.end?.dualYear !== undefined)) lose(did("Double-dated years (GEDCOM 7 has no 1750/51)"));
    if (d.quality && d.mod !== "exact") lose(did("Date quality on dates that are already approximate"));
    let s: string;
    if (!v7) s = gedcomDateText(d);
    else {
      const cal = d.calendar === "julian" ? "JULIAN " : d.calendar === "hebrew" ? "HEBREW " : d.calendar === "french" ? "FRENCH_R " : "";
      const a = cal + part(d.start, d.calendar);
      const mod = ({ about: "ABT", estimated: "EST", calculated: "CAL", before: "BEF", after: "AFT", from: "FROM", to: "TO" } as Record<string, string>)[d.mod]
        ?? (d.quality === "estimated" ? "EST" : d.quality === "calculated" ? "CAL" : "");
      s = d.mod === "between" ? `BET ${a} AND ${cal}${part(d.end ?? d.start, d.calendar)}` : d.mod === "fromTo" ? `FROM ${a} TO ${cal}${part(d.end ?? d.start, d.calendar)}` : `${mod ? `${mod} ` : ""}${a}`;
    }
    line(level, "DATE", s);
  }
  const AGE7 = /^[<>]?\s*(\d+y)?\s*(\d+m)?\s*(\d+w)?\s*(\d+d)?$/;
  function age(level: number, a: string | undefined) {
    if (a === undefined || a === "") return;
    if (v7 && !AGE7.test(a.trim())) { line(level, "AGE"); line(level + 1, "PHRASE", a); } else line(level, "AGE", a);
  }
  function changed(level: number, iso?: string) {
    const m = iso && /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d:\d\d:\d\d))?/.exec(iso);
    if (!m) return;
    line(level, "CHAN");
    line(level + 1, "DATE", `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${Number(m[1])}`);
    if (m[4]) line(level + 2, "TIME", m[4]);
  }
  /** Raw tags kept from a GEDCOM import go back as they were; data kept from Gramps can't be written. */
  function raw(level: number, list?: RawTag[]) {
    for (const r of list ?? []) {
      if (!/^_?[A-Z0-9_]+$/.test(r.tag)) { if (!r.tag.startsWith("@")) lose(did("Gramps details kept from an import (GEDCOM can't hold them)")); continue; }
      if (/^@[^@]+@$/.test(r.value.trim())) { lose(did("Links kept from an import")); continue; } // old xrefs don't point anywhere now
      line(level, r.tag, r.value);
      raw(level + 1, r.children);
    }
  }

  // notes: 5.5.1 points at NOTE records; 7 writes notes used once inline and shared ones as SNOTE records
  const noteUses = new Map<Id, number>();
  for (const [id, users] of ix.usedBy) if (t.notes.has(id)) noteUses.set(id, users.length);
  const inlineNote = (n: Note) => v7 && (noteUses.get(n.id) ?? 0) === 1;
  const writtenInline = new Set<Id>();
  function notes(level: number, ids?: Id[]) {
    for (const id of ids ?? []) {
      const n = t.notes.get(id);
      if (!n) continue;
      if (inlineNote(n)) {
        writtenInline.add(n.id);
        line(level, "NOTE", n.text);
        if (n.format === "html") line(level + 1, "MIME", "text/html");
      } else ptr(level, v7 ? "SNOTE" : "NOTE", id);
    }
  }
  function citations(level: number, ids?: Id[]) {
    for (const id of ids ?? []) {
      const c = t.citations.get(id);
      if (c) citation(level, c);
    }
  }
  function citation(level: number, c: Citation) {
    writes.citations.set(c.id, (writes.citations.get(c.id) ?? 0) + 1);
    if (c.sourceId && t.sources.has(c.sourceId)) ptr(level, "SOUR", c.sourceId);
    else if (v7) out.push(`${level} SOUR @VOID@`);
    else line(level, "SOUR");
    if (c.page !== undefined) line(level + 1, "PAGE", c.page);
    if (c.date || c.text) {
      line(level + 1, "DATA");
      date(level + 2, c.date);
      if (c.text) line(level + 2, "TEXT", c.text);
    }
    const q = c.confidence === undefined || c.confidence === 2 ? undefined : ({ 0: "0", 1: "1", 3: "2", 4: "3" } as Record<number, string>)[c.confidence];
    if (q !== undefined) line(level + 1, "QUAY", q);
    notes(level + 1, c.noteIds);
    media(level + 1, c.mediaRefs);
    if (c.citationIds?.length) lose(did("Citations of citations"));
    if (c.attributes?.length) lose(did("Citation attributes"), c.attributes.length);
    raw(level + 1, c.raw);
  }
  /** Where someone is in a photo: for others in pixels, as MyHeritage and GEDCOM 7 have it, and for ourselves to the last digit, also without the file of the photo. */
  function spot(level: number, m: MediaRef) {
    const own = !!(m.mark || m.region || m.cut || m.paper), square = m.mark?.length === 4 ? m.mark : m.mark ? undefined : m.region, size = square || m.region ? opts.pixels?.(t.media.get(m.mediaId)!) : undefined;
    const px = (r: readonly number[]) => r.map((n, i) => Math.round((n / 100) * (i % 2 ? size!.h : size!.w)));
    raw(level, own ? m.raw?.filter((r) => !(r.tag === "_POSITION" && (m.mark || m.region)) && !(r.tag === "CROP" && m.region)) : m.raw);
    if (square && size) line(level, "_POSITION", px(square).join(" "));
    if (v7 && m.region && size) {
      const [l, u, r, b] = px(m.region) as [number, number, number, number];
      line(level, "CROP");
      for (const [tag, n] of [["TOP", u], ["LEFT", l], ["HEIGHT", b - u], ["WIDTH", r - l]] as const) line(level + 1, tag, String(n));
    }
    if (m.mark) line(level, "_ATAVUS_MARK", m.mark.join(" "));
    if (m.region) line(level, "_ATAVUS_CROP", m.region.join(" "));
    if (m.cut) line(level, "_ATAVUS_CUT", m.cut);
    if (m.paper) line(level, "_ATAVUS_PAPER", "Y");
  }
  function media(level: number, refs?: MediaRef[]) {
    for (const m of refs ?? []) {
      if (!t.media.has(m.mediaId)) continue;
      ptr(level, "OBJE", m.mediaId);
      spot(level + 1, m);
      if (m.noteIds?.length || m.citationIds?.length || m.attributes?.length) lose(did("Notes, sources or details on one use of a photo"));
    }
  }
  function attrs(level: number, list: Attribute[] | undefined, where: "person" | "family") {
    for (const a of list ?? []) {
      const tag = where === "person" ? ATTRIBUTE_TAGS[a.type] : undefined;
      if (a.raw?.length && !a.type && !a.value) { lose(did("Gramps details kept from an import (GEDCOM can't hold them)")); continue; }
      if (tag) {
        line(level, tag, a.value);
        notes(level + 1, a.noteIds);
        citations(level + 1, a.citationIds);
      } else {
        line(level, "FACT", a.value);
        line(level + 1, "TYPE", a.type);
        if (a.noteIds?.length || a.citationIds?.length) lose(did("Notes or sources on facts written as FACT"));
      }
      if (a.private) line(level + 1, "RESN", v7 ? "PRIVACY" : "privacy");
    }
  }

  // ---------- people who aren't family, and who took part in an event
  /** `who`: someone in the file, or a name. */
  function asso(level: number, who: { id: Id } | { name: string }, words: string, more: { noteIds?: Id[]; citationIds?: Id[] } = {}) {
    const tag = level > 1 && !v7 ? "_ASSO" : "ASSO";
    if ("id" in who) ptr(level, tag, who.id);
    else if (v7) { out.push(`${level} ASSO @VOID@`); line(level + 1, "PHRASE", who.name); } else line(level, tag, who.name);
    if (v7) { const { role, phrase } = roleOut(words); line(level + 1, "ROLE", role); if (phrase) line(level + 2, "PHRASE", phrase); } else line(level + 1, "RELA", words);
    notes(level + 1, more.noteIds);
    citations(level + 1, more.citationIds);
  }
  /** Whether an event is written with someone: only then is there a place for who took part. */
  const isWritten = (id: Id) => (ix.usedBy.get(id) ?? []).some((u) => u.collection === "families" || (u.collection === "persons" && t.persons.get(u.id)!.eventRefs.some((r) => r.eventId === id && r.role === "primary")));

  // ---------- events
  function event(level: number, r: EventRef, where: "person" | "family") {
    const e = t.events.get(r.eventId);
    if (!e) return;
    const own = where === "person" ? PERSON_TAGS : FAMILY_TAGS;
    let tag = e.type === "custom" ? (e.customType && OWN_TAGS.has(e.customType) ? e.customType : "EVEN") : own[e.type] ?? "EVEN";
    if (v7 && tag === "_MILT") tag = "EVEN";
    const type = tag === "EVEN" ? (e.type === "custom" ? e.customType : TYPE_NAMES[e.type] ?? (e.type === "military" ? "Military Service" : e.type)) : undefined;
    if (tag === "EVEN" && e.type !== "custom") lose(where === "person" ? did("Personal events of a kind GEDCOM keeps elsewhere (written as EVEN: {type})", { type: e.type }) : did("Family events of a kind GEDCOM keeps elsewhere (written as EVEN: {type})", { type: e.type }));
    writes.events.set(e.id, (writes.events.get(e.id) ?? 0) + 1);
    // "Y" as a description is GEDCOM's "this happened" (kept as text by some imports): written as that again
    const desc = e.description?.trim().toUpperCase() === "Y" ? undefined : e.description;
    const others = holders(t, ix, e.id).others, named = (e.attributes ?? []).flatMap((a) => (a.private ? [] : namedPart(a) ?? []));
    const hasDetail = !!(e.date || e.placeId || desc || e.cause || e.agency || r.age || e.noteIds?.length || e.citationIds?.length || e.mediaRefs?.length || others.length || named.length);
    // the description: the line value where the tag takes one, otherwise TYPE ("1 BIRT" / "2 TYPE stillborn")
    const valueTag = VALUE_TAGS.has(tag) || OWN_TAGS.has(tag) || tag === "EVEN";
    if (valueTag) line(level, tag, e.description ?? "");
    else line(level, tag, hasDetail ? undefined : "Y");
    if (type) line(level + 1, "TYPE", type);
    else if (!valueTag && desc) line(level + 1, "TYPE", desc);
    date(level + 1, e.date);
    if (e.placeId) place(level + 1, e.placeId);
    age(level + 1, r.age);
    if (e.cause !== undefined) line(level + 1, "CAUS", e.cause);
    if (e.agency !== undefined) line(level + 1, "AGNC", e.agency);
    for (const o of others) {
      asso(level + 1, { id: o.id }, roleName(o.ref.role, o.ref.customRole), o.ref);
      if (o.ref.age || o.ref.attributes?.length || o.ref.private) lose(did("Age, details or a private mark on someone's part in an event (a witness, a godparent)"));
    }
    for (const n of named) asso(level + 1, { name: n.name }, roleName(n.role, n.customRole));
    notes(level + 1, e.noteIds);
    notes(level + 1, r.noteIds);
    citations(level + 1, e.citationIds);
    citations(level + 1, r.citationIds);
    media(level + 1, e.mediaRefs);
    if (e.private || r.private) line(level + 1, "RESN", v7 ? "PRIVACY" : "privacy");
    changed(level + 1, e.changed);
    lose(did("Details on events (Gramps event attributes)"), (e.attributes?.length ?? 0) - named.length + (r.attributes?.length ?? 0));
    raw(level + 1, e.raw);
    raw(level + 1, r.raw);
  }
  const placeWritten = new Set<Id>();
  function place(level: number, id: Id) {
    const chain = placeChain(t, id);
    if (!chain.length) return;
    let cur: Id | undefined = id;
    for (let i = 0; cur && i < chain.length; i++) {
      placeWritten.add(cur);
      const p = t.places.get(cur);
      cur = p ? (p.enclosedBy.find((l) => !l.date) ?? p.enclosedBy[0])?.placeId : undefined;
    }
    line(level, "PLAC", chain.join(", "));
    const p = t.places.get(id)!;
    if (p.lat !== undefined && p.long !== undefined) {
      if (p.approx) lose(did("Marks on places that are only roughly on the map"));
      line(level + 1, "MAP");
      line(level + 2, "LATI", `${p.lat < 0 ? "S" : "N"}${Math.abs(p.lat)}`);
      line(level + 2, "LONG", `${p.long < 0 ? "W" : "E"}${Math.abs(p.long)}`);
    }
  }

  // ---------- header
  const now = new Date();
  line(0, "HEAD");
  if (v7) { line(1, "GEDC"); line(2, "VERS", "7.0"); }
  line(1, "SOUR", "ATAVUS");
  line(2, "VERS", opts.programVersion ?? "0.1");
  line(2, "NAME", opts.program ?? "Atavus");
  if (!v7) line(1, "DEST", "ANY");
  line(1, "DATE", `${now.getDate()} ${MONTHS[now.getMonth()]} ${now.getFullYear()}`);
  line(2, "TIME", now.toTimeString().slice(0, 8));
  if (!v7) {
    out.push("1 SUBM @SUBM1@");
    if (opts.fileName) line(1, "FILE", opts.fileName);
    line(1, "GEDC"); line(2, "VERS", "5.5.1"); line(2, "FORM", "LINEAGE-LINKED");
    line(1, "CHAR", "UTF-8");
  }
  if (!v7) { out.push("0 @SUBM1@ SUBM"); line(1, "NAME", "Not given"); }

  // ---------- people
  const nameTypes7: Record<string, string> = { birth: "BIRTH", married: "MARRIED", aka: "AKA", immigrant: "IMMIGRANT", maiden: "MAIDEN" };
  function name(level: number, n: PersonName) {
    const sur = n.surnames.map((s, i) => `${s.prefix ? `${s.prefix} ` : ""}${s.name}${s.connector && i < n.surnames.length - 1 ? ` ${s.connector}` : ""}`).join(" ");
    const value = `${n.given}${n.given || sur ? " " : ""}/${sur}/${n.suffix ? ` ${n.suffix}` : ""}`.trim();
    line(level, "NAME", n.given || sur || n.suffix ? value : "//");
    if (n.type) {
      if (v7) {
        const tt = nameTypes7[n.type];
        line(level + 1, "TYPE", tt ?? "OTHER");
        if (!tt) line(level + 2, "PHRASE", n.type);
      } else line(level + 1, "TYPE", n.type);
    }
    if (n.title) line(level + 1, "NPFX", n.title);
    if (n.given) line(level + 1, "GIVN", n.given);
    if (n.nickname) line(level + 1, "NICK", n.nickname);
    if (n.surnames[0]?.prefix) line(level + 1, "SPFX", n.surnames[0].prefix);
    if (n.surnames.length) line(level + 1, "SURN", n.surnames.map((s) => s.name).join(", "));
    if (n.surnames.some((s) => s.name.includes(","))) lose(did("Surnames with a comma in them (GEDCOM separates surnames with commas: read back as more surnames, same text)"));
    if (n.suffix) line(level + 1, "NSFX", n.suffix);
    if (n.surnames.slice(1).some((s) => s.prefix)) lose(did("Prefixes of second surnames"));
    if (n.surnames.some((s) => s.origin || s.connector || s.primary)) lose(did("Surname details (origin such as patronymic or farm, connector, which one is primary)"));
    if (n.call) lose(did("Call names"));
    if (n.group) lose(did("Group-as surnames"));
    if (n.date) lose(did("Dates on names"));
    notes(level + 1, n.noteIds);
    citations(level + 1, n.citationIds);
    raw(level + 1, n.raw);
  }
  const relWord = (r: ChildRelation) => (v7 ? (r === "adopted" ? "ADOPTED" : r === "foster" ? "FOSTER" : "OTHER") : r === "step" ? "step" : r);
  for (const p of t.persons.values()) {
    out.push(`0 ${x(p.id)} INDI`);
    for (const n of p.names) name(1, n);
    let sex: string = p.sex;
    if (sex === "X" && !v7) { sex = "U"; lose(did("Sex \"other\" (GEDCOM 5.5.1 has only male, female, unknown)")); }
    line(1, "SEX", sex);
    for (const r of p.eventRefs) {
      if (r.role !== "primary") { if (isMain(r.role) || !isWritten(r.eventId)) lose(did("Parts in an event that is no one's own")); continue; } // written with whose it is
      event(1, r, "person");
    }
    for (const l of p.links ?? []) {
      if (!t.persons.has(l.personId)) continue;
      asso(1, { id: l.personId }, l.relation, l);
      if (l.private) lose(did("Private marks on single facts"));
    }
    attrs(1, p.attributes, "person");
    const parents = ix.parentFamilies.get(p.id) ?? [];
    if (parents.length > 1 && p.preferredParentFamilyId && parents[0] === p.preferredParentFamilyId) {
      const birth = parents.find((fid) => { const c = t.families.get(fid)!.children.find((cc) => cc.personId === p.id); return c && !c.fatherRel && !c.motherRel; });
      if (birth && birth !== p.preferredParentFamilyId) lose(did("Main parents, when they are not the birth parents"));
    }
    for (const fid of parents) {
      ptr(1, "FAMC", fid);
      const c = t.families.get(fid)!.children.find((cc) => cc.personId === p.id);
      const rel = c?.fatherRel ?? c?.motherRel;
      if (c && rel && (c.fatherRel ?? "birth") === (c.motherRel ?? "birth")) {
        line(2, "PEDI", relWord(rel));
        if (v7 && relWord(rel) === "OTHER") line(3, "PHRASE", rel);
      }
    }
    for (const fid of ix.partnerFamilies.get(p.id) ?? []) ptr(1, "FAMS", fid);
    if (p.uid) line(1, "_UID", p.uid);
    if (p.private) line(1, "RESN", v7 ? "PRIVACY" : "privacy");
    if (p.living !== undefined) lose(did("\"Living\" marks set by hand"));
    notes(1, p.noteIds);
    citations(1, p.citationIds);
    media(1, p.mediaRefs);
    changed(1, p.changed);
    for (const x of p.tags ?? []) line(1, "_TAG", x);
    raw(1, p.raw);
  }

  // ---------- families
  for (const f of t.families.values()) {
    out.push(`0 ${x(f.id)} FAM`);
    if (f.fatherId) ptr(1, "HUSB", f.fatherId);
    if (f.motherId) ptr(1, "WIFE", f.motherId);
    for (const c of f.children) {
      ptr(1, "CHIL", c.personId);
      if (c.fatherRel && c.fatherRel !== "birth") line(2, "_FREL", c.fatherRel);
      if (c.motherRel && c.motherRel !== "birth") line(2, "_MREL", c.motherRel);
      notes(2, c.noteIds);
      citations(2, c.citationIds);
    }
    const married = f.eventRefs.some((r) => t.events.get(r.eventId)?.type === "marriage");
    const partnersEvent = f.eventRefs.some((r) => /^MYHERITAGE:REL_PARTNERS$/.test(t.events.get(r.eventId)?.customType ?? ""));
    if ((f.type === "married" && !married) || f.type === "civil" || (f.type === "unmarried" && !partnersEvent)) lose(did("Family type (married, unmarried, civil union) when no event says it"));
    for (const r of f.eventRefs) {
      if (r.role !== "family" && r.role !== "primary") { lose(did("Parts in an event that is no one's own")); continue; }
      event(1, r, "family");
    }
    attrs(1, f.attributes, "family");
    if (f.uid) line(1, "_UID", f.uid);
    if (f.private) line(1, "RESN", v7 ? "PRIVACY" : "privacy");
    notes(1, f.noteIds);
    citations(1, f.citationIds);
    media(1, f.mediaRefs);
    changed(1, f.changed);
    raw(1, f.raw);
  }

  // ---------- sources, repositories, media, notes
  for (const s of t.sources.values()) {
    out.push(`0 ${x(s.id)} SOUR`);
    if (s.title) line(1, "TITL", s.title);
    if (s.author) line(1, "AUTH", s.author);
    if (s.pubInfo) line(1, "PUBL", s.pubInfo);
    if (s.abbrev) line(1, "ABBR", s.abbrev);
    if (s.text) line(1, "TEXT", s.text);
    for (const r of s.repositoryRefs) {
      if (!t.repositories.has(r.repositoryId)) continue;
      ptr(1, "REPO", r.repositoryId);
      if (r.callNumber) line(2, "CALN", r.callNumber);
    }
    notes(1, s.noteIds);
    media(1, s.mediaRefs);
    if (s.citationIds?.length) lose(did("Citations on sources"));
    if (s.attributes?.length) lose(did("Source attributes"), s.attributes.length);
    if (s.private) lose(did("Private marks on sources, repositories and photos"));
    changed(1, s.changed);
    raw(1, s.raw);
  }
  for (const r of t.repositories.values()) {
    out.push(`0 ${x(r.id)} REPO`);
    line(1, "NAME", r.name);
    if (r.address) line(1, "ADDR", r.address);
    for (const u of r.urls ?? []) line(1, "WWW", u);
    if (r.private) lose(did("Private marks on sources, repositories and photos"));
    if (r.type) lose(did("Repository types (library, archive, …)"));
    notes(1, r.noteIds);
    changed(1, r.changed);
    raw(1, r.raw);
  }
  for (const m of t.media.values()) {
    out.push(`0 ${x(m.id)} OBJE`);
    const file = opts.mediaFile?.(m) ?? m.originalPath ?? m.path ?? "";
    line(1, "FILE", v7 ? uriPath(file) : file);
    line(2, "FORM", mediaForm(m, file, v7 ? "7.0" : "5.5.1"));
    if (m.title) line(2, "TITL", m.title);
    date(1, m.date);
    notes(1, m.noteIds);
    citations(1, m.citationIds);
    if (m.private) lose(did("Private marks on sources, repositories and photos"));
    if (m.attributes?.length) lose(did("Photo attributes"), m.attributes.length);
    changed(1, m.changed);
    raw(1, m.raw);
  }
  for (const n of t.notes.values()) {
    if (inlineNote(n) && writtenInline.has(n.id)) continue; // a note whose one user isn't written (a place's) still goes in
    const at = out.length;
    line(0, v7 ? "SNOTE" : "NOTE", n.text, refOf.get(n.id));
    if (!n.text) out[at] = `0 ${x(n.id)} ${v7 ? "SNOTE" : "NOTE"}`;
    if (v7 && n.format === "html") line(1, "MIME", "text/html");
    changed(1, n.changed);
  }
  for (const n of t.notes.values()) {
    if (n.styles?.length) lose(did("Note formatting (bold, links, …)"));
    if (n.type && n.type !== "General") lose(did("Note types (biography, research, …)"));
    if (n.private) lose(did("Private marks on notes"));
  }

  // ---------- what GEDCOM can't hold about places
  for (const p of t.places.values()) {
    if (!placeWritten.has(p.id)) { lose(did("Places no event uses (GEDCOM only has places on events)")); continue; }
    if (p.private) lose(did("Private marks on places"));
    if (p.type) lose(did("Place types (farm, parish, …)"));
    if (p.altNames?.length) lose(did("Other names of places"));
    if (p.enclosedBy.length > 1 || p.enclosedBy.some((l) => l.date)) lose(did("Dated or extra place links (a place that moved between municipalities)"));
    if (p.noteIds?.length || p.citationIds?.length || p.mediaRefs?.length) lose(did("Notes, sources or photos on places"));
    if ((p.lat !== undefined) && (ix.placeChildren.get(p.id)?.length ?? 0) > 0) lose(did("Coordinates of larger places (only an event's own place gets them)"));
  }
  if (t.meta.homePersonId) lose(did("The home person"));
  for (const [, n] of writes.events) if (n > 1) lose(did("Events shared by several people (written once for each)"), n - 1);
  for (const [, n] of writes.citations) if (n > 1) lose(did("Citations used in several places (written once for each use)"), n - 1);

  out.push("0 TRLR");
  return { text: out.join(v7 ? "\n" : "\r\n") + (v7 ? "\n" : "\r\n"), refOf, losses, writes };
}
