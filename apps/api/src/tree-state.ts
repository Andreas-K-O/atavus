// The open tree, held in memory: records, back-link index and the layout
// graph. Everything the API reads comes from here. Edits are commands
// (model/edit.ts): each becomes a Change that is written to the database in
// one transaction and applied to the tree in memory; then the index and the
// graph are rebuilt (about 0.15 s for the real tree).

import { whoNow } from "./accounts/access";
import type { Happened } from "./accounts/mail";
import { inSteps } from "./in-steps";
import { Sizes } from "./faces/sizes";
import { working } from "./working";
import { ago, isPicture, t, tn,
  applyOps, buildIndex, did, graphPatch, joinPatches, patchGraph, updateIndex, type Changed, type GraphPatch, type GraphPerson, fileVersion, type Change, ChangedSince, EditError, hasPrivate, hideLiving, meet, refit, touched, type ConflictRow, buildProfile, encodeGraph, graphFromTree, placeChain, runCommand, sourceSummaries, years,
  type SourceSummary,
  type EditCommand, type FamilyGraph, type Id, type MediaRef, type Op, type Profile, type Tree, type TreeIndex, type WireGraph, duplicateSteps, type DuplicatePair,
  eventRows, familyRows, noteRows, peopleRows,
  approveMany, eventLabel, portraitRef, type FileOf, type ManyApproved, readSuggestion, suggestionNow, type Suggestion, type SuggestionNow,
  factKinds, type FactKind, markedRows, type MarkedRow, todoList, worthLooking, worthPage, linesKnown, type LinesKnown, type WorthList, type WorthAsk, type WorthPage,
  dataProblems, DATE_FORMATS, livingPeople, personPlaces, personSearch, MAX_AGE, mapFacts, missingPlaces, mainCountry, makeWriting, packCode, unreadDates, type Writing, type DateFormat,
  checkConsistency, DEFAULT_LIMITS, summarizeChange, type ChangeSummary, type CheckLimits, type CheckMarks, type Finding } from "@atavus/model";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  allSettings, backup, backupIfDue, changedAt, changesSince, closeTree, exportTree, fullHistory, getSetting, history, loadTree, nextRedo, nextUndo, openTree, recordChange, redoChange,
  SCHEMA_VERSION, setSetting, setTreeMeta, treeExists, undoChange, type Maker, type Which, type ExportOptions, type ExportResult, type HistoryEntry, type TreeStore,
} from "@atavus/store";

/** Exports kept on the server for downloading; older ones are removed. */
const KEEP_EXPORTS = 5;

import type { PersonRef } from "@atavus/model";
import { writeAs } from "./writing";

export const LISTS = ["people", "families", "events", "notes"] as const;
export type ListName = (typeof LISTS)[number];
/** What Settings › Name, home and dates changes, next to the name and the home person. */
/** What is worked out from the tree, kept until it changes: one of each for every language in use, as there are words in it. */
interface Tools { marked?: MarkedRow[]; problems?: ReturnType<typeof dataProblems>; gaps?: { dates: ReturnType<typeof unreadDates>; places: ReturnType<typeof missingPlaces> }; map?: string; country?: string; worth?: WorthList; lines?: LinesKnown; todos?: ReturnType<typeof todoList>; kinds?: FactKind[]; where?: string; private?: boolean; alive?: ReadonlySet<Id> }
export interface TreeOptions { livingAge: number; dateFormat: DateFormat; /** Whose alphabet and way of writing dates; "": where most of the tree is from. */ country: string; /** The language of the months; "": English. */ months: string }
/** Whom someone starred is for themselves: not in a file for others. */
const withoutStars = ({ stars: _, ...rest }: Record<string, unknown>) => rest;
export type MarkList = "right" | "notSame" | "notThere" | "notWorth" | "noFace";

/** Where an edit comes from: which page, and which version of the tree its form was filled in from. */
export interface From { page?: string; base?: number; /** Save it whatever others changed meanwhile. */ force?: boolean; /** The suggestion that is approved with it. */ suggestion?: string }
export interface Conflict { by?: string; label: string; at: string; version: number; rows: ConflictRow[]; removing: boolean }
/** Someone else changed the same thing after the form was opened. */
export class ConflictError extends EditError { constructor(readonly conflict: Conflict) { super(conflict.by ? t("{name} has changed this meanwhile.", { name: conflict.by }) : t("Someone has changed this meanwhile.")); } }
/** One change since the tree was opened here; `ops` go from what was to what is. */
interface Logged { version: number; at: string; label: string; ops: Op[]; kind: "edit" | "undo" | "redo"; page?: string; by?: string }
/** Changes kept to compare with; what is older is read from the history. */
const LOG = 200;
/** Whose changes are undone. An owner also undoes what is from before there were accounts. */
const maker = (): Maker | undefined => { const w = whoNow(); return w && { id: w.id, name: w.name, old: w.role === "owner" }; };

/** Most suggestions of one person waiting, and most answered ones kept. */
const WAITING = 100, ANSWERED = 500;
/** Photos take room: fewer of those may wait. */
const PHOTOS_WAITING = 20;
/** Files sent by themselves, for one or more suggestions: how many one may have, and how long one stays that nothing uses. */
const FILES_WAITING = 100, UNUSED_FOR = 2 * 86_400_000;
export interface SentFile { body: Buffer; name: string; ext: string; mime: string }
interface Staged { id: string; by: string; at: string; name: string; ext: string; mime: string }
export interface SuggestionRow extends Suggestion { person?: PersonRef; now: SuggestionNow; /** Of a source that is in the tree. */ sourceTitle?: string; /** What a source is for. */ factLabel?: string }

