// The full family tree data model. Close to Gramps, GEDCOM-compatible.
//
// The rules (docs/DATA-MODEL.md):
// - Every kind of thing that can be shared is a record in its own collection
//   (table), stored once: people, families, events, places, sources,
//   citations, repositories, notes, media. Records link to each other by id.
// - Each link is stored once, on one side only. Back-links ("which families is
//   this person a child in", "who uses this place") are derived in memory by
//   buildIndex (index.ts), never stored, so they can't drift apart.
// - Every link field is declared in refs.ts. Adding a link field means adding
//   it there; the index, the checker, delete and merge all follow.
// - Small values that belong to one record (names, attributes, dates, child
//   relations, photo crops) are embedded in it, not shared.
// Every record has a UUID `id` and, when imported, the `ref` it had in the
// source (GEDCOM xref like "I0001", or the Gramps ID). Anything an importer did
// not understand is kept in `raw`, so an export can write it back.

export type Id = string;

/** A source line we didn't map, kept as-is (GEDCOM shape: tag, value, children). */
export interface RawTag {
  tag: string;
  value: string;
  children: RawTag[];
}

// ---------------------------------------------------------------- dates

export type DateMod =
  | "exact" | "about" | "estimated" | "calculated"
  | "before" | "after" | "between" | "from" | "to" | "fromTo"
  | "text"; // could not be read: only `text` is meaningful

export type Calendar = "gregorian" | "julian" | "hebrew" | "french" | "islamic" | "swedish";

export interface DatePart { y?: number; m?: number; d?: number; dualYear?: number; bc?: boolean }

/** A genealogical date: never just a JS Date. Keeps the original text. */
export interface DateValue {
  mod: DateMod;
  start?: DatePart;
  end?: DatePart; // for between / fromTo
  calendar?: Calendar;
  /** Gramps' quality, kept apart from the modifier ("about" + "estimated"). */
  quality?: "estimated" | "calculated";
  /** The day the year began where it was written, when not 1 January, as Gramps has it: "Mar1", "Mar25", "Sep1" or "month-day". */
  newYear?: string;
  /** The date as written in the source, e.g. "ABT 12 MAR 1850"; for Gramps
   * dates, the same text in GEDCOM form (gedcomDateText). */
  text: string;
  /** Sort key: yyyymmdd of the start (missing parts as 0); 0 if unknown. */
  sort: number;
}

// ---------------------------------------------------------------- references

export interface MediaRef {
  mediaId: Id;
  /** Crop region in percent of the image: [left, top, right, bottom]. */
  region?: [number, number, number, number];
  /** Where in the picture the person is, when someone has pointed it out: a dot [x, y] or a square [left, top, right, bottom], in percent. Without it the crop tells. */
  mark?: number[];
  /** Their portrait was cut `out` of a larger photo; or it is the photo that one was cut `from`. */
  cut?: "out" | "from";
  /** A record about them, not a picture of them: never their portrait by itself. */
  paper?: true;
  /** What a GEDCOM file says about this use and we have no place for. */
  raw?: RawTag[];
  /** Notes, sources and attributes about this use of the photo (Gramps allows them). */
  noteIds?: Id[];
  citationIds?: Id[];
  attributes?: Attribute[];
  private?: boolean;
}

export interface Attribute {
  type: string; // e.g. "Nickname", "Caste", "Description", or a custom type
  value: string;
  citationIds?: Id[];
  noteIds?: Id[];
  private?: boolean;
  raw?: RawTag[];
}

/** Common to everything that can carry notes, sources, photos and raw data. */
export interface Annotated {
  noteIds: Id[];
  citationIds: Id[];
  mediaRefs: MediaRef[];
  attributes?: Attribute[];
  raw?: RawTag[];
  /** Last change in the source program (GEDCOM CHAN), ISO string. */
  changed?: string;
  private?: boolean;
}

// ---------------------------------------------------------------- people and families

export type Sex = "M" | "F" | "U" | "X"; // X = other

export type NameType = "birth" | "married" | "aka" | "immigrant" | "maiden" | "religious" | "other";

/** One surname. A name can have several: in Norway often a patronymic and a
 * farm name ("Olsen" + "Haugen"), as Gramps stores them. */
export interface Surname {
  name: string;
  prefix?: string; // "van", "de"
  /** Gramps "origin": patronymic, location (farm), taken, inherited, … */
  origin?: string;
  connector?: string; // joins it to the next surname, e.g. "y"
  /** The surname to sort and group by; the first one if none is marked. */
  primary?: boolean;
}

