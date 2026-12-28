// What every report needs: the part of the tree it is about, without what is
// to be left out, and sources numbered through the whole report.
//
// Leaving out is done before anything is written: a report is made from a
// small copy of the tree that never held the details of living people, so no
// report can show them by mistake.

import { listOf } from "../join";
import { t, tn, msg, say, lower, type Marked } from "../words";
import { dateText, yearIn } from "../dates";
import { buildIndex, placeChain, type TreeIndex } from "../index-tree";
import { surnameText, keptWord } from "../labels";
import { buildProfile, partLines, type Profile, type ProfileEvent, type ProfileNote } from "../profile";
import { notePlain } from "../richtext";
import { livingPeople, selectForExport } from "../select";
import { portraitRef, type Event, type EventRef, type Family, type Id, type Person, type Sex, type Tree } from "../tree";
import type { Block, Cell, Line, Mention, Picture, ReportSource } from "./doc";

/** Living people: everything, only their names, or not even those. */
export type ReportLiving = "all" | "names" | "none";
export interface ReportParts { photos: boolean; notes: boolean; sources: boolean; /** The words of the sources. */ sourceTexts?: boolean }

export const word = (sex: Sex, m: string, f: string, u: string) => (sex === "M" ? m : sex === "F" ? f : u);
/** With a large first letter. */
export const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const BIRTH = ["birth", "christening", "baptism"], DEATH = ["death", "burial", "cremation"];
const SHORT: Record<string, Marked> = { christening: msg("bapt. {date}"), baptism: msg("bapt. {date}"), burial: msg("bur. {date}"), cremation: msg("crem. {date}") };

export class ReportMaker {
  readonly tree: Tree;
  readonly ix: TreeIndex;
  readonly sources: ReportSource[] = [];
  /** People whose details are left out. */
  readonly hidden: ReadonlySet<Id>;
  /** Photos left out because someone in them is hidden. */
  readonly photosLeftOut: number;
  /** How many parents and children someone has in the whole tree: only to say that it goes on. */
  readonly parentsInTree: (id: Id) => number;
  readonly childrenInTree: (id: Id) => number;
  /** Who is named where. */
  readonly mentions: Mention[] = [];
  private anchors = 0;
  private numbers = new Map<string, number>();
  private profiles = new Map<Id, Profile>();
  /** How someone is in the events first() found. */
  private refs = new Map<Event, EventRef>();

  constructor(whole: Tree, wholeIx: TreeIndex, people: Iterable<Id>, readonly living: ReportLiving, private parts: ReportParts, livingAge?: number, year?: number, known?: ReadonlySet<Id>) {
    const ids = [...new Set(people)].filter((id) => whole.persons.has(id)), all = living === "all";
    const alive: ReadonlySet<Id> = all ? new Set<Id>() : known ?? livingPeople(whole, wholeIx, year, livingAge);
    const isPrivate = (id: Id) => !all && !!whole.persons.get(id)?.private;
    this.hidden = new Set(ids.filter((id) => alive.has(id) || isPrivate(id)));
    // someone private is treated like the living: the name can stay, nothing else
    let src = whole;
    const priv = ids.filter(isPrivate);
    if (priv.length) {
      src = { ...whole, persons: new Map(whole.persons) };
      for (const id of priv) src.persons.set(id, { ...whole.persons.get(id)!, private: undefined, living: true });
    }
    this.tree = selectForExport(src, { scope: { kind: "people", ids }, living: all ? "full" : "name", privateRecords: all, notes: parts.notes, sources: parts.sources, media: parts.photos, alive: priv.length ? new Set([...alive, ...priv]) : alive }, wholeIx).tree;
    if (living === "none") for (const id of this.hidden) this.tree.persons.get(id)!.names = [{ given: alive.has(id) ? t("Living person") : t("Private person"), surnames: [] }];
    // photos that also show someone hidden
    const out = new Set<Id>();
    if (!all) for (const id of this.tree.media.keys()) {
      if ((wholeIx.usedBy.get(id) ?? []).some((u) => u.collection === "persons" && (alive.has(u.id) || isPrivate(u.id)))) out.add(id);
    }
    if (out.size) for (const p of this.tree.persons.values()) p.mediaRefs = p.mediaRefs.filter((r) => !out.has(r.mediaId));
    this.photosLeftOut = out.size;
    this.ix = buildIndex(this.tree);
    const count = (fids: Id[] | undefined, of: (f: Family) => number) => (fids ?? []).reduce((n, fid) => n + of(whole.families.get(fid)!), 0);
    this.parentsInTree = (id) => count(wholeIx.parentFamilies.get(id), (f) => (f.fatherId ? 1 : 0) + (f.motherId ? 1 : 0));
    this.childrenInTree = (id) => count(wholeIx.partnerFamilies.get(id), (f) => f.children.length);
  }

