// Edits of sources, citations and repositories (milestone 6).
//
// A source is the document or book ("Church book for X parish 1820-1850"); a
// citation is one use of it: where in the source (page, record, URL), how
// sure, and a transcription. Facts, names, people and families point at
// citations; citations point at their source; sources at repositories (the
// archive or website that holds them). Citations can be shared: editing one
// changes it everywhere it is used. Sources and repositories stay when nothing
// uses them any more (like places): they are the library, kept on purpose.

import { listOf } from "./join";
import { t as t_, did, didN } from "./words";
import { compareText } from "./locale";
import { dateOf, dropIfUnused, EditError, ownerName, ownerRecord, setPrivate, str, type EditCommand, type Owner, type Tx } from "./edit";
import { dateText } from "./dates";
import type { TreeIndex, UsedBy } from "./index-tree";
import { eventLabel, surnameText } from "./labels";
import { eventOwner, holders, holdersOf } from "./parts";
import { notesOf, type ProfileNote } from "./profile";
import { newId, type Citation, type Confidence, type Event, type Family, type Id, type Media, type Person, type Place, type Repository, type Source, type Tree } from "./tree";

/** What a citation is attached to: a person, family or event as a whole, one
 * of a person's names or one of the details (by position), a person's or
 * family's part in an event (`eventRefId`: age, role, as Gramps allows), or a
 * photo or a place. */
export type CiteTarget = (Owner & { nameIndex?: number; eventRefId?: Id; attributeIndex?: number; /** One of a person's links to someone who isn't family. */ link?: { to: Id; relation: string } }) | { kind: "media"; id: Id } | { kind: "place"; id: Id };

/** An existing source, or a new one made on the spot. */
export type SourceInput = { id: Id } | { title: string; author?: string };

/** An existing repository, or a new one by name; null takes the link away. */
export type RepositoryInput = { id: Id } | { name: string };

/** A new citation, as filled in. */
export interface CiteInput {
  source: SourceInput; page?: string; date?: string; confidence?: Confidence | null; text?: string;
  /** Used before: a source with this title and author, and a citation that says the same, are used again instead of made twice. */
  reuse?: boolean;
}

export type SourceCommand =
  /** Add a citation to `target` (no citationId), or change one (everywhere it is used). */
  | {
      cmd: "citation.save"; target?: CiteTarget; citationId?: Id; source?: SourceInput;
      page?: string; date?: string; confidence?: Confidence | null; text?: string; /** For a new one: see CiteInput. */ reuse?: boolean;
    }
  /** Take a citation off one fact, name or person; it goes when nothing else uses it. */
  | { cmd: "citation.remove"; target: CiteTarget; citationId: Id }
  /** Add (no sourceId) or change a source. `repository` sets its first repository. */
  | {
      cmd: "source.save"; sourceId?: Id; title: string; author?: string; pubInfo?: string; abbrev?: string; text?: string;
      repository?: RepositoryInput | null; callNumber?: string; /** Others see neither it nor its citations. */ private?: boolean;
    }
  /** Remove a source with all its citations, taken off everything that used them. */
  | { cmd: "source.remove"; sourceId: Id }
  | { cmd: "repository.save"; repositoryId?: Id; name: string; type?: string; address?: string; urls?: string[]; private?: boolean }
  /** Remove a repository; the sources it held stay. */
  | { cmd: "repository.remove"; repositoryId: Id };

function setOpt<T extends object, K extends keyof T>(o: T, k: K, v: T[K] | undefined) {
  if (v === undefined || v === "") delete o[k];
  else o[k] = v;
}

const quote = (s: string) => `“${s.length > 60 ? `${s.slice(0, 57)}…` : s}”`;
const titleOf = (s: Source | undefined) => (s?.title ? quote(s.title) : did("a source"));

