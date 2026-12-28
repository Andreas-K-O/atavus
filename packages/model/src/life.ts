// When someone lived, as a stretch of years: for the timeline. What is not
// certain stays a range, and nothing unknown is filled in.

import { asGregorian } from "./calendars";
import { countryCode } from "./countries";
import { placeChain, type TreeIndex } from "./index-tree";
import type { DatePart, DateValue, Event, EventType, Id, Tree } from "./tree";

/** Years as numbers: 1850.5 is the middle of 1850; before our era they are negative. */
export type Span = [number, number];
export interface LifeMark { y: number; kind: "marriage" | "child"; /** Whom and which family it tells about: it is left out with them. */ of: Id[] }
export interface Life {
  /** Between which moments birth and death were; missing when nothing dated says so. */
  birth?: Span; death?: Span;
  /** The first and last dated thing known of someone, births of children included. */
  seen?: Span;
  living: boolean;
  marks: LifeMark[];
  /** Countries, by the years something happened there. */
  countries: { code: string; from: number; to: number }[];
}

const moment = (p: DatePart): number => (p.bc ? -1 : 1) * p.y! + (p.m ? (p.m - 1 + (p.d ? (p.d - 1) / 31 : 0)) / 12 : 0);
const partEnd = (p: DatePart): number => moment(p) + (p.d ? 0 : p.m ? 1 / 12 : 1);
/** About a year is this many years either way; before or after one, up to this many. */
const ABOUT = 2, OPEN = 12;

/** The years a date may mean. */
export function dateSpan(date: DateValue | undefined): Span | undefined {
  const d = date && asGregorian(date);
  const s = d?.start?.y ? d.start : undefined, e = d?.end?.y ? d.end : undefined;
  if (!d || d.mod === "text" || (!s && !e)) return undefined;
  const a = (s ?? e)!, from = moment(a), to = partEnd(a);
  if (d.mod === "between" || d.mod === "fromTo") return s && e ? [from, Math.max(from, partEnd(e))] : [from, to];
  if (d.mod === "before" || d.mod === "to") return [from - OPEN, from];
  if (d.mod === "after" || d.mod === "from") return [from, from + OPEN];
  if (d.mod !== "exact" || d.quality) return [from - ABOUT, to + ABOUT];
  return [from, to];
}
const middle = (s: Span) => (s[0] + s[1]) / 2;

const pick = (events: Event[], ...types: EventType[]) => { for (const t of types) for (const e of events) { const s = e.type === t ? dateSpan(e.date) : undefined; if (s) return { s, t }; } return undefined; };

export function lifeOf(t: Tree, ix: TreeIndex, id: Id, living: ReadonlySet<Id>): Life {
  const p = t.persons.get(id), own = (p?.eventRefs ?? []).filter((r) => r.role === "primary").flatMap((r) => t.events.get(r.eventId) ?? []), marks: LifeMark[] = [], happened = [...own];
  const born = pick(own, "birth", "christening", "baptism"), died = pick(own, "death", "burial", "cremation");
  // baptised or buried: born or dead at most a year before
  const birth = born && (born.t === "birth" ? born.s : [born.s[0] - 1, born.s[1]] as Span), death = died && (died.t === "death" ? died.s : [died.s[0] - 1, died.s[1]] as Span);
  for (const fid of ix.partnerFamilies.get(id) ?? []) {
    const f = t.families.get(fid);
    if (!f) continue;
    const events = f.eventRefs.flatMap((r) => t.events.get(r.eventId) ?? []), wed = pick(events, "marriage"), other = [f.fatherId, f.motherId].filter((x): x is Id => !!x && x !== id);
    happened.push(...events);
    if (wed) marks.push({ y: middle(wed.s), kind: "marriage", of: [fid, ...other] });
    for (const c of f.children) {
      const b = pick((t.persons.get(c.personId)?.eventRefs ?? []).filter((r) => r.role === "primary").flatMap((r) => t.events.get(r.eventId) ?? []), "birth", "christening", "baptism");
      if (b) marks.push({ y: middle(b.s), kind: "child", of: [c.personId] });
    }
  }
  marks.sort((a, b) => a.y - b.y);
  const spans = new Map<string, Span>();
  const years = marks.map((m) => m.y);
  for (const e of happened) {
    const s = dateSpan(e.date);
    if (!s) continue;
    if (e.type !== "probate") years.push(middle(s));
    const code = e.placeId ? countryCode(placeChain(t, e.placeId).at(-1)) : undefined, had = code && spans.get(code);
    if (code) spans.set(code, had ? [Math.min(had[0], s[0]), Math.max(had[1], s[1])] : [...s]);
  }
  return {
    ...(birth && { birth }), ...(death && { death }), ...(years.length && { seen: [Math.min(...years), Math.max(...years)] as Span }), living: living.has(id), marks,
    countries: [...spans].map(([code, [from, to]]) => ({ code, from, to })),
  };
}
