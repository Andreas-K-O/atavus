// The consistency checker: things in the family history that can't be right,
// or are worth a second look. (check.ts is about broken records instead.)
//
// Dates are ranges: "1850" is the whole year, "abt. 1850" some years either
// way, "bef. 1850" has no start. A problem is reported only when it holds for
// every reading of the dates, so vague dates never raise false alarms.

import { eitherOf } from "./join";
import { t as t_, tn, msg, type Marked } from "./words";
import { asGregorian } from "./calendars";
import { dateText } from "./dates";
import type { TreeIndex } from "./index-tree";
import { eventLabel } from "./labels";
import { isPart } from "./parts";
import type { Collection, DatePart, DateValue, Event, EventType, Id, Person, Tree } from "./tree";

export interface CheckLimits {
  maxAge: number;
  minParentAge: number;
  maxMotherAge: number;
  maxFatherAge: number;
  minMarriageAge: number;
  maxPartnerGap: number;
  maxSiblingSpan: number;
}
export const DEFAULT_LIMITS: CheckLimits = {
  maxAge: 110, minParentAge: 13, maxMotherAge: 55, maxFatherAge: 80, minMarriageAge: 14, maxPartnerGap: 40, maxSiblingSpan: 30,
};

export type FindingLevel = "impossible" | "unlikely" | "leftover";
export const FINDING_KINDS = {
  "died-before-born": { level: "impossible", label: msg("Died before being born") },
  "event-before-birth": { level: "impossible", label: msg("Something happened before birth") },
  "event-after-death": { level: "impossible", label: msg("Something happened after death") },
  "buried-before-death": { level: "impossible", label: msg("Buried before death") },
  "born-before-parent": { level: "impossible", label: msg("Born before a parent") },
  "born-after-mother-died": { level: "impossible", label: msg("Born after the mother died") },
  "born-after-father-died": { level: "impossible", label: msg("Born long after the father died") },
  "parent-young": { level: "unlikely", label: msg("Very young parent") },
  "parent-old": { level: "unlikely", label: msg("Very old parent") },
  "very-old": { level: "unlikely", label: msg("Very long life") },
  "living-old": { level: "unlikely", label: msg("Marked as living, but very old") },
  "married-young": { level: "unlikely", label: msg("Married very young") },
  "partner-gap": { level: "unlikely", label: msg("Big age gap between partners") },
  "partner-relative": { level: "unlikely", label: msg("Partner is a parent, child or sibling") },
  "same-sex-parents": { level: "unlikely", label: msg("Birth parents of the same sex") },
  "siblings-close": { level: "unlikely", label: msg("Siblings born too close together") },
  "siblings-span": { level: "unlikely", label: msg("Children spread over many years") },
  "two-dates": { level: "unlikely", label: msg("Conflicting birth or death dates") },
  "no-family": { level: "leftover", label: msg("People linked to no one") },
  "empty-family": { level: "leftover", label: msg("Families with one member or none") },
  "unused": { level: "leftover", label: msg("Records nothing uses") },
} as const satisfies Record<string, { level: FindingLevel; label: Marked }>;
export type FindingKind = keyof typeof FINDING_KINDS;

export interface Finding {
  kind: FindingKind;
  /** Stays the same between runs: what a "This is right" mark is stored under. */
  key: string;
  /** What is wrong, with the dates. A mark only holds while this is unchanged. */
  detail: string;
  /** The sum done for the reader: how old, how long before or after, and the limit it passed. Not part of a mark. */
  why?: string;
  /** The detail as a mark stores it, when dates are shown in another format. */
  mark?: string;
  /** The people it is about, the main one first. */
  people: Id[];
  /** Leftovers: the record itself, to remove it. */
  record?: { c: Collection; id: Id };
}

// ---------------------------------------------------------------- dates as ranges (in years)

interface Range { lo: number; hi: number }
const ABOUT = 5; // years either way
const yearNo = (p: DatePart) => (p.bc ? 1 - p.y! : p.y!);
const startOf = (p: DatePart) => yearNo(p) + (p.m ? ((p.m - 1) * 31 + (p.d ? p.d - 1 : 0)) / 372 : 0);
const endOf = (p: DatePart) =>
  p.m ? startOf(p) + (p.d ? 0.5 : 30.5) / 372 + (p.dualYear !== undefined ? 1 : 0) : yearNo(p) + 0.999 + (p.dualYear !== undefined ? 1 : 0);

