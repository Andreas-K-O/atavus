// Bringing in what a file adds to the tree: the new
// people who were not left out, linked to those who are here, and what is
// missing on those. Where something differs ours stays, unless the user chose
// otherwise. Gives one change, so that all of it is one undo; saves nothing.

import { listOf } from "./join";
import { t as t_, did, didN } from "./words";
import { noAnswers, otherParents, whoComes, type AsideAnswers, type AsideWork } from "./aside";
import { Tx, type Change } from "./edit";
import { placeChain, type TreeIndex } from "./index-tree";
import { factFits, kindOf, ONCE, missingExtras, usableMedia, type FactRow } from "./match-facts";
import { surnameText } from "./labels";
import { mediaPath } from "./media-edit";
import { mapRefs } from "./refs";
import { newId, type Annotated, type ChildRef, type Citation, type Collection, type DateValue, type Event, type EventRef, type Family, type Id, type Media, type Person, type Place, type Repository, type Source, type Tree } from "./tree";

export interface BringOptions {
  /** Name of the file, for the history. */ file: string;
  /** Title of the source that is put on all of it; none when left out. */ source?: string;
  /** When the file was read. */ date?: DateValue;
  /** Ids given out before, so that working it out again gives the same ones. */ ids?: Map<string, Id>;
}
export interface BringReport {
  people: number; /** New couples and families. */ families: number;
  /** People who were here and got a parent, partner or child. */ linked: number;
  /** Of people who were here: facts added, and facts replaced by theirs. */ facts: number; changed: number;
  notes: number; photos: number; sources: number; places: number;
  /** People left out: may be here and not answered yet, and all others. */ waiting: number; left: number;
  /** Photos that are only named in the file. */ noPhoto: number;
  /** Sentences about links that were not made. */ not: string[];
}
export interface Brought { change: Change; report: BringReport; /** New people: in the file, and here. */ pairs: [Id, Id][]; /** Files to copy: where they are in the file's folder, and where they belong here. */ media: { from: string; to: string }[] }

const norm = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const empty = (d: DateValue | undefined) => !d?.text && !d?.start;

