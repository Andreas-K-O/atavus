// Settings › Broken or messy data: what is wrong in the records themselves (not in the
// family history: that is the consistency checker), and the fixes that can't
// lose anything, each kind as one change.

import { t as t_, msg, didN, say, type Marked, tn } from "./words";
import { checkTree } from "./check";
import { dateText } from "./dates";
import { dropIfUnused, EditError, type EditCommand, type Tx } from "./edit";
import { spliceField, textFields, type Splice, type TextField } from "./fields";
import type { TreeIndex } from "./index-tree";
import { eventLabel } from "./labels";
import { recordLabel, type RecordLabel } from "./lists";
import { lostLetters, lostWords } from "./lost-letters";
import { isPart } from "./parts";
import { mapRefs } from "./refs";
import { isHtmlNote, notePlain } from "./richtext";
import { COLLECTIONS, type Collection, type Event, type Family, type Id, type Note, type Person, type Tree } from "./tree";

export const DATA_KINDS = {
  "broken-link": { label: msg("Links to records that are gone"), about: msg("Something points at a record that isn't in the tree."), fix: msg("Remove the dead links") },
  "own-ancestor": { label: msg("Their own ancestor"), about: msg("Following the parents leads back to the person. Open them and take out the wrong parent."), fix: "" },
  "own-child": { label: msg("Partner and child in one family"), about: msg("The same person is both a partner and a child in a family. Open them and take out the wrong one."), fix: "" },
  "self-partner": { label: msg("Partner of themselves"), about: msg("Both partners in a family are the same person."), fix: msg("Keep them once") },
  "place-loop": { label: msg("Places inside themselves"), about: msg("Following “lies in” leads back to the place. Change it under Lists › Places."), fix: "" },
  "duplicate-child": { label: msg("Child listed twice"), about: msg("The same child is in a family twice."), fix: msg("Keep the first") },
  "bad-order": { label: msg("Leftover family order"), about: msg("The person's main parents, or the order of their families, name a family they aren't in."), fix: msg("Forget it") },
  "same-fact": { label: msg("The same fact twice"), about: msg("Two facts on the same person or family with the same kind, date, place and text."), fix: msg("Make them one, with the sources and notes of both") },
  "garbled": { label: msg("Garbled letters"), about: msg("Letters broken by an older program, like Ã¸ for ø."), fix: msg("Put the right letters back") },
  "lost-letters": { label: msg("Lost letters"), about: msg("The sign � stands where a letter was lost before the import. Where the same word is written in full elsewhere in the tree, that is suggested; the rest has to be typed in by hand."), fix: msg("Put in the letters suggested") },
  "spaces": { label: msg("Stray spaces"), about: msg("Spaces at the start or end, or several in a row, in names, places and titles."), fix: msg("Tidy the spaces") },
  "empty-note": { label: msg("Empty notes"), about: msg("Notes without any text."), fix: msg("Remove them") },
  "no-name": { label: msg("People without a name"), about: msg("Nothing at all is recorded as their name."), fix: "" },
} as const satisfies Record<string, { label: Marked; about: Marked; fix: Marked | "" }>;
export type DataKind = keyof typeof DATA_KINDS;
export interface DataProblem { kind: DataKind; c: Collection; id: Id; on: RecordLabel; detail: string; /** Has to be fixed by hand, though others of its kind can be fixed here. */ byHand?: true }
export type RepairCommand = { cmd: "data.fix"; kind: DataKind; /** Only these records; all when left out. */ ids?: Id[] };

// ---------------------------------------------------------------- text