export function dateRange(date?: DateValue): Range | undefined {
  const d = date && asGregorian(date);
  if (!d || d.mod === "text" || !d.start?.y) return undefined;
  const lo = startOf(d.start), hi = endOf(d.start);
  const end = d.end?.y ? endOf(d.end) : hi;
  const slack = d.quality || d.mod === "about" || d.mod === "estimated" || d.mod === "calculated" ? ABOUT : 0;
  if (d.mod === "before" || d.mod === "to") return { lo: -Infinity, hi: hi + slack };
  if (d.mod === "after" || d.mod === "from") return { lo: lo - slack, hi: Infinity };
  if (d.mod === "between" || d.mod === "fromTo") return { lo: lo - slack, hi: end + slack };
  return { lo: lo - slack, hi: hi + slack };
}

const DAY = 1 / 372; // a year has 372 days here: 12 months of 31
/** Whole years between two dates that are ranges, as they can be said: "62", "61 or 62", "at least 60". */
function yearsText(from: Range, to: Range): string {
  const lo = Math.max(0, Math.floor(to.lo - from.hi + DAY)), hi = Math.floor(to.hi - from.lo);
  return !Number.isFinite(hi) ? t_("at least {n}", { n: lo }) : hi <= lo ? `${lo}` : lo === 0 ? t_("at most {n}", { n: hi }) : hi === lo + 1 ? t_("{lo} or {hi}", { lo, hi }) : t_("{lo} to {hi}", { lo, hi });
}
/** The time from one to the other, also when it is short: "5 years", "about 3 months". */
function timeText(from: Range, to: Range): string {
  const hi = to.hi - from.lo, months = Math.round(((to.lo - from.hi + hi) / 2) * 12);
  if (hi >= 1) { const lo = Math.max(0, Math.floor(to.lo - from.hi + DAY)), last = Number.isFinite(hi) ? Math.max(lo, Math.floor(hi)) : lo; return tn(last, "{years} year", "{years} years", { years: yearsText(from, to) }); }
  return months > 11 ? t_("about a year") : months > 0 ? tn(months, "about a month", "about {n} months") : t_("less than a month");
}

/** Day count of a date known to the day; undefined otherwise. */
const exactDay = (date?: DateValue, d = date && asGregorian(date)) =>
  d?.mod === "exact" && !d.quality && d.start?.y && d.start.m && d.start.d && !d.start.bc
    ? Date.UTC(d.start.y, d.start.m - 1, d.start.d) / 86_400_000 : undefined;

/** Things only a living person does; a will, a grave or an estate can come later. */
const IN_LIFE = new Set<EventType>([
  "christening", "baptism", "marriage", "engagement", "divorce", "residence", "occupation", "education", "graduation", "retirement",
  "emigration", "immigration", "naturalization", "census", "confirmation", "first_communion", "ordination",
]);

interface Life { birth?: Range; death?: Range; birthEv?: Event; deathEv?: Event; born: string; died: string; main: Event[] }

// ---------------------------------------------------------------- the checks

