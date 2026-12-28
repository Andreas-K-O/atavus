// Edits. Every edit is a command that turns into a
// Change: a label for the history ("Added Occupation for Kari Hansen") and a
// list of operations, each holding the whole record before and after. So:
// - applying a change, undoing it and redoing it are the same simple step
//   (put `after`, or put `before`; null means the record doesn't exist);
// - nothing an edit didn't mean to touch can change: commands edit copies of
//   records, and only fields the command is about are set (sources, notes,
//   photos and raw import data on a record are carried over as they were).
// Pure: no storage here. The server applies the ops to the tree in memory and
// writes them to the database in one transaction.

import { asEnglish, writing } from "./writing";
import { t as t_, msg, say, type Marked, did, didN } from "./words";
import { parseDateInput } from "./date-input";
import { dateText } from "./dates";
import type { TreeIndex } from "./index-tree";
import { eventLabel, surnameText } from "./labels";
import { recordLabel } from "./lists";
import { isVisibleAttribute } from "./profile";
import { noteHtml } from "./richtext";
import { bulkRemove, placesMergeSame, type BulkCommand } from "./bulk";
import { personMerge, type MergeCommand } from "./merge";
import { familyMerge, sourceMerge, type FamilyMergeCommand, type SourceMergeCommand } from "./merge-more";
import { mediaAdd, mediaLink, mediaPrimary, mediaRemove, mediaBoxes, mediaCrops, mediaTags, mediaFiles, mediaSave, mediaTurn, mediaUnlink, type MediaCommand } from "./media-edit";
import { placeMerge, placeRemove, placeSave, placesLocate, type PlaceCommand } from "./place-edit";
import { datesFix, placesFill, type GapCommand } from "./gaps";
import { dataFix, type RepairCommand } from "./repair";
import { textReplace, type ReplaceCommand } from "./replace";
import { linkRemove, linkSave, setParts, type LinkCommand, type PartInput } from "./links";
import { isPart, privateUse } from "./parts";
import { searchLog, type SearchCommand } from "./person-search";
import { tagRename, tagsChange, type TagCommand } from "./tags";
import { privateOff, type MarkedCommand } from "./marked";
import { todoDone, todoSave, type TodoCommand } from "./todo";
import { recordAdd, type RecordCommand } from "./record";
import { withScan, type ScanCommand } from "./scan";
import { type CiteInput, citationRemove, citationSave, repositoryRemove, repositorySave, sourceRemove, sourceSave, type SourceCommand } from "./sources";
import { childRelationSet, childMove, familyUpdate, parentsPrefer, personAdd, personRemove, relationAdd, relationRemove, type LinkOptions, type NewPersonInput, type Relation } from "./relations";
import {
  newId,
  type Attribute, type ChildRelation, type Collection, type DateValue, type Event, type EventRef, type EventRole, type EventType, type Family, type FamilyType, type Id,
  type NameType, type Note, type Person, type PersonName, type Place, type Sex, type Surname, type Tree,
} from "./tree";

export interface Op { c: Collection; id: Id; before: unknown; after: unknown } // null = not there
export interface Change { label: string; ops: Op[] }

const GONE: Record<string, Marked> = {
  citation: msg("That citation no longer exists."),
  event: msg("That event no longer exists."),
  fact: msg("That fact no longer exists."),
  family: msg("That family no longer exists."),
  note: msg("That note no longer exists."),
  person: msg("That person no longer exists."),
  photo: msg("That photo no longer exists."),
  place: msg("That place no longer exists."),
  repository: msg("That repository no longer exists."),
  source: msg("That source no longer exists."),
};
const noLonger = (what: string) => say(GONE[what] ?? msg("That record no longer exists."));

/** A command that can't be carried out (bad input, missing record): the message is for the user. */
export class EditError extends Error {}

// ---------------------------------------------------------------- commands

export type Owner = { kind: "person" | "family" | "event"; id: Id };

export interface NameInput {
  /** Position of the name being edited; omitted for a new name. */
  index?: number;
  type?: NameType;
  given: string;
  surnames: Surname[];
  title?: string;
  suffix?: string;
  nickname?: string;
  call?: string;
  /** When the name was in use, as typed. */
  date?: string;
}

export interface AttributeInput { index?: number; type: string; value: string; private?: boolean }