export class TreeState {
  readonly store: TreeStore;
  tree: Tree;
  index: TreeIndex;
  graph: FamilyGraph;
  /** In a copy without the living (of): who is only "Living" there. */
  hidden: ReadonlySet<Id> = new Set();
  private readonly read = { found: new WeakMap() };
  private wire: string | undefined;
  private places: { id: Id; name: string; chain: string; key: string }[] | undefined;
  readonly loadMs: number;
  /**
   * Goes up with every change, undo and redo; pages fetch the tree again when
   * it moves. It is about the time of the change (ms), so that it also goes up
   * when the server was started again meanwhile.
   */
  version = 1;
  private bump() { this.version = Math.max(this.version + 1, Date.now()); }
  private log: Logged[] = [];
  /** The log has everything after this. */
  private logFrom = 1;

  /** `of`: this is that tree as someone sees it who can only look (model/hide-living.ts): without what is private, and without the living unless `showsLiving`. It follows the tree and can't be changed itself. */
  constructor(readonly dir: string, readonly of?: TreeState, private readonly showsLiving = false) {
    if (of) {
      this.store = of.store; this.tree = of.tree; this.index = of.index; this.graph = of.graph; this.loadMs = 0;
      this.version = 0;
      this.follow();
      return;
    }
    if (!treeExists(dir)) throw new Error(`No tree in ${dir} (import one with: pnpm --filter @atavus/store cli import <file> ${dir})`);
    const t0 = performance.now();
    this.store = openTree(dir);
    try {
      this.version = this.logFrom = Date.parse(changedAt(this.store.db)?.slice(0, 24) ?? "") || 1;
      this.tree = loadTree(this.store);
      this.index = buildIndex(this.tree);
      this.graph = this.makeGraph();
      this.madeAnew();
      this.useOptions();
    } catch (e) { closeTree(this.store); throw e; }
    this.loadMs = Math.round(performance.now() - t0);
  }

  /** A copy without the living: made again when the tree has changed. Called before every request (app.ts). */
  follow() {
    if (!this.of || this.version === this.of.version) return;
    const { tree, hidden, tells } = hideLiving(this.of.tree, this.of.index, { livingAge: this.of.options().livingAge, showLiving: this.showsLiving, read: this.read }), index = buildIndex(tree);
    this.tree = tree; this.hidden = hidden; this.tells = tells; this.index = index;
    this.graph = this.makeGraph();
    this.wire = this.places = undefined;
    this.version = this.of.version;
    this.madeAnew();
    this.useOptions();
  }
  private tells: (s: string) => boolean = () => false;
  private own() { if (this.of) throw new Error("This is a copy for who can only look: it can't be changed."); }
  /** Living people are only "Living" in it. */
  get hidesLiving() { return !!this.of && !this.showsLiving; }
  /** Something in the tree is marked private. */
  get anyPrivate(): boolean { return (this.kept.private ??= hasPrivate(this.tree)); }

  close() { this.own(); closeTree(this.store); }
  /** The mark of the last change of any kind (store). */
  changedAt() { return changedAt(this.store.db); }
  /** Something is being made that needs the tree. */
  get busy() { return this.exporting || this.looking; }
  /** Faces are being looked for (faces/faces.ts). */ looking = false;
  /** Told after every change to the tree. */ onChanged?: () => void;

  /** Read everything again from the database (after going back to a backup). */
  reload() {
    this.own();
    this.tree = loadTree(this.store);
    this.index = buildIndex(this.tree);
    this.graph = this.makeGraph();
    this.useOptions();
    this.wire = undefined;
    this.places = undefined;
    this.bump();
    this.madeAnew();
    this.log = []; this.logFrom = this.version;
    this.onChanged?.();
  }

  // ---------------------------------------------------------------- settings of the tree

  options(): TreeOptions {
    const o = this.getSetting<Partial<TreeOptions>>("tree");
    return { livingAge: o?.livingAge ?? MAX_AGE, dateFormat: o?.dateFormat && o.dateFormat in DATE_FORMATS ? o.dateFormat : "short", country: o?.country ?? "", months: o?.months ?? "" };
  }
  /** How this tree writes dates and sorts; every request for it runs with this (writing.ts). */
  writing!: Writing;
  /** Work that out again. Returns the country most of it is from, whatever is chosen. */
  useOptions(): string {
    if (this.of) { const main = this.of.useOptions(); this.writing = this.of.writing; return main; }
    const o = this.options(), main = (this.kept.country ??= mainCountry(this.tree));
    this.writing = makeWriting(o.dateFormat, o.country || main, o.months);
    return main;
  }
  setOptions(name: string, o: TreeOptions) {
    this.own();
    if (name !== this.tree.meta.name) { this.tree.meta.name = name; setTreeMeta(this.store, this.tree.meta); }
    this.setSetting("tree", o);
    this.bump(); // everything written with dates is made again
    this.useOptions();
  }
  /** How many people count as living with this age. */
  living(age: number) { return livingPeople(this.tree, this.index, undefined, age).size; }
  /** Who counts as living, by the settings of the tree. */
  get alive(): ReadonlySet<Id> { return (this.kept.alive ??= livingPeople(this.tree, this.index, undefined, this.options().livingAge)); }