export function checkConsistency(t: Tree, ix: TreeIndex, limits: CheckLimits = DEFAULT_LIMITS, now = new Date()): Finding[] {
  const out: Finding[] = [];
  const add = (kind: FindingKind, people: Id[], detail: string, about: string[] = people, record?: Finding["record"], why?: string) =>
    out.push({ kind, people, detail, ...(why && { why: why.charAt(0).toUpperCase() + why.slice(1) }), key: [kind, ...about].join(":"), ...(record ? { record } : {}) });

  const lives = new Map<Id, Life>();
  for (const p of t.persons.values()) {
    const main = p.eventRefs.filter((r) => r.role === "primary").map((r) => t.events.get(r.eventId)).filter((e): e is Event => !!e);
    const first = (types: EventType[]) => main.find((e) => types.includes(e.type) && dateRange(e.date));
    const birthEv = first(["birth"]), deathEv = first(["death"]);
    // no birth date: born no later than the baptism; no death date: died no later than the burial
    const bapt = birthEv ? undefined : first(["baptism", "christening"]), burial = deathEv ? undefined : first(["burial", "cremation"]);
    lives.set(p.id, {
      birthEv, deathEv, main,
      birth: birthEv ? dateRange(birthEv.date) : bapt && { lo: -Infinity, hi: dateRange(bapt.date)!.hi },
      death: deathEv ? dateRange(deathEv.date) : burial && { lo: -Infinity, hi: dateRange(burial.date)!.hi },
      born: birthEv ? t_("born {date}", { date: dateText(birthEv.date) }) : bapt ? t_("baptised {date}", { date: dateText(bapt.date) }) : "",
      died: deathEv ? t_("died {date}", { date: dateText(deathEv.date) }) : burial ? t_("buried {date}", { date: dateText(burial.date) }) : "",
    });
  }
  const say = (...parts: string[]) => { const s = parts.filter(Boolean).join("; "); return s.charAt(0).toUpperCase() + s.slice(1); };

  for (const p of t.persons.values()) checkPerson(p, lives.get(p.id)!);

  function checkPerson(p: Person, l: Life) {
    const { birth, death } = l;
    const lifeWrong = !!birth && !!death && death.hi < birth.lo;
    if (lifeWrong) add("died-before-born", [p.id], say(l.born, l.died), undefined, undefined, t_("Died {death} before being born", { death: timeText(death, birth) }));
    if (birth && death && death.lo - birth.hi > limits.maxAge) add("very-old", [p.id], say(l.born, l.died), undefined, undefined, `${yearsText(birth, death)} years old; the limit is ${limits.maxAge}`);
    const year = now.getFullYear();
    if (p.living && !l.died && birth && year - birth.hi > limits.maxAge) add("living-old", [p.id], say(l.born, t_("marked as living")), undefined, undefined, `Would be ${yearsText(birth, { lo: year, hi: year + 0.999 })} years old now; the limit is ${limits.maxAge}`);

    const facts = [...l.main];
    for (const fid of ix.partnerFamilies.get(p.id) ?? []) for (const r of t.families.get(fid)?.eventRefs ?? []) {
      const e = t.events.get(r.eventId);
      if (e) facts.push(e);
    }
    for (const e of facts) {
      const when = dateRange(e.date);
      if (!when || e === l.birthEv || e === l.deathEv || e.type === "birth" || e.type === "death") continue;
      const what = `${eventLabel(e).toLowerCase()} ${dateText(e.date)}`;
      if (e.type === "burial" || e.type === "cremation") {
        if (l.deathEv && death && when.hi < death.lo) add("buried-before-death", [p.id], say(l.died, what), [p.id, e.id], undefined, t_("{when} before the death", { when: timeText(when, death) }));
        continue;
      }
      if (lifeWrong) continue; // one mistake, one finding
      if (birth && when.hi < birth.lo) add("event-before-birth", [p.id], say(l.born, what), [p.id, e.id], undefined, t_("{when} before the birth", { when: timeText(when, birth) }));
      else if (death && IN_LIFE.has(e.type) && when.lo > death.hi) add("event-after-death", [p.id], say(l.died, what), [p.id, e.id], undefined, t_("{death} after the death", { death: timeText(death, when) }));
      else if (e.type === "marriage" && birth && when.hi - birth.lo < limits.minMarriageAge) add("married-young", [p.id], say(l.born, what), [p.id, e.id], undefined, `Would be ${yearsText(birth, when)} at the marriage; the limit is ${limits.minMarriageAge}`);
    }

    for (const type of ["birth", "death"] as const) {
      const dated = l.main.filter((e) => e.type === type && dateRange(e.date));
      const clash = dated.slice(1).find((e) => { const a = dateRange(dated[0]!.date)!, b = dateRange(e.date)!; return a.hi < b.lo || b.hi < a.lo; });
      if (clash) add("two-dates", [p.id], (type === "birth" ? t_("Born {list}", { list: eitherOf(dated.map((e) => dateText(e.date))) }) : t_("Died {list}", { list: eitherOf(dated.map((e) => dateText(e.date))) })), [p.id, type], undefined, apart(dateRange(dated[0]!.date)!, dateRange(clash.date)!));
    }
    if (!ix.parentFamilies.get(p.id)?.length && !ix.partnerFamilies.get(p.id)?.length
      // a neighbour or a godparent is there for that
      && !p.links?.length && !p.eventRefs.some((r) => isPart(r.role)) && !ix.usedBy.get(p.id)?.some((u) => u.field === "links")) add("no-family", [p.id], say(l.born, l.died) || t_("No dates"));
  }

  // ---- families
  const byMother = new Map<Id, Set<Id>>();
  for (const f of t.families.values()) {
    const partners = [f.fatherId, f.motherId].filter((x): x is Id => !!x);
    const members = [...partners, ...f.children.map((c) => c.personId)];
    if (members.length < 2) add("empty-family", members, members.length ? (f.eventRefs.length ? tn(f.eventRefs.length, "Only one member, but {n} fact", "Only one member, but {n} facts") : tn(f.eventRefs.length, "Only one member", "Only one member")) : t_("No members"), [f.id], { c: "families", id: f.id });

    if (partners.length === 2) {
      const [a, b] = partners as [Id, Id];
      const A = lives.get(a), B = lives.get(b);
      if (A?.birth && B?.birth && Math.max(A.birth.lo - B.birth.hi, B.birth.lo - A.birth.hi) > limits.maxPartnerGap) add("partner-gap", [a, b], say(A.born, t_("partner {born}", { born: B.born })), undefined, undefined, t_("{years} apart; the limit is {limit}", { years: timeBetween(A.birth, B.birth), limit: limits.maxPartnerGap }));
      const parentsOf = (id: Id) => (ix.parentFamilies.get(id) ?? []).flatMap((fid) => {
        const pf = t.families.get(fid);
        const c = pf?.children.find((x) => x.personId === id);
        return pf && c ? [birthRel(c.fatherRel) && pf.fatherId, birthRel(c.motherRel) && pf.motherId].filter((x): x is Id => !!x) : [];
      });
      const pa = parentsOf(a), pb = parentsOf(b);
      if (pa.includes(b) || pb.includes(a)) add("partner-relative", [a, b], t_("Partners, and also parent and child"));
      else if (pa.some((x) => pb.includes(x))) add("partner-relative", [a, b], t_("Partners, and also siblings or half-siblings"));
    }

    const births: { id: Id; r: Range; born: string }[] = [];
    let sameSex = false;
    for (const c of f.children) {
      const L = lives.get(c.personId);
      const ofFather = birthRel(c.fatherRel) && f.fatherId, ofMother = birthRel(c.motherRel) && f.motherId;
      if (ofFather && ofMother) {
        const s = t.persons.get(ofFather)?.sex;
        if ((s === "M" || s === "F") && s === t.persons.get(ofMother)?.sex) sameSex = true;
        if (L?.birth) births.push({ id: c.personId, r: L.birth, born: L.born });
      }
      // who is the mother goes by sex: partner 1 can be a woman
      for (const [pid, slot] of [[ofFather, "F"], [ofMother, "M"]] as const) {
        const P = pid ? lives.get(pid) : undefined;
        if (!pid || !P) continue;
        const sex = t.persons.get(pid)?.sex;
        const mother = sex === "F" || (sex !== "M" && slot === "M");
        const parent = (when: string) => (mother ? t_("mother {born}", { born: when }) : t_("father {born}", { born: when }));
        if (mother) (byMother.get(pid) ?? byMother.set(pid, new Set()).get(pid)!).add(c.personId);
        if (!L?.birth) continue;
        if (P.birth) {
          if (L.birth.hi < P.birth.lo) { add("born-before-parent", [c.personId, pid], say(L.born, parent(P.born)), undefined, undefined, mother ? t_("Born {years} before the mother", { years: timeText(L.birth, P.birth) }) : t_("Born {years} before the father", { years: timeText(L.birth, P.birth) })); continue; }
          const oldest = mother ? limits.maxMotherAge : limits.maxFatherAge, age = (limit: number) => (mother ? t_("The mother would be {age} at the birth; the limit is {limit}", { age: yearsText(P.birth!, L.birth!), limit }) : t_("The father would be {age} at the birth; the limit is {limit}", { age: yearsText(P.birth!, L.birth!), limit }));
          if (L.birth.hi - P.birth.lo < limits.minParentAge) add("parent-young", [c.personId, pid], say(L.born, parent(P.born)), undefined, undefined, age(limits.minParentAge));
          else if (L.birth.lo - P.birth.hi > oldest) add("parent-old", [c.personId, pid], say(L.born, parent(P.born)), undefined, undefined, age(oldest));
        }
        if (P.death && L.birth.lo > P.death.hi + (mother ? 0 : 10 / 12)) add(mother ? "born-after-mother-died" : "born-after-father-died", [c.personId, pid], say(L.born, parent(P.died)), undefined, undefined, mother ? t_("Born {years} after the mother died", { years: timeText(P.death, L.birth) }) : t_("Born {years} after the father died", { years: timeText(P.death, L.birth) }));
      }
    }
    if (sameSex) add("same-sex-parents", partners, t_("Both are recorded as the same sex, with children by birth"));
    if (births.length > 1) {
      const first = births.reduce((x, y) => (y.r.hi < x.r.hi ? y : x)), last = births.reduce((x, y) => (y.r.lo > x.r.lo ? y : x));
      if (last.r.lo - first.r.hi > limits.maxSiblingSpan) add("siblings-span", [first.id, last.id], say(t_("first child {born}", { born: first.born }), t_("last {born}", { born: last.born })), [f.id], undefined, t_("{years} from first to last; the limit is {limit}", { years: timeText(first.r, last.r), limit: limits.maxSiblingSpan }));
    }
  }

  // ---- siblings (same mother): more than a few days apart, but under nine months
  for (const kids of byMother.values()) {
    const days = [...kids].map((id) => ({ id, day: exactDay(lives.get(id)?.birthEv?.date) })).filter((x): x is { id: Id; day: number } => x.day !== undefined).sort((a, b) => a.day - b.day);
    for (let i = 1; i < days.length; i++) {
      const a = days[i - 1]!, b = days[i]!, gap = b.day - a.day;
      if (gap > 3 && gap < 240) add("siblings-close", [a.id, b.id], say(lives.get(a.id)!.born, lives.get(b.id)!.born, t_("{gap} days apart", { gap })));
    }
  }

  // ---- records nothing uses
  const unused = <T extends { id: Id }>(what: string, c: Collection, m: Map<Id, T>, name: (x: T) => string | undefined) => {
    for (const x of m.values()) if (!ix.usedBy.has(x.id)) add("unused", [], `${what}: ${(name(x) || t_("no title")).slice(0, 120)}`, [x.id], { c, id: x.id });
  };
  unused(t_("Fact"), "events", t.events, (e) => `${eventLabel(e)} ${dateText(e.date)}`.trim());
  unused(t_("Place"), "places", t.places, (p) => p.name);
  unused(t_("Source"), "sources", t.sources, (s) => s.title);
  unused(t_("Citation"), "citations", t.citations, (c) => [c.sourceId && t.sources.get(c.sourceId)?.title, c.page].filter(Boolean).join(", "));
  unused(t_("Repository"), "repositories", t.repositories, (r) => r.name);
  unused(t_("Note"), "notes", t.notes, (n) => n.text);
  unused(t_("Photo or document"), "media", t.media, (m) => m.title);
  return out;
}

const timeBetween = (a: Range, b: Range) => (a.hi < b.lo ? timeText(a, b) : timeText(b, a));
const apart = (a: Range, b: Range) => t_("{years} apart", { years: timeBetween(a, b) });
const birthRel = (r?: string) => !r || r === "birth";

/** Findings marked "This is right": key → the detail when it was marked. A changed detail shows again. */
export type CheckMarks = Record<string, string>;
export const isMarked = (f: Finding, marks: CheckMarks) => marks[f.key] === (f.mark ?? f.detail);