/** An existing place, or a new one (optionally inside another). */
export type PlaceInput = { id: Id } | { name: string; parentId?: Id; type?: string };

export type EditCommand =
  /** Names (all of them: one left out is removed), sex, living, private. */
  | { cmd: "person.update"; personId: Id; sex?: Sex; living?: boolean | null; private?: boolean; names?: NameInput[] }
  /** All of an owner's attributes (one left out is removed). */
  | { cmd: "attributes.set"; owner: Owner; attributes: AttributeInput[] }
  /** Add (no eventId) or change an event of a person or family. */
  | {
      cmd: "event.save"; owner: Owner; eventId?: Id; type: EventType; customType?: string;
      date?: string; place?: PlaceInput | null; description?: string; cause?: string; agency?: string;
      role?: EventRole; age?: string; private?: boolean; /** Sources for it, saved with it. */ cites?: CiteInput[];
      /** Who else took part (witnesses, godparents, …), all of them: one left out is taken off. */ people?: PartInput[];
    }
  | { cmd: "event.remove"; owner: Owner; eventId: Id }
  /** Add (no noteId) or change a note. `html` is made safe before it is stored. Without text, only the type changes. */
  | { cmd: "note.save"; /** Not needed for a note that is there: it is then changed wherever it is used. */ owner?: Owner; noteId?: Id; type?: string; text?: string; format?: "plain" | "html"; private?: boolean }
  /** Take a note off its owner; without one, off everything. */
  | { cmd: "note.remove"; owner?: Owner; noteId: Id }
  /** A new person, optionally added as a relative of someone (father, partner, son, …). */
  | { cmd: "person.add"; person: NewPersonInput; relative?: { personId: Id; as: Relation; familyId?: Id | "new" } & LinkOptions }
  /** Link two people who are both in the tree: `relativeId` becomes the `as` of `personId`. */
  | ({ cmd: "relation.add"; personId: Id; as: Relation; relativeId: Id; familyId?: Id | "new" } & LinkOptions)
  /** Which of a person's sets of parents is the main one (shown in the tree, listed first). */
  | { cmd: "parents.prefer"; personId: Id; familyId: Id }
  /** Take a person out of a family (as a partner or as a child). Both people stay. */
  | { cmd: "relation.remove"; familyId: Id; personId: Id }
  /** How a child is related to each parent of a family (birth, adopted, step, …); `parent` sets it for one parent, by id. */
  | { cmd: "child.set"; familyId: Id; personId: Id; fatherRel?: ChildRelation; motherRel?: ChildRelation; parent?: { id: Id; rel: ChildRelation } }
  /** Move a child to another couple, keeping the child link's sources and notes. */
  | { cmd: "child.move"; personId: Id; fromFamilyId: Id; toFamilyId: Id }
  | { cmd: "family.update"; familyId: Id; type: FamilyType }
  /** Remove a person: their links go, their relatives stay; their own events and notes go with them. */
  | { cmd: "person.remove"; personId: Id }
  | LinkCommand
  | SourceCommand
  | PlaceCommand
  | MediaCommand
  | MergeCommand
  | FamilyMergeCommand
  | SourceMergeCommand
  | BulkCommand
  | ReplaceCommand
  | GapCommand
  | RepairCommand
  | SearchCommand
  | TodoCommand
  | MarkedCommand
  | TagCommand
  | RecordCommand
  | ScanCommand
  /** Several commands as one change (one history entry, one undo), e.g. the panel's quick edit. */
  | { cmd: "batch"; label?: string; commands: EditCommand[] };

export const SEXES: Sex[] = ["M", "F", "U", "X"];
export const EVENT_TYPES: EventType[] = [
  "birth", "christening", "baptism", "death", "burial", "cremation", "adoption",
  "marriage", "marriage_banns", "marriage_contract", "marriage_license", "marriage_settlement",
  "engagement", "divorce", "divorce_filed", "annulment",
  "residence", "occupation", "education", "graduation", "retirement", "military",
  "emigration", "immigration", "naturalization", "census",
  "probate", "will", "confirmation", "first_communion", "ordination", "religion",
  "property", "nobility_title", "custom",
];
const ROLES: EventRole[] = ["primary", "family", "witness", "godparent", "informant", "clergy", "celebrant", "aide", "bride", "groom", "unknown", "custom"];
const NAME_TYPES: NameType[] = ["birth", "married", "aka", "immigrant", "maiden", "religious", "other"];
/** Note type for a person's biography (a person note shown first, as "Biography"). */
export const BIOGRAPHY = "Biography"; // not shown: kept in the tree