  // ---------------------------------------------------------------- the data tools, worked out once per version

  private tools?: { version: number; by: Record<string, Tools> };
  private get kept(): Tools { if (this.tools?.version !== this.version) this.tools = { version: this.version, by: {} }; return (this.tools.by[packCode()] ??= {}); }
  problems() { return (this.kept.problems ??= dataProblems(this.tree, this.index)); }
  gaps() { return (this.kept.gaps ??= { dates: unreadDates(this.tree, this.index), places: missingPlaces(this.tree, this.index) }); }

  /** What is worth looking for, one screenful. */
  worth(ask: WorthAsk): WorthPage { return worthPage(this.tree, this.index, this.worthList, this.marks("notWorth"), ask); }
  private get worthList() { return (this.kept.worth ??= worthLooking(this.tree, this.index, this.alive)); }
  /** How much is known of the home person's ancestors. */
  linesKnown(): LinesKnown { return (this.kept.lines ??= linesKnown(this.tree, this.index, this.worthList)); }

  /** What there is to find out, by people. */
  /** Everything marked private. */
  marked() { return (this.kept.marked ??= markedRows(this.tree, this.index)); }
  todos() { return (this.kept.todos ??= todoList(this.tree, this.index)); }

  factKinds() { return (this.kept.kinds ??= factKinds(this.tree)); }

  /** Every fact with a place, for the map, as JSON. */
  mapJson() { return (this.kept.map ??= JSON.stringify(mapFacts(this.tree, this.index))); }

  /** The places of each person, for the search, as JSON. */
  placesJson() { return (this.kept.where ??= JSON.stringify(personPlaces(this.tree))); }

  // ---------------------------------------------------------------- suggestions

