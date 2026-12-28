// Someone in a relative's file beside the same person in the tree: which facts
// are the same, which are missing here, and which differ. Another
// way of writing a name or a place is no difference, nor is a date that is only
// less exact than ours. Changes nothing.

import { t as t_ } from "./words";
import { asGregorian } from "./calendars";
import { dateText } from "./dates";
import { placeChain, type TreeIndex } from "./index-tree";
import { eventLabel, surnameText } from "./labels";
import { nameWord } from "./names";
import type { Annotated, Attribute, DatePart, DateValue, Event, EventRef, Family, Id, Media, MediaRef, Person, PersonName, Tree } from "./tree";

/**
 * same: nothing to do. adds: missing here, so it would come in. better: theirs
 * says the same, more exactly. differs: one of them is wrong, or both are true.
 * ours: only here.
 */
export type FactState = "same" | "adds" | "better" | "differs" | "ours";
export type Choice = "mine" | "theirs" | "both";
export interface FactRow { /** Stays the same while the file is here. */ key: string; what: string; theirs: string; mine: string; state: FactState; /** What can be chosen besides keeping ours. */ can?: Choice[];
  /** The event in the file, and the one here it was held against. */ from?: Id; at?: Id; /** Of a couple: their family in the file, and here. */ family?: [Id, Id]; /** A note, photo, source or detail. */ extra?: true }

type Fit = "same" | "coarser" | "finer" | "differs" | "theirs" | "ours" | "none";

const DAY = (p: DatePart, end: boolean) => p.y! * 372 + ((p.m ?? (end ? 12 : 1)) - 1) * 31 + (p.d ?? (end ? 31 : 1)) - 1;
/** First and last day it can be; `room`: years an "about" may be off. */
function span(d: DateValue): { lo: number; hi: number; exact: boolean } | undefined {
  const g = asGregorian(d), s = g.start;
  if (g.mod === "text" || !s?.y || s.bc) return undefined;
  const lo = DAY(s, false), hi = DAY(g.end?.y ? g.end : s, true), YEAR = 372;
  if (g.mod === "before" || g.mod === "to") return { lo: lo - 30 * YEAR, hi, exact: false };
  if (g.mod === "after" || g.mod === "from") return { lo, hi: hi + 30 * YEAR, exact: false };
  const loose = g.mod === "about" || g.mod === "estimated" || g.mod === "calculated" || !!g.quality;
  return loose ? { lo: lo - 5 * YEAR, hi: hi + 5 * YEAR, exact: false } : { lo, hi, exact: g.mod === "exact" };
}
/** Theirs held against ours. */
export function dateFit(theirs: DateValue | undefined, mine: DateValue | undefined): Fit {
  if (!theirs?.text && !theirs?.start) return mine?.text || mine?.start ? "ours" : "none";
  if (!mine?.text && !mine?.start) return "theirs";
  const a = span(theirs), b = span(mine);
  if (!a || !b) return dateText(theirs).toLowerCase() === dateText(mine).toLowerCase() ? "same" : a ? "finer" : b ? "coarser" : "differs";
  if (a.lo === b.lo && a.hi === b.hi) return "same";
  if (a.lo > b.hi || b.lo > a.hi) return "differs";
  return a.hi - a.lo < b.hi - b.lo ? "finer" : "coarser";
}

const part = (s: string) => s.split(/[\s-]+/).map(nameWord).filter(Boolean).join(" ");
/** The same place with more or less of what it lies in is the same. */
export function placeFit(theirs: string[], mine: string[]): Fit {
  const list = (l: string[]) => l.flatMap((x) => x.split(",")).map(part).filter(Boolean), a = list(theirs), b = list(mine);
  if (!a.length) return b.length ? "ours" : "none";
  if (!b.length) return "theirs";
  if (a[0] === b[0]) return "same";
  if (b.includes(a[0]!)) return "coarser";
  return a.includes(b[0]!) ? "finer" : "differs";
}
function textFit(theirs = "", mine = ""): Fit {
  const a = part(theirs), b = part(mine);
  return !a ? (b ? "ours" : "none") : !b ? "theirs" : a === b || b.includes(a) ? "same" : a.includes(b) ? "finer" : "differs";
}