// ---------------------------------------------------------------- transaction

/** Copies of the records a command changes; ops() lists the ones that differ. */
export class Tx {
  private drafts = new Map<string, { c: Collection; id: Id; before: unknown; after: unknown }>();
  constructor(readonly t: Tree, readonly ix: TreeIndex) {}

  private key(c: Collection, id: Id) { return `${c}:${id}`; }

  find<T>(c: Collection, id: Id | undefined): T | undefined {
    if (!id) return undefined;
    const k = this.key(c, id);
    const d = this.drafts.get(k);
    if (d) return (d.after ?? undefined) as T | undefined;
    const orig = (this.t[c] as Map<Id, unknown>).get(id);
    if (!orig) return undefined;
    const copy = structuredClone(orig);
    this.drafts.set(k, { c, id, before: orig, after: copy });
    return copy as T;
  }

  get<T>(c: Collection, id: Id, what = "record"): T {
    const r = this.find<T>(c, id);
    if (!r) throw new EditError(noLonger(what));
    return r;
  }

  create<T extends { id: Id }>(c: Collection, obj: T): T {
    this.drafts.set(this.key(c, obj.id), { c, id: obj.id, before: null, after: obj });
    return obj;
  }

  /** The record as it stands in this transaction, without making a draft: read only. */
  peek<T>(c: Collection, id: Id | undefined): T | undefined {
    if (!id) return undefined;
    const d = this.drafts.get(this.key(c, id));
    if (d) return (d.after ?? undefined) as T | undefined;
    return (this.t[c] as Map<Id, unknown>).get(id) as T | undefined;
  }

  /** Every record of a kind as it stands in this transaction: read only. */
  all<T>(c: Collection): T[] {
    const out = new Map<Id, unknown>(this.t[c] as Map<Id, unknown>);
    for (const d of this.drafts.values()) if (d.c === c) { if (d.after) out.set(d.id, d.after); else out.delete(d.id); }
    return [...out.values()] as T[];
  }

  /** What this transaction has made of a kind so far, oldest first. */
  made<T>(c: Collection): T[] { return [...this.drafts.values()].flatMap((d) => (d.c === c && d.before === null && d.after ? [d.after as T] : [])); }

  /** Ids of the families a person is a partner in, or a child in, after this transaction's changes so far. */
  familiesOf(personId: Id, as: "partner" | "child"): Id[] {
    const ids = new Set<Id>(as === "partner" ? this.ix.partnerFamilies.get(personId) : this.ix.parentFamilies.get(personId));
    for (const d of this.drafts.values()) if (d.c === "families") ids.add(d.id);
    return [...ids].filter((fid) => {
      const f = this.peek<Family>("families", fid);
      if (!f) return false;
      return as === "partner" ? f.fatherId === personId || f.motherId === personId : f.children.some((c) => c.personId === personId);
    });
  }

  remove(c: Collection, id: Id) {
    this.find(c, id);
    const d = this.drafts.get(this.key(c, id));
    if (d) d.after = null;
  }

  /** Who links to a record, after this transaction's changes so far (only drafts are re-read). */
  usersOf(id: Id): { c: Collection; id: Id }[] {
    const out = new Map<string, { c: Collection; id: Id }>();
    for (const u of this.ix.usedBy.get(id) ?? []) if (!this.drafts.has(this.key(u.collection, u.id))) out.set(this.key(u.collection, u.id), { c: u.collection, id: u.id });
    for (const d of this.drafts.values()) {
      if (d.id === id) continue; // a record's own id is not a link to itself
      if (d.after && JSON.stringify(d.after).includes(`"${id}"`)) out.set(this.key(d.c, d.id), { c: d.c, id: d.id });
    }
    return [...out.values()];
  }