  /** All of them, oldest first. They are the same for a copy without the living, which only adds to them. */
  private get suggested(): Suggestion[] { return getSetting<Suggestion[]>(this.store, "suggestions") ?? []; }
  /** Told what happens to them. */
  onSuggestion?: (what: Happened, s: Suggestion) => void;
  private tell(what: Happened, s: Suggestion) { (this.of ?? this).onSuggestion?.(what, s); }
  /** Photos that are suggested wait outside the tree's own; they stay as long as the suggestion does. */
  private photoPath(s: Suggestion) {
    const f = s.file!;
    return f.mediaId ? join(this.store.mediaDir, this.tree.media.get(f.mediaId)?.path ?? "-") : join(this.dir, "suggested", `${f.id ?? s.id}.${f.ext}`);
  }
  /** The file goes when nothing needs it: at once when it came with this one, and after a while when it was sent by itself. */
  private dropFile(s: Suggestion) { if (s.file && !s.file.id && !s.file.mediaId) rmSync(this.photoPath(s), { force: true }); }
  private get staged(): Staged[] { return getSetting<Staged[]>(this.store, "suggestedFiles") ?? []; }
  /** A file for suggestions that are still to be made. */
  stageFile(f: SentFile, by: string): string {
    const used = new Set(this.suggested.map((s) => s.file?.id)), old = this.staged.filter((x) => !used.has(x.id) && Date.now() - Date.parse(x.at) > UNUSED_FOR);
    for (const x of old) rmSync(join(this.dir, "suggested", `${x.id}.${x.ext}`), { force: true });
    const left = this.staged.filter((x) => !old.includes(x));
    if (left.filter((x) => x.by === by).length >= FILES_WAITING) throw new EditError(tn(FILES_WAITING, "{n} of your files are here already. Use those first.", "{n} of your files are here already. Use those first."));
    const id = randomUUID();
    mkdirSync(join(this.dir, "suggested"), { recursive: true });
    writeFileSync(join(this.dir, "suggested", `${id}.${f.ext}`), f.body);
    setSetting(this.store, "suggestedFiles", [...left, { id, by, at: new Date().toISOString(), name: f.name, ext: f.ext, mime: f.mime }]);
    return id;
  }
  /** One that was sent, or a photo of the tree. */
  private fileFor(id: string, by: string): NonNullable<Suggestion["file"]> {
    const f = this.staged.find((x) => x.id === id && x.by === by), m = f ? undefined : this.tree.media.get(id);
    if (f) return { id, name: f.name, ext: f.ext, mime: f.mime };
    const ext = /\.([a-z0-9]{1,5})$/i.exec(m?.path ?? "")?.[1]?.toLowerCase();
    if (!m || !ext) throw new EditError(t("There is no such file here. Send it first."));
    return { mediaId: id, name: m.title ?? `${id.slice(0, 8)}.${ext}`, ext, mime: m.mime ?? "image/jpeg" };
  }
  private factLabel(personId: Id, fact: string | undefined): string | undefined {
    if (!fact) return undefined;
    if (fact === "name") return t("Name");
    const p = this.tree.persons.get(personId), refs = [...(p?.eventRefs ?? []), ...(this.index.partnerFamilies.get(personId) ?? []).flatMap((f) => this.tree.families.get(f)?.eventRefs ?? [])];
    const e = refs.some((r) => r.eventId === fact) ? this.tree.events.get(fact) : undefined;
    return e && eventLabel(e);
  }
  /** The photo of a suggestion, for whoever made it (`only`) or everyone who edits. */
  suggestedPhoto(id: string, only?: string): { path: string; mime: string; name: string } | undefined {
    const s = this.suggested.find((x) => x.id === id && (!only || x.by.id === only)), path = s?.file && this.photoPath(s);
    return path && existsSync(path) ? { path, mime: s.file!.mime, name: s.file!.name } : undefined;
  }
  private keepSuggestions(all: Suggestion[]) {
    const old = new Set(all.filter((s) => s.state !== "open").slice(0, -ANSWERED).map((s) => s.id));
    setSetting(this.store, "suggestions", all.filter((s) => !old.has(s.id)));
    for (const s of all) if (old.has(s.id)) this.dropFile(s);
  }
  suggestionsOpen() { return this.suggested.filter((s) => s.state === "open").length; }
  /** Newest first, with what this tree says now; for one who only looks, their own, and the person as they see them. */
  suggestions(only?: string): SuggestionRow[] {
    return this.suggested.filter((s) => !only || s.by.id === only).reverse().map((s) => ({
      ...s, person: this.summary(s.personId), now: suggestionNow(this.tree, s.personId),
      ...(s.source?.id && { sourceTitle: this.tree.sources.get(s.source.id)?.title }), ...(s.fact && { factLabel: this.factLabel(s.personId, s.fact) }),
    }));
  }
  /** `photo`: sent together with it; `fileId`: one that is here already. */
  suggest(input: unknown, by: Suggestion["by"], photo?: SentFile, fileId?: string): Suggestion {
    const i = readSuggestion(input), all = this.suggested;
    if (i.kind === "photo" ? !photo && !fileId : !!photo) throw new EditError(t("Choose a photo."));
    if (fileId && i.kind === "other") throw new EditError(t("A file can't go with this kind: it is changed by hand."));
    if (!this.tree.persons.has(i.personId)) throw new EditError(t("That person no longer exists."));
    if (this.hidden.has(i.personId)) throw new EditError(t("Nothing can be suggested about this person."));
    if (i.source?.id && !this.tree.sources.has(i.source.id)) throw new EditError(t("There is no such source."));
    if (i.fact && !this.factLabel(i.personId, i.fact)) throw new EditError(t("This person has no such fact."));
    const file = fileId ? this.fileFor(fileId, by.id) : photo && { name: photo.name, ext: photo.ext, mime: photo.mime };
    if (all.filter((s) => s.state === "open" && s.by.id === by.id).length >= WAITING) throw new EditError(tn(WAITING, "{n} of your suggestions are waiting already. Let those be answered first.", "{n} of your suggestions are waiting already. Let those be answered first."));
    if (photo && all.filter((s) => s.state === "open" && s.file && !s.file.id && !s.file.mediaId && s.by.id === by.id).length >= PHOTOS_WAITING) throw new EditError(tn(PHOTOS_WAITING, "{n} of your photos are waiting already. Let those be answered first.", "{n} of your photos are waiting already. Let those be answered first."));
    const s: Suggestion = { ...i, id: randomUUID(), by: { id: by.id, name: by.name }, at: new Date().toISOString(), state: "open", ...(file && { file }) };
    if (photo) { mkdirSync(join(this.dir, "suggested"), { recursive: true }); writeFileSync(this.photoPath(s), photo.body); }
    this.keepSuggestions([...all, s]);
    this.tell("new", s);
    return s;
  }
  /** Taken back by whoever made it, while nobody has answered. */
  unsuggest(id: string, by: string) {
    const all = this.suggested, s = all.find((x) => x.id === id && x.by.id === by);
    if (!s) throw new EditError(t("No such suggestion."));
    if (s.state !== "open") throw new EditError(t("This one has been answered already."));
    this.keepSuggestions(all.filter((x) => x !== s));
    this.dropFile(s);
    this.tell("gone", s);
  }
  openSuggestion(id: string): Suggestion {
    const s = this.suggested.find((x) => x.id === id);
    if (!s) throw new EditError(t("That suggestion is no longer there."));
    if (s.state !== "open") throw new EditError((s.answer?.by ? t("{name} has answered this one already.", { name: ago(s.answer.by) }) : t("Someone has answered this one already.")));
    return s;
  }
  answerSuggestion(id: string, state: Suggestion["state"], text?: string, change?: number) { this.answerSuggestions([id], state, text, change); }
  /** All of them, or none when one can't be answered. */
  answerSuggestions(ids: string[], state: Suggestion["state"], text?: string, change?: number) {
    this.own();
    const all = this.suggested, by = new Map(all.map((x) => [x.id, x])), at = new Date().toISOString(), those = [...new Set(ids)].map((id) => {
      const s = by.get(id);
      if (!s) throw new EditError(t("That suggestion is no longer there."));
      if (state !== "open" && s.state !== "open") throw new EditError((s.answer?.by ? t("{name} has answered this one already.", { name: ago(s.answer.by) }) : t("Someone has answered this one already.")));
      return s;
    });
    for (const s of those) {
      s.state = state; delete s.answer;
      if (change) s.change = change;
      if (state !== "open") s.answer = { by: whoNow()?.name ?? did("the owner"), at, ...(text && { text }) };
    }
    this.keepSuggestions(all);
    for (const s of those) this.tell(state, s);
  }