export const kindOf = (e: Event) => (e.type === "christening" ? "baptism" : e.type === "custom" ? `custom ${part(e.customType ?? "")}` : e.type);
/** Happens once in a life, or once to a couple. */
export const ONCE = new Set(["birth", "baptism", "death", "burial", "cremation", "marriage", "divorce", "annulment"]);

/** Date, place, description and cause: theirs held against ours. */
export function factFits(file: Tree, tree: Tree, a: Event, b: Event): Fit[] {
  return [dateFit(a.date, b.date), placeFit(placeChain(file, a.placeId), placeChain(tree, b.placeId)), textFit(a.description, b.description), textFit(a.cause, b.cause)];
}
const stateOf = (f: Fit[]): FactState => (f.includes("differs") ? "differs" : f.includes("finer") ? "better" : f.includes("theirs") ? "adds" : "same");
const factText = (t: Tree, e: Event) => [dateText(e.date), placeChain(t, e.placeId).join(", "), e.description, e.cause].filter(Boolean).join(", ");
const own = (t: Tree, refs: EventRef[], role: string) => refs.flatMap((r) => { const e = r.role === role || r.role === "primary" ? t.events.get(r.eventId) : undefined; return e ? [e] : []; });

function eventRows(file: Tree, tree: Tree, theirs: Event[], mine: Event[], pre = "", label = "", family?: [Id, Id]): FactRow[] {
  const rows: FactRow[] = [], left = [...mine];
  const row = (key: string, a: Event | undefined, b: Event | undefined, state: FactState) => {
    const text = { theirs: a ? factText(file, a) : "", mine: b ? factText(tree, b) : "" };
    if (!text.theirs && !text.mine && state !== "adds") return;
    rows.push({ key: pre + key, what: eventLabel((b ?? a)!) + label, ...text, state, ...(a && { from: a.id }), ...(b && { at: b.id }), ...(family && { family }), ...((state === "differs" || state === "better") && { can: ["mine", "theirs", "both"] as Choice[] }) });
  };
  for (const a of theirs) {
    const kind = kindOf(a), once = ONCE.has(kind), text = factText(file, a), same = left.filter((b) => kindOf(b) === kind);
    // a birth with nothing about it says nothing; a death does: they are not living
    if (!text && kind !== "death") continue;
    const judged = same.map((b) => ({ b, state: stateOf(factFits(file, tree, a, b)) }));
    const rank = ["same", "adds", "better", "differs"], best = judged.sort((x, y) => rank.indexOf(x.state) - rank.indexOf(y.state))[0];
    if (best && (best.state !== "differs" || once)) { left.splice(left.indexOf(best.b), 1); row(once ? kind : `${kind}:${a.id}`, a, best.b, best.state); }
    // a second birth in the file: the first was held against ours
    else if (!(once && rows.some((r) => r.key === pre + kind))) row(once ? kind : `${kind}:${a.id}`, a, undefined, "adds");
    else row(`${kind}:${a.id}`, a, undefined, "adds");
  }
  for (const b of left) row(`ours:${b.id}`, undefined, b, "ours");
  return rows;
}

const nameText = (n: PersonName | undefined) => (n ? [n.given, surnameText(n)].filter(Boolean).join(" ") : "");
const stem = (w: string) => w.replace(/(?<=.{2})(?:sen|s?dtr)$/, "~");
/** `married`: surnames of their husbands, in either tree. */
function nameRow(a: Person, b: Person, married: string[]): FactRow | undefined {
  const theirs = nameText(a.names[0]), mine = nameText(b.names[0]);
  if (!theirs) return mine ? { key: "name", what: t_("Name"), theirs, mine, state: "ours" } : undefined;
  if (!mine) return { key: "name", what: t_("Name"), theirs, mine, state: "adds" };
  const words = (n: PersonName) => ({ given: part(n.given).split(" ").filter(Boolean), sur: part(surnameText(n)).split(" ").filter(Boolean).map(stem) });
  const x = words(a.names[0]!);
  const has = (all: string[], some: string[]) => some.every((w) => all.includes(w));
  let state: FactState = "differs";
  // the same as any of the names here: a married name that is known already
  for (const n of b.names) {
    const y = words(n);
    if (has(y.given, x.given) && has(y.sur, x.sur)) { state = "same"; break; }
    if (n === b.names[0] && has(x.given, y.given) && has(x.sur, y.sur)) state = "better";
  }
  // a wife under her husband's name in the file is no other name than her own here
  if (state === "differs" && a.sex === "F" && has(words(b.names[0]!).given, x.given) && married.some((m) => has(part(m).split(" ").map(stem), x.sur))) state = "same";
  return { key: "name", what: t_("Name"), theirs, mine, state, ...(state !== "same" && { can: ["mine", "theirs", "both"] as Choice[] }) };
}