  ops(): Op[] {
    const out: Op[] = [];
    for (const d of this.drafts.values()) {
      if (d.before === null && d.after === null) continue;
      if (d.before !== null && d.after !== null && JSON.stringify(d.before) === JSON.stringify(d.after)) continue;
      out.push({ c: d.c, id: d.id, before: d.before === null ? null : structuredClone(d.before), after: d.after });
    }
    return out;
  }
}

/** Put the `after` (or, undoing, the `before`) of each op into the tree. */
export function applyOps(t: Tree, ops: Op[], direction: "do" | "undo" = "do") {
  const list = direction === "do" ? ops : [...ops].reverse();
  for (const op of list) {
    const v = direction === "do" ? op.after : op.before;
    const map = t[op.c] as Map<Id, unknown>;
    if (v === null) map.delete(op.id);
    else map.set(op.id, structuredClone(v));
  }
}

// ---------------------------------------------------------------- running a command

export function runCommand(t: Tree, ix: TreeIndex, cmd: EditCommand): Change {
  const go = (): Change => { const tx = new Tx(t, ix), label = run(tx, cmd); return { label, ops: tx.ops() }; };
  // what is kept is for everyone, and in English; why it can't be done is for whoever asks
  try { return asEnglish(go); } catch (e) {
    if (e instanceof EditError && writing().pack) go();
    throw e;
  }
}

/** Run a command inside another one (shares its transaction). */
export function run(tx: Tx, cmd: EditCommand): string {
  const handler = COMMANDS[cmd?.cmd as EditCommand["cmd"]];
  if (!handler) throw new EditError(t_("Unknown command."));
  return handler(tx, cmd as never);
}

type Handler<K extends EditCommand["cmd"]> = (tx: Tx, c: Extract<EditCommand, { cmd: K }>) => string;
const COMMANDS: { [K in EditCommand["cmd"]]: Handler<K> } = {
  "person.update": personUpdate,
  "attributes.set": attributesSet,
  "event.save": eventSave,
  "event.remove": eventRemove,
  "note.save": noteSave,
  "note.remove": noteRemove,
  "person.add": personAdd,
  "relation.add": relationAdd,
  "relation.remove": relationRemove,
  "child.set": childRelationSet,
  "child.move": childMove,
  "family.update": familyUpdate,
  "person.remove": personRemove,
  "link.save": linkSave,
  "link.remove": linkRemove,
  "parents.prefer": parentsPrefer,
  "citation.save": citationSave,
  "citation.remove": citationRemove,
  "source.save": sourceSave,
  "source.remove": sourceRemove,
  "repository.save": repositorySave,
  "repository.remove": repositoryRemove,
  "place.save": placeSave,
  "place.merge": placeMerge,
  "place.remove": placeRemove,
  "places.locate": placesLocate,
  "person.merge": personMerge,
  "family.merge": familyMerge,
  "source.merge": sourceMerge,
  "bulk.remove": bulkRemove,
  "places.mergeSame": placesMergeSame,
  "text.replace": textReplace,
  "dates.fix": datesFix,
  "places.fill": placesFill,
  "data.fix": dataFix,
  "search.log": searchLog,
  "todo.save": todoSave,
  "todo.done": todoDone,
  "private.off": privateOff,
  "tags.change": tagsChange,
  "tag.rename": tagRename,
  "record.add": recordAdd,
  "media.add": mediaAdd,
  "media.save": mediaSave,
  "media.link": mediaLink,
  "media.unlink": mediaUnlink,
  "media.primary": mediaPrimary,
  "with.scan": withScan,
  "media.remove": mediaRemove,
  "media.files": mediaFiles,
  "media.crops": mediaCrops, "media.tags": mediaTags, "media.boxes": mediaBoxes,
  "media.turn": mediaTurn,
  batch,
};

function batch(tx: Tx, c: Extract<EditCommand, { cmd: "batch" }>): string {
  if (!Array.isArray(c.commands) || !c.commands.length) throw new EditError(t_("Nothing to do."));
  if (c.commands.length > 50) throw new EditError(t_("Too many changes at once."));
  const labels: string[] = [];
  for (const sub of c.commands) {
    if (sub?.cmd === "batch") throw new EditError(t_("Changes can't be nested."));
    const before = tx.ops().length;
    const label = run(tx, sub);
    if (tx.ops().length !== before || !labels.length) labels.push(label);
  }
  const given = str(c.label, t_("Label"), 200);
  return given ?? (labels.length === 1 ? labels[0]! : didN(labels.length - 1, "{change} (and {n} more)", "{change} (and {n} more)", { change: labels[0]! }));
}