  /** What approving these together would do; oldest first. */
  planMany(ids: string[], fileOf: FileOf): ManyApproved {
    this.own();
    const want = new Set(ids), open = this.suggested.filter((s) => want.has(s.id) && s.state === "open");
    return approveMany(this.tree, this.index, this.graph, open, fileOf);
  }
  /** Just those, as they were looked at: `version` is the tree they were looked at with. */
  approveMany(ids: string[], version: number, fileOf: FileOf, page?: string): { entry?: HistoryEntry; version: number } {
    const plan = version === this.version ? this.planMany(ids, fileOf) : undefined;
    if (!plan || plan.ready.length !== new Set(ids).size) throw new EditError(t("Something was changed meanwhile. Look at the list once more."));
    if (!plan.ready.length) throw new EditError(t("Choose at least one."));
    const done = plan.ready.map((r) => r.id), { change } = plan;
    if (!change.ops.length) { this.answerSuggestions(done, "yes"); return { version: this.version }; } // it is so already
    backupIfDue(this.store);
    const entry = recordChange(this.store, change, maker());
    this.applied(change.ops, "do", { kind: "edit", label: change.label, page });
    this.answerSuggestions(done, "yes", undefined, entry.seq);
    return { entry, version: this.version };
  }

  /** An approval that is undone or redone takes the suggestion with it. */
  private withChange(seq: number, state: "open" | "yes") {
    const those = this.suggested.filter((x) => x.change === seq && x.state === (state === "open" ? "yes" : "open"));
    if (those.length) this.answerSuggestions(those.map((s) => s.id), state);
  }

  // ---------------------------------------------------------------- edits

  /** Run an edit command: stored, applied, and the graph rebuilt. Throws EditError for bad input. */
  edit(cmd: EditCommand, from: From = {}): { entry?: HistoryEntry; version: number } {
    this.own();
    const asked = from.suggestion === undefined ? undefined : this.openSuggestion(from.suggestion);
    let change = runCommand(this.tree, this.index, cmd);
    if (asked) change = { ...change, label: did("{change} (suggested by {name})", { change: change.label, name: asked.by.name }) };
    const others = change.ops.length && from.base !== undefined && from.base < this.version ? this.since(from.base, from.page) : [];
    if (others.length) {
      const m = meet(this.tree, change, others.map((o) => o.ops));
      if (m.both.length && !from.force) {
        const ids = new Set(m.both.map((b) => b.id)), last = others.filter((o) => o.ops.some((x) => ids.has(x.id))).at(-1)!;
        throw new ConflictError({ by: last.by, label: last.label, at: last.at, version: this.version, rows: m.both.flatMap((b) => b.rows).slice(0, 12), removing: m.both.some((b) => b.removed) });
      }
      change = m.change;
    }
    if (asked && !change.ops.length) this.answerSuggestion(asked.id, "yes"); // it is so already
    if (!change.ops.length) return { version: this.version }; // nothing differs: no history entry
    backupIfDue(this.store); // before the first change of each hour
    const entry = recordChange(this.store, change, maker());
    this.applied(change.ops, "do", { kind: "edit", label: change.label, page: from.page });
    if (asked) this.answerSuggestion(asked.id, "yes", undefined, entry.seq);
    return { entry, version: this.version };
  }

  /** What a file brings in, as one change (imports/aside.ts); worked out from the tree as it is this moment. The backup comes first. */
  bringIn(change: Change, page?: string): { entry: HistoryEntry; version: number } {
    this.own();
    backup(this.store, { reason: "bring-in", note: did("Before: {change}", { change: change.label }) });
    const entry = recordChange(this.store, change, maker());
    this.applied(change.ops, "do", { kind: "edit", label: change.label, page });
    return { entry, version: this.version };
  }

  /** What an edit would do, without doing it. */
  preview(cmd: EditCommand): ChangeSummary {
    return summarizeChange(this.tree, this.index, runCommand(this.tree, this.index, cmd));
  }

  /** What others changed after a version of the tree, oldest first. */
  private since(base: number, page?: string): Logged[] {
    const kept = this.log.filter((l) => l.version > base && (!page || l.page !== page));
    if (base >= this.logFrom) return kept;
    // from before the tree was opened here: which page it was is not known any more, but who is
    const me = whoNow()?.id, until = new Date(this.logFrom).toISOString();
    const older = changesSince(this.store, { at: new Date(base).toISOString() }).filter((c) => c.at <= until && (me ? c.byId !== me : !page));
    return [...older.map((c): Logged => ({ version: Date.parse(c.at), at: c.at, label: c.label, ops: c.ops, kind: "edit", by: c.by })), ...kept];
  }
  /** The last change, for the other pages that have this tree open. */
  lastChange(): { version: number; page?: string; by?: string; label?: string; kind?: "edit" | "undo" | "redo" } {
    const l = this.log.at(-1);
    return l?.version === this.version ? { version: l.version, page: l.page, by: l.by, label: l.label, kind: l.kind } : { version: this.version };
  }