/** The record part holding the citation list for a target, and a name for it in the history. */
export function holderOf(tx: Tx, t: CiteTarget): { holder: { citationIds?: Id[] }; label: string } {
  if (t.kind === "media") {
    const m = tx.get<Media>("media", t.id, "photo");
    return { holder: m, label: m.title ? quote(m.title) : t_("a photo or document") };
  }
  if (t.kind === "place") {
    const p = tx.get<Place>("places", t.id, "place");
    return { holder: p, label: p.name };
  }
  const rec = ownerRecord(tx, t);
  if (t.attributeIndex !== undefined) {
    const a = rec.attributes?.[t.attributeIndex];
    if (!a) throw new EditError(t_("The details changed meanwhile: reload."));
    return { holder: a, label: did("{what} of {whose}", { what: a.type, whose: ownerName(tx, t) }) };
  }
  if (t.nameIndex !== undefined) {
    if (t.kind !== "person") throw new EditError(t_("Only people have names."));
    const n = (rec as Person).names[t.nameIndex];
    if (!n) throw new EditError(t_("The names changed meanwhile: reload."));
    return { holder: n, label: did("a name of {whose}", { whose: ownerName(tx, t) }) };
  }
  if (t.link) {
    const l = (rec as Person).links?.find((x) => x.personId === t.link!.to && x.relation === t.link!.relation);
    if (!l) throw new EditError(t_("That link is not there any more: reload."));
    return { holder: l, label: did("{what} of {whose}", { what: l.relation.toLowerCase(), whose: ownerName(tx, t) }) };
  }
  if (t.eventRefId) {
    if (t.kind === "event") throw new EditError(t_("Unknown owner."));
    const r = (rec as Person | Family).eventRefs.find((x) => x.eventId === t.eventRefId);
    if (!r) throw new EditError(t_("That event is not linked here any more: reload."));
    const e = tx.find<Event>("events", r.eventId);
    return { holder: r, label: did("{what} of {whose}", { what: e ? eventLabel(e) : did("an event"), whose: ownerName(tx, t) }) };
  }
  if (t.kind === "event") {
    const e = rec as Event;
    const user = eventOwner(holdersOf(e.id, tx.usersOf(e.id), (c, id) => tx.peek(c, id)));
    return { holder: rec, label: user ? did("{what} of {whose}", { what: eventLabel(e), whose: ownerName(tx, { kind: user.c === "persons" ? "person" : "family", id: user.id }) }) : eventLabel(e) };
  }
  return { holder: rec, label: ownerName(tx, t) };
}

export function sourceFrom(tx: Tx, s: SourceInput): Source {
  if (!s || typeof s !== "object") throw new EditError(t_("Choose a source."));
  if ("id" in s) return tx.get<Source>("sources", s.id, "source");
  const title = str(s.title, t_("Title"), 1000);
  if (!title) throw new EditError(t_("Give the source a title."));
  const src = tx.create<Source>("sources", { id: newId(), title, repositoryRefs: [], noteIds: [], citationIds: [], mediaRefs: [] });
  setOpt(src, "author", str(s.author, t_("Author"), 500));
  return src;
}

/** Take every link to a citation out of a record, wherever in it the link is. */
function unlinkCitation(o: unknown, id: Id) {
  if (Array.isArray(o)) { for (const x of o) unlinkCitation(x, id); return; }
  if (!o || typeof o !== "object") return;
  const r = o as Record<string, unknown>;
  for (const [k, v] of Object.entries(r)) {
    if (k === "raw") continue;
    if (k === "citationIds" && Array.isArray(v)) r[k] = v.filter((x) => x !== id);
    else if (v && typeof v === "object") unlinkCitation(v, id);
  }
}

/** Remove a citation from the tree: off everything that uses it, then the record (and notes only it had). */
function deleteCitation(tx: Tx, id: Id) {
  for (const u of tx.usersOf(id)) unlinkCitation(tx.get(u.c, u.id), id);
  dropIfUnused(tx, "citations", id);
}

/** The source meant by a title that was used before, also when it was made in this same change. */
function usedBefore(tx: Tx, s: SourceInput): SourceInput {
  if (!s || typeof s !== "object" || "id" in s) return s;
  const title = str(s.title, t_("Title"), 1000), author = str(s.author, t_("Author"), 500) ?? "";
  const there = title && tx.all<Source>("sources").find((x) => x.title === title && (x.author ?? "") === author);
  return there ? { id: there.id } : s;
}