const husbands = (t: Tree, ix: TreeIndex, id: Id) => (ix.partnerFamilies.get(id) ?? []).flatMap((i) => {
  const f = t.families.get(i), o = t.persons.get((f?.fatherId === id ? f.motherId : f?.fatherId) ?? "")?.names[0];
  return o && surnameText(o) ? [surnameText(o)] : [];
});

const nameWords = (n: PersonName) => ({ given: part(n.given).split(" ").filter(Boolean), sur: part(surnameText(n)).split(" ").filter(Boolean).map(stem) });
/** Whether everything in theirs is in ours. */
function sameName(theirs: PersonName, mine: PersonName) { const a = nameWords(theirs), b = nameWords(mine); return a.given.every((w) => b.given.includes(w)) && a.sur.every((w) => b.sur.includes(w)); }

/** A photo that came with the file or is on the web, not only the name of one on someone else's computer. */
export const usableMedia = (m: Media | undefined): boolean => !!m && (!!m.path || /^https?:/i.test(m.originalPath));
const plain = (s: string | undefined) => (s ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
/** What hangs on a record in the file and not on the same one here. `photos`: files that are here too. */
export function missingExtras(file: Tree, tree: Tree, a: Annotated, b: Annotated, photos: ReadonlyMap<Id, Id>): { noteIds: Id[]; citationIds: Id[]; mediaRefs: MediaRef[]; attributes: Attribute[] } {
  const text = (t: Tree, id: Id) => plain(t.notes.get(id)?.text).toLowerCase(), cited = (t: Tree, id: Id) => { const c = t.citations.get(id); return c ? `${plain(t.sources.get(c.sourceId ?? "")?.title)}|${plain(c.page)}`.toLowerCase() : ""; };
  const notes = new Set(a.noteIds.length ? b.noteIds.map((id) => text(tree, id)) : []), cites = new Set(a.citationIds.length ? b.citationIds.map((id) => cited(tree, id)) : []);
  const media = new Set(b.mediaRefs.map((m) => m.mediaId)), web = new Set(b.mediaRefs.map((m) => tree.media.get(m.mediaId)?.originalPath));
  const attr = (x: Attribute) => `${x.type}|${plain(x.value)}`.toLowerCase(), attrs = new Set(b.attributes?.map(attr));
  return {
    noteIds: a.noteIds.filter((id) => { const s = text(file, id); return !!s && !notes.has(s); }),
    citationIds: a.citationIds.filter((id) => { const s = cited(file, id); return s.length > 1 && !cites.has(s); }),
    mediaRefs: a.mediaRefs.filter(({ mediaId }) => { const m = file.media.get(mediaId); return usableMedia(m) && !media.has(photos.get(mediaId) ?? "") && !(!m!.path && web.has(m!.originalPath)); }),
    attributes: (a.attributes ?? []).filter((x) => x.value && !attrs.has(attr(x))),
  };
}
const short = (s: string) => (s.length > 200 ? `${s.slice(0, 199)}…` : s);

/** Everything about someone, theirs beside ours. `to`: who in the file is who here. */
export function compareFacts(file: Tree, fileIx: TreeIndex, tree: Tree, treeIx: TreeIndex, a: Id, b: Id, to: ReadonlyMap<Id, Id>, photos: ReadonlyMap<Id, Id> = new Map()): FactRow[] {
  const x = file.persons.get(a), y = tree.persons.get(b);
  if (!x || !y) return [];
  const rows: FactRow[] = [], name = nameRow(x, y, [...husbands(file, fileIx, a), ...husbands(tree, treeIx, b)]);
  if (name) rows.push(name);
  x.names.forEach((n, i) => { if (i && nameText(n) && !y.names.some((m) => sameName(n, m))) rows.push({ key: `name:${i}`, what: n.type === "married" ? t_("Married name") : t_("Other name"), theirs: nameText(n), mine: "", state: "adds" }); });
  const SEX = { M: t_("Male"), F: t_("Female"), X: t_("Other"), U: "" };
  if (x.sex !== y.sex && x.sex !== "U") rows.push({ key: "sex", what: t_("Sex"), theirs: SEX[x.sex], mine: SEX[y.sex], state: y.sex === "U" ? "adds" : "differs", ...(y.sex !== "U" && { can: ["mine", "theirs"] as Choice[] }) });
  rows.push(...eventRows(file, tree, own(file, x.eventRefs, "primary"), own(tree, y.eventRefs, "primary")));

  const m = missingExtras(file, tree, x, y, photos), more = (key: string, what: string, theirs: string) => rows.push({ key, what, theirs: short(theirs), mine: "", state: "adds", extra: true });
  m.attributes.forEach((e, i) => more(`detail:${i}:${e.type}`, e.type, e.value));
  for (const id of m.noteIds) more(`note:${id}`, t_("Note"), plain(file.notes.get(id)?.text));
  for (const { mediaId: id } of m.mediaRefs) { const p = file.media.get(id)!; more(`photo:${id}`, t_("Photo or document"), p.title || p.originalPath.split(/[\\/]/).at(-1)!); }
  for (const id of m.citationIds) { const c = file.citations.get(id)!; more(`source:${id}`, t_("Source"), [file.sources.get(c.sourceId ?? "")?.title, c.page].filter(Boolean).join(", ")); }

  // another father or mother than here; those who are only missing here come in with the people
  const up = (t: Tree, ix: TreeIndex, p: Person) => t.families.get(p.preferredParentFamilyId ?? ix.parentFamilies.get(p.id)?.[0] ?? "");
  const theirUp = up(file, fileIx, x), allUp = new Set((treeIx.parentFamilies.get(b) ?? []).flatMap((id) => { const f = tree.families.get(id); return [f?.fatherId, f?.motherId]; })), ourUp = up(tree, treeIx, y);
  for (const [side, what] of [["fatherId", t_("Father")], ["motherId", t_("Mother")]] as const) {
    const p = theirUp?.[side], other = side === "fatherId" ? "motherId" : "fatherId", partner = to.get(theirUp?.[other] ?? "");
    // the couple can stand the other way round here
    const q = ourUp?.[side] && ourUp[side] === partner ? ourUp[other] : ourUp?.[side];
    if (!p || !q || allUp.has(to.get(p) ?? "")) continue;
    const theirs = nameText(file.persons.get(p)?.names[0]), mine = nameText(tree.persons.get(q)?.names[0]);
    if (theirs && mine) rows.push({ key: side, what, theirs, mine, state: "differs", can: ["mine", "both"] });
  }
  // what a couple has together, once: with the one of them that is first in the file's family
  for (const id of fileIx.partnerFamilies.get(a) ?? []) {
    const f = file.families.get(id), other = f?.fatherId === a ? f.motherId : undefined, z = other && to.get(other);
    if (!f || !z) continue;
    const g = (treeIx.partnerFamilies.get(b) ?? []).map((i) => tree.families.get(i)).find((h): h is Family => !!h && (h.fatherId === z || h.motherId === z));
    if (g) rows.push(...eventRows(file, tree, own(file, f.eventRefs, "family"), own(tree, g.eventRefs, "family"), `${id} `, ` with ${nameText(tree.persons.get(z)?.names[0]) || t_("someone without a name")}`, [f.id, g.id]));
  }
  return rows;
}
