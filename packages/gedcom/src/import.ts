// Full GEDCOM 5.5.1 importer: reads everything into the full tree
// model. Nothing is dropped: any tag we don't map is kept in `raw` on the
// object it belongs to, and counted in the report, so an export can write it
// back and the user can see what wasn't understood.

import { emptyTree, GEDCOM_MONTHS, newId, sortKey, PlaceBuilder, placeKey, splitPlaceTitle, buildIndex, checkTree, summarize, type Annotated, type Attribute, type ChildRelation, type Citation, type Confidence, type DatePart, type DateValue, type Event, type EventType, type Family, type Media, type Note, type Person, type PersonName, type Place, PHOTO_USE, type MediaRef, type RawTag, type Repository, type EventRef, partDetail, type PersonLink, type ImportReportBase, type Sex, type Source, type Tree, type Collection, treeCounts, did } from "@atavus/model";
import { partOf, roleIn } from "./asso";
import { decodeGedcom, parseRecords, type GedNode } from "./parse";

export interface ImportReport extends ImportReportBase {
  format: "gedcom";
  encoding: string;
  lines: number;
  /** Top-level records in the file, by tag. */
  recordTags: Record<string, number>;
}

export interface ImportResult {
  tree: Tree;
  report: ImportReport;
  /** GEDCOM xref → new id, per record kind (for matching and tests). */
  idOf: Map<string, string>;
}

// ---------------------------------------------------------------- tag maps

const PERSON_EVENTS: Record<string, EventType> = {
  BIRT: "birth", CHR: "christening", BAPM: "baptism", DEAT: "death", BURI: "burial", CREM: "cremation",
  ADOP: "adoption", CONF: "confirmation", FCOM: "first_communion", ORDN: "ordination",
  RESI: "residence", OCCU: "occupation", EDUC: "education", GRAD: "graduation", RETI: "retirement",
  EMIG: "emigration", IMMI: "immigration", NATU: "naturalization", CENS: "census",
  PROB: "probate", WILL: "will", PROP: "property", TITL: "nobility_title",
  RELI: "religion", _MILT: "military", EVEN: "custom",
  BARM: "custom", BASM: "custom", BLES: "custom", CHRA: "custom",
};
/** GEDCOM attribute tags that Gramps (and so Atavus) keeps as attributes, not events, with Gramps' names. */
const PERSON_ATTRIBUTES: Record<string, string> = {
  DSCR: "Description", NATI: "National Origin", IDNO: "Identification Number", SSN: "Social Security Number",
  NCHI: "Number of Children", NMR: "Number of Marriages", CAST: "Caste",
};
const FAMILY_EVENTS: Record<string, EventType> = {
  MARR: "marriage", MARB: "marriage_banns", MARC: "marriage_contract", MARL: "marriage_license",
  MARS: "marriage_settlement", ENGA: "engagement", DIV: "divorce", DIVF: "divorce_filed", ANUL: "annulment",
  EVEN: "custom", CENS: "census", RESI: "residence",
};
/** Tags whose value is the content (GEDCOM "attribute" structures); others take "Y" or nothing. */
const PRIVATE = /privacy|confidential/i;
const VALUE_EVENTS = new Set(["OCCU", "EDUC", "PROP", "TITL", "DSCR", "NATI", "RELI", "CAST", "IDNO", "SSN", "NCHI", "NMR", "RESI", "EVEN", "FACT"]);

const MONTHS: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};
const CALENDARS: Record<string, DateValue["calendar"]> = {
  "@#DGREGORIAN@": "gregorian", "@#DJULIAN@": "julian", "@#DHEBREW@": "hebrew", "@#DFRENCH R@": "french",
};

// ---------------------------------------------------------------- dates

function parsePart(s: string, calendar?: DateValue["calendar"]): DatePart | undefined {
  const own = calendar && GEDCOM_MONTHS[calendar];
  const t = s.trim().toUpperCase().split(/\s+/).filter(Boolean);
  if (!t.length) return undefined;
  const p: DatePart = {};
  let i = t.length - 1;
  if (t[i] === "B.C." || t[i] === "BC" || t[i] === "BCE") { p.bc = true; i--; }
  const ym = /^(\d{1,4})(?:\/(\d{1,2}))?$/.exec(t[i] ?? "");
  if (!ym) return undefined;
  p.y = Number(ym[1]);
  if (ym[2] !== undefined) p.dualYear = Number(ym[2]);
  i--;
  if (i >= 0) {
    const m = own ? own.indexOf(t[i]!) + 1 : MONTHS[t[i]!];
    if (!m) return undefined;
    p.m = m;
    i--;
    if (i >= 0) {
      const d = Number(t[i]);
      if (!Number.isInteger(d) || d < 1 || d > 31) return undefined;
      p.d = d;
      i--;
    }
  }
  return i < 0 ? p : undefined;
}

