// Many suggestions approved together, as one change. Only what is clear goes
// in as it was suggested; whatever someone should decide (which couple, which
// place, is it perhaps someone who is here already) is left out, with the reason.

import { asEnglish, writing } from "./writing";
import { t as t_, didN } from "./words";
import { alikeIndex, alikePeople, type AlikeIndex } from "./alike";
import { parseDateInput } from "./date-input";
import { EditError, run, Tx, type Change, type EditCommand } from "./edit";
import type { FamilyGraph } from "./index";
import { placeChain, type TreeIndex } from "./index-tree";
import type { ScanCommand } from "./scan";
import type { CiteInput, CiteTarget } from "./sources";
import { suggestedCite, type Suggestion } from "./suggest";
import { newId, type DateValue, type Event, type Family, type Id, type Person, type Place, type Source, type Tree } from "./tree";

/** One that has to be opened by itself. */
export interface NeedsLook { id: Id; why: string }
export interface ManyApproved {
  change: Change;
  /** Those that are in it, and the places that are new with each. */ ready: { id: Id; newPlaces: string[] }[];
  look: NeedsLook[];
}
/** What each photo or scan is in the tree, or will be; throws when it is gone. */
export type FileOf = (s: Suggestion) => ScanCommand["media"];

/** Why it can't go with the others. */
class Look extends Error {}
const look = (why: string): never => { throw new Look(why); };

/** Every place by how it is written, and where to look for ones like it. */
export function placeNames(t: Tree): Map<string, Id> {
  const out = new Map<string, Id>();
  for (const id of t.places.keys()) { const k = placeChain(t, id).join(", ").toLowerCase(); if (!out.has(k)) out.set(k, id); }
  return out;
}

export function approveMany(t: Tree, ix: TreeIndex, g: FamilyGraph, asked: Suggestion[], fileOf: FileOf): ManyApproved {
  const left = new Map<Id, string>(), names = placeNames(t);
  let alike: AlikeIndex | undefined;
  // one that turns out not to work is left out, and the rest is done anew without it
  for (;;) {
    const w = { tx: new Tx(t, ix), g, alike: () => (alike ??= alikeIndex(g)), places: new Map(names), facts: new Map<string, string>(), people: new Set<string>(), made: [] as string[], fileOf };
    const ready: ManyApproved["ready"] = [];
    let failed = false;
    for (const s of asked) {
      if (left.has(s.id)) continue;
      w.made = [];
      try { asEnglish(() => run(w.tx, commandFor(w, s))); ready.push({ id: s.id, newPlaces: w.made }); } catch (e) {
        if (!(e instanceof Look) && !(e instanceof EditError)) throw e;
        left.set(s.id, whyNot(t, ix, w, s) ?? e.message); failed = true;
        break;
      }
    }
    if (failed) continue;
    const by = [...new Set(asked.filter((s) => !left.has(s.id)).map((s) => s.by.name))], n = ready.length;
    const label = didN(n, "Approved {n} suggestion by {whose}", "Approved {n} suggestions by {whose}", { whose: by.length > 3 ? didN(by.length, "{n} person", "{n} people") : by.join(" and ") });
    return { change: { label, ops: w.tx.ops() }, ready, look: asked.flatMap((s) => (left.has(s.id) ? [{ id: s.id, why: left.get(s.id)! }] : [])) };
  }
}

/** Why one can't be done, in the language of whoever approves. */
function whyNot(t: Tree, ix: TreeIndex, w: Work, s: Suggestion): string | undefined {
  if (writing().pack) try { const x = { ...w, tx: new Tx(t, ix), facts: new Map(w.facts), people: new Set(w.people), made: [] }; run(x.tx, commandFor(x, s)); } catch (e) { if (e instanceof Look || e instanceof EditError) return e.message; }
  return undefined;
}

interface Work { tx: Tx; g: FamilyGraph; alike: () => AlikeIndex; places: Map<string, Id>; /** What was said about each fact. */ facts: Map<string, string>; /** The new people. */ people: Set<string>; made: string[]; fileOf: FileOf }