// "ø" stored as two characters: UTF-8 read as Windows-1252 (or Latin-1)
const CP1252 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
const byteOf = (ch: string) => { const i = CP1252.indexOf(ch); return i >= 0 ? 0x80 + i : ch.charCodeAt(0); };
const GARBLED = new RegExp(`[\u00c2\u00c3][\u0080-\u00bf${CP1252}]`, "g");
function garbled(s: string): Splice[] {
  return [...s.matchAll(GARBLED)].flatMap((m) => {
    const lead = m[0].charCodeAt(0), b = byteOf(m[0][1]!);
    if (b < 0x80 || b > 0xbf) return [];
    const ch = String.fromCharCode(((lead & 0x1f) << 6) | (b & 0x3f));
    // "Â" alone before a sign can be meant; the signs it really hides are few
    return lead === 0xc3 ? (/\p{L}/u.test(ch) ? [{ at: m.index, length: 2, text: ch }] : []) : /[\u00a0«»°·§´]/.test(ch) ? [{ at: m.index, length: 2, text: ch }] : [];
  });
}
function straySpaces(f: TextField): Splice[] {
  if (f.long && f.path !== "description") return [];
  if (f.value.includes("\n")) return [];
  return [...f.value.matchAll(/^[ \u00a0\t]+|[ \u00a0\t]+$|[ \u00a0\t]{2,}/g)].map((m) => ({ at: m.index, length: m[0].length, text: m.index === 0 || m.index + m[0].length === f.value.length ? "" : " " }));
}
/** The words of which the letter is known; the others are left. */
const lettersBack = (f: TextField, known: ReadonlyMap<string, string>): Splice[] => lostWords(f.value).flatMap(({ at, word }) => { const text = known.get(word); return text ? [{ at, length: word.length, text }] : []; });
const TEXT_FIX: Partial<Record<DataKind, (f: TextField) => Splice[]>> = { garbled: (f) => garbled(f.value), spaces: straySpaces };
const isEmptyNote = (n: Note) => !n.text.trim() || (isHtmlNote(n.text) && !/<img\b/i.test(n.text) && !notePlain(n.text));

// ---------------------------------------------------------------- facts twice

function sameFacts(t: Pick<Tree, "events">, o: Person | Family): [Id, Id][] {
  const out: [Id, Id][] = [], seen = new Map<string, Id>();
  for (const r of o.eventRefs) {
    const e = isPart(r.role) ? undefined : t.events.get(r.eventId); // godparent of twins: two baptisms alike
    if (!e) continue;
    const key = JSON.stringify([e.type, e.customType, e.date && dateText(e.date, "short"), e.placeId, e.description?.trim(), e.cause, e.agency, r.role, r.customRole]);
    const first = seen.get(key);
    if (first && first !== e.id) out.push([first, e.id]); else seen.set(key, e.id);
  }
  return out;
}

// ---------------------------------------------------------------- finding