  profile(id: Id): Profile {
    let p = this.profiles.get(id);
    if (!p) this.profiles.set(id, (p = buildProfile(this.tree, this.ix, id, { counts: false })!));
    return p;
  }
  person(id: Id): Person { return this.tree.persons.get(id)!; }
  name(id: Id): string {
    const n = this.person(id).names[0];
    return (n && [n.title, n.given, surnameText(n), n.suffix].filter(Boolean).join(" ")) || "(no name)";
  }

  /** Note that these people are named in a line. Gives the anchor to put on it: a new one, unless it has one. */
  mention(ids: Id[], anchor = `n${++this.anchors}`): string {
    for (const id of ids) {
      if (this.living === "none" && this.hidden.has(id)) continue;
      const p = this.profile(id), n = p.names[0];
      this.mentions.push({ id, anchor, given: n?.given || "(no name)", surname: n?.surname || "(no surname)", years: this.hidden.has(id) ? "" : p.person.years });
    }
    return anchor;
  }

  /** The numbers of these citations. Two that say the same get one number. */
  cite(ids: Id[] = []): number[] {
    const out = new Set<number>();
    for (const id of ids) {
      const c = this.tree.citations.get(id);
      if (!c) continue;
      const s = c.sourceId ? this.tree.sources.get(c.sourceId) : undefined, repo = s?.repositoryRefs[0];
      const text = this.parts.sourceTexts && c.text ? notePlain(c.text) : "";
      const src: ReportSource = {
        title: notePlain(s?.title ?? "") || t("(untitled source)"), ...(s?.author && { author: notePlain(s.author) }), ...(text && { text }),
        rest: [s?.pubInfo, c.page, dateText(c.date), repo && this.tree.repositories.get(repo.repositoryId)?.name].map((x) => notePlain(x ?? "")).filter(Boolean).join(". "),
      };
      const key = JSON.stringify(src);
      let n = this.numbers.get(key);
      if (!n) { n = this.sources.push(src); this.numbers.set(key, n); }
      out.add(n);
    }
    return [...out].sort((a, b) => a - b);
  }
  /** A profile's own source numbers, as this report's. */
  citesOf(p: Profile, ns: number[]): number[] { return this.cite(ns.map((n) => p.sources[n - 1]!.citationId)); }

  /** Their birth (or baptism) or death (or burial): the first of them with a date. open: not one that is marked private. */
  first(id: Id, which: "birth" | "death", open = false): Event | undefined {
    const refs = this.person(id).eventRefs;
    let some: { e: Event; r: EventRef } | undefined;
    for (const k of which === "birth" ? BIRTH : DEATH) for (const r of refs) {
      const e = r.role === "primary" ? this.tree.events.get(r.eventId) : undefined;
      if (e?.type !== k || (open && (e.private || r.private))) continue;
      if (dateText(e.date)) { this.refs.set(e, r); return e; }
      some ??= { e, r };
    }
    if (some) this.refs.set(some.e, some.r);
    return some?.e;
  }
  when(e: Event): Cell {
    const date = dateText(e.date), text = SHORT[e.type] ? say(SHORT[e.type]!, { date }).trim() : date.trim();
    return text ? [{ text }] : [];
  }
  where(e: Event): Cell { const text = placeChain(this.tree, e.placeId).join(", "); return text ? [{ text }] : []; }
  /** "1850–1925" */
  years(id: Id, open = false): string {
    if (this.hidden.has(id)) return "";
    const b = this.first(id, "birth", open), d = this.first(id, "death", open), y = (e?: Event) => String(yearIn(e?.date) ?? ""), text = d ? `${y(b)}–${y(d)}` : y(b);
    return text === "–" ? "" : text;
  }