export function citationSave(tx: Tx, c: Extract<EditCommand, { cmd: "citation.save" }>): string {
  let cit: Citation;
  let where = "", held: { citationIds?: Id[] } | undefined;
  if (c.citationId) {
    cit = tx.get<Citation>("citations", c.citationId, "citation");
  } else {
    if (!c.target) throw new EditError(t_("Say what the source is for."));
    if (!c.source) throw new EditError(t_("Choose a source."));
    const { holder, label } = holderOf(tx, c.target);
    cit = tx.create<Citation>("citations", { id: newId(), noteIds: [], citationIds: [], mediaRefs: [] });
    held = holder;
    where = label;
  }
  if (c.source !== undefined) cit.sourceId = sourceFrom(tx, held && c.reuse ? usedBefore(tx, c.source) : c.source).id;
  if (c.page !== undefined) setOpt(cit, "page", str(c.page, t_("Where in the source"), 2000));
  if (c.date !== undefined) setOpt(cit, "date", dateOf(c.date, t_("Date"), cit.date));
  if (c.text !== undefined) setOpt(cit, "text", str(c.text, t_("Text"), 200_000));
  if (c.confidence !== undefined) {
    if (c.confidence === null) delete cit.confidence;
    else if (![0, 1, 2, 3, 4].includes(c.confidence)) throw new EditError(t_("Unknown confidence."));
    else cit.confidence = c.confidence;
  }
  const src = tx.peek<Source>("sources", cit.sourceId);
  if (held) {
    const says = (x: Citation) => JSON.stringify([x.page ?? "", x.date ?? null, x.confidence ?? null, x.text ?? ""]);
    const twin = c.reuse && tx.usersOf(cit.sourceId!).filter((u) => u.c === "citations" && u.id !== cit.id).map((u) => tx.peek<Citation>("citations", u.id)!).find((x) => x.sourceId === cit.sourceId && says(x) === says(cit));
    if (twin) tx.remove("citations", cit.id);
    const id = twin ? twin.id : cit.id, list = (held.citationIds ??= []);
    if (!list.includes(id)) list.push(id);
  }
  return c.citationId ? did("Changed a citation of {source}", { source: titleOf(src) }) : did("Added {source} as a source for {whose}", { source: titleOf(src), whose: where });
}

/** The same sources for several things: one citation, shared by them. */
export function citeAll(tx: Tx, targets: CiteTarget[], cites: CiteInput[]) {
  if (!Array.isArray(cites) || cites.length > 50) throw new EditError(t_("Sources must be a list."));
  for (const { source, page, date, confidence, text } of cites) for (const target of targets) citationSave(tx, { cmd: "citation.save", target, source, page, date, confidence, text, reuse: true });
}

export function citationRemove(tx: Tx, c: Extract<EditCommand, { cmd: "citation.remove" }>): string {
  const { holder, label } = holderOf(tx, c.target);
  if (!holder.citationIds?.includes(c.citationId)) throw new EditError(t_("That source is not linked here any more: reload."));
  const cit = tx.get<Citation>("citations", c.citationId, "citation");
  holder.citationIds = holder.citationIds.filter((x) => x !== c.citationId);
  // names and event links drop an empty list; records always carry one
  if (!holder.citationIds.length && !("mediaRefs" in holder)) delete holder.citationIds;
  dropIfUnused(tx, "citations", cit.id);
  return did("Removed {source} as a source for {whose}", { source: titleOf(tx.peek<Source>("sources", cit.sourceId)), whose: label });
}

function repositoryFrom(tx: Tx, r: RepositoryInput): Repository {
  if ("id" in r) return tx.get<Repository>("repositories", r.id, "repository");
  const name = str(r.name, t_("Repository"), 500);
  if (!name) throw new EditError(t_("Give the archive or website a name."));
  return tx.create<Repository>("repositories", { id: newId(), name, noteIds: [], citationIds: [], mediaRefs: [] });
}

export function sourceSave(tx: Tx, c: Extract<EditCommand, { cmd: "source.save" }>): string {
  const title = str(c.title, t_("Title"), 1000);
  if (!title) throw new EditError(t_("Give the source a title."));
  const s = c.sourceId
    ? tx.get<Source>("sources", c.sourceId, "source")
    : tx.create<Source>("sources", { id: newId(), title, repositoryRefs: [], noteIds: [], citationIds: [], mediaRefs: [] });
  s.title = title;
  if (c.author !== undefined) setOpt(s, "author", str(c.author, t_("Author"), 500));
  if (c.pubInfo !== undefined) setOpt(s, "pubInfo", str(c.pubInfo, t_("Publication"), 2000));
  if (c.abbrev !== undefined) setOpt(s, "abbrev", str(c.abbrev, t_("Short title"), 200));
  if (c.text !== undefined) setOpt(s, "text", str(c.text, t_("Text"), 200_000));
  if (c.repository === null) s.repositoryRefs = s.repositoryRefs.slice(1);
  else if (c.repository !== undefined) {
    const repo = repositoryFrom(tx, c.repository);
    const first = s.repositoryRefs[0]?.repositoryId === repo.id ? s.repositoryRefs[0] : { repositoryId: repo.id };
    s.repositoryRefs = [first, ...s.repositoryRefs.slice(1).filter((r) => r.repositoryId !== repo.id)];
  }
  if (c.callNumber !== undefined && s.repositoryRefs[0]) setOpt(s.repositoryRefs[0], "callNumber", str(c.callNumber, t_("Call number"), 200));
  if (c.private !== undefined) setPrivate(tx, s, c.private);
  return c.sourceId ? did("Changed source {source}", { source: quote(title) }) : did("Added source {source}", { source: quote(title) });
}