export function dataProblems(t: Tree, ix: TreeIndex): DataProblem[] {
  const out: DataProblem[] = [];
  const add = (kind: DataKind, c: Collection, id: Id, detail = "") => out.push({ kind, c, id, detail, on: recordLabel(t, ix, c, id) });
  const once = new Set<string>();
  const name = (c: Collection, id: Id) => recordLabel(t, ix, c, id).label;
  /** The way round from a record back to itself. */
  const round = (c: Collection, start: Id, up: (id: Id) => Id[]): string => {
    const from = new Map<Id, Id>(), queue = [start];
    for (const id of queue) for (const n of up(id)) {
      if (n === start) { const way = [start]; for (let at: Id | undefined = id; at && at !== start; at = from.get(at)) way.splice(1, 0, at); return [...way, start].map((x) => name(c, x)).join(" → "); }
      if (!from.has(n)) { from.set(n, id); queue.push(n); }
    }
    return "";
  };
  const inRound = (say: (list: string) => string, list: string) => list && say(list);
  const whyNot = (kind: DataKind, id: Id): string => {
    if (kind === "own-ancestor") return inRound((list) => t_("Child → parent: {list}", { list }), round("persons", id, (x) => (ix.parentFamilies.get(x) ?? []).flatMap((f) => { const o = t.families.get(f); return [o?.fatherId, o?.motherId].filter((y): y is Id => !!y); })));
    if (kind === "place-loop") return inRound((list) => t_("Lies in: {list}", { list }), round("places", id, (x) => t.places.get(x)?.enclosedBy.slice(0, 1).map((e) => e.placeId) ?? []));
    const f = t.families.get(id);
    if (kind === "own-child" && f) return t_("Both partner and child: {list}", { list: [...new Set(f.children.map((c) => c.personId).filter((x) => x === f.fatherId || x === f.motherId))].map((x) => name("persons", x)).join(", ") });
    if (kind === "duplicate-child" && f) return t_("Twice: {list}", { list: [...new Set(f.children.map((c) => c.personId).filter((x, i, all) => all.indexOf(x) !== i))].map((x) => name("persons", x)).join(", ") });
    return "";
  };
  let letters: Map<string, string> | undefined;
  for (const p of checkTree(t, ix)) {
    const kind: DataKind | undefined = ({
      "dangling-link": "broken-link", "own-ancestor": "own-ancestor", "own-child": "own-child", "self-partner": "self-partner", "place-loop": "place-loop",
      "duplicate-child": "duplicate-child", "bad-preferred-parents": "bad-order", "bad-family-order": "bad-order", "no-name": "no-name",
    } as Record<string, DataKind>)[p.kind];
    if (!kind || once.has(`${kind}:${p.id}`)) continue; // "unused" and empty families are leftovers in the consistency checker
    once.add(`${kind}:${p.id}`);
    add(kind, p.collection, p.id, kind === "broken-link" ? p.message.replace(/ [\w-]{8,}$/, "") : whyNot(kind, p.id));
  }
  for (const [c, m] of [["persons", t.persons], ["families", t.families]] as const) for (const o of m.values()) {
    const twice = sameFacts(t, o);
    if (twice.length) add("same-fact", c, o.id, twice.map(([, id]) => { const e = t.events.get(id)!; return [eventLabel(e), e.date && dateText(e.date), e.placeId && t.places.get(e.placeId)?.name, e.description].filter(Boolean).join(", "); }).join("; "));
  }
  for (const c of COLLECTIONS) for (const [id, rec] of t[c]) {
    for (const f of textFields(c, rec)) {
      const show = (parts: Splice[]) => {
        const { at, length, text } = parts[0]!;
        const from = Math.max(0, at - 25), to = at + length + 25;
        const cut = (s: string) => (from ? "…" : "") + s + (to < f.value.length ? "…" : "");
        const visible = (s: string) => (f.note ? s.replace(/<[^>]*>?/g, " ") : s.replace(/[ \u00a0\t]/g, "·"));
        return `${f.label}: ${visible(cut(f.value.slice(from, to)))} → ${visible(cut(f.value.slice(from, at) + text + f.value.slice(at + length, to)))}${parts.length > 1 ? ` ${tn(parts.length - 1, "(and {n} more)", "(and {n} more)")}` : ""}`;
      };
      for (const kind of ["garbled", "spaces"] as const) {
        const parts = TEXT_FIX[kind]!(f);
        if (parts.length) add(kind, c, id, show(parts));
      }
      const lost = f.value.indexOf("\ufffd");
      if (lost >= 0) {
        const parts = lettersBack(f, (letters ??= lostLetters(t)));
        if (parts.length) add("lost-letters", c, id, `${f.label}: ${[...new Set(parts.map((p) => `${f.value.slice(p.at, p.at + p.length)} → ${p.text}`))].join(", ")}`);
        else { add("lost-letters", c, id, `${f.label}: …${f.value.slice(Math.max(0, lost - 30), lost + 30).replace(/<[^>]*>?/g, " ")}…`); out.at(-1)!.byHand = true; }
      }
    }
  }
  for (const n of t.notes.values()) if (isEmptyNote(n)) add("empty-note", "notes", n.id, n.type ?? "");
  // a note, or a shared text, is best named by what it is on
  for (const p of out) if (p.c === "notes") { const u = ix.usedBy.get(p.id)?.[0]; if (u) p.on = recordLabel(t, ix, u.collection, u.id); }
  return out;
}

// ---------------------------------------------------------------- fixing

const GONE = "\0gone";
/** Take out links to records that aren't there: the link alone, or the entry that was only a link. */
function dropDeadLinks(tx: Tx, c: Collection, rec: Record<string, unknown>) {
  mapRefs(c, rec, (target, id) => (tx.peek(target, id) ? id : GONE));
  const walk = (o: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(o)) {
      if (v === GONE) delete o[k];
      else if (Array.isArray(v)) {
        const kept = v.filter((x) => x !== GONE && !(x && typeof x === "object" && Object.values(x).includes(GONE)));
        if (kept.length !== v.length) o[k] = kept;
        for (const x of kept) if (x && typeof x === "object" && !Array.isArray(x)) walk(x as Record<string, unknown>);
      }
    }
  };
  walk(rec);
}