  /** For undo and redo: the last one of whoever asks, or this one. Only an owner may choose one of someone else. */
  private which(seq?: number): Which {
    const by = maker();
    if (seq !== undefined && by && !by.old && !this.isMine(seq, by)) throw new EditError(t("Only an owner can undo what someone else did."));
    return { by, seq, fit: (ops, last, at) => { try { return refit(this.tree, this.index, ops, this.fitting, last); } catch (e) { throw this.sayWho(e, at, ops); } } };
  }
  private fitting: "do" | "undo" = "undo";
  private isMine(seq: number, by: Maker) { const e = history(this.store, 1000).find((h) => h.seq === seq); return !e || e.byId === by.id; }
  private sayWho(e: unknown, seq: number, ops: Op[]): unknown {
    if (!(e instanceof ChangedSince)) return e;
    const ids = new Set([...e.ids, ...touched(ops)]), later = changesSince(this.store, { seq }).filter((c) => c.ops.some((o) => ids.has(o.id))).at(-1);
    return later ? new EditError(this.fitting === "undo"
      ? later.by ? t("{name} has changed the same thing since (“{label}”). Undo that first, or correct it by hand.", { name: later.by, label: ago(later.label) }) : t("This was changed again since (“{label}”). Undo that first, or correct it by hand.", { label: ago(later.label) })
      : later.by ? t("{name} has changed the same thing since (“{label}”). Undo or redo that first, or correct it by hand.", { name: later.by, label: ago(later.label) }) : t("This was changed again since (“{label}”). Undo or redo that first, or correct it by hand.", { label: ago(later.label) })) : e;
  }

  undo(from: From & { seq?: number } = {}) {
    this.own();
    this.fitting = "undo";
    const u = undoChange(this.store, this.which(from.seq));
    if (u) this.applied(u.ops, "undo", { kind: "undo", label: u.label, page: from.page });
    if (u) this.withChange(u.seq, "open");
    return u && { label: u.label, version: this.version };
  }

  redo(from: From & { seq?: number } = {}) {
    this.own();
    this.fitting = "do";
    const r = redoChange(this.store, this.which(from.seq));
    if (r) this.applied(r.ops, "do", { kind: "redo", label: r.label, page: from.page });
    if (r) this.withChange(r.seq, "yes");
    return r && { label: r.label, version: this.version };
  }

  history() {
    const me = maker(), all = history(this.store, 200);
    // mine: what Undo goes through; may: can be undone or redone from the list
    const entries = all.map(({ byId, ...e }) => { const mine = !me || byId === me.id || (!!me.old && !byId); return { ...e, mine, may: mine || !!me?.old }; });
    const w: Which = { by: me };
    return { entries, undo: nextUndo(this.store, w), redo: nextRedo(this.store, w) };
  }

  private applied(ops: Op[], direction: "do" | "undo", what: Pick<Logged, "kind" | "label" | "page">) {
    applyOps(this.tree, ops, direction);
    // only what the change touches is worked out again
    const changes = (direction === "do" ? ops : [...ops].reverse()).map((o): Changed => ({ c: o.c, id: o.id, was: direction === "do" ? o.before : o.after, is: direction === "do" ? o.after : o.before }));
    this.index = updateIndex(this.tree, this.index, changes);
    const patch = graphPatch(this.tree, this.index, changes);
    for (const p of patch.persons) this.photoOf(p);
    this.graph = patchGraph(this.graph, patch);
    this.wire = undefined;
    if (ops.some((o) => o.c === "places")) this.places = undefined;
    this.bump();
    this.patches.push({ version: this.version, patch });
    if (this.patches.length > LOG) this.patchesFrom = this.patches.shift()!.version;
    const done = direction === "do" ? ops : ops.map((o) => ({ ...o, before: o.after, after: o.before })).reverse();
    this.log.push({ ...what, version: this.version, at: new Date(this.version).toISOString(), ops: done, by: whoNow()?.name });
    if (this.log.length > LOG) this.logFrom = this.log.shift()!.version;
    this.onChanged?.();
  }

  /** All sources (empty query), or the ones whose title, author or short title match all the words typed. */
  private dupes?: { version: number; pairs: Promise<DuplicatePair[]> };
  /** Likely duplicate people, worked out once per version of the tree, while others go on. */
  async duplicates(): Promise<DuplicatePair[]> {
    if (this.dupes?.version !== this.version) {
      const mine = (this.dupes = { version: this.version, pairs: this.findPairs() });
      mine.pairs.catch(() => { if (this.dupes === mine) this.dupes = undefined; });
    }
    // someone may have been removed or merged meanwhile
    return (await this.dupes.pairs).filter((p) => this.tree.persons.has(p.a) && this.tree.persons.has(p.b));
  }
  private async findPairs(): Promise<DuplicatePair[]> {
    for (;;) {
      const { version } = this, steps = duplicateSteps(this.tree, this.index), changed = () => this.version !== version;
      const pairs = await inSteps((function* () {
        for (let read = false; ;) {
          if (!read && changed()) return undefined;
          const s = steps.next();
          if (s.done) return s.value;
          read ||= s.value;
          yield;
        }
      })());
      if (pairs) return pairs; // else the tree was changed while it was being read: once more
    }
  }

  /** Someone who is only "Living" has no row; a couple has one when either of them is shown. */
  private shownRows<T extends { id: Id }>(l: { rows: T[] }, on: (id: Id) => boolean) { return this.hidden.size ? { ...l, rows: l.rows.filter((r) => on(r.id)) } : l; }
  private anyShown(f: Id) { const { fatherId, motherId } = this.tree.families.get(f)!, two = [fatherId, motherId].filter((x) => !!x); return !two.length || two.some((id) => !this.hidden.has(id!)); }
  private listJson?: { version: number; json: Record<string, string> };
  /** The rows of a list, as JSON; kept until the tree changes. */
  list(name: ListName): string {
    if (this.listJson?.version !== this.version) this.listJson = { version: this.version, json: {} };
    return (this.listJson.json[`${packCode()} ${name}`] ??= JSON.stringify(
      name === "people" ? this.shownRows(peopleRows(this.tree, this.index, undefined, this.alive), (id) => !this.hidden.has(id)) : name === "families" ? this.shownRows(familyRows(this.tree), (id) => this.anyShown(id)) : name === "events" ? eventRows(this.tree, this.index) : noteRows(this.tree, this.index),
    ));
  }