function commandFor(w: Work, s: Suggestion): EditCommand {
  const p = w.tx.peek<Person>("persons", s.personId) ?? look(t_("This person is no longer in the tree."));
  if (s.kind === "other") look(t_("This has to be changed by hand."));
  const cites = s.source ? [citeFor(w.tx, s)] : [], command = s.kind === "photo" ? undefined : factFor(w, s, p, cites);
  if (!s.file) return command ?? look(t_("The photo is missing."));
  const media = w.fileOf(s), title = s.kind === "photo" ? s.title : [cites[0] && titleOf(w.tx, s), s.source?.page].filter(Boolean).join(", ").slice(0, 300);
  return { cmd: "with.scan", command, personId: s.personId, media: media.file ? { ...media, title, ...(s.kind === "photo" && { date: s.date }) } : media, cites, picture: s.kind === "photo" };
}
const titleOf = (tx: Tx, s: Suggestion) => (s.source?.id ? tx.peek<Source>("sources", s.source.id)?.title : s.source?.title);

/** A source with that title is the one that is meant, also when nothing was said of its author. */
function citeFor(tx: Tx, s: Suggestion): CiteInput {
  const src = s.source!, cite = suggestedCite(src);
  readable(src.date);
  if (src.id) return tx.peek("sources", src.id) ? cite : look(t_("The source is no longer in the tree."));
  const there = tx.all<Source>("sources").find((x) => x.title === src.title && (!src.author || x.author === src.author));
  return there ? { ...cite, source: { id: there.id } } : cite;
}

function factFor(w: Work, s: Suggestion, p: Person, cites: CiteInput[]): EditCommand {
  const owner = { kind: "person" as const, id: p.id };
  /** Two that say different things about the same: someone has to choose. */
  const once = (fact: string, said: unknown) => {
    const key = `${p.id}:${fact}`, now = JSON.stringify(said).toLowerCase(), was = w.facts.get(key);
    if (was !== undefined && was !== now) look(t_("Another one here says something else about the same."));
    w.facts.set(key, now);
  };
  if (s.kind === "source") {
    const target: CiteTarget = s.fact === "name" ? { ...owner, nameIndex: 0 } : s.fact ? { kind: "event", id: s.fact } : owner;
    if (target.kind === "event" && !w.tx.peek("events", target.id)) look(t_("The fact is no longer in the tree."));
    return { cmd: "citation.save", target, ...cites[0]! };
  }
  if (s.kind === "name") {
    const n = p.names[0], said = (s.surname ?? "").trim(), now = n?.surnames.map((x) => [x.prefix, x.name].filter(Boolean).join(" ")).join(" ") ?? "";
    if (said && said !== now && (n?.surnames.length ?? 0) > 1) look(t_("They have more than one surname."));
    once("name", [s.given, s.surname]);
    const surnames = !said || said === now ? n?.surnames ?? [] : [{ ...n?.surnames[0], prefix: undefined, name: said }];
    const names = p.names.map((x, index) => ({ ...x, index, date: undefined, ...(index === 0 && { given: s.given ?? x.given, surnames }) }));
    const command: EditCommand = { cmd: "person.update", personId: p.id, names };
    return cites.length ? { cmd: "batch", commands: [command, { cmd: "citation.save", target: { ...owner, nameIndex: 0 }, ...cites[0]! }] } : command;
  }
  if (s.kind === "relative") return relativeFor(w, s, p, cites);
  const type = s.kind === "death" ? "death" : "birth", date = type === "death" ? s.deathDate : s.birthDate, place = type === "death" ? s.deathPlace : s.birthPlace;
  readable(date);
  once(type, [date, place]);
  const eventId = p.eventRefs.find((r) => r.role === "primary" && w.tx.peek<Event>("events", r.eventId)?.type === type)?.eventId;
  const was = eventId && w.tx.peek<Event>("events", eventId)?.date;
  if (date && was && exactness(parseDateInput(date).value) < exactness(was)) look(t_("The date is less exact than the one in the tree."));
  return { cmd: "event.save", owner, type, ...(eventId && { eventId }), ...(date && { date }), ...(place && { place: { id: placeFor(w, place) } }), ...(cites.length && { cites }) };
}

/** A day says more than a month or a year, and a year more than "about" one. */
const exactness = (d: DateValue | undefined) => (!d?.start ? 0 : (d.start.d ? 3 : d.start.m ? 2 : 1) - (d.mod !== "exact" || d.quality ? 0.5 : 0));
function readable(date: string | undefined) { if (date && !parseDateInput(date).understood) look(t_("The date “{date}” can't be read.", { date: date.slice(0, 60) })); }