export function dataFix(tx: Tx, c: Extract<EditCommand, { cmd: "data.fix" }>): string {
  if (!Object.hasOwn(DATA_KINDS, c.kind) || !DATA_KINDS[c.kind].fix) throw new EditError(t_("This has to be fixed by hand."));
  const only = c.ids && new Set(c.ids);
  const todo = dataProblems(tx.t, tx.ix).filter((p) => p.kind === c.kind && !p.byHand && (!only || only.has(p.id)));
  if (!todo.length) throw new EditError(t_("Nothing to fix here any more."));
  const letters = c.kind === "lost-letters" ? lostLetters(tx.t) : undefined, textFix = letters ? (f: TextField) => lettersBack(f, letters) : TEXT_FIX[c.kind];
  const records = new Map(todo.map((p) => [`${p.c}:${p.id}`, p]));
  for (const p of records.values()) {
    if (textFix) {
      const rec = tx.get<{ id: Id }>(p.c, p.id);
      for (const f of textFields(p.c, rec)) { const parts = textFix(f); if (parts.length) spliceField(f, parts); }
      continue;
    }
    switch (c.kind) {
      case "broken-link": dropDeadLinks(tx, p.c, tx.get<Record<string, unknown>>(p.c, p.id)); break;
      case "self-partner": delete tx.get<Family>("families", p.id).motherId; break;
      case "duplicate-child": {
        const f = tx.get<Family>("families", p.id), seen = new Map<Id, Family["children"][number]>();
        for (const ch of f.children) {
          const first = seen.get(ch.personId);
          if (!first) { seen.set(ch.personId, ch); continue; }
          for (const k of ["citationIds", "noteIds"] as const) if (ch[k]?.length) first[k] = [...new Set([...(first[k] ?? []), ...ch[k]!])];
        }
        f.children = [...seen.values()];
        break;
      }
      case "bad-order": {
        const w = tx.get<Person>("persons", p.id);
        if (w.preferredParentFamilyId && !tx.ix.parentFamilies.get(p.id)?.includes(w.preferredParentFamilyId)) delete w.preferredParentFamilyId;
        w.familyOrder = w.familyOrder?.filter((f) => tx.ix.partnerFamilies.get(p.id)?.includes(f));
        if (!w.familyOrder?.length) delete w.familyOrder;
        break;
      }
      case "same-fact": {
        const o = tx.get<Person | Family>(p.c, p.id);
        for (const [keepId, goId] of sameFacts(tx.t, o)) {
          const keep = tx.get<Event>("events", keepId), go = tx.get<Event>("events", goId);
          const a = o.eventRefs.find((r) => r.eventId === keepId)!, b = o.eventRefs.find((r) => r.eventId === goId)!;
          keep.citationIds = [...new Set([...keep.citationIds, ...go.citationIds])];
          keep.noteIds = [...new Set([...keep.noteIds, ...go.noteIds])];
          keep.mediaRefs.push(...go.mediaRefs.filter((m) => !keep.mediaRefs.some((x) => x.mediaId === m.mediaId)));
          const joined = <T>(x: T[] | undefined, y: T[] | undefined) => { const s = new Set((x ?? []).map((v) => JSON.stringify(v))); return [...(x ?? []), ...(y ?? []).filter((v) => !s.has(JSON.stringify(v)))]; };
          for (const [to, from] of [[keep, go], [a, b]] as const) for (const k of ["attributes", "raw"] as const) { const v = joined<unknown>(to[k], from[k]); if (v.length) (to as unknown as Record<string, unknown>)[k] = v; }
          for (const k of ["citationIds", "noteIds"] as const) { const v = joined(a[k], b[k]); if (v.length) a[k] = v; }
          a.age ??= b.age;
          if (go.private) keep.private = true;
          if (b.private) a.private = true;
          o.eventRefs = o.eventRefs.filter((r) => r !== b);
          dropIfUnused(tx, "events", goId);
        }
        break;
      }
      case "empty-note": {
        for (const u of tx.usersOf(p.id)) mapRefs(u.c, tx.get<Record<string, unknown>>(u.c, u.id), (_t, id) => (id === p.id ? GONE : id));
        for (const u of tx.ix.usedBy.get(p.id) ?? []) stripGone(tx.get<Record<string, unknown>>(u.collection, u.id));
        tx.remove("notes", p.id);
        break;
      }
    }
  }
  const n = records.size;
  return didN(n, "{what}: fixed {n} record", "{what}: fixed {n} records", { what: say(DATA_KINDS[c.kind].label) });
}
/** Note ids marked as gone, taken out of every list they are in. */
function stripGone(o: unknown) {
  if (Array.isArray(o)) { for (let i = o.length - 1; i >= 0; i--) if (o[i] === GONE) o.splice(i, 1); else stripGone(o[i]); }
  else if (o && typeof o === "object") for (const v of Object.values(o)) stripGone(v);
}