  private found?: { version: number; language: string; limits: string; findings: Finding[] };
  /** The consistency checker's findings, worked out once per version of the tree and set of limits. */
  consistency(): { findings: Finding[]; limits: CheckLimits; marks: CheckMarks } {
    const limits = { ...DEFAULT_LIMITS, ...this.getSetting<Partial<CheckLimits>>("checkLimits") };
    const key = JSON.stringify(limits);
    if (this.found?.version !== this.version || this.found.limits !== key || this.found.language !== packCode()) {
      const findings = checkConsistency(this.tree, this.index, limits);
      const { dateFormat, months } = this.options();
      if (dateFormat !== "short" || months || packCode() !== "en") {
        // marks are kept with the dates in one format, whatever is shown: a new format must not undo them
        writeAs(makeWriting("short", this.writing.country), () => checkConsistency(this.tree, this.index, limits)).forEach((f, i) => { if (findings[i]?.key === f.key) findings[i]!.mark = f.detail; });
      }
      this.found = { version: this.version, language: packCode(), limits: key, findings };
    }
    return { findings: this.found.findings, limits, marks: this.marks("right") };
  }

  /** What the user has looked at and decided: "right" (a finding that is correct as it is), "notSame" (two different people) and "notThere" (a place is not at the spots suggested). Kept with the tree. */
  marks(list: MarkList): Record<string, string> { return this.getSetting<Record<string, string>>(`marks.${list}`) ?? {}; }
  setMark(list: MarkList, key: string, value: string | null) {
    const m = { ...this.marks(list) };
    if (value === null) delete m[key]; else m[key] = value;
    this.setSetting(`marks.${list}`, m);
  }

  sources(q: string, limit = 30) {
    const all = sourceSummaries(this.tree, this.index);
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return all;
    const key = (s: SourceSummary) => [s.title, s.author, s.abbrev].filter(Boolean).join(" ").toLowerCase();
    const first = words[0]!;
    return all.filter((s) => words.every((w) => key(s).includes(w)))
      .sort((a, b) => Number(!a.title.toLowerCase().startsWith(first)) - Number(!b.title.toLowerCase().startsWith(first)) || b.uses - a.uses)
      .slice(0, limit);
  }

  /** Places whose name (or the places they lie in) match all the words typed, best first. */
  searchPlaces(q: string, limit = 20) {
    this.places ??= [...this.tree.places.values()].map((p) => {
      const chain = placeChain(this.tree, p.id).join(", ");
      return { id: p.id, name: p.name, chain, key: chain.toLowerCase() };
    });
    const words = q.toLowerCase().split(/[\s,]+/).filter(Boolean);
    if (!words.length) return [];
    const first = words[0]!;
    const hits = this.places.filter((p) => words.every((w) => p.key.includes(w)));
    const rank = (p: { name: string; chain: string }) => {
      const n = p.name.toLowerCase();
      return (n === first ? 0 : n.startsWith(first) ? 1 : 2) * 1000 + p.chain.length;
    };
    return hits.sort((a, b) => rank(a) - rank(b)).slice(0, limit).map(({ id, name, chain }) => ({ id, name, chain }));
  }

  private makeGraph(): FamilyGraph {
    const g = graphFromTree(this.tree, this.index);
    for (const p of g.persons.values()) this.photoOf(p);
    return g;
  }
  private photoOf(p: GraphPerson) {
    // the key is in the photo's URL, so a new crop or another photo gets a new URL (browsers cache them)
    const ph = this.cardPhoto(p.id);
    const key = ph && `${ph.mediaId.slice(0, 8)}${fileVersion({ path: ph.file }) ?? ""}${ph.region ? `-${ph.region.map((x) => Math.round(x * 10)).join(".")}` : ""}`;
    if (key) p.photo = key;
    else delete p.photo;
  }
  /** What changed in the graph, each time; everything after `patchesFrom`. */
  private patches: { version: number; patch: GraphPatch }[] = [];
  private patchesFrom = 0;
  /** The graph was made anew: whoever has an older one needs all of it. */
  private madeAnew() { this.patches = []; this.patchesFrom = this.version; }
  /** Names the graph someone has: this copy of the tree since the server started, and its version. */
  private readonly graphName = randomUUID().slice(0, 8);
  get graphTag() { return `${this.graphName}.${this.version}`; }
  /** What is different since the graph with this tag; undefined when only all of it will do. */
  graphSince(tag: string): GraphPatch | undefined {
    const [name, v] = tag.split("."), since = Number(v);
    if (name !== this.graphName || !Number.isFinite(since) || since > this.version) return undefined;
    if (since < this.patchesFrom) return undefined;
    const list = this.patches.filter((p) => p.version > since);
    return list.reduce((n, p) => n + p.patch.persons.length, 0) > 5000 ? undefined : joinPatches(list.map((p) => p.patch));
  }