export function sourceRemove(tx: Tx, c: Extract<EditCommand, { cmd: "source.remove" }>): string {
  const s = tx.get<Source>("sources", c.sourceId, "source");
  const cits = tx.usersOf(s.id).filter((u) => u.c === "citations");
  for (const u of cits) {
    delete tx.get<Citation>("citations", u.id).sourceId;
    deleteCitation(tx, u.id);
  }
  tx.remove("sources", s.id);
  for (const nid of s.noteIds) dropIfUnused(tx, "notes", nid);
  for (const cid of s.citationIds) dropIfUnused(tx, "citations", cid);
  return cits.length ? didN(cits.length, "Removed source {source} and {n} citation", "Removed source {source} and {n} citations", { source: quote(s.title) }) : did("Removed source {source}", { source: quote(s.title) });
}

export function repositorySave(tx: Tx, c: Extract<EditCommand, { cmd: "repository.save" }>): string {
  const name = str(c.name, t_("Name"), 500);
  if (!name) throw new EditError(t_("Give the archive or website a name."));
  const r = c.repositoryId
    ? tx.get<Repository>("repositories", c.repositoryId, "repository")
    : tx.create<Repository>("repositories", { id: newId(), name, noteIds: [], citationIds: [], mediaRefs: [] });
  r.name = name;
  if (c.type !== undefined) setOpt(r, "type", str(c.type, t_("Kind"), 100));
  if (c.address !== undefined) setOpt(r, "address", str(c.address, t_("Address"), 2000));
  if (c.urls !== undefined) {
    if (!Array.isArray(c.urls)) throw new EditError(t_("Web addresses must be a list."));
    const urls = c.urls.map((u, i) => str(u, t_("Web address {n}", { n: i + 1 }), 2000)).filter((u): u is string => !!u);
    setOpt(r, "urls", urls.length ? urls : undefined);
  }
  if (c.private !== undefined) setPrivate(tx, r, c.private);
  return c.repositoryId ? did("Changed {archive}", { archive: quote(name) }) : did("Added {archive}", { archive: quote(name) });
}

export function repositoryRemove(tx: Tx, c: Extract<EditCommand, { cmd: "repository.remove" }>): string {
  const r = tx.get<Repository>("repositories", c.repositoryId, "repository");
  const users = tx.usersOf(r.id);
  for (const u of users) {
    const s = tx.get<Source>(u.c, u.id);
    if (Array.isArray(s.repositoryRefs)) s.repositoryRefs = s.repositoryRefs.filter((x) => x.repositoryId !== r.id);
  }
  tx.remove("repositories", r.id);
  for (const nid of r.noteIds) dropIfUnused(tx, "notes", nid);
  for (const cid of r.citationIds) dropIfUnused(tx, "citations", cid);
  return users.length ? didN(users.length, "Removed {archive} (its {n} source stays)", "Removed {archive} (its {n} sources stay)", { archive: quote(r.name) }) : did("Removed {archive}", { archive: quote(r.name) });
}

// ---------------------------------------------------------------- reading

export interface SourceSummary {
  id: Id; title: string; author?: string; abbrev?: string; repository?: string;
  /** Citations of this source, and how many records cite them. */
  citations: number; uses: number;
  private?: true;
}

export interface CitationUse {
  /** "Birth of Ola Example", "Name: Ola Example", "Family of …". */
  label: string;
  /** The person to open for it, when there is one. */
  personId?: Id;
}

export interface SourceDetail {
  id: Id; title: string; author?: string; pubInfo?: string; abbrev?: string; text?: string; ref?: string; private?: true;
  repository?: { id: Id; name: string; callNumber?: string };
  /** Further repositories (Gramps allows several); shown, edited in Gramps' way later. */
  otherRepositories: string[];
  notes: ProfileNote[];
  citations: {
    id: Id; page?: string; date?: string; confidence?: number; text?: string;
    notes: ProfileNote[]; usedBy: CitationUse[];
  }[];
}