/** The place written just so, or a new one where it is clear what it lies in. */
function placeFor(w: Work, text: string): Id {
  const parts = text.split(",").map((x) => x.trim()).filter(Boolean), key = parts.join(", ").toLowerCase(), there = w.places.get(key);
  if (there) return there;
  const words = key.split(/[\s,]+/).filter(Boolean), like = [...w.places.keys()].find((k) => words.every((x) => k.includes(x)));
  if (like) look(t_("The place “{text}” may be one that is in the tree under a longer name.", { text: text.slice(0, 100) }));
  const rest = parts.slice(1).join(", ").toLowerCase(), parent = rest ? w.places.get(rest) : undefined;
  if (!parts.length || (rest && !parent)) look(t_("The place “{text}” is not in the tree, nor what it lies in.", { text: text.slice(0, 100) }));
  const pl = w.tx.create<Place>("places", { id: newId(), name: parts[0]!.slice(0, 300), enclosedBy: parent ? [{ placeId: parent }] : [], noteIds: [], citationIds: [], mediaRefs: [] });
  w.places.set(key, pl.id); w.made.push(parts.join(", "));
  return pl.id;
}

const year = (text: string | undefined) => { const d = text ? parseDateInput(text) : undefined, m = d && /\d{3,4}/.exec(text!); return m ? Number(m[0]) : undefined; };
function relativeFor(w: Work, s: Suggestion, p: Person, cites: CiteInput[]): EditCommand {
  const as = s.as!, sex = s.sex ?? "U", given = s.given ?? "", surname = s.surname ?? "", who = `${given} ${surname}`.trim().toLowerCase();
  readable(s.birthDate); readable(s.deathDate);
  // someone who is here already, or is made by another one of these
  if (w.people.has(who)) look(t_("Another one here adds someone with the same name: it may be the same person."));
  const { likely, named } = alikePeople(w.g, w.alike(), { given, surname, sex, born: year(s.birthDate), bornAbout: !/^\s*(\d+\s+\w+\s+)?\d{3,4}\s*$/.test(s.birthDate ?? ""), died: year(s.deathDate), anchorId: p.id, as });
  const like = w.g.persons.get((likely[0] ?? named[0])?.id ?? "");
  if (like) look((like.birth ? t_("It may be {list} ({birth}), who is in the tree already.", { list: [like.given, like.surname].filter(Boolean).join(" "), birth: like.birth }) : t_("It may be {list}, who is in the tree already.", { list: [like.given, like.surname].filter(Boolean).join(" ") })));
  const families = w.tx.familiesOf(p.id, as === "partner" || as === "child" ? "partner" : "child").map((id) => w.tx.peek<Family>("families", id)!);
  if (as === "partner" && families.length) look(t_("They have a partner or children already: choose how this one belongs."));
  if (families.length > 1) look(as === "child" ? t_("They have had more than one partner: choose the other parent.") : t_("They have more than one set of parents: choose which."));
  if (as === "parent" && families[0]) {
    const f = families[0], father = f.fatherId, mother = f.motherId;
    if ((father && mother) || (sex === "F" ? mother : sex === "M" ? father : father ?? mother)) look(t_("They have such a parent in the tree already."));
  }
  w.people.add(who);
  const birthPlace = s.birthPlace && { id: placeFor(w, s.birthPlace) }, deathPlace = s.deathPlace && { id: placeFor(w, s.deathPlace) };
  // as in the window for one: parents of someone long ago have died
  const anchor = w.g.persons.get(p.id), born = year(anchor?.birth), dead = !!s.dead || (as === "parent" && (!!anchor?.deceased || (!!born && born < 1945)));
  return {
    cmd: "person.add", relative: { personId: p.id, as },
    person: { given, surname, sex, ...(s.birthDate && { birthDate: s.birthDate }), ...(birthPlace && { birthPlace }), ...(s.deathDate && { deathDate: s.deathDate }), ...(deathPlace && { deathPlace }),
      ...(dead && !s.deathDate && !deathPlace && { living: false }), ...(cites.length && { cites }) },
  };
}