export interface PersonName {
  type?: NameType;
  given: string;
  surnames: Surname[];
  title?: string; // before the name: "Dr."
  suffix?: string; // "Jr."
  nickname?: string;
  call?: string; // the given name used day to day
  /** Group under another surname in lists (Gramps "group as"). */
  group?: string;
  date?: DateValue; // when the name was in use
  citationIds?: Id[];
  noteIds?: Id[];
  raw?: RawTag[];
}

export type EventRole =
  | "primary" | "family" | "witness" | "godparent" | "informant"
  | "clergy" | "celebrant" | "aide" | "bride" | "groom" | "unknown" | "custom";

/** A person's or family's part in an event. Details that differ per participant
 * (age at the event, own notes) live here, not on the shared event. */
export interface EventRef {
  eventId: Id;
  role: EventRole;
  customRole?: string;
  /** Age at the event, as written ("32y", "abt. 40"). */
  age?: string;
  attributes?: Attribute[];
  noteIds?: Id[];
  citationIds?: Id[];
  private?: boolean;
  raw?: RawTag[];
}

/** Someone who isn't family but belongs in the story: a neighbour, an employer, a friend. "`personId` is this person's
 * `relation`", kept on one of the two. Shown on both profiles, never in the tree or on a chart. */
export interface PersonLink {
  personId: Id;
  relation: string;
  noteIds?: Id[];
  citationIds?: Id[];
  private?: boolean;
  raw?: RawTag[];
}

export interface Person extends Annotated {
  id: Id;
  ref?: string;
  /** Stable unique id from MyHeritage/Gramps (_UID), kept for matching re-imports. */
  uid?: string;
  sex: Sex;
  /** names[0] is the preferred name. */
  names: PersonName[];
  eventRefs: EventRef[];
  // Family membership is stored on the family only (Family.fatherId/motherId/
  // children); these two only say how to order it when there is a choice.
  /** Parents to show when the person is a child in several families. */
  preferredParentFamilyId?: Id;
  /** Order of the person's own families (partners), when not by date. */
  familyOrder?: Id[];
  /** Manual override; otherwise derived from events. */
  living?: boolean;
  links?: PersonLink[];
  /** Labels of the user's own, for those who edit (tags.ts). */
  tags?: string[];
}

export type ChildRelation = "birth" | "adopted" | "step" | "foster" | "sponsored" | "unknown";

export interface ChildRef {
  personId: Id;
  /** Relation to each partner (Gramps: frel/mrel). Missing = birth. */
  fatherRel?: ChildRelation;
  motherRel?: ChildRelation;
  citationIds?: Id[];
  noteIds?: Id[];
}

export type FamilyType = "married" | "unmarried" | "civil" | "unknown";

export interface Family extends Annotated {
  id: Id;
  ref?: string;
  uid?: string;
  fatherId?: Id; // "partner 1": any sex
  motherId?: Id; // "partner 2": any sex
  type: FamilyType;
  children: ChildRef[];
  eventRefs: EventRef[];
}

// ---------------------------------------------------------------- events and places

/**
 * Event types use lower-case names. Standard ones map to GEDCOM tags
 * (see gedcom package); anything else is "custom" with `customType`.
 */
export type EventType =
  | "birth" | "christening" | "baptism" | "death" | "burial" | "cremation" | "adoption"
  | "marriage" | "marriage_banns" | "marriage_contract" | "marriage_license" | "marriage_settlement"
  | "engagement" | "divorce" | "divorce_filed" | "annulment"
  | "residence" | "occupation" | "education" | "graduation" | "retirement" | "military"
  | "emigration" | "immigration" | "naturalization" | "census"
  | "probate" | "will" | "confirmation" | "first_communion" | "ordination" | "religion"
  | "property" | "nobility_title"
  | "custom";

export interface Event extends Annotated {
  id: Id;
  ref?: string;
  type: EventType;
  customType?: string;
  date?: DateValue;
  placeId?: Id;
  description?: string;
  /** Cause (GEDCOM CAUS), agency (AGNC). Age at the event is per person: EventRef.age. */
  cause?: string;
  agency?: string;
}

/** "Lies in" link to a larger place. Dated, since borders change: a farm can
 * belong to one municipality until 1964 and another after a merger. */
export interface PlaceLink {
  placeId: Id;
  date?: DateValue;
}

export interface PlaceName {
  name: string;
  lang?: string;
  date?: DateValue; // when the name was in use
}

