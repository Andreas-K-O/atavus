// The server API, typed. One place for every request the app makes.
import { treeUrl } from "./tree-address";
import { doing } from "./doing";
import { askWhose, decided, formBase, PAGE, sawVersion, type Conflict } from "./together";
import { t, type MarkedRow, type CiteInput, type FactKind, type PeopleFilter, type SavedFilter, type TagCount, patchGraph, type GraphPatch, type FaceRows, type LargerRow, type TagRow, type Region, type Room, type Turn, decodeGraph, setTreeCountry, type PersonRef, type Suggestion, type SuggestionInput, type SuggestionNow, type PersonSearch, type TodoRow, type LinesKnown, type WorthAsk, type WorthPage, type SiteChoice, type NewPersonInput, type Book, type Kinship, type DataProblem, type ImportCheck, type DateFormat, type FindOptions, type MissingPlaces, type TextArea, type TextHits, type UnreadDate, type EventRow, type MapFacts, type FamilyRow, type ListOf, type NoteDetail, type NoteRow, type PersonPlaces, type PersonRow, type ChangeSummary, type SamePlaces, type CheckLimits, type CheckMarks, type DuplicatePair, type Finding, type MediaDetail, type MediaSummary, type PlaceDetail, type PlaceSummary, type RepositorySummary, type SourceDetail, type SourceSummary, type Collection, type EditCommand, type FamilyGraph, type FamilySide, type Profile, type WireGraph, type AsideAnswer, type AsideCompare, type AsideView, type BringReport } from "@atavus/model";
import type { ChartData } from "@atavus/layout/chart";
import type { HistoryChoice } from "@atavus/layout/history";
import type { SpotKind, Verdict, Why } from "@atavus/geo";
import type { ViewSettings } from "@atavus/treeview";

/** Said when the server wants to know who this is again. */
export const SIGNED_OUT = "atavus-signed-out";

export interface TreeInfo {
  /** What the person at this page may do with it. */ role: "viewer" | "editor" | "owner";
  version: number;
  /** Living people are left out of what the server sends. */ hidesLiving: boolean;
  name: string;
  sourceProgram?: string;
  importedFrom?: string;
  importedAt?: string;
  homePersonId?: string;
  counts: Record<Collection, number>;
  loadMs: number;
  /** Settings › Name, home and dates. */
  options: { livingAge: number; dateFormat: DateFormat; /** "": mainCountry. */ country: string; months: string };
  /** Where most of the tree is from, or "". */
  mainCountry: string;
}
export interface Gaps { dates: UnreadDate[]; places: MissingPlaces }