export function bringIn(w: AsideWork, t: Tree, ix: TreeIndex, answers: AsideAnswers = noAnswers(), opts: BringOptions): Brought {
  const { file, fileIx, to } = w, tx = new Tx(t, ix), { comes } = whoComes(w, answers), { no, both, wait } = otherParents(w, answers.choices);
  const report: BringReport = { people: 0, families: 0, linked: 0, facts: 0, changed: 0, notes: 0, photos: 0, sources: 0, places: 0, waiting: new Set(w.match.look.map((p) => p.a)).size, left: 0, noPhoto: 0, not: [] };
  report.left = w.match.fresh.length + w.match.loose.length - comes.size;
  const ids = opts.ids ?? new Map<string, Id>(), done = new Map<string, Id>(), media: Brought["media"] = [], pairs: Brought["pairs"] = [], lost = new Set<Id>(), linked = new Set<Id>();
  /** Marks that are taken here: two records can't have the same one. */
  const uids = new Set([...t.persons.values(), ...t.families.values()].flatMap((x) => x.uid ?? []));
  /** Its own id when that is free here: undone and brought in again it is the same record. */
  const idOf = (c: Collection, id: Id): Id => {
    const k = `${c}:${id}`;
    if (!ids.has(k)) ids.set(k, t[c].has(id) ? newId() : id);
    return ids.get(k)!;
  };
  const pid = (id: Id | undefined) => (id === undefined ? undefined : to.get(id) ?? (comes.has(id) ? idOf("persons", id) : undefined));

  // ---------- records that others point at, each copied once, when it is needed
  let places: Map<string, Id> | undefined, sources: Map<string, Id> | undefined, repositories: Map<string, Id> | undefined;
  const placeKey = (x: Tree, id: Id) => placeChain(x, id).map(norm).join(", ");
  const same = (c: Collection, id: Id): Id | undefined => {
    if (c === "places") {
      places ??= new Map([...t.places.keys()].reverse().map((p) => [placeKey(t, p), p]));
      return places.get(placeKey(file, id));
    }
    if (c === "sources") {
      sources ??= new Map([...t.sources.values()].reverse().map((s) => [norm(s.title), s.id]));
      const title = norm(file.sources.get(id)!.title);
      return title ? sources.get(title) : undefined;
    }
    if (c === "repositories") {
      repositories ??= new Map([...t.repositories.values()].reverse().map((r) => [norm(r.name), r.id]));
      const name = norm(file.repositories.get(id)!.name);
      return name ? repositories.get(name) : undefined;
    }
    if (c === "media") return w.photos.get(id);
    // from a copy of this very tree
    if (c === "notes") return t.notes.get(id)?.text === file.notes.get(id)!.text ? id : undefined;
    if (c === "citations") { const a = t.citations.get(id), b = file.citations.get(id)!; return a && a.page === b.page && a.text === b.text && norm(t.sources.get(a.sourceId ?? "")?.title) === norm(file.sources.get(b.sourceId ?? "")?.title) ? id : undefined; }
    return undefined;
  };
  const need = (c: Collection, id: Id): Id => {
    if (c === "persons" || c === "families") return done.get(`${c}:${id}`) ?? pid(id) ?? id;
    const k = `${c}:${id}`, had = done.get(k);
    if (had) return had;
    const there = same(c, id);
    if (there) { done.set(k, there); return there; }
    const made = idOf(c, id);
    done.set(k, made); // before what it points at: a place can't go round for ever
    const x = copy<Media | Source | Place | Citation | Repository | Event>(c, id, made);
    tx.create(c, x);
    if (c === "sources") report.sources++;
    if (c === "places") report.places++;
    if (c === "notes") report.notes++;
    if (c === "media") { report.photos++; const m = x as Media; if (m.path) { const to = mediaPath(made, /\.(\w+)$/.exec(m.path)?.[1] ?? "bin"); media.push({ from: m.path, to }); m.path = to; } }
    return made;
  };
  /** Only photos that came with the file, or are on the web. */
  const own = <T extends Partial<Annotated>>(x: T): T => {
    if (x.mediaRefs) x.mediaRefs = x.mediaRefs.filter((m) => { const y = file.media.get(m.mediaId), ok = !!y && usableMedia(y); if (y && !ok) lost.add(y.id); return ok; });
    return x;
  };
  function copy<T extends { id: Id }>(c: Collection, id: Id, as: Id): T {
    const x = own(structuredClone(file[c].get(id)!) as T & Partial<Annotated> & { ref?: string });
    x.id = as;
    delete x.ref; // numbers of another tree
    mapRefs(c, x, (target, i) => need(target, i));
    return x;
  }
  /** A small thing that carries links of its own, such as a name. */
  const mapped = <T extends object>(x: T): T => { const p = own({ names: [], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [], ...structuredClone(x) } as unknown as Person); mapRefs("persons", p, need); return p as unknown as T; };
  const part = <K extends "names" | "eventRefs" | "noteIds" | "citationIds" | "mediaRefs" | "attributes" | "links">(k: K, x: Person[K]): NonNullable<Person[K]> => mapped({ [k]: x } as object as Person)[k]!;

  // ---------- the file itself as a source
  let mark: Id | undefined;
  const cite = (x: { citationIds?: Id[] }) => {
    if (!opts.source) return;
    if (!mark) {
      const s = [...t.sources.values()].find((y) => norm(y.title) === norm(opts.source));
      const c = s && [...t.citations.values()].find((y) => y.sourceId === s.id && !y.page && y.date?.text === opts.date?.text);
      const sourceId = s?.id ?? ids.get("mark:source") ?? newId();
      mark = c?.id ?? ids.get("mark:citation") ?? newId();
      ids.set("mark:source", sourceId); ids.set("mark:citation", mark);
      const rest = () => ({ noteIds: [], citationIds: [], mediaRefs: [] });
      if (!s) { tx.create<Source>("sources", { id: sourceId, title: opts.source, repositoryRefs: [], ...rest() }); report.sources++; }
      if (!c) tx.create<Citation>("citations", { id: mark, sourceId, ...(opts.date && { date: opts.date }), ...rest() });
    }
    x.citationIds = [...new Set([...(x.citationIds ?? []), mark])];
  };

  // ---------- facts
  /** The event here for one in the file; made when there is none yet. */
  const event = (id: Id, always = false): Id => {
    const had = done.has(`events:${id}`), at = need("events", id);
    if (!had) { const e = tx.get<Event>("events", at); if (always || !e.citationIds.length) cite(e); }
    return at;
  };
  const refOf = (r: EventRef): EventRef => { event(r.eventId); return part("eventRefs", [r])[0]!; };
  const blank = (id: Id) => { const e = file.events.get(id); return !e || (e.type !== "death" && empty(e.date) && !e.placeId && !e.description && !e.cause && !e.noteIds.length && !e.citationIds.length && !e.mediaRefs.some((m) => usableMedia(file.media.get(m.mediaId)))); };
  /** Notes, photos and the like that are not here yet. */
  const extras = (from: Annotated, into: Annotated, sourcesToo: boolean) => {
    const m = missingExtras(file, t, from, into, w.photos);
    if (!sourcesToo) m.citationIds = into.citationIds.length ? [] : [...from.citationIds];
    into.noteIds.push(...part("noteIds", m.noteIds));
    into.mediaRefs.push(...part("mediaRefs", m.mediaRefs));
    into.citationIds.push(...part("citationIds", m.citationIds));
    if (m.attributes.length) into.attributes = [...(into.attributes ?? []), ...part("attributes", m.attributes)];
    return m.attributes.length;
  };
  const fact = (owner: () => { eventRefs: EventRef[] }, refs: EventRef[], r: FactRow, choice: string) => {
    const from = file.events.get(r.from!)!, ref = refs.find((x) => x.eventId === r.from)!;
    const theirs = r.state === "differs" || r.state === "better";
    if (!r.at || (theirs && choice === "both")) {
      event(from.id, true);
      owner().eventRefs.push(refOf(ref));
      report.facts++;
      return;
    }
    if (theirs && choice === "mine") return;
    done.set(`events:${from.id}`, r.at);
    if (r.state === "same") {
      const e = tx.peek<Event>("events", r.at)!, m = missingExtras(file, t, from, e, w.photos);
      if (!m.noteIds.length && !m.mediaRefs.length && !m.attributes.length && (e.citationIds.length || !from.citationIds.length)) return;
    }
    const e = tx.get<Event>("events", r.at);
    const [date, place, text, cause] = factFits(file, t, from, e), take = (f: string) => f === "theirs" || (theirs && (f === "differs" || f === "finer"));
    if (take(date!)) e.date = structuredClone(from.date);
    if (take(place!)) e.placeId = need("places", from.placeId!);
    if (take(text!)) e.description = from.description;
    if (take(cause!)) e.cause = from.cause;
    extras(from, e, theirs || r.state === "adds");
    if (theirs || r.state === "adds") { cite(e); if (theirs) report.changed++; else report.facts++; }
  };

  // ---------- new people
  for (const id of comes) {
    const p = file.persons.get(id)!, x = own(structuredClone(p)), as = pid(id)!;
    const refs = x.eventRefs.filter((r) => r.role === "primary" && !blank(r.eventId));
    x.eventRefs = [];
    delete x.ref; delete x.preferredParentFamilyId; delete x.familyOrder; delete x.links;
    x.id = as;
    if (x.uid && uids.has(x.uid)) delete x.uid;
    mapRefs("persons", x, need);
    x.eventRefs = refs.map(refOf);
    cite(x);
    tx.create<Person>("persons", x);
    pairs.push([id, as]);
    report.people++;
  }

  // ---------- people who are here
  for (const [a, b] of to) {
    const rows = w.facts.get(a) ?? [], x = file.persons.get(a)!, choice = (r: FactRow) => answers.choices[`${a} ${r.key}`] ?? "mine";
    let y: Person | undefined;
    const me = () => (y ??= tx.get<Person>("persons", b));
    for (const r of rows) {
      const c = choice(r), wants = r.state === "adds" || ((r.state === "differs" || r.state === "better") && c !== "mine");
      if (r.from && r.family) fact(() => tx.get<Family>("families", r.family![1]), file.families.get(r.family[0])!.eventRefs, r, c);
      else if (r.from) { if (r.at || wants) fact(me, x.eventRefs, r, c); }
      else if (!wants) continue;
      else if (r.key === "sex") { me().sex = x.sex; if (r.state === "adds") report.facts++; else report.changed++; }
      else if (r.key === "name" || r.key.startsWith("name:")) {
        const n = part("names", [x.names[Number(r.key.slice(5)) || 0]!])[0]!, p = me();
        cite(n);
        if (r.key === "name" && c === "theirs") { const o = p.names[0]!; o.given = n.given; o.surnames = n.surnames; o.citationIds = [...new Set([...(o.citationIds ?? []), ...(n.citationIds ?? [])])]; report.changed++; }
        else {
          if (r.key === "name" && r.state === "adds" && p.names[0] && !p.names[0].given && !p.names[0].surnames.some((s) => s.name)) p.names[0] = n;
          else p.names.push(r.key === "name" && (!n.type || n.type === "birth") && p.names.length ? { ...n, type: "aka" } : n);
          report.facts++;
        }
      }
    }
    if (rows.some((r) => r.extra)) report.facts += extras(x, me(), true);
  }

  // ---------- families
  const parents = new Map<Id, Set<Id>>();
  const isParent = (p: Id, child: Id) => { const s = parents.get(child); if (s) s.add(p); else parents.set(child, new Set([p])); };
  for (const f of t.families.values()) for (const p of [f.fatherId, f.motherId]) if (p) for (const ch of f.children) isParent(p, ch.personId);
  /** Would someone be their own ancestor? */
  const loops = (p: Id, child: Id) => { const all = [p], seen = new Set(all); for (let i = 0; i < all.length; i++) { if (all[i] === child) return true; for (const q of parents.get(all[i]!) ?? []) if (!seen.has(q)) { seen.add(q); all.push(q); } } return false; };
  const nameOf = (id: Id) => { const p = tx.peek<Person>("persons", id); const n = p?.names[0]; return (n && [n.given, surnameText(n)].filter(Boolean).join(" ")) || t_("Someone without a name"); };
  const couples = new Map<Id, Family[]>(); // of people here, with what has been made so far
  for (const f of t.families.values()) for (const p of [f.fatherId, f.motherId]) if (p) couples.set(p, [...(couples.get(p) ?? []), f]);

  for (const f of file.families.values()) {
    if (wait.has(f.id)) continue;
    const slot = (id: Id | undefined) => (id && !no.get(f.id)?.has(id) ? pid(id) : undefined);
    const a = slot(f.fatherId), b = slot(f.motherId), two = [a, b].filter((x): x is Id => !!x), whole = (!f.fatherId || !!a) && (!f.motherId || !!b);
    const kids = f.children.flatMap((ch) => { const id = pid(ch.personId); return id && !two.includes(id) ? [{ ch, id, here: to.has(ch.personId), both: !!both.get(f.id)?.has(ch.personId) }] : []; });
    let g: Family | undefined;
    if (a && b && a !== b) g = couples.get(a)?.find((h) => { const n = tx.peek<Family>("families", h.id)!; return (n.fatherId === a && n.motherId === b) || (n.fatherId === b && n.motherId === a); });
    for (const k of kids) {
      if (g || !k.here || k.both) continue;
      g = (ix.parentFamilies.get(k.id) ?? []).map((id) => tx.peek<Family>("families", id)!).find((h) => {
        const have = [h.fatherId, h.motherId].filter((x) => !!x), miss = two.filter((x) => !have.includes(x));
        return miss.length <= 2 - have.length && !miss.some((x) => h.children.some((c) => loops(x, c.personId)));
      });
    }
    const add = kids.filter((k) => {
      if (g?.children.some((c) => c.personId === k.id)) return false;
      if (k.here && ix.parentFamilies.get(k.id)?.length && !k.both) {
        const asked = (w.facts.get(k.ch.personId) ?? []).some((r) => r.key === "fatherId" || r.key === "motherId"), more = two.filter((p) => !parents.get(k.id)?.has(p));
        if (more.length && !asked) report.not.push(t_("{name} has other parents here. In the file: {list}.", { name: nameOf(k.id), list: listOf(two.map(nameOf).filter(Boolean)) }));
        return false;
      }
      if (two.some((p) => loops(p, k.id))) { report.not.push(t_("{name} would be their own ancestor as a child of {list}.", { name: nameOf(k.id), list: listOf(two.map(nameOf).filter(Boolean)) })); return false; }
      return true;
    });
    const link = (id: Id) => { if (t.persons.has(id)) linked.add(id); };
    let fam: Family;
    const was = g;
    if (g) {
      const miss = two.filter((x) => g!.fatherId !== x && g!.motherId !== x);
      if (miss.length || add.length) fam = tx.get<Family>("families", g.id); else fam = g;
      for (const x of miss) {
        const side = x === a ? "fatherId" : "motherId", other = side === "fatherId" ? "motherId" : "fatherId";
        fam[fam[side] ? other : side] = x;
        for (const c of fam.children) { isParent(x, c.personId); link(c.personId); }
        for (const p of [fam.fatherId, fam.motherId]) if (p) link(p);
      }
    } else {
      if (two.length + add.length < 2) continue;
      const own1 = own(structuredClone(f));
      own1.id = idOf("families", f.id);
      delete own1.ref;
      if (own1.uid && uids.has(own1.uid)) delete own1.uid;
      delete own1.fatherId; delete own1.motherId;
      own1.children = []; own1.eventRefs = [];
      if (!whole) { own1.noteIds = []; own1.citationIds = []; own1.mediaRefs = []; delete own1.attributes; }
      mapRefs("families", own1, need);
      if (a) own1.fatherId = a;
      if (b && b !== a) own1.motherId = b;
      cite(own1);
      fam = tx.create<Family>("families", own1);
      for (const p of two) couples.set(p, [...(couples.get(p) ?? []), fam]);
      if (two.length === 2) for (const p of two) link(p);
      report.families++;
    }
    done.set(`families:${f.id}`, fam.id);
    const swapped = (!!a && fam.motherId === a) || (!!b && fam.fatherId === b);
    for (const k of add) {
      const { personId: _, ...rest } = structuredClone(k.ch), ref: ChildRef = { ...rest, personId: k.id };
      if (swapped) { const { fatherRel, motherRel } = ref; delete ref.fatherRel; delete ref.motherRel; if (motherRel) ref.fatherRel = motherRel; if (fatherRel) ref.motherRel = fatherRel; }
      if (ref.noteIds) ref.noteIds = part("noteIds", ref.noteIds);
      if (ref.citationIds) ref.citationIds = part("citationIds", ref.citationIds);
      // those who were here go on showing the parents they had
      if (k.both) { const p = tx.get<Person>("persons", k.id), up = ix.parentFamilies.get(k.id)?.[0]; if (up) p.preferredParentFamilyId ??= up; }
      fam.children.push(ref);
      for (const p of [fam.fatherId, fam.motherId]) if (p) { isParent(p, k.id); link(p); }
      link(k.id);
    }
    if (!whole) continue;
    // what a couple has together; where both were here as a couple it was held against ours above
    const judged = !!was && to.has(f.fatherId ?? "") && to.has(f.motherId ?? "") && t.families.get(was.id)?.fatherId !== undefined && t.families.get(was.id)?.motherId !== undefined;
    if (was) {
      if (was.type === "unknown" && f.type !== "unknown") tx.get<Family>("families", was.id).type = f.type;
      const m = missingExtras(file, t, f, was, w.photos);
      if (m.noteIds.length || m.mediaRefs.length || m.attributes.length) extras(f, tx.get<Family>("families", was.id), false);
    }
    if (!judged) {
      const refs = f.eventRefs.filter((r) => {
        if (blank(r.eventId) || done.has(`events:${r.eventId}`)) return false;
        const kind = kindOf(file.events.get(r.eventId)!);
        return !was || !was.eventRefs.some((y) => { const e = tx.peek<Event>("events", y.eventId); return e && kindOf(e) === kind && (ONCE.has(kind) || factFits(file, t, file.events.get(r.eventId)!, e).every((z) => z === "same" || z === "none")); });
      });
      if (refs.length) { tx.get<Family>("families", fam.id).eventRefs.push(...refs.map(refOf)); if (was) report.facts += refs.length; }
    }
  }

  // ---------- which parents and families come first, and parts in what happened to others
  for (const id of [...comes, ...to.keys()]) {
    const p = file.persons.get(id)!, as = pid(id)!;
    const refs = p.eventRefs.filter((r) => r.role !== "primary" && done.has(`events:${r.eventId}`));
    const there = tx.peek<Person>("persons", as)!, more = refs.filter((r) => !there.eventRefs.some((y) => y.eventId === done.get(`events:${r.eventId}`)));
    if (more.length) tx.get<Person>("persons", as).eventRefs.push(...more.map(refOf));
    // neighbours and employers, when one of the two is new
    const links = (p.links ?? []).filter((l) => pid(l.personId) && (comes.has(id) || comes.has(l.personId)));
    if (links.length) { const x = tx.get<Person>("persons", as); x.links = [...(x.links ?? []), ...part("links", links)]; }
    if (!comes.has(id)) continue;
    const up = done.get(`families:${p.preferredParentFamilyId ?? ""}`), order = (p.familyOrder ?? []).flatMap((i) => done.get(`families:${i}`) ?? []);
    const x = tx.get<Person>("persons", as);
    if (up) x.preferredParentFamilyId = up;
    if (order.length > 1) x.familyOrder = order;
  }
  report.linked = linked.size;
  report.noPhoto = lost.size;
  const n = report.people;
  return { change: { label: n ? didN(n, "Brought in {n} person from {file}", "Brought in {n} people from {file}", { file: opts.file }) : did("Brought in facts from {file}", { file: opts.file }), ops: tx.ops() }, report, pairs, media };
}