  /** The compact graph for the browser, as JSON (cached until the tree changes). */
  graphJson(): string {
    return (this.wire ??= JSON.stringify(encodeGraph(this.graph) satisfies WireGraph));
  }

  /** The photo shown on a person's card: their first linked image that has a file. */
  cardPhoto(personId: Id): (MediaRef & { file: string }) | undefined {
    const r = portraitRef(this.tree, this.tree.persons.get(personId));
    return r && { ...r, file: this.tree.media.get(r.mediaId)!.path! };
  }

  homePersonId(): Id | undefined {
    if (this.of) return this.nearestShown(this.of.homePersonId());
    const h = this.tree.meta.homePersonId;
    if (h && this.tree.persons.has(h)) return h;
    // no home set: someone with both parents and a family of their own
    for (const p of this.graph.persons.values()) if (p.childOf.length && p.partnerIn.length) return p.id;
    return this.tree.persons.keys().next().value;
  }

  /** The home person is often living: start at the closest relative there is something to see of, ancestors first. */
  private nearestShown(home: Id | undefined): Id | undefined {
    const queue = home ? [home] : [], seen = new Set(queue), add = (id: Id) => { if (!seen.has(id)) { seen.add(id); queue.push(id); } };
    for (let i = 0; i < queue.length; i++) {
      const g = this.of!.graph, p = g.persons.get(queue[i]!)!; // someone private is not in the copy
      if (this.tree.persons.has(p.id) && !this.hidden.has(p.id)) return p.id;
      for (const f of p.childOf) g.families.get(f)!.partners.forEach(add);
      for (const f of p.partnerIn) { const { partners, children } = g.families.get(f)!; partners.forEach(add); children.forEach(add); }
    }
    return home && this.tree.persons.has(home) ? home : this.tree.persons.keys().next().value;
  }

  setHome(personId: Id) {
    this.own();
    if (!this.tree.persons.has(personId)) throw new Error("No such person");
    this.tree.meta.homePersonId = personId;
    setTreeMeta(this.store, this.tree.meta);
  }

  // ---------------------------------------------------------------- exports

  get exportDir() { return join(this.dir, "exports"); }
  private exporting = false;

  /** Write an export into the tree's exports folder and check it. One at a time. */
  async export(opts: ExportOptions): Promise<ExportResult> {
    this.own();
    if (this.exporting) throw new Error(t("An export is already running"));
    this.exporting = true;
    try {
      mkdirSync(this.exportDir, { recursive: true });
      // squares in photos go into GEDCOM in pixels
      const sizes = new Sizes(this.store.mediaDir);
      if (opts.format.startsWith("gedcom") && opts.photos !== "none") await sizes.read([...this.tree.persons.values(), ...this.tree.families.values()].flatMap((x) => x.mediaRefs.flatMap((r) => { const m = r.mark || r.region ? this.tree.media.get(r.mediaId) : undefined; return m?.path && isPicture(m) ? [m.path] : []; })));
      // the selection copies what it needs before the first await, so edits meanwhile don't mix in
      const r = await working({ kind: "export", label: did("Exporting the tree"), tree: this.tree.meta.name }, () => exportTree({
        tree: this.tree, mediaDir: this.store.mediaDir, settings: withoutStars(allSettings(this.store)), history: fullHistory(this.store), schemaVersion: SCHEMA_VERSION, pixels: (m) => (m.path ? sizes.pixels(m.path) : undefined),
      }, { livingAge: this.options().livingAge, ...opts }, this.exportDir));
      for (const old of this.exports().slice(KEEP_EXPORTS)) rmSync(join(this.exportDir, old.name), { force: true });
      return r;
    } finally { this.exporting = false; }
  }

  /** Exports on the server, newest first. */
  exports(): { name: string; bytes: number; at: string }[] {
    let names: string[];
    try { names = readdirSync(this.exportDir); } catch { return []; }
    return names.map((name) => { const st = statSync(join(this.exportDir, name)); return { name, bytes: st.size, at: st.mtime.toISOString() }; })
      .filter((e) => e.bytes > 0).sort((a, b) => b.at.localeCompare(a.at));
  }

  getSetting<T>(key: string): T | undefined {
    const v = getSetting<T>(this.store, key);
    // what the family wrote for the timeline itself can be about anyone
    return this.of && key === "history" && v ? { ...v, own: this.showsLiving ? ((v as { own?: { text?: string }[] }).own ?? []).filter((x) => !this.tells(x.text ?? "")) : [] } : v;
  }
  setSetting(key: string, value: unknown) { this.own(); setSetting(this.store, key, value); }

  summary(id: Id | undefined): PersonRef | undefined {
    const p = id ? this.graph.persons.get(id) : undefined;
    if (!p) return undefined;
    const name = [p.given, p.surname].filter(Boolean).join(" ") || "(no name)";
    return { id: p.id, name, years: years(p), sex: p.sex, ...(p.photo ? { photo: p.photo } : {}) };
  }

  /** What to search for someone with on other sites, and what was looked for before. */
  personSearch(id: Id) {
    const main = this.useOptions();
    return personSearch(this.tree, this.index, id, this.alive, main);
  }

  /** Everything about one person, for the person panel. */
  person(id: Id): Profile | undefined {
    return buildProfile(this.tree, this.index, id, { refOf: (pid) => this.summary(pid) });
  }
}