const json = <T>(url: string, init?: RequestInit) => ask<T>(url, treeUrl(url), init);
async function ask<T>(url: string, address: string, init?: RequestInit): Promise<T> {
  const about = QUIET.test(url) ? undefined : whatFor(url, init?.method ?? "GET");
  return about ? doing(...about, () => asking<T>(url, address, init)) : asking<T>(url, address, init);
}
/** Not shown as work: looking how other work goes, and an import, which the server tells about. */
const QUIET = /^\/(import|api\/(faces|place-lists|backups(\/(worry|copy))?))$/;
/** What a request is, for when it takes more than a moment. */
function whatFor(url: string, method: string): [string, string] {
  const is = (re: RegExp) => re.test(url), get = method === "GET";
  if (is(/^\/api\/export$/)) return ["export", t("Exporting the tree")];
  if (is(/^\/api\/charts\//)) return ["chart", t("Making the chart")];
  if (is(/^\/api\/(reports|books)\/.*\/word/)) return ["report", t("Making the Word file")];
  if (is(/^\/api\/reports\//)) return ["report", t("Making the report")];
  if (is(/^\/api\/books\/.*\/page/)) return ["book", t("Putting together the book")];
  if (is(/^\/api\/backups\/test/)) return ["backup", t("Testing the newest backups")];
  if (is(/^\/api\/backups\/upload/)) return ["backup", t("Reading the backup file")];
  if (is(/^\/api\/backups\/restore/)) return ["restore", t("Going back to a backup")];
  if (!get && is(/^\/api\/backups/)) return ["backup", method === "POST" ? t("Making a backup") : t("Saving")];
  if (is(/^\/[^/]+\/copy$/)) return ["tree-copy", t("Copying the tree")];
  if (method === "DELETE" && is(/^\/removed\//)) return ["tree-delete", t("Deleting the tree")];
  if (is(/^\/api\/(duplicates|consistency|data-check|gaps|worth|same-places)/)) return ["check", t("Checking the tree")];
  if (get && is(/^\/api\/aside/)) return ["check", t("Comparing the file with the tree")];
  if (is(/^\/api\/(find|notes\?)/)) return ["check", t("Searching the tree")];
  if (is(/^\/api\/place-matches/)) return ["matches", t("Looking up places in the lists")];
  if (is(/^\/api\/media\/(upload|[^/]+\/file)/)) return ["photos", t("Adding photos")];
  return get ? ["load", t("Loading")] : ["save", t("Saving")];
}
/** What the server says about a refusal; a page of a proxy in between is cut short. */
const textOf = async (r: Response) => { const t = await r.text(); return t.startsWith("{") ? t : t.slice(0, 200); };
async function asking<T>(url: string, address: string, init?: RequestInit, seen?: (r: Response) => void): Promise<T> { return (await answer(url, address, init, seen)).json() as Promise<T>; }
async function answer(url: string, address: string, init?: RequestInit, seen?: (r: Response) => void): Promise<Response> {
  const r = await fetch(address, init?.method && init.method !== "GET" ? { ...init, headers: { ...init.headers, "x-atavus-page": PAGE } } : init);
  if (r.status === 401) dispatchEvent(new Event(SIGNED_OUT));
  if (!r.ok) throw new Error(`${init?.method ?? "GET"} ${url}: ${r.status} ${await textOf(r)}`);
  seen?.(r);
  return r;
}
/** Hand over a file to keep. */
export function keepFile(file: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = name.replace(/[\\/:*?"<>|]+/g, " -").slice(0, 120);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
const wordFile = (url: string, name: string) => doing(...whatFor(url, "GET"), async () => keepFile(await (await answer(url, treeUrl(url))).blob(), `${name.slice(0, 110)}.docx`)); // not shown
/** The people as they came last, and the name the server has for them: after a change only what is different is sent. */
let people: { tag: string; graph: FamilyGraph } | undefined;
let fetching: Promise<unknown> = Promise.resolve();
/** One at a time, so that each goes on from the one before. */
function graphNow(): Promise<FamilyGraph> {
  const next = fetching.catch(() => undefined).then(async () => {
    let tag: string | null = null;
    const url = `/api/graph${people ? `?since=${people.tag}` : ""}`, got = await asking<WireGraph | { patch: GraphPatch }>(url, treeUrl(url), undefined, (r) => { tag = r.headers.get("x-graph"); });
    const graph = "patch" in got ? patchGraph(people!.graph, got.patch) : decodeGraph(got);
    people = tag ? { tag, graph } : undefined;
    return graph;
  });
  fetching = next;
  return next;
}
export interface SuggestionRow extends Suggestion { person?: PersonRef; now: SuggestionNow; /** Of a source that is in the tree. */ sourceTitle?: string; /** What a source is for. */ factLabel?: string }
/** Those that can go in together, and why the others can't. */
export interface SuggestionsPlan { version: number; ready: { id: string; newPlaces: string[] }[]; look: { id: string; why: string }[] }
export interface Consistency { findings: Finding[]; limits: CheckLimits; marks: CheckMarks }

const put = (url: string, body: unknown) =>
  json<{ ok: true }>(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const post = <T>(url: string, body?: unknown) =>
  json<T>(url, { method: "POST", headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

/** The server's message for a refused edit ("That person no longer exists."), or the error text. */
export function errorText(e: unknown): string {
  const m = /: \d{3} (\{.*)$/s.exec(String((e as Error)?.message ?? e));
  try { return m ? (JSON.parse(m[1]!) as { error: string }).error : String((e as Error)?.message ?? e); } catch { return String(e); }
}

/** `other`: by someone else, or on another page. */
export interface TreeChange { label: string; kind: "edit" | "undo" | "redo"; version: number; other?: { by?: string; /** Nothing is told to whoever only looks. */ told: boolean } }
export interface HistoryInfo { entries: { seq: number; at: string; label: string; undone: boolean; /** Who made it, when people sign in. */ by?: string; mine: boolean; /** May be undone, or redone, from here. */ may: boolean }[]; /** What Undo and Redo would do. */ undo?: string; redo?: string; version: number }
type Listener = (c: TreeChange) => void;
const listeners = new Set<Listener>();
/** Called after every change to the tree (edit, undo, redo). Returns the unsubscribe function. */
export function onTreeChange(fn: Listener) { listeners.add(fn); return () => void listeners.delete(fn); }
export function changed(c: TreeChange) {
  sawVersion(c.version);
  profiles.clear(); // any profile may show the changed data (a relative's name, a shared event)
  for (const fn of listeners) fn(c);
}

function conflictIn(e: unknown): Conflict | undefined {
  const m = /: 409 (\{.*)$/s.exec(String((e as Error)?.message ?? ""));
  try { return m ? (JSON.parse(m[1]!) as { conflict?: Conflict }).conflict : undefined; } catch { return undefined; }
}

export interface FaceStatus {
  options: { auto: boolean; use: boolean; room: Room }; pictures: number; looked: number; unread: number; faces: number;
  run: { done: number; total: number } | null; error?: string; counts: { portraits: number; shown: number; several: number; turned: number; tags: number; doubtful: number; larger: number };
}
export interface PhotoFaces { looked: boolean; /** On its side: turned this far it is upright. */ turn?: Turn; faces: { box: [number, number, number, number]; sure: boolean; region: Region }[] }

export interface ListData { people: ListOf<PersonRow>; families: ListOf<FamilyRow>; events: ListOf<EventRow>; notes: NoteRow[] }

export interface PlaceList { code: string; kb: number; date?: string; places: number; events: number; maybe: number }
export interface PlaceLists {
  source: string; ownSource: boolean; lists: PlaceList[];
  job: { code: string; step: "download" | "unpack"; got: number; total: number; left: number } | null;
  last: { added: string[]; same: string[]; failed: { code: string; error: string }[]; cancelled: boolean } | null;
}
export interface SpotRow { name: string; lat: number; long: number; kind: SpotKind; cls: string; within: string; people: number }
export interface MatchRow { id: string; chain: string; country?: string; events: number; verdict: Verdict; why?: Why; part?: true; spots: SpotRow[]; key: string; no?: true; only?: "towns" | "nothing" }
export type PlaceMatches = { ready: false; done: number; total: number } | { ready: true; rows: MatchRow[]; placed: number };

export interface BackupRow {
  file: string; at: string; bytes: number; current: boolean; changesSince?: number;
  info?: { reason: "auto" | "manual" | "restore" | "bring-in"; note?: string; persons: number; families: number; last?: { at: string; label: string } };
}
export interface Tested { file: string; persons?: number; error?: string }
export interface UploadedBackup { tree: string; persons: number; families: number; at?: string; last?: string; common: number; current: boolean }
export interface FolderLook { docker: boolean; places: { name: string; path: string }[]; path?: string; parent?: string; folders?: string[]; use?: string; sameDisk?: boolean; error?: string }
export interface BackupStatus {
  tested: { at: string; here?: Tested; folder?: Tested } | null; testing: boolean;
  backups: BackupRow[]; keep: "few" | "normal" | "many"; every: "hour" | "day" | "week"; folder: string | null;
  /** The folder is on the same disk as the tree. */ sameDisk: boolean; /** Backed up some other way. */ elsewhere: boolean; /** Where the tree is on the server. */ dir: string; docker: boolean;
  keepLevels: Record<"few" | "normal" | "many", { newest: number; days: number; months: number }>;
  copy: {
    running: boolean; upToDate: boolean; progress: { step: "tree" | "photos"; done: number; total: number } | null;
    last: { at: string; files: number } | null; failed: { at: string; error: string } | null;
  };
}

export interface ExportOptions {
  format: "gedcom551" | "gedcom7" | "gramps" | "atavus";
  photos?: "none" | "links" | "files";
  living?: "full" | "name" | "exclude";
  privateRecords?: boolean; notes?: boolean; sources?: boolean;
  scope?: { kind: "all" } | { kind: "ancestors" | "descendants" | "both"; personId: string; gens?: number } | { kind: "people"; ids: string[] };
}
export interface ExportResultInfo {
  name: string; url: string; bytes: number; format: ExportOptions["format"]; photos: string;
  counts: Record<Collection, number>; living: number; reduced: number; leftOut: Record<Collection, number>;
  losses: Record<string, number>; missingFiles: number;
  verify: {
    ok: boolean;
    checks: { what: string; expected: number; found: number; ok: boolean; note?: string }[];
    differences: { what: string; count: number; examples: string[] }[];
    media?: { expected: number; found: number; damaged: string[]; missing: string[] };
  };
  ms: { select: number; write: number; verify: number };
}

export interface TreeRow { id: string; name: string; people: number; openedAt?: string; changedAt?: string; worry?: string; problem?: string }
export interface TreeDetails { media: number; bytes: number; backupAt?: string }
export interface RemovedTree { file: string; name: string; people: number; at?: string; changedAt?: string }
/** Before a tree goes: what is in it, whether there is a copy, and what the most similar tree lacks. */
export interface TreeStakes { people: number; media: number; changedAt?: string; copy?: { at: string; latest: boolean }; elsewhere?: true; like?: { name: string; people: number; changedAt?: string; onlyHere: { people: number; changes: number; /** Missing there, or different for another reason than later changes. */ records: number } } }
/** Everything about the trees themselves; `api` is about the tree of this page. */
const all = <T>(method: string, url = "", body?: object) =>
  ask<T>(url, `/api/trees${url}`, { method, ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
const one = (id: string) => `/${encodeURIComponent(id)}`;
/** As apps/api/src/imports/imports.ts. */
export interface ImportSummary {
  file: string; at: string; /** Another tree of this server, called `file`. */ from?: string; format: "gedcom" | "gramps" | "atavus"; program: string; name: string; people: number;
  checks: ImportCheck[]; unmapped: Record<string, number>; warnings: string[]; problems: Record<string, number>;
  files: { copied: number; bytes: number; missing: string[]; web: number; changed: string[]; unlinked: string[] }; ms: number;
}
export interface ImportStatus { id: number; file: string; from?: string; step: "upload" | "read" | "records" | "photos" | "save"; done?: number; total?: number; tree?: string; into?: true; summary?: ImportSummary; error?: string; cancelled?: true }
export interface WorkNow { now: { id: string; kind: string; label: string; tree?: string; done?: number; total?: number; ms: number }[]; ended: { id: number; file: string; tree?: string; into?: true; name?: string; error?: string } | null }
/** As apps/api/src/imports/aside.ts. */
/** Mistakes and people who may be here twice, among what came in from the file. */
export interface AsideChecks { findings: Finding[]; pairs: DuplicatePair[] }
export interface AsideFile extends AsideView { file: string; /** It is another tree of this server, called `file`. */ from?: string; at: string; program: string; format: ImportSummary["format"]; /** Something was brought in, and checked. */ checked: boolean; /** The earlier file from the same relative, whose answers are used. */ since?: { id: string; file: string; at: string } }
export interface AsideKept { id: string; file: string; from?: string; at: string; people: number; same: number; not: number; left: number; mine: number }
export const imports = {
  status: () => ask<ImportStatus | null>("/import", "/api/import"),
  start: (file: File, name: string, signal: AbortSignal, into?: string) => ask<{ id: number }>("/import", `/api/import?${new URLSearchParams({ file: file.name, ...(name && { name }), ...(into !== undefined && { into }) })}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file, signal }),
  /** Another tree of this server beside `into`, in place of a file. */
  fromTree: (from: string, into: string) => ask<{ id: number }>("/import", "/api/import/tree", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from, into }) }),
  clear: (id: number) => ask<unknown>("/import", `/api/import/${id}`, { method: "DELETE", keepalive: true }),
};
export const trees = {
  list: () => all<TreeRow[]>("GET"),
  details: (id: string) => all<TreeDetails>("GET", `${one(id)}/details`), // not shown
  create: (name: string, person: NewPersonInput) => all<{ id: string }>("POST", "", { name, person }),
  example: () => all<{ id: string }>("POST", "", { example: true }),
  rename: (id: string, name: string) => all<unknown>("PUT", one(id), { name }),
  copy: (id: string, name: string) => all<{ id: string }>("POST", `${one(id)}/copy`, { name }), // not shown
  remove: (id: string) => all<unknown>("DELETE", one(id)),
  removed: () => all<RemovedTree[]>("GET", "/removed"),
  putBack: (file: string) => all<{ id: string }>("POST", `/removed${one(file)}`),
  stakes: (id: string) => all<TreeStakes>("GET", `${one(id)}/stakes`), // not shown
  stakesOfRemoved: (file: string) => all<TreeStakes>("GET", `/removed${one(file)}/stakes`),
  deleteForGood: (file: string) => all<unknown>("DELETE", `/removed${one(file)}`),
  /** The folder with all of them, when the program can move it (on Windows). */
  home: () => ask<{ dir: string | null }>("/home", "/api/home"),
  /** Atavus closes, asks where to, and opens again. */
  moveHome: () => ask<unknown>("/home", "/api/home/move", { method: "POST" }),
};

export interface FilterInfo { saved: SavedFilter[]; tags: TagCount[]; kinds: FactKind[] }
/** A key for an AI assistant (assistants/keys.ts). */
export interface AssistantKey { id: string; name: string; tree: string; suggest: boolean; living: boolean; createdAt: string; seenAt?: string }
/** Just made: the key itself is given only now. */
export interface NewAssistant extends AssistantKey { key: string; address: string; /** A name for the connection that every app takes. */ called: string }

export const api = {
  /** How b is related to a. */
  kinship: (a: string, b: string) => json<Kinship>(`/api/kinship?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`),
  dataCheck: () => json<DataProblem[]>("/api/data-check"),
  /** Dates that can't be read, and facts without a place. */
  gaps: () => json<Gaps>("/api/gaps"),
  worth: (a: WorthAsk) => json<WorthPage>(`/api/worth?${new URLSearchParams({ kind: a.kind, view: a.view, count: String(a.count ?? 50), ...(a.group && { group: a.group }), ...(a.old && { old: "1" }), ...(a.line !== undefined && { line: a.line }), ...(a.gen && { gen: String(a.gen) }) })}`),
  worthLines: () => json<LinesKnown>("/api/worth/lines"),
  findText: (o: FindOptions & { in: TextArea[] }) => post<TextHits>("/api/find", o),
  living: (age: number) => json<{ living: number }>(`/api/tree-settings/living?age=${age}`),
  saveTreeSettings: (o: { name: string; livingAge: number; dateFormat: DateFormat; country: string; months: string }) => put("/api/tree-settings", o),
  list: <K extends keyof ListData>(name: K) => json<ListData[K]>(`/api/lists/${name}`),
  searchNotes: (q: string) => json<{ id: string; hit: string }[]>(`/api/notes?q=${encodeURIComponent(q)}`),
  personPlaces: () => json<PersonPlaces>("/api/person-places"),
  note: (id: string) => json<NoteDetail>(`/api/notes/${id}`),
  backups: () => json<BackupStatus>("/api/backups"),
  backupsInFolder: () => json<BackupRow[]>("/api/backups/folder"),
  backupWorry: () => json<{ worry: string | null }>("/api/backups/worry"),
  makeBackup: (note?: string) => post<unknown>("/api/backups", { note }),
  copyBackup: () => post<unknown>("/api/backups/copy"),
  backupSettings: (s: { keep?: BackupStatus["keep"]; every?: BackupStatus["every"]; folder?: string | null; elsewhere?: boolean }) => put("/api/backups/settings", s),
  lookForFolder: (path?: string) => json<FolderLook>(`/api/backups/look${path ? `?path=${encodeURIComponent(path)}` : ""}`),
  testBackups: () => post<unknown>("/api/backups/test"),
  /** A backup file from elsewhere: looked at on the server; nothing changes until `restoreBackup("", "upload")`. */
  uploadBackup: (file: File) => json<UploadedBackup>("/api/backups/upload", { method: "POST", headers: { "content-type": "application/vnd.sqlite3" }, body: file }),
  deleteBackup: (file: string) => json<unknown>(`/api/backups/${file}`, { method: "DELETE" }),
  restoreBackup: (file: string, from: "here" | "folder" | "upload") => post<{ missing: number; fetched: number }>("/api/backups/restore", { file, from }),
  /** Write an export on the server and check it; resolves when it is ready to download. */
  exportTree: (opts: ExportOptions) => post<ExportResultInfo>("/api/export", opts),
  tree: async () => { const i = await json<TreeInfo>("/api/tree"); setTreeCountry(i.options.country || i.mainCountry); sawVersion(i.version); return i; },
  chart: (kind: string, ask: Record<string, string>) => json<ChartData>(`/api/charts/${kind}?${new URLSearchParams(ask)}`),
  timelineHistory: () => json<HistoryChoice>("/api/timeline-history"),
  saveTimelineHistory: (h: HistoryChoice) => put("/api/timeline-history", h),
  report: (kind: string, ask: Record<string, string>) => json<{ title: string; html: string; hidden: boolean; ics?: string }>(`/api/reports/${kind}?${new URLSearchParams(ask)}`),
  reportWord: (kind: string, ask: Record<string, string>, name: string) => wordFile(`/api/reports/${kind}/word?${new URLSearchParams(ask)}`, name),
  bookWord: (id: string, name: string) => wordFile(`/api/books/${id}/word`, name),
  books: () => json<Book[]>("/api/books"),
  saveBook: (b: Book) => put(`/api/books/${b.id}`, b),
  deleteBook: (id: string) => json<unknown>(`/api/books/${id}`, { method: "DELETE" }),
  /** The text of a book, to be cut into pages; titles and notes by chapter. */
  bookPage: (id: string) => json<{ html: string; titles: Record<string, string>; notes: Record<string, string>; coverLiving: boolean }>(`/api/books/${id}/page`),
  graph: graphNow,
  settings: () => json<{ view: Partial<ViewSettings> | null; stars: string[] }>("/api/settings"),
  saveView: (view: ViewSettings) => put("/api/settings", { view }),
  saveStars: (stars: string[]) => put("/api/settings", { stars }),
  /** Who fits; and the filters kept with the tree, with what there is to choose from. */
  filter: async (f: PeopleFilter) => (await post<{ ids: string[] }>("/api/filter", f)).ids,
  filters: () => json<FilterInfo>("/api/filters"),
  saveFilter: (f: SavedFilter) => put(`/api/filters/${f.id}`, f),
  deleteFilter: (id: string) => json<unknown>(`/api/filters/${id}`, { method: "DELETE" }),
  marked: () => json<MarkedRow[]>("/api/private"),
  todos: () => json<{ open: TodoRow[]; done: TodoRow[] }>("/api/todos"),
  setHome: (personId: string) => put("/api/home", { personId }),
  /** Run an edit; resolves with its history label (undefined when nothing differed). */
  edit: async (command: EditCommand, /** The one this answers. */ suggestion?: string, /** Its file, to go along. */ scan?: { title?: string; cites?: CiteInput[] }): Promise<string | undefined> => {
    const send = (more: { base: number; force?: true }) => post<{ label?: string; changed: boolean; version: number }>("/api/edit", { command, suggestion, scan, ...more });
    const r = await send({ base: formBase() }).catch(async (e: unknown) => {
      for (let c = conflictIn(e); c; c = conflictIn(e)) {
        if (!(await askWhose(c))) throw new Error((c.by ? t("Not saved: {by}'s version is kept.", { by: c.by }) : t("Not saved: the other version is kept.")));
        // what they looked at is what they decide about; someone may be faster once more
        try { const done = await send({ base: c.version, force: true }); decided(c.version); return done; } catch (x) { e = x; }
      }
      throw e;
    });
    if (r.changed) changed({ label: r.label!, kind: "edit", version: r.version });
    return r.label;
  },
  /** What an edit would remove, without doing it. */
  preview: (command: EditCommand) => post<ChangeSummary>("/api/edit/preview", { command }),
  placeLists: () => json<PlaceLists>("/api/place-lists"),
  downloadLists: (codes: string[]) => post<unknown>("/api/place-lists/download", { codes }),
  updateLists: () => post<unknown>("/api/place-lists/update"),
  cancelLists: () => post<unknown>("/api/place-lists/cancel"),
  listSource: (source: string | null) => put("/api/place-lists/source", { source }),
  loadList: (f: File) => json<{ code: string }>(`/api/place-lists/file?name=${encodeURIComponent(f.name)}&date=${f.lastModified}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: f }),
  removeList: (code: string) => json<unknown>(`/api/place-lists/${code}`, { method: "DELETE" }),
  /** Every fact with a place on the map. */
  map: () => json<MapFacts>("/api/map"),
  placeMatches: () => json<PlaceMatches>("/api/place-matches"),
  samePlaces: () => json<SamePlaces[]>("/api/same-places"),
  /** Your own last change, or the one with this number. */
  undo: async (seq?: number) => { const r = await post<{ label: string; version: number }>("/api/undo", seq && { seq }); changed({ ...r, kind: "undo" }); return r.label; },
  redo: async (seq?: number) => { const r = await post<{ label: string; version: number }>("/api/redo", seq && { seq }); changed({ ...r, kind: "redo" }); return r.label; },
  history: () => json<HistoryInfo>("/api/history"),
  /** All of them for one who edits, their own for one who only looks. */
  suggestions: () => json<SuggestionRow[]>("/api/suggestions"),
  // keys for AI assistants: of the whole program, not of a tree
  assistants: () => asking<AssistantKey[]>("/api/assistants", "/api/assistants"),
  /** Makes a key, and gives the folder it is in. */
  addAssistant: async (p: { name: string; tree: string; suggest: boolean; living: boolean; address: string }) => (await answer("/api/assistants", "/api/assistants", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(p) })).json() as Promise<NewAssistant>,
  removeAssistant: (id: string) => asking("/api/assistants", `/api/assistants/${id}`, { method: "DELETE" }),
  /** The extension for Claude Desktop. */
  assistantExtension: async (k: NewAssistant) => (await answer("/api/assistants", "/api/assistants/extension", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: k.key, address: k.address }) })).blob(),
  suggest: (s: SuggestionInput) => post<{ id: string }>("/api/suggestions", s),
  suggestPhoto: (personId: string, file: File, x: { title?: string; date?: string; text?: string }) =>
    json<{ id: string }>(`/api/suggestions/photo?${new URLSearchParams({ personId, name: file.name, title: x.title ?? "", date: x.date ?? "", text: x.text ?? "" })}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file }),
  suggestedPhoto: (id: string, file = false) => treeUrl(`/api/suggestions/${id}/photo${file ? "?file" : ""}`),
  /** The photo becomes one of the tree's: one change, like an edit. */
  approvePhoto: async (id: string, x: { title: string; date: string; cites?: CiteInput[] }) => {
    const r = await post<{ mediaId: string; label?: string; changed: boolean; version: number }>(`/api/suggestions/${id}/photo`, x);
    if (r.changed) changed({ label: r.label!, kind: "edit", version: r.version });
  },
  /** What approving these together would do. */
  planSuggestions: (ids: string[]) => post<SuggestionsPlan>("/api/suggestions/plan", { ids }),
  approveSuggestions: async (ids: string[], version: number) => {
    const r = await post<{ label?: string; changed: boolean; version: number }>("/api/suggestions/approve", { ids, version });
    if (r.changed) changed({ label: r.label!, kind: "edit", version: r.version });
  },
  refuseSuggestions: (ids: string[], text?: string) => post<unknown>("/api/suggestions/no", { ids, text }),
  takeBackSuggestion: (id: string) => json<unknown>(`/api/suggestions/${id}`, { method: "DELETE" }),
  answerSuggestion: (id: string, state: "yes" | "no" | "open", text?: string) => put(`/api/suggestions/${id}`, { state, text }),
  /** All sources (no query), or the best matches for what was typed. */
  sources: (q = "") => json<SourceSummary[]>(`/api/sources?q=${encodeURIComponent(q)}`),
  source: (id: string) => json<SourceDetail>(`/api/sources/${encodeURIComponent(id)}`),
  repositories: () => json<RepositorySummary[]>("/api/repositories"),
  family: (id: string) => json<FamilySide>(`/api/families/${encodeURIComponent(id)}/compare`),
  duplicates: () => json<{ pairs: DuplicatePair[]; notSame: string[] }>("/api/duplicates"),
  consistency: () => json<Consistency>("/api/consistency"),
  saveCheckLimits: (l: CheckLimits) => put("/api/consistency/limits", l),
  /** Remember (or, with null, forget) what the user decided about a finding or a pair. Kept with the tree. */
  mark: (list: "right" | "notSame" | "notThere" | "notWorth" | "noFace", key: string, value: string | null) => put("/api/marks", { list, key, value }),
  mediaList: () => json<MediaSummary[]>("/api/media-list"),
  media: (id: string) => json<MediaDetail>(`/api/media/${encodeURIComponent(id)}`),
  /** Faces in the photos (Faces.tsx). */
  faces: () => json<FaceStatus>("/api/faces"),
  faceRows: () => json<FaceRows & { tags: TagRow[]; larger: LargerRow[] }>("/api/faces/rows"),
  findFaces: () => post<FaceStatus>("/api/faces/look"),
  stopFaces: () => json<FaceStatus>("/api/faces/look", { method: "DELETE" }),
  faceOptions: (o: Partial<FaceStatus["options"]>) => put("/api/faces/settings", o),
  /** The faces in one photo; `look`: look for them now. */
  facesIn: (id: string, look = false) => json<PhotoFaces>(`/api/media/${encodeURIComponent(id)}/faces`, look ? { method: "POST" } : undefined),
  /** Add a file to someone (or something): one change, like an edit. */
  upload: async (file: File, owner: { kind: string; id: string }, extra: { title?: string; date?: string } = {}) => {
    const q = new URLSearchParams({ name: file.name, owner: `${owner.kind}:${owner.id}`, ...(extra.title ? { title: extra.title } : {}), ...(extra.date ? { date: extra.date } : {}) });
    const r = await json<{ mediaId: string; label?: string; changed: boolean; version: number }>(`/api/media/upload?${q}`, {
      method: "POST", headers: { "content-type": "application/octet-stream" }, body: file,
    });
    if (r.changed) changed({ label: r.label!, kind: "edit", version: r.version });
    return r;
  },
  mediaMissing: () => json<{ id: string; path: string }[]>("/api/media-missing"),
  /** The file of a photo that had none; it counts when `mediaFiles` has told the tree. */
  mediaFile: (id: string, file: File) => json<{ ext: string; checksum: string }>(`/api/media/${encodeURIComponent(id)}/file?${new URLSearchParams({ name: file.name })}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file }),
  mediaFiles: async (files: { mediaId: string; ext: string; checksum: string }[]) => {
    const r = await json<{ label?: string; changed: boolean; version: number }>("/api/media/files", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ files }) });
    if (r.changed) changed({ label: r.label!, kind: "edit", version: r.version });
  },
  /** The file read for this tree, held against it. */
  aside: () => json<AsideFile | null>("/api/aside"),
  asideCompare: (a: string, b?: string) => json<AsideCompare>(`/api/aside/compare?${new URLSearchParams({ a, ...(b && { b }) })}`),
  asideAnswer: (at: string, answer: AsideAnswer) => post<AsideFile>("/api/aside/answer", { at, answer }),
  asideChecks: () => json<AsideChecks>("/api/aside/checks"),
  bringPreview: (at: string) => post<BringReport>("/api/aside/preview", { at }),
  bringIn: async (at: string, source: string) => { const r = await post<{ label: string; version: number; report: BringReport; people: string[] }>("/api/aside/bring", { at, source }); changed({ label: r.label, kind: "edit", version: r.version }); return r; },
  asideFile: () => json<{ file: string; from?: string; at: string } | null>("/api/aside/file"),
  dropAside: (remember: boolean) => json<unknown>(`/api/aside${remember ? "?remember=1" : ""}`, { method: "DELETE" }),
  asideRemembered: () => json<AsideKept[]>("/api/aside/remembered"),
  asideUse: (at: string, id: string | null) => post<AsideFile>("/api/aside/remembered", { at, id }),
  asideForget: (id: string) => json<unknown>(`/api/aside/remembered/${encodeURIComponent(id)}`, { method: "DELETE" }),
  importReport: () => json<ImportSummary | null>("/api/import-report"),
  placeList: () => json<PlaceSummary[]>("/api/place-list"),
  /** What to search for someone with on other sites, and which sites there are. */
  personSearch: (id: string) => json<PersonSearch>(`/api/persons/${encodeURIComponent(id)}/search`),
  searchSites: () => json<SiteChoice>("/api/search-sites"),
  saveSearchSites: (c: SiteChoice) => json<SiteChoice>("/api/search-sites", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(c) }),
  place: (id: string) => json<PlaceDetail>(`/api/places/${encodeURIComponent(id)}`),
  places: (q: string) => json<{ id: string; name: string; chain: string }[]>(`/api/places?q=${encodeURIComponent(q)}`),
  /** A person's profile; kept until the tree changes. */
  person: (id: string): Promise<Profile> => {
    let p = profiles.get(id);
    if (!p) {
      p = json<Profile>(`/api/persons/${encodeURIComponent(id)}`);
      p.catch(() => profiles.delete(id));
      profiles.set(id, p);
    }
    return p;
  },
};
const profiles = new Map<string, Promise<Profile>>();