// ---------------------------------------------------------------- helpers

export const str = (v: unknown, field: string, max = 10_000): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new EditError(t_("{field} must be text.", { field }));
  if (v.length > max) throw new EditError(t_("{field} is too long.", { field }));
  const s = v.trim();
  return s || undefined;
};
/** Set or clear an optional field. */
function setOpt<T extends object, K extends keyof T>(o: T, k: K, v: T[K] | undefined) {
  if (v === undefined || v === "") delete o[k];
  else o[k] = v;
}

export function personName(p: Person | undefined): string {
  const n = p?.names[0];
  return (n && [n.given, surnameText(n)].filter(Boolean).join(" ")) || "(no name)";
}

export function ownerName(tx: Tx, o: Owner): string {
  if (o.kind === "person") return personName(tx.find<Person>("persons", o.id));
  if (o.kind === "family") {
    const f = tx.find<Family>("families", o.id);
    const names = [f?.fatherId, f?.motherId].filter(Boolean).map((id) => personName(tx.find<Person>("persons", id)));
    return names.length > 1 ? did("{a} and {b}", { a: names[0]!, b: names[1]! }) : names[0] ?? did("a family");
  }
  const e = tx.find<Event>("events", o.id);
  return e ? eventLabel(e) : did("an event");
}

const COLLECTION_OF: Record<Owner["kind"], Collection> = { person: "persons", family: "families", event: "events" };

export function ownerRecord(tx: Tx, o: Owner): Person | Family | Event {
  if (!o || !COLLECTION_OF[o.kind]) throw new EditError(t_("Unknown owner."));
  return tx.get(COLLECTION_OF[o.kind], o.id, o.kind);
}

/** `was`: the date there now, kept with all that isn't shown of it when the text is still the same. */
export function dateOf(text: string | undefined, field: string, was?: DateValue) {
  if (was && text?.trim() === dateText(was)) return was;
  const d = parseDateInput(text ?? "");
  if (text && !d.understood && text.length > 100) throw new EditError(t_("{field}: not a date.", { field }));
  return d.value;
}

/** Mark a record private, or not. A fact or photo can also be private in one place only (Gramps): not private means nowhere. */
export function setPrivate(tx: Tx, o: { id: Id; private?: boolean }, on: unknown, users = () => tx.usersOf(o.id)) {
  if (typeof on !== "boolean") throw new EditError(t_("Private is yes or no."));
  if (on) { o.private = true; return; }
  delete o.private;
  for (const u of users()) {
    if (!privateUse(tx.peek(u.c, u.id), o.id)) continue;
    const r = tx.get<{ id: Id; eventRefs?: { eventId: Id; private?: boolean }[]; mediaRefs?: { mediaId: Id; private?: boolean }[] }>(u.c, u.id);
    for (const x of r.eventRefs ?? []) if (x.eventId === o.id) delete x.private;
    for (const x of r.mediaRefs ?? []) if (x.mediaId === o.id) delete x.private;
  }
}

/** Delete a record when nothing links to it any more, along with notes and citations only it used. */
export function dropIfUnused(tx: Tx, c: Collection, id: Id) {
  const users = tx.usersOf(id), left: EventRef[] = [];
  if (users.length) {
    // whose fact it was is gone: that others took part in it is no fact of theirs
    if (c !== "events" || !users.every((u) => u.c === "persons" && tx.peek<Person>("persons", u.id)!.eventRefs.every((r) => r.eventId !== id || isPart(r.role)))) return;
    for (const u of users) {
      const p = tx.get<Person>("persons", u.id);
      left.push(...p.eventRefs.filter((r) => r.eventId === id));
      p.eventRefs = p.eventRefs.filter((r) => r.eventId !== id);
    }
  }
  const rec = tx.find<{ noteIds?: Id[]; citationIds?: Id[] }>(c, id);
  if (!rec) return;
  tx.remove(c, id);
  for (const x of [rec, ...left]) {
    for (const nid of x.noteIds ?? []) dropIfUnused(tx, "notes", nid);
    for (const cid of x.citationIds ?? []) dropIfUnused(tx, "citations", cid);
  }
}