export interface Place extends Annotated {
  id: Id;
  ref?: string;
  /** The current name. Older or other-language names are in altNames. */
  name: string;
  /** Farm, parish, municipality, county, country, … */
  type?: string;
  /** Larger places this one lies in, usually one. */
  enclosedBy: PlaceLink[];
  lat?: number;
  long?: number;
  /** The position is only roughly right: that of what the place lies in. */
  approx?: true;
  altNames?: PlaceName[];
}

// ---------------------------------------------------------------- sources

export interface RepositoryRef { repositoryId: Id; callNumber?: string }

export interface Source extends Annotated {
  id: Id;
  ref?: string;
  title: string;
  author?: string;
  pubInfo?: string;
  abbrev?: string;
  text?: string;
  repositoryRefs: RepositoryRef[];
}

/** Gramps' scale: 0 very low, 1 low, 2 normal, 3 high, 4 very high.
 * GEDCOM QUAY 0, 1, 2, 3 map to 0, 1, 3, 4 (as Gramps does); no QUAY = 2. */
export type Confidence = 0 | 1 | 2 | 3 | 4;

export interface Citation extends Annotated {
  id: Id;
  sourceId?: Id;
  page?: string;
  date?: DateValue;
  confidence?: Confidence;
  text?: string;
}

export interface Repository extends Annotated {
  id: Id;
  ref?: string;
  name: string;
  type?: string;
  address?: string;
  urls?: string[];
}

// ---------------------------------------------------------------- notes and media

export interface Note {
  id: Id;
  ref?: string;
  text: string;
  type?: string;
  /** "preformatted": keep spacing and line breaks exactly (Gramps' flag). */
  format?: "plain" | "preformatted" | "html" | "markdown";
  /** Formatting over parts of the text, as Gramps stores it. */
  styles?: NoteStyle[];
  private?: boolean;
  changed?: string;
  raw?: RawTag[];
}

export interface NoteStyle {
  /** bold, italic, underline, fontface, fontsize, fontcolor, highlight, superscript, link */
  name: string;
  value?: string;
  /** [start, end) character offsets into the text. */
  ranges: [number, number][];
}

export interface Media extends Annotated {
  id: Id;
  ref?: string;
  /** Path inside the tree's media folder once copied in; undefined until then. */
  path?: string;
  /** Path as written in the source file. */
  originalPath: string;
  mime?: string;
  title?: string;
  date?: DateValue;
  /** MD5 of the file as Gramps recorded it; checked when the file is copied in. */
  checksum?: string;
}

// ---------------------------------------------------------------- the tree

export interface TreeMeta {
  name: string;
  homePersonId?: Id;
  importedFrom?: string; // file name
  importedAt?: string; // ISO
  sourceProgram?: string; // "Gramps 6.0.6"
}

export interface Tree {
  meta: TreeMeta;
  persons: Map<Id, Person>;
  families: Map<Id, Family>;
  events: Map<Id, Event>;
  places: Map<Id, Place>;
  sources: Map<Id, Source>;
  citations: Map<Id, Citation>;
  repositories: Map<Id, Repository>;
  notes: Map<Id, Note>;
  media: Map<Id, Media>;
}

export const COLLECTIONS = [
  "persons", "families", "events", "places", "sources", "citations", "repositories", "notes", "media",
] as const;
export type Collection = (typeof COLLECTIONS)[number];

export function emptyTree(name: string): Tree {
  return {
    meta: { name },
    persons: new Map(), families: new Map(), events: new Map(), places: new Map(),
    sources: new Map(), citations: new Map(), repositories: new Map(), notes: new Map(), media: new Map(),
  };
}

export function newId(): Id {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // browsers have it only on https and localhost, not on a server at home
  const h = [...crypto.getRandomValues(new Uint8Array(16))].map((x, i) => (i === 6 ? (x & 15) | 64 : i === 8 ? (x & 63) | 128 : x).toString(16).padStart(2, "0")).join("");
  return h.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}

export function treeCounts(t: Tree): Record<Collection, number> {
  return Object.fromEntries(COLLECTIONS.map((c) => [c, t[c].size])) as Record<Collection, number>;
}

/** The photo shown as someone's portrait: their first picture that has a file and is of them. */
export const portraitRef = (t: Tree, p: { mediaRefs: MediaRef[] } | undefined): MediaRef | undefined =>
  p?.mediaRefs.find((r) => { const m = r.paper ? undefined : t.media.get(r.mediaId); return !!m?.path && (m.mime ?? "image/").startsWith("image/"); });