/** Parse a GEDCOM date phrase into a DateValue; unreadable ones keep their text. */
export function parseDate(text: string): DateValue {
  const raw = text.trim();
  let s = raw;
  let calendar: DateValue["calendar"];
  const cal = /^(@#D[A-Z ]+@)\s*/i.exec(s);
  if (cal) { calendar = CALENDARS[cal[1]!.toUpperCase()]; s = s.slice(cal[0].length); }
  // GEDCOM 7 names the calendar with a word, before each date of a range
  const cal7 = /\b(JULIAN|HEBREW|FRENCH_R|GREGORIAN)\s+/i.exec(s);
  if (cal7) {
    calendar = ({ JULIAN: "julian", HEBREW: "hebrew", FRENCH_R: "french", GREGORIAN: "gregorian" } as const)[cal7[1]!.toUpperCase() as "JULIAN"];
    s = s.replace(/\b(JULIAN|HEBREW|FRENCH_R|GREGORIAN)\s+/gi, "");
  }
  const out = (mod: DateValue["mod"], start?: DatePart, end?: DatePart): DateValue => {
    const v: DateValue = { mod, text: raw, sort: sortKey(start, calendar) };
    if (start) v.start = start;
    if (end) v.end = end;
    if (calendar && calendar !== "gregorian") v.calendar = calendar;
    return v;
  };
  const partOf = (x: string) => parsePart(x, calendar);
  const text_ = (): DateValue => ({ mod: "text", text: raw, sort: 0 });
  const u = s.toUpperCase();
  let m: RegExpExecArray | null;
  if ((m = /^BET\s+(.+?)\s+AND\s+(.+)$/.exec(u))) {
    const a = partOf(m[1]!), b = partOf(m[2]!);
    return a && b ? out("between", a, b) : text_();
  }
  if ((m = /^FROM\s+(.+?)\s+TO\s+(.+)$/.exec(u))) {
    const a = partOf(m[1]!), b = partOf(m[2]!);
    return a && b ? out("fromTo", a, b) : text_();
  }
  if ((m = /^(ABT|EST|CAL|BEF|AFT|FROM|TO|INT)\s+(.+)$/.exec(u))) {
    const rest = m[1] === "INT" ? m[2]!.replace(/\(.*\)\s*$/, "") : m[2]!;
    const a = partOf(rest);
    if (!a) return text_();
    const mod = ({ ABT: "about", EST: "estimated", CAL: "calculated", BEF: "before", AFT: "after", FROM: "from", TO: "to", INT: "exact" } as const)[m[1] as "ABT"];
    return out(mod, a);
  }
  const a = partOf(u);
  return a ? out("exact", a) : text_();
}

const MIME_OF: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", bmp: "image/bmp", tif: "image/tiff", tiff: "image/tiff",
  webp: "image/webp", pdf: "application/pdf", mp4: "video/mp4", mp3: "audio/mpeg", txt: "text/plain",
};
/** FORM: a media type in GEDCOM 7 ("image/jpeg"), a file format word in 5.5.1 ("jpg"). */
function mimeOf(form: string): string | undefined {
  const f = form.trim().toLowerCase();
  if (!f) return undefined;
  return f.includes("/") ? f : MIME_OF[f] ?? `image/${f}`;
}
/** GEDCOM 7 file references are URIs: "My%20photos/a.jpg". */
function decodeUri(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

// ---------------------------------------------------------------- importer

export function importGedcom(input: string | Uint8Array, opts: { name?: string } = {}): ImportResult {
  const t0 = performance.now();
  let text: string;
  let encoding = "string";
  if (typeof input === "string") text = input;
  else ({ text, encoding } = decodeGedcom(input));

  const warnings: string[] = [];
  const warn = (w: string) => { if (warnings.length < 200) warnings.push(w); };
  const { records, lines } = parseRecords(text, warnings);
  const tree = emptyTree(opts.name ?? "Family tree");
  const gedcVers = records.find((r) => r.tag === "HEAD")?.children.find((c) => c.tag === "GEDC")?.children.find((c) => c.tag === "VERS")?.value.trim() ?? "";
  const gedcom7 = gedcVers.startsWith("7");
  const unmapped: Record<string, number> = {};
  const idOf = new Map<string, string>(); // "INDI:I1" etc → id
  const recordTags: Record<string, number> = {};

  // counters of what the file holds, for the checks
  let eventTags = 0, citationTags = 0, inlineNotes = 0, inlineMedia = 0;
  const placeStrings = new Set<string>(), samePhoto = new Map<string, string>();

  const raw = (n: GedNode): RawTag => ({ tag: n.tag, value: n.value, children: n.children.map(raw) });
  const keep = (obj: { raw?: RawTag[] }, n: GedNode, path: string) => {
    (obj.raw ??= []).push(raw(n));
    unmapped[path] = (unmapped[path] ?? 0) + 1;
  };
  const ptr = (v: string) => v.replace(/@/g, "").trim();
  const isPtr = (v: string) => /^@[^@]+@$/.test(v.trim());
  const child = (n: GedNode, tag: string) => n.children.find((c) => c.tag === tag);

  // ids are assigned up front so links can be resolved in one pass
  for (const r of records) {
    recordTags[r.tag] = (recordTags[r.tag] ?? 0) + 1;
    if (r.xref && ["INDI", "FAM", "SOUR", "NOTE", "SNOTE", "OBJE", "REPO"].includes(r.tag)) {
      const key = `${r.tag === "SNOTE" ? "NOTE" : r.tag}:${r.xref}`;
      if (idOf.has(key)) warn(did("Duplicate record {tag} @{xref}@: the second one is imported under a new id", { tag: r.tag, xref: r.xref }));
      idOf.set(key, newId());
    }
  }
  const ref = (kind: string, v: string) => idOf.get(`${kind}:${ptr(v)}`);

  // ---------- places: one shared hierarchy (model/places.ts)
  const places = new PlaceBuilder(tree);
  const placeOf = (plac: GedNode): string | undefined => {
    const id = places.fromTitle(plac.value);
    if (!id) return undefined;
    placeStrings.add(placeKey(splitPlaceTitle(plac.value)));
    const place = tree.places.get(id)!;
    for (const c of plac.children) {
      if (c.tag === "MAP") {
        const lat = child(c, "LATI")?.value, lon = child(c, "LONG")?.value;
        const num = (s?: string) => s ? (/^[SW]/i.test(s) ? -1 : 1) * Number(s.replace(/^[NSEW]/i, "")) : undefined;
        if (lat) place.lat = num(lat);
        if (lon) place.long = num(lon);
      } else if (c.tag === "NOTE") addNote(place, c);
      else if (c.tag === "SOUR") addCitation(place, c, "PLAC.SOUR");
      else keep(place, c, `PLAC.${c.tag}`);
    }
    return id;
  };

  /** A DATE line; GEDCOM 7 puts a date it can't read in a PHRASE under an empty DATE. */
  const dateOf = (n: GedNode) => {
    const phrase = child(n, "PHRASE")?.value;
    if (!n.value.trim() && phrase) return { mod: "text", text: phrase, sort: 0 } as DateValue;
    return parseDate(n.value);
  };

  // ---------- notes, citations, media references
  function addNote(obj: { noteIds?: string[] }, n: GedNode) {
    if (isPtr(n.value)) {
      const id = ref("NOTE", n.value);
      if (id) (obj.noteIds ??= []).push(id);
      else warn(did("Missing note {value}", { value: n.value }));
      return;
    }
    inlineNotes++;
    const note: Note = { id: newId(), text: n.value };
    for (const c of n.children) {
      if (c.tag === "MIME" && c.value.trim().toLowerCase() === "text/html") note.format = "html";
      else if (c.tag === "MIME" && c.value.trim().toLowerCase() === "text/plain") continue;
      else keep(note, c, `NOTE.${c.tag}`);
    }
    tree.notes.set(note.id, note);
    (obj.noteIds ??= []).push(note.id);
  }

  function addCitation(obj: { citationIds?: string[] }, n: GedNode, path: string) {
    citationTags++;
    const c: Citation = { id: newId(), noteIds: [], citationIds: [], mediaRefs: [] };
    if (n.value.trim().toUpperCase() === "@VOID@") {
      // GEDCOM 7: a citation with no source record
    } else if (isPtr(n.value)) {
      const sid = ref("SOUR", n.value);
      if (sid) c.sourceId = sid;
      else warn(did("Missing source {value}", { value: n.value }));
    } else if (n.value.trim()) {
      // inline source: make it a real source
      const s: Source = { id: newId(), title: n.value.trim(), repositoryRefs: [], noteIds: [], citationIds: [], mediaRefs: [] };
      tree.sources.set(s.id, s);
      c.sourceId = s.id;
    }
    for (const x of n.children) {
      switch (x.tag) {
        case "PAGE": c.page = x.value; break;
        case "QUAY": {
          // GEDCOM 0–3 onto Gramps' 0–4 scale, as Gramps maps it
          const q = ({ "0": 0, "1": 1, "2": 3, "3": 4 } as Record<string, Confidence>)[x.value.trim()];
          if (q !== undefined) c.confidence = q;
          else keep(c, x, `${path}.QUAY`);
          break;
        }
        case "DATA":
          for (const d of x.children) {
            if (d.tag === "DATE") c.date = dateOf(d);
            else if (d.tag === "TEXT") c.text = c.text ? `${c.text}\n${d.value}` : d.value;
            else keep(c, d, `${path}.DATA.${d.tag}`);
          }
          break;
        case "TEXT": c.text = c.text ? `${c.text}\n${x.value}` : x.value; break;
        case "NOTE": addNote(c, x); break;
        case "OBJE": addMedia(c, x); break;
        default: keep(c, x, `${path}.${x.tag}`);
      }
    }
    tree.citations.set(c.id, c);
    (obj.citationIds ??= []).push(c.id);
  }

  function mediaFromNode(n: GedNode, id: string, refStr?: string): Media {
    const m: Media = { id, originalPath: "", noteIds: [], citationIds: [], mediaRefs: [] };
    if (refStr) m.ref = refStr;
    for (const c of n.children) {
      switch (c.tag) {
        case "FILE":
          if (!m.originalPath) {
            m.originalPath = gedcom7 ? decodeUri(c.value.trim()) : c.value.trim();
            for (const f of c.children) {
              if (f.tag === "FORM") {
                m.mime = mimeOf(f.value);
                for (const ff of f.children) keep(m, ff, `OBJE.FILE.FORM.${ff.tag}`);
              } else if (f.tag === "TITL") m.title = f.value;
              else keep(m, f, `OBJE.FILE.${f.tag}`);
            }
          } else keep(m, c, "OBJE.FILE");
          break;
        case "FORM": m.mime = mimeOf(c.value); break;
        case "TITL": m.title = c.value; break;
        case "DATE": m.date = dateOf(c); break;
        case "NOTE": addNote(m, c); break;
        case "SOUR": addCitation(m, c, "OBJE.SOUR"); break;
        case "CHAN": m.changed = changed(c); break;
        default: keep(m, c, `OBJE.${c.tag}`);
      }
    }
    if (m.mime === undefined) delete m.mime;
    return m;
  }

  /** What our own files say about where someone is in a photo. The lines that were understood; the same in pixels goes with them. */
  function ownPlace(r: MediaRef, use: GedNode[]): Set<GedNode> {
    const done = new Set<GedNode>();
    for (const c of use) {
      const l = c.value.trim().split(/\s+/).map(Number), fine = l.every((x) => Number.isFinite(x) && x >= 0 && x <= 100) && (l.length === 2 || (l.length === 4 && l[2]! > l[0]! && l[3]! > l[1]!));
      if (c.tag === "_ATAVUS_MARK" && fine) r.mark = l;
      else if (c.tag === "_ATAVUS_CROP" && fine && l.length === 4) r.region = l as [number, number, number, number];
      else if (c.tag === "_ATAVUS_CUT" && (c.value === "out" || c.value === "from")) r.cut = c.value;
      else if (c.tag === "_ATAVUS_PAPER") r.paper = true;
      else continue;
      done.add(c);
    }
    if (r.mark || r.region) for (const c of use) if (c.tag === "_POSITION" || (c.tag === "CROP" && r.region)) done.add(c);
    return done;
  }

  function addMedia(obj: { mediaRefs?: MediaRef[] }, n: GedNode) {
    let mediaId: string | undefined;
    const r: MediaRef = { mediaId: "" };
    // where someone is in the photo, and what was cut out of it: about this person, not about the photo
    const use = n.children.filter((c) => PHOTO_USE.has(c.tag) || c.tag.startsWith("_ATAVUS_") || (c.tag === "CROP" && isPtr(n.value))), about = use.length ? { ...n, children: n.children.filter((c) => !use.includes(c)) } : n;
    const placed = ownPlace(r, use);
    for (const c of use) if (!placed.has(c)) keep(r, c, `OBJE.${c.tag}`);
    const same = !isPtr(n.value) && child(n, "_PHOTO_RIN") ? JSON.stringify(raw(about)) : undefined;
    if (isPtr(n.value)) {
      mediaId = ref("OBJE", n.value);
      if (!mediaId) { warn(did("Missing media {value}", { value: n.value })); return; }
    } else if (same && samePhoto.has(same)) mediaId = samePhoto.get(same)!; // MyHeritage writes a photo out again for everyone in it
    else {
      inlineMedia++;
      const m = mediaFromNode(about, newId());
      tree.media.set(m.id, m);
      mediaId = m.id;
      if (same) samePhoto.set(same, m.id);
    }
    (obj.mediaRefs ??= []).push({ ...r, mediaId });
  }

  function changed(n: GedNode): string | undefined {
    const d = child(n, "DATE");
    if (!d) return undefined;
    const p = parsePart(d.value);
    if (!p?.y) return undefined;
    const time = child(d, "TIME")?.value.trim() ?? "00:00:00";
    const pad = (x?: number) => String(x ?? 1).padStart(2, "0");
    return `${String(p.y).padStart(4, "0")}-${pad(p.m)}-${pad(p.d)}T${time.length === 5 ? `${time}:00` : time}`;
  }

  /** Shared handling for the sub-tags every record can have. Returns false if not handled. */
  function common(obj: Annotated & { raw?: RawTag[] }, c: GedNode): boolean {
    switch (c.tag) {
      case "NOTE": case "SNOTE": addNote(obj, c); return true;
      case "SOUR": addCitation(obj, c, "SOUR"); return true;
      case "OBJE": addMedia(obj, c); return true;
      case "CHAN": { const ch = changed(c); if (ch) obj.changed = ch; else keep(obj, c, "CHAN"); return true; }
      case "RESN": if (PRIVATE.test(c.value)) obj.private = true; else keep(obj, c, "RESN"); return true;
      default: return false;
    }
  }

  // ---------- events
  function makeEvent(n: GedNode, type: EventType, path: string): Event {
    eventTags++;
    const e: Event = { id: newId(), type, noteIds: [], citationIds: [], mediaRefs: [] };
    const value = n.value.trim();
    if (type === "custom") e.customType = n.tag === "EVEN" ? "" : n.tag;
    // "1 DEAT Y" only says the event happened; any other value is the content
    if (value && !(value.toUpperCase() === "Y" && !VALUE_EVENTS.has(n.tag))) e.description = value;
    for (const c of n.children) {
      switch (c.tag) {
        case "DATE": e.date = dateOf(c); for (const x of c.children) if (x.tag !== "PHRASE") keep(e, x, `${path}.DATE.${x.tag}`); break;
        case "PLAC": { const p = placeOf(c); if (p) e.placeId = p; break; }
        case "TYPE":
          if (n.tag === "EVEN" || type === "custom") e.customType = c.value.trim();
          else if (c.value.trim().toUpperCase() !== "Y") e.description = e.description ? `${e.description}; ${c.value}` : c.value;
          break;
        case "AGE": ageOf.set(e.id, c.value.trim() || child(c, "PHRASE")?.value || ""); break; // per person: goes on the EventRef
        case "CAUS": e.cause = c.value; break;
        case "AGNC": e.agency = c.value; break;
        case "ASSO": case "_ASSO": case "_SHAR": case "_WITN": case "_WTN": case "_GODP": tookPart(e, c, `${path}.${c.tag}`); break;
        default: if (!common(e, c)) keep(e, c, `${path}.${c.tag}`);
      }
    }
    if (e.customType === "") delete e.customType;
    tree.events.set(e.id, e);
    return e;
  }
  /** People who aren't family (ASSO), and who took part in an event: the words for what they were, and who. */
  const PART_TAG: Record<string, string> = { _WITN: "Witness", _WTN: "Witness", _GODP: "Godparent" };
  function association(n: GedNode, fallback: string): { words: string; id?: string; name?: string } {
    const role = child(n, "ROLE"), words = roleIn(role?.value ?? child(n, "RELA")?.value, role && child(role, "PHRASE")?.value) ?? fallback;
    const id = isPtr(n.value) ? ref("INDI", n.value) : undefined, name = isPtr(n.value) ? child(n, "PHRASE")?.value.trim() : n.value.trim();
    return { words, ...(id ? { id } : name ? { name } : {}) };
  }
  /** What else is said about it. */
  function aboutPart(o: { noteIds?: string[]; citationIds?: string[]; raw?: RawTag[] }, n: GedNode, path: string) {
    for (const c of n.children) {
      if (c.tag === "NOTE" || c.tag === "SNOTE") addNote(o, c);
      else if (c.tag === "SOUR") addCitation(o, c, `${path}.SOUR`);
      else if (!["ROLE", "RELA", "PHRASE"].includes(c.tag)) keep(o, c, `${path}.${c.tag}`);
    }
  }
  const parts: { person: string; ref: EventRef }[] = []; // given to the people once they are all read
  function tookPart(e: Event, n: GedNode, path: string) {
    const a = association(n, PART_TAG[n.tag] ?? "Took part"), as = partOf(a.words);
    if (a.id) {
      const r: EventRef = { eventId: e.id, ...as };
      aboutPart(r, n, path);
      parts.push({ person: a.id, ref: r });
    } else if (a.name) {
      const d = partDetail({ name: a.name, ...as });
      aboutPart(d, n, path);
      (e.attributes ??= []).push(d);
    } else keep(e, n, path);
  }
  const ageOf = new Map<string, string>();
  const refTo = (e: Event, role: EventRef["role"]): EventRef => {
    const r: EventRef = { eventId: e.id, role };
    const age = ageOf.get(e.id);
    if (age) r.age = age;
    return r;
  };
  /** FACT carrying only a type and a value (RIN): an attribute, not an event. */
  function asAttribute(n: GedNode): Attribute | undefined {
    if (n.children.some((c) => c.tag !== "TYPE")) return undefined;
    const type = child(n, "TYPE")?.value.trim() || n.tag;
    return { type, value: n.value };
  }

  // ---------- records
  const pedi = new Map<string, ChildRelation>(); // "personId|familyId" → relation from INDI.FAMC.PEDI
  // the person side of family links, as written in the file: only used to
  // repair one-sided links and to set ordering; the family side is what's stored
  const famcOf = new Map<string, string[]>();
  const famsOf = new Map<string, string[]>();
  const adoptedBy = new Map<string, string>(); // "personId|familyId" → HUSB/WIFE/BOTH
  const relOf = (v: string): ChildRelation => {
    switch (v.trim().toLowerCase()) {
      case "": case "birth": return "birth";
      case "adopted": return "adopted";
      case "step": case "stepchild": return "step";
      case "foster": return "foster";
      case "sponsored": return "sponsored";
      default: return "unknown";
    }
  };

  for (const r of records) {
    switch (r.tag) {
      case "HEAD": {
        const s = child(r, "SOUR");
        tree.meta.sourceProgram = [child(s ?? r, "NAME")?.value ?? s?.value, child(s ?? r, "VERS")?.value].filter(Boolean).join(" ");
        break;
      }
      case "NOTE": case "SNOTE": {
        const id = ref("NOTE", r.xref ?? "");
        if (!id) { warn(did("NOTE record without id")); break; }
        const note: Note = { id, ref: r.xref!, text: r.value };
        for (const c of r.children) {
          if (c.tag === "CHAN") { const ch = changed(c); if (ch) note.changed = ch; continue; }
          if (c.tag === "MIME" && c.value.trim().toLowerCase() === "text/html") { note.format = "html"; continue; }
          keep(note, c, `NOTE.${c.tag}`);
        }
        tree.notes.set(id, note);
        break;
      }
      case "OBJE": {
        const id = ref("OBJE", r.xref ?? "");
        if (!id) { warn(did("OBJE record without id")); break; }
        tree.media.set(id, mediaFromNode(r, id, r.xref));
        break;
      }
      case "SOUR": {
        const id = ref("SOUR", r.xref ?? "");
        if (!id) { warn(did("SOUR record without id")); break; }
        const s: Source = { id, ref: r.xref!, title: "", repositoryRefs: [], noteIds: [], citationIds: [], mediaRefs: [] };
        for (const c of r.children) {
          switch (c.tag) {
            case "TITL": s.title = c.value; break;
            case "AUTH": s.author = c.value; break;
            case "PUBL": s.pubInfo = c.value; break;
            case "ABBR": s.abbrev = c.value; break;
            case "TEXT": s.text = c.value; break;
            case "REPO": {
              const rid = isPtr(c.value) ? ref("REPO", c.value) : undefined;
              if (rid) {
                const rr: { repositoryId: string; callNumber?: string } = { repositoryId: rid };
                const caln = child(c, "CALN")?.value;
                if (caln) rr.callNumber = caln;
                s.repositoryRefs.push(rr);
              } else keep(s, c, "SOUR.REPO");
              break;
            }
            default: if (!common(s, c)) keep(s, c, `SOUR.${c.tag}`);
          }
        }
        tree.sources.set(id, s);
        break;
      }
      case "REPO": {
        const id = ref("REPO", r.xref ?? "");
        if (!id) break;
        const rp = { id, ref: r.xref!, name: child(r, "NAME")?.value ?? "", noteIds: [], citationIds: [], mediaRefs: [] } as Repository;
        for (const c of r.children) {
          if (c.tag === "NAME") continue;
          if (c.tag === "ADDR") rp.address = [c.value, ...c.children.map((x) => x.value)].filter(Boolean).join("\n");
          else if (c.tag === "WWW") (rp.urls ??= []).push(c.value);
          else if (!common(rp, c)) keep(rp, c, `REPO.${c.tag}`);
        }
        tree.repositories.set(id, rp);
        break;
      }
    }
  }

  for (const r of records) {
    if (r.tag !== "INDI") continue;
    const id = ref("INDI", r.xref ?? "");
    if (!id) { warn(did("INDI record without id")); continue; }
    const p: Person = { id, ref: r.xref!, sex: "U", names: [], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] };
    const famc: string[] = [], fams: string[] = [];
    famcOf.set(id, famc);
    famsOf.set(id, fams);
    for (const c of r.children) {
      switch (c.tag) {
        case "NAME": p.names.push(nameOf(c)); break;
        case "SEX": {
          const s = c.value.trim().toUpperCase();
          p.sex = (s === "M" || s === "F" || s === "U" ? s : s === "X" ? "X" : "U") as Sex;
          break;
        }
        case "FAMC": {
          const f = ref("FAM", c.value);
          if (!f) { warn(did("Person @{xref}@: missing family {value}", { xref: r.xref!, value: c.value })); break; }
          if (!famc.includes(f)) famc.push(f);
          for (const x of c.children) {
            if (x.tag === "PEDI") pedi.set(`${id}|${f}`, relOf(x.value.trim().toUpperCase() === "OTHER" ? child(x, "PHRASE")?.value ?? "unknown" : x.value));
            else keep(p, { ...c, children: [x] }, `INDI.FAMC.${x.tag}`);
          }
          break;
        }
        case "FAMS": {
          const f = ref("FAM", c.value);
          if (!f) { warn(did("Person @{xref}@: missing family {value}", { xref: r.xref!, value: c.value })); break; }
          if (!fams.includes(f)) fams.push(f);
          for (const x of c.children) if (x.tag !== "NOTE") keep(p, { ...c, children: [x] }, `INDI.FAMS.${x.tag}`);
          break;
        }
        case "_UID": p.uid = c.value.trim(); break;
        case "_TAG": {
          const x = c.value.replace(/\s+/g, " ").trim();
          if (!x || x.length > 60 || x.startsWith("@") || c.children.length) keep(p, c, "INDI._TAG");
          else if (!p.tags?.includes(x)) (p.tags ??= []).push(x);
          break;
        }
        case "ASSO": case "_ASSO": {
          const a = association(c, "Associate");
          if (a.id && a.id !== id) {
            const l: PersonLink = { personId: a.id, relation: a.words };
            aboutPart(l, c, "INDI.ASSO");
            (p.links ??= []).push(l);
          } else if (a.name) {
            const d: Attribute = { type: a.words, value: a.name };
            aboutPart(d, c, "INDI.ASSO");
            (p.attributes ??= []).push(d);
          } else keep(p, c, "INDI.ASSO");
          break;
        }
        case "FACT": case "EVEN": {
          const a = c.tag === "FACT" ? asAttribute(c) : undefined;
          if (a) { (p.attributes ??= []).push(a); break; }
          p.eventRefs.push(refTo(makeEvent(c, "custom", `INDI.${c.tag}`), "primary"));
          break;
        }
        default: {
          const attrType = PERSON_ATTRIBUTES[c.tag];
          if (attrType && c.children.every((x) => x.tag === "NOTE" || x.tag === "SOUR" || (x.tag === "RESN" && PRIVATE.test(x.value)))) {
            const a: Attribute = { type: attrType, value: c.value };
            for (const x of c.children) {
              if (x.tag === "NOTE") addNote(a, x);
              else if (x.tag === "RESN") a.private = true;
              else addCitation(a, x, `INDI.${c.tag}.SOUR`);
            }
            (p.attributes ??= []).push(a);
            break;
          }
          const type = PERSON_EVENTS[c.tag] ?? (attrType ? "custom" : undefined); // with a date or place: an event
          if (type) {
            const e = makeEvent(c, type, `INDI.${c.tag}`);
            p.eventRefs.push(refTo(e, "primary"));
            if (c.tag === "ADOP") {
              const famc = child(c, "FAMC");
              if (famc) {
                const f = ref("FAM", famc.value);
                if (f) adoptedBy.set(`${id}|${f}`, child(famc, "ADOP")?.value.trim().toUpperCase() || "BOTH");
              }
            }
            break;
          }
          if (!common(p, c)) keep(p, c, `INDI.${c.tag}`);
        }
      }
    }
    tree.persons.set(id, p);
  }

  function nameOf(n: GedNode): PersonName {
    const m = /^([^/]*)\/([^/]*)\/?(.*)$/.exec(n.value);
    const nm: PersonName = {
      given: (m ? `${m[1]} ${m[3]}` : n.value).replace(/\s+/g, " ").trim(),
      surnames: m?.[2]?.trim() ? [{ name: m[2].trim() }] : [],
    };
    let spfx: string | undefined;
    const extra: { raw?: RawTag[]; noteIds?: string[]; citationIds?: string[] } = {};
    let hadGivn = false, hadSuffix = false;
    for (const c of n.children) {
      switch (c.tag) {
        case "GIVN": nm.given = c.value.trim(); hadGivn = true; break;
        // GEDCOM lists several surnames comma-separated (Gramps writes patronymic + farm name so)
        case "SURN": nm.surnames = c.value.split(",").map((x) => x.trim()).filter(Boolean).map((name) => ({ name })); break;
        case "NPFX": nm.title = c.value.trim(); break;
        case "SPFX": spfx = c.value.trim(); break;
        case "NSFX": nm.suffix = c.value.trim(); hadSuffix = true; break;
        case "NICK": nm.nickname = c.value.trim(); break;
        case "TYPE": {
          const phrase = child(c, "PHRASE")?.value.trim().toLowerCase();
          const t = c.value.trim().toLowerCase() === "other" && phrase ? phrase : c.value.trim().toLowerCase();
          nm.type = (["birth", "married", "aka", "immigrant", "maiden", "religious"].includes(t) ? t : t === "also known as" ? "aka" : "other") as PersonName["type"];
          break;
        }
        case "NOTE": addNote(extra, c); break;
        case "SOUR": addCitation(extra, c, "INDI.NAME.SOUR"); break;
        default:
          // kept on the person, since names have no raw
          (extra.raw ??= []).push(raw(c));
          unmapped[`INDI.NAME.${c.tag}`] = (unmapped[`INDI.NAME.${c.tag}`] ?? 0) + 1;
      }
    }
    // a suffix written in the NAME line ("Ola /Lien/ Jr.") shouldn't also sit in given
    if (!hadGivn && m?.[3] && hadSuffix) nm.given = m[1]!.trim();
    if (extra.noteIds?.length) nm.noteIds = extra.noteIds;
    if (extra.citationIds?.length) nm.citationIds = extra.citationIds;
    if (extra.raw?.length) nm.raw = extra.raw;
    if (spfx && nm.surnames[0]) nm.surnames[0].prefix = spfx;
    return nm;
  }

  for (const r of records) {
    if (r.tag !== "FAM") continue;
    const id = ref("FAM", r.xref ?? "");
    if (!id) { warn(did("FAM record without id")); continue; }
    const f: Family = { id, ref: r.xref!, type: "unknown", children: [], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] };
    for (const c of r.children) {
      switch (c.tag) {
        case "HUSB": case "WIFE": {
          const pid = ref("INDI", c.value);
          if (!pid) { warn(did("Family @{xref}@: missing person {value}", { xref: r.xref!, value: c.value })); break; }
          if (c.tag === "HUSB" && !f.fatherId) f.fatherId = pid;
          else if (c.tag === "WIFE" && !f.motherId) f.motherId = pid;
          else keep(f, c, `FAM.${c.tag}`);
          break;
        }
        case "CHIL": {
          const pid = ref("INDI", c.value);
          if (!pid) { warn(did("Family @{xref}@: missing child {value}", { xref: r.xref!, value: c.value })); break; }
          if (f.children.some((x) => x.personId === pid)) break;
          const cr: Family["children"][number] = { personId: pid };
          for (const x of c.children) {
            if (x.tag === "_FREL") cr.fatherRel = relOf(x.value);
            else if (x.tag === "_MREL") cr.motherRel = relOf(x.value);
            else if (x.tag === "NOTE") addNote(cr, x);
            else if (x.tag === "SOUR") addCitation(cr, x, "FAM.CHIL.SOUR");
            else keep(f, { ...c, children: [x] }, `FAM.CHIL.${x.tag}`);
          }
          f.children.push(cr);
          break;
        }
        case "_UID": f.uid = c.value.trim(); break;
        case "NCHI": keep(f, c, "FAM.NCHI"); break;
        case "FACT": case "EVEN": {
          const a = c.tag === "FACT" ? asAttribute(c) : undefined;
          if (a) { (f.attributes ??= []).push(a); break; }
          // MyHeritage marks unmarried couples with an event; Gramps keeps it as an event too
          if (/^MYHERITAGE:REL_PARTNERS$/.test(child(c, "TYPE")?.value.trim() ?? "") && f.type === "unknown") f.type = "unmarried";
          f.eventRefs.push(refTo(makeEvent(c, "custom", `FAM.${c.tag}`), "family"));
          break;
        }
        default: {
          const type = FAMILY_EVENTS[c.tag];
          if (type) {
            f.eventRefs.push(refTo(makeEvent(c, type, `FAM.${c.tag}`), "family"));
            if (type === "marriage") f.type = "married";
            break;
          }
          if (!common(f, c)) keep(f, c, `FAM.${c.tag}`);
        }
      }
    }
    tree.families.set(id, f);
  }

  // ---------- links: pedigree, repairs, dangling references
  for (const { person, ref } of parts) tree.persons.get(person)?.eventRefs.push(ref);
  for (const f of tree.families.values()) {
    for (const c of f.children) {
      const pd = pedi.get(`${c.personId}|${f.id}`);
      if (pd && pd !== "birth") { c.fatherRel ??= pd; c.motherRel ??= pd; }
      const ad = adoptedBy.get(`${c.personId}|${f.id}`);
      if (ad) {
        if (ad === "HUSB" || ad === "BOTH") c.fatherRel = "adopted";
        if (ad === "WIFE" || ad === "BOTH") c.motherRel = "adopted";
      }
      if (c.fatherRel === "birth") delete c.fatherRel;
      if (c.motherRel === "birth") delete c.motherRel;
    }
  }
  // links written only on the person side (FAMC/FAMS the family doesn't list): add them to the family
  for (const p of tree.persons.values()) {
    for (const fid of famcOf.get(p.id) ?? []) {
      const f = tree.families.get(fid)!;
      if (!f.children.some((c) => c.personId === p.id)) {
        const cr: Family["children"][number] = { personId: p.id };
        const pd = pedi.get(`${p.id}|${fid}`);
        if (pd && pd !== "birth") { cr.fatherRel = pd; cr.motherRel = pd; }
        f.children.push(cr);
      }
    }
    for (const fid of famsOf.get(p.id) ?? []) {
      const f = tree.families.get(fid)!;
      if (f.fatherId !== p.id && f.motherId !== p.id) {
        if (!f.fatherId && p.sex !== "F") f.fatherId = p.id;
        else if (!f.motherId) f.motherId = p.id;
        else if (!f.fatherId) f.fatherId = p.id;
        else warn(did("Person @{ref}@ is a partner in family @{family}@, which already has two partners", { ref: p.ref!, family: f.ref! }));
      }
    }
  }
  // ordering hints, stored only where the default (birth parents first; families in file order) would differ
  const ix = buildIndex(tree);
  for (const p of tree.persons.values()) {
    const famc = famcOf.get(p.id) ?? [];
    const parents = ix.parentFamilies.get(p.id) ?? [];
    // GEDCOM has no "preferred" flag; the first birth family in the person's FAMC list wins
    const birth = famc.find((fid) => { const c = tree.families.get(fid)!.children.find((x) => x.personId === p.id); return c && !c.fatherRel && !c.motherRel; });
    if (parents.length > 1 && birth && parents[0] !== birth) p.preferredParentFamilyId = birth;
    const fams = (famsOf.get(p.id) ?? []).filter((fid) => ix.partnerFamilies.get(p.id)?.includes(fid));
    const partner = ix.partnerFamilies.get(p.id) ?? [];
    if (partner.length > 1 && fams.length && fams.some((fid, i) => partner[i] !== fid)) p.familyOrder = fams;
  }

  // ---------- checks: what the file holds vs what we imported
  const n = (tag: string) => recordTags[tag] ?? 0;
  const counts = treeCounts(tree);
  const checks = [
    { what: did("People (INDI)"), inFile: n("INDI"), imported: counts.persons },
    { what: did("Families (FAM)"), inFile: n("FAM"), imported: counts.families },
    { what: did("Events"), inFile: eventTags, imported: counts.events },
    { what: did("Notes (records + inline)"), inFile: n("NOTE") + n("SNOTE") + inlineNotes, imported: counts.notes },
    { what: did("Media (records + inline)"), inFile: n("OBJE") + inlineMedia, imported: counts.media },
    { what: did("Sources (records + inline)"), inFile: n("SOUR") + [...tree.sources.values()].filter((s) => !s.ref).length, imported: counts.sources },
    { what: did("Citations"), inFile: citationTags, imported: counts.citations },
    { what: did("Repositories (REPO)"), inFile: n("REPO"), imported: counts.repositories },
    { what: did("Distinct place names"), inFile: placeStrings.size, imported: [...placeStrings].filter((k) => places.byKey.has(k)).length },
  ];
  if (tree.meta.sourceProgram === "") delete tree.meta.sourceProgram;

  return {
    tree, idOf,
    report: {
      format: "gedcom", encoding, sourceProgram: tree.meta.sourceProgram ?? "", lines, recordTags, checks, counts, unmapped, warnings,
      problems: summarize(checkTree(tree)),
      ms: Math.round(performance.now() - t0),
    },
  };
}