// ---------------------------------------------------------------- person

function personUpdate(tx: Tx, c: Extract<EditCommand, { cmd: "person.update" }>): string {
  const p = tx.get<Person>("persons", c.personId, "person");
  const what: string[] = [];
  if (c.sex !== undefined) {
    if (!SEXES.includes(c.sex)) throw new EditError(t_("Unknown sex."));
    if (p.sex !== c.sex) what.push(did("sex"));
    p.sex = c.sex;
  }
  if (c.living !== undefined) {
    if (c.living === null) delete p.living;
    else p.living = !!c.living;
  }
  if (c.private !== undefined && !!p.private !== c.private) {
    setPrivate(tx, p, c.private);
    if (c.sex === undefined && c.living === undefined && !c.names) return c.private ? did("Made {name} private", { name: personName(p) }) : did("{name} is no longer private", { name: personName(p) });
    what.push(did("the private mark"));
  }
  if (c.names) {
    if (!Array.isArray(c.names) || !c.names.length) throw new EditError(t_("A person needs at least one name."));
    const used = new Set<number>();
    p.names = c.names.map((n, i) => {
      if (n.index !== undefined && (used.has(n.index) || !p.names[n.index])) throw new EditError(t_("Names changed meanwhile: reload."));
      if (n.index !== undefined) used.add(n.index);
      const base: PersonName = n.index !== undefined ? structuredClone(p.names[n.index]!) : { given: "", surnames: [] };
      base.given = str(n.given, t_("Given name"), 300) ?? "";
      base.surnames = (n.surnames ?? []).map((s) => {
        const out: Surname = { name: str(s.name, t_("Surname"), 200) ?? "" };
        setOpt(out, "prefix", str(s.prefix, t_("Prefix"), 50));
        setOpt(out, "origin", str(s.origin, t_("Origin"), 50));
        setOpt(out, "connector", str(s.connector, t_("Connector"), 20));
        if (s.primary) out.primary = true;
        return out;
      }).filter((s) => s.name || s.prefix);
      if (n.type !== undefined) {
        if (!NAME_TYPES.includes(n.type)) throw new EditError(t_("Unknown name type."));
        // "birth" is the default: leave it unset when it was unset
        if (!(n.type === "birth" && !base.type)) base.type = n.type;
      }
      setOpt(base, "title", str(n.title, t_("Title"), 100));
      setOpt(base, "suffix", str(n.suffix, t_("Suffix"), 100));
      setOpt(base, "nickname", str(n.nickname, t_("Nickname"), 200));
      setOpt(base, "call", str(n.call, t_("Call name"), 200));
      if (n.date !== undefined) setOpt(base, "date", dateOf(n.date, t_("Name date"), base.date));
      return base;
    });
    what.push(c.names.length > 1 ? did("names") : did("name"));
  }
  return did("Changed {what} of {name}", { what: what.join(" and ") || did("details"), name: personName(p) });
}

function attributesSet(tx: Tx, c: Extract<EditCommand, { cmd: "attributes.set" }>): string {
  const rec = ownerRecord(tx, c.owner);
  const old = rec.attributes ?? [];
  const used = new Set<number>();
  const next: Attribute[] = (c.attributes ?? []).map((a) => {
    if (a.index !== undefined && (used.has(a.index) || !old[a.index])) throw new EditError(t_("Details changed meanwhile: reload."));
    if (a.index !== undefined) used.add(a.index);
    const base: Attribute = a.index !== undefined ? structuredClone(old[a.index]!) : { type: "", value: "" };
    base.type = str(a.type, t_("Kind"), 100) ?? "";
    base.value = str(a.value, t_("Value"), 2000) ?? "";
    if (!base.type) throw new EditError(t_("Each detail needs a kind."));
    if (a.private !== undefined && typeof a.private !== "boolean") throw new EditError(t_("Private is yes or no."));
    if (a.private) base.private = true; else if (a.private === false) delete base.private;
    return base;
  });
  // what isn't shown for editing (ids from other programs) is kept
  old.forEach((a, i) => { if (!used.has(i) && !isVisibleAttribute(a)) next.push(a); });
  if (next.length) rec.attributes = next; else delete rec.attributes;
  return did("Changed details of {whose}", { whose: ownerName(tx, c.owner) });
}