  /** Birth (or baptism) or death (or burial), when and where, for a column of a table. */
  vital(id: Id, which: "birth" | "death", open = false): Cell {
    if (this.hidden.has(id)) return which === "birth" ? [{ text: t("not shown"), look: "soft" }] : [];
    const e = this.first(id, which, open);
    if (!e) return [];
    const [where] = this.where(e), when = this.when(e)[0]?.text ?? (where ? "" : which === "death" ? t("yes") : "");
    return [{ text: when, cites: this.cite([...e.citationIds, ...(this.refs.get(e)?.citationIds ?? [])]) }, { text: where?.text ?? "", look: "soft" as const }].filter((l) => l.text || l.cites?.length);
  }

  /** "Born 1850, Hill" and "Died 1925", a line each. */
  lived(id: Id): Cell {
    const say = (label: string, c: Cell): Cell => (c.length ? [{ text: `${label} ${c.map((l) => l.text).filter(Boolean).join(", ")}`, cites: c.flatMap((l) => l.cites ?? []) }] : []);
    return this.hidden.has(id) ? [{ text: t("not shown"), look: "soft" }] : [...say(t("Born"), this.vital(id, "birth")), ...say(t("Died"), this.vital(id, "death"))];
  }

  /** What happened to the couple: the events of this family, as one of them has them. */
  familyEvents(id: Id, fid: Id): ProfileEvent[] { return this.profile(id).events.filter((e) => e.kind === "family" && e.edit?.owner.id === fid); }
  aged(e: ProfileEvent): string { return e.age && /\d/.test(e.age) ? t("aged {age}", { age: e.age.replace(/^(\d+)y$/, "$1").replace(/^[A-Z]/, (c) => c.toLowerCase()) }) : ""; }

  /** One row per event: when, what, and the rest. */
  factRows(p: Profile, events: ProfileEvent[]): Cell[][] {
    return events.map((e) => {
      const age = e.type === "death" || e.type === "marriage" ? this.aged(e) : "";
      const lines: Line[] = [
        e.kind === "family" && e.relative ? t("with {name}", { name: this.name(e.relative.person.id) }) : "", e.whose?.length ? t("of {names}", { names: listOf(e.whose.map((x) => this.name(x.id))) }) : "", notePlain(e.description ?? ""), e.place ?? "", age, e.cause ? t("Cause: {cause}", { cause: notePlain(e.cause) }) : "", e.agency ? notePlain(e.agency) : "",
        ...e.attributes.map((a) => `${keptWord(a.type)}: ${notePlain(a.value)}`), ...partLines(e.people ?? []).map((x) => `${x.role}: ${x.people.map((y) => (y.person ? this.name(y.person.id) : y.name)).join(", ")}`),
      ].filter(Boolean).map((text) => ({ text }));
      for (const n of e.notes) { const text = notePlain(n.html); if (text) lines.push({ text, look: "soft" }); }
      return [[{ text: e.date }], [{ text: e.role ? `${e.label} (${lower(e.role)})` : e.label, look: "strong", cites: this.citesOf(p, e.cites) }], lines];
    });
  }

  portrait(id: Id): Picture | undefined {
    const r = portraitRef(this.tree, this.person(id));
    return r && { mediaId: r.mediaId, region: r.region };
  }
  isPicture(mediaId: Id): boolean { const m = this.tree.media.get(mediaId); return !!m?.path && (m.mime ?? "image/").startsWith("image/"); }

  notes(list: ProfileNote[]): Block[] { return list.filter((n) => notePlain(n.html)).map((n) => ({ kind: "note", html: n.html })); }

  /** What to say at the end about what is not there. photos: the report shows all of them, not only portraits. */
  leftOut(photos = true): string[] {
    const n = photos ? this.photosLeftOut : 0;
    return [
      ...(this.hidden.size ? [this.living === "names" ? t("Of living people, only the names are shown.") : t("Living people are not named.")] : []),
      ...(n ? [tn(n, "{n} photo that also shows a living person is left out.", "{n} photos that also show a living person are left out.")] : []),
    ];
  }
}

/** A photo's title, unless it is only a web address, the name of a file or a long number. */
export const caption = (title?: string) => (title && !/^\S*:\/\/|\.(jpe?g|png|gif|webp|tiff?|bmp|heic|pdf)$|^\S*\d{6}\S*$/i.test(title.trim()) ? title.trim() : "");

/** "A", "A and B", "A, B and C". */
export const listed = (xs: string[]) => listOf(xs);