export interface RepositorySummary { id: Id; name: string; type?: string; address?: string; urls?: string[]; sources: number; private?: true }


export function sourceSummaries(t: Tree, ix: TreeIndex): SourceSummary[] {
  return [...t.sources.values()].map((s) => {
    const cits = (ix.usedBy.get(s.id) ?? []).filter((u) => u.collection === "citations");
    const uses = cits.reduce((n, c) => n + (ix.usedBy.get(c.id)?.length ?? 0), 0);
    const repo = s.repositoryRefs[0] ? t.repositories.get(s.repositoryRefs[0].repositoryId)?.name : undefined;
    return drop({ id: s.id, title: s.title || t_("(untitled source)"), author: s.author, abbrev: s.abbrev, repository: repo, citations: cits.length, uses, private: s.private || undefined });
  }).sort((a, b) => compareText(a.title, b.title));
}

export function repositorySummaries(t: Tree, ix: TreeIndex): RepositorySummary[] {
  return [...t.repositories.values()].map((r) => drop({
    id: r.id, name: r.name, type: r.type, address: r.address, urls: r.urls, private: r.private || undefined,
    sources: (ix.usedBy.get(r.id) ?? []).filter((u) => u.collection === "sources").length,
  })).sort((a, b) => compareText(a.name, b.name));
}

/** One thing a citation is used for, in words, with the person to open. */
export function useOf(t: Tree, ix: TreeIndex, u: UsedBy): CitationUse {
  const name = (pid?: Id) => {
    const n = pid ? t.persons.get(pid)?.names[0] : undefined;
    return (n && [n.given, surnameText(n)].filter(Boolean).join(" ")) || "(no name)";
  };
  const family = (fid: Id): CitationUse => {
    const f = t.families.get(fid);
    return { label: t_("Family of {names}", { names: listOf([f?.fatherId, f?.motherId].filter((x) => x !== undefined).map(name)) || t_("unknown parents") }), personId: f?.fatherId ?? f?.motherId };
  };
  switch (u.collection) {
    case "persons":
      return { label: u.field.startsWith("names") ? t_("Name: {name}", { name: name(u.id) }) : u.field.startsWith("eventRefs") ? t_("A fact of {name}", { name: name(u.id) }) : name(u.id), personId: u.id };
    case "families": return family(u.id);
    case "events": {
      const e = t.events.get(u.id)!;
      const owner = eventOwner(holders(t, ix, u.id));
      if (!owner) return { label: eventLabel(e) };
      if (owner.c === "persons") return { label: t_("{name} of {name2}", { name: eventLabel(e), name2: name(owner.id) }), personId: owner.id };
      const f = family(owner.id);
      return { label: `${eventLabel(e)}: ${f.label.replace(/^Family of /, "")}`, personId: f.personId };
    }
    case "places": return { label: t_("Place: {name}", { name: t.places.get(u.id)?.name ?? "" }) };
    case "media": return { label: t_("Photo: {title}", { title: t.media.get(u.id)?.title ?? t.media.get(u.id)?.path ?? "" }) };
    default: return { label: u.collection };
  }
}

export function sourceDetail(t: Tree, ix: TreeIndex, id: Id): SourceDetail | undefined {
  const s = t.sources.get(id);
  if (!s) return undefined;
  const r0 = s.repositoryRefs[0];
  const repo = r0 ? t.repositories.get(r0.repositoryId) : undefined;
  const citations = (ix.usedBy.get(id) ?? []).filter((u) => u.collection === "citations").map((u) => t.citations.get(u.id)!).filter(Boolean)
    .map((c) => drop({
      id: c.id, page: c.page, date: c.date ? dateText(c.date) : undefined, confidence: c.confidence, text: c.text,
      notes: notesOf(t, c.noteIds), usedBy: (ix.usedBy.get(c.id) ?? []).map((u) => useOf(t, ix, u)),
    }))
    .sort((a, b) => compareText(a.usedBy[0]?.label ?? "", b.usedBy[0]?.label ?? ""));
  return drop({
    id: s.id, title: s.title, author: s.author, pubInfo: s.pubInfo, abbrev: s.abbrev, text: s.text, ref: s.ref, private: s.private || undefined,
    repository: repo ? drop({ id: repo.id, name: repo.name, callNumber: r0!.callNumber }) : undefined,
    otherRepositories: s.repositoryRefs.slice(1).map((r) => t.repositories.get(r.repositoryId)?.name).filter((x): x is string => !!x),
    notes: notesOf(t, s.noteIds), citations,
  });
}

function drop<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}