// ---------------------------------------------------------------- events

function eventSave(tx: Tx, c: Extract<EditCommand, { cmd: "event.save" }>): string {
  if (c.owner?.kind === "event") throw new EditError(t_("Events belong to people or families."));
  const owner = ownerRecord(tx, c.owner) as Person | Family;
  if (!EVENT_TYPES.includes(c.type)) throw new EditError(t_("Unknown kind of event."));
  const customType = str(c.customType, t_("Kind"), 100);
  if (c.type === "custom" && !customType) throw new EditError(t_("Give the kind of fact."));

  let e: Event;
  let ref: EventRef;
  const isNew = !c.eventId;
  if (c.eventId) {
    const r = owner.eventRefs.find((x) => x.eventId === c.eventId);
    if (!r) throw new EditError(t_("That event is not linked here any more: reload."));
    ref = r;
    e = tx.get<Event>("events", c.eventId, "event");
  } else {
    e = tx.create<Event>("events", { id: newId(), type: c.type, noteIds: [], citationIds: [], mediaRefs: [] });
    ref = { eventId: e.id, role: c.owner.kind === "family" ? "family" : "primary" };
    owner.eventRefs.push(ref);
  }
  e.type = c.type;
  setOpt(e, "customType", c.type === "custom" ? customType : undefined);
  if (c.date !== undefined) setOpt(e, "date", dateOf(c.date, t_("Date"), e.date));
  if (c.description !== undefined) setOpt(e, "description", str(c.description, t_("Description"), 2000));
  if (c.cause !== undefined) setOpt(e, "cause", str(c.cause, t_("Cause"), 500));
  if (c.agency !== undefined) setOpt(e, "agency", str(c.agency, t_("Agency"), 500));
  if (c.place !== undefined) {
    const oldPlace = e.placeId;
    if (c.place === null) delete e.placeId;
    else if ("id" in c.place) {
      tx.get<Place>("places", c.place.id, "place");
      e.placeId = c.place.id;
    } else {
      const name = str(c.place.name, t_("Place"), 300);
      if (!name) throw new EditError(t_("Give the place a name."));
      if (c.place.parentId) tx.get<Place>("places", c.place.parentId, "place");
      const pl = tx.create<Place>("places", {
        id: newId(), name, enclosedBy: c.place.parentId ? [{ placeId: c.place.parentId }] : [],
        noteIds: [], citationIds: [], mediaRefs: [],
      });
      setOpt(pl, "type", str(c.place.type, t_("Place type"), 50));
      e.placeId = pl.id;
    }
    void oldPlace; // places stay when no event uses them: they are shared, and kept like Gramps keeps them
  }
  if (c.role !== undefined) {
    if (!ROLES.includes(c.role)) throw new EditError(t_("Unknown role."));
    ref.role = c.role;
  }
  if (c.age !== undefined) setOpt(ref, "age", str(c.age, t_("Age"), 50));
  if (c.people !== undefined) setParts(tx, e, c.people);
  if (c.private !== undefined) setPrivate(tx, e, c.private);
  if (c.cites !== undefined) {
    if (!Array.isArray(c.cites) || c.cites.length > 50) throw new EditError(t_("Sources must be a list."));
    for (const { source, page, date, confidence, text, reuse } of c.cites) citationSave(tx, { cmd: "citation.save", target: { kind: "event", id: e.id }, source, page, date, confidence, text, reuse });
  }
  return isNew ? did("Added {what} for {whose}", { what: eventLabel(e), whose: ownerName(tx, c.owner) }) : did("Changed {what} of {whose}", { what: eventLabel(e), whose: ownerName(tx, c.owner) });
}

function eventRemove(tx: Tx, c: Extract<EditCommand, { cmd: "event.remove" }>): string {
  if (c.owner?.kind === "event") throw new EditError(t_("Events belong to people or families."));
  const owner = ownerRecord(tx, c.owner) as Person | Family;
  const i = owner.eventRefs.findIndex((r) => r.eventId === c.eventId);
  if (i < 0) throw new EditError(t_("That event is not linked here any more: reload."));
  const e = tx.get<Event>("events", c.eventId, "event");
  owner.eventRefs.splice(i, 1);
  // the event goes too when nobody else shares it (with its own notes and citations)
  dropIfUnused(tx, "events", e.id);
  return did("Removed {what} from {whose}", { what: eventLabel(e), whose: ownerName(tx, c.owner) });
}

// ---------------------------------------------------------------- notes

function noteSave(tx: Tx, c: Extract<EditCommand, { cmd: "note.save" }>): string {
  if (!c.owner && !c.noteId) throw new EditError(t_("Say what the note is about."));
  const owner = c.owner ? ownerRecord(tx, c.owner) : undefined, whose = c.owner ? ownerName(tx, c.owner) : noteOwner(tx, c.noteId!);
  const type = str(c.type, t_("Note type"), 100);
  if (c.text === undefined) {
    // only the kind of note changes ("Use as biography"): the text stays exactly as stored
    if (!c.noteId || (owner && !owner.noteIds.includes(c.noteId))) throw new EditError(t_("That note is not linked here any more: reload."));
    const n = tx.get<Note>("notes", c.noteId, "note");
    if (!type) throw new EditError(t_("Give the kind of note."));
    n.type = type;
    return type === BIOGRAPHY ? did("Made a note the biography of {whose}", { whose }) : did("Changed a note of {whose}", { whose });
  }
  if (c.format !== "plain" && c.format !== "html") throw new EditError(t_("Unknown note format."));
  if (typeof c.text !== "string" || c.text.length > 2_000_000) throw new EditError(t_("The note is too long."));
  const text = c.format === "html" ? noteHtml(c.text) : c.text.replace(/\r\n/g, "\n");
  let n: Note;
  if (c.noteId) {
    if (owner && !owner.noteIds.includes(c.noteId)) throw new EditError(t_("That note is not linked here any more: reload."));
    n = tx.get<Note>("notes", c.noteId, "note");
  } else {
    n = tx.create<Note>("notes", { id: newId(), text: "" });
    owner!.noteIds.push(n.id);
  }
  n.text = text;
  if (c.private !== undefined) setPrivate(tx, n, c.private);
  if (c.format === "html") n.format = "html";
  else if (n.format === "html") delete n.format;
  if (type) n.type = type;
  if (!text.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim()) {
    // an emptied note is removed, like deleting it
    if (owner) { owner.noteIds = owner.noteIds.filter((x) => x !== n.id); dropIfUnused(tx, "notes", n.id); } else dropNote(tx, n.id);
    return did("Removed {what} from {whose}", { what: n.type === BIOGRAPHY ? did("biography") : did("a note"), whose });
  }
  const what = n.type === BIOGRAPHY ? did("biography") : did("note");
  return c.noteId ? did("Changed {what} of {whose}", { what, whose }) : did("Added {what} to {whose}", { what, whose });
}

/** What a note is on, in words. */
function noteOwner(tx: Tx, id: Id): string {
  const u = tx.usersOf(id)[0];
  return u ? recordLabel(tx.t, tx.ix, u.c, u.id).label : did("nothing");
}
/** Remove a note from everything that has it, wherever in the record it is, and then the note. */
function dropNote(tx: Tx, id: Id) {
  const out = (o: unknown) => {
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) {
      if (k === "raw") continue;
      if (k === "noteIds" && Array.isArray(v)) (o as { noteIds: Id[] }).noteIds = v.filter((x) => x !== id);
      else out(v);
    }
  };
  for (const u of tx.usersOf(id)) out(tx.get(u.c, u.id));
  tx.remove("notes", id);
}
function noteRemove(tx: Tx, c: Extract<EditCommand, { cmd: "note.remove" }>): string {
  if (!c.owner) {
    tx.get<Note>("notes", c.noteId, "note");
    const whose = noteOwner(tx, c.noteId);
    dropNote(tx, c.noteId);
    return did("Removed a note from {whose}", { whose });
  }
  const owner = ownerRecord(tx, c.owner);
  if (!owner.noteIds.includes(c.noteId)) throw new EditError(t_("That note is not linked here any more: reload."));
  owner.noteIds = owner.noteIds.filter((x) => x !== c.noteId);
  dropIfUnused(tx, "notes", c.noteId);
  return did("Removed a note from {whose}", { whose: ownerName(tx, c.owner) });
}
