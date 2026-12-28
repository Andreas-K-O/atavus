// Reports over the whole tree, or a large part of it: birthdays and
// anniversaries, and statistics. They look at a few dates of very many people,
// so they read the tree itself instead of a copy without the living: whoever
// may not be shown is asked for one by one, with `shown`.

import { listOf } from "../join";
import { decimal, t as t_, tn, msg, say, count, lower } from "../words";
import { compareText } from "../locale";
import { ageAt, yearIn } from "../dates";
import { placeChain, type TreeIndex } from "../index-tree";
import { surnameText } from "../labels";
import type { DateValue, Event, EventRef, Family, Id, Person, Tree } from "../tree";
import type { Block, Cell, ReportDoc } from "./doc";
import { ancestorPeople, descendantPeople, generationName } from "./lines";

export interface WholeAsk {
  person: Id;
  values: Record<string, number>;
  /** Who counts as living. */
  living: ReadonlySet<Id>;
  /** Details of living and private people may be shown. */
  all: boolean;
  /** Names of living and private people may be shown. */
  names: boolean;
  year: number;
}

const personName = (p: Person) => { const n = p.names[0]; return (n && [n.given, surnameText(n)].filter(Boolean).join(" ")) || t_("(no name)"); };
const MONTHS = [msg("January"), msg("February"), msg("March"), msg("April"), msg("May"), msg("June"), msg("July"), msg("August"), msg("September"), msg("October"), msg("November"), msg("December")];
const num = count;

/** What a report over many people looks up; private events only when everything may be shown. */
function reader(t: Tree, a: WholeAsk) {
  const shown = (id: Id | undefined) => !!id && (a.all || (!a.living.has(id) && !t.persons.get(id)?.private));
  const of = (refs: EventRef[], type: Event["type"]): Event | undefined => {
    let found: Event | undefined;
    for (const r of refs) {
      if (r.role !== "primary" && r.role !== "family") continue;
      const e = t.events.get(r.eventId);
      if (e?.type !== type || (!a.all && (e.private || r.private))) continue;
      if (e.date?.start?.y) return e;
      found ??= e;
    }
    return found;
  };
  const partners = (f: Family) => [f.fatherId, f.motherId].filter((x): x is Id => !!x);
  const about = () => { const p = t.persons.get(a.person)!; return a.names || shown(a.person) ? personName(p) : t_("one person"); };
  return { shown, of, partners, about };
}

// ---------------------------------------------------------------- birthdays and anniversaries

type Kind = "birth" | "wedding" | "death";
interface Day { m: number; d: number; y: number; kind: Kind; id: Id; name: string; living: boolean }

/** The whole family from some generations up, down: with everyone's partners. */
function family(t: Tree, ix: TreeIndex, id: Id, up: number): Set<Id> {
  const out = new Set<Id>();
  for (const a of ancestorPeople(t, ix, id, up, false)) for (const x of descendantPeople(t, ix, a, 0)) out.add(x);
  return out;
}

/** The days of a year, or of every month when `v.month` is 0. */
function daysOf(t: Tree, ix: TreeIndex, a: WholeAsk, year: number): Day[] {
  const v = a.values, r = reader(t, a), days: Day[] = [];
  const who = v.who ? family(t, ix, a.person, v.who) : undefined;
  const add = (e: Event | undefined, rest: Omit<Day, "m" | "d" | "y">) => {
    const d = e?.date, s = d?.start;
    if (d?.mod === "exact" && !d.quality && (d.calendar ?? "gregorian") === "gregorian" && s?.y && s.m && s.d && !s.bc && s.y <= year && (!v.month || s.m === v.month)) days.push({ m: s.m, d: s.d, y: s.y, ...rest });
  };
  for (const p of t.persons.values()) {
    if ((who && !who.has(p.id)) || !r.shown(p.id)) continue;
    const living = a.living.has(p.id);
    if (v.births && (living || v.everyone)) add(r.of(p.eventRefs, "birth"), { kind: "birth", id: p.id, name: personName(p), living });
    if (v.deaths && !living) add(r.of(p.eventRefs, "death"), { kind: "death", id: p.id, name: personName(p), living });
  }
  if (v.weddings) for (const f of t.families.values()) {
    const two = r.partners(f);
    if (two.length < 2 || !two.every(r.shown) || (!a.all && f.private) || (who && !two.some((id) => who.has(id)))) continue;
    const living = two.every((id) => a.living.has(id));
    // ended by a divorce: not a day to remind anyone of
    if ((!living && !v.everyone) || f.eventRefs.some((x) => ["divorce", "annulment"].includes(t.events.get(x.eventId)?.type ?? ""))) continue;
    add(r.of(f.eventRefs, "marriage"), { kind: "wedding", id: f.id, name: listOf(two.map((id) => personName(t.persons.get(id)!))), living });
  }
  const order: Kind[] = ["birth", "wedding", "death"], sort = compareText;
  return days.sort((x, y) => x.m - y.m || x.d - y.d || order.indexOf(x.kind) - order.indexOf(y.kind) || sort(x.name, y.name));
}

export function calendarReport(t: Tree, ix: TreeIndex, a: WholeAsk): { doc: ReportDoc; ics: string } {
  const v = a.values, r = reader(t, a), year = a.year + (v.year ?? 0), days = daysOf(t, ix, a, year);
  const what = (d: Day): Cell => {
    const n = year - d.y, round = n > 0 && (n % 10 === 0 || (d.kind === "wedding" && n % 25 === 0));
    const text = d.kind === "birth" ? !n ? (d.living ? t_("born") : t_("born this year")) : d.living ? tn(n, "turns {n}", "turns {n}") : tn(n, "born {n} year ago", "born {n} years ago") : d.kind === "wedding" ? (n ? (d.living ? tn(n, "{n} year married", "{n} years married") : tn(n, "{n} year since the wedding", "{n} years since the wedding")) : t_("wedding")) : n ? tn(n, "died {n} year ago", "died {n} years ago") : t_("died this year");
    return [{ text, look: round ? "strong" : undefined }];
  };
  const blocks: Block[] = MONTHS.flatMap((name, i): Block[] => {
    const list = days.filter((d) => d.m === i + 1);
    let last = 0;
    return list.length ? [{ kind: "heading", text: say(name) }, { kind: "table", look: "days", rows: list.map((d): Cell[] => { const first = d.d !== last; last = d.d; return [[{ text: first ? String(d.d) : "", look: "strong" }], [{ text: d.name }], [{ text: String(d.y), look: "soft" }], what(d)]; }) }] : [];
  });
  const kinds = [v.births && t_("Birthdays"), v.weddings && (v.births ? t_("weddings") : t_("Weddings")), v.deaths && (v.births || v.weddings ? t_("days of death") : t_("Days of death"))].filter((x): x is string => !!x), said = listOf(kinds) || t_("Nothing chosen");
  return {
    doc: {
      title: `${v.month ? `${say(MONTHS[v.month - 1]!)} ` : ""}${year}`,
      lead: [
        { text: (v.who ? tn(days.length, "{kinds}, {name}'s family from the {generation} down. {n} date.", "{kinds}, {name}'s family from the {generation} down. {n} dates.", { kinds: said, name: r.about(), generation: lower(generationName(v.who!, "parents")) }) : tn(days.length, "{kinds}. {n} date.", "{kinds}. {n} dates.", { kinds: said })), look: "soft" },
        ...(!a.all ? [{ text: t_("Living people are left out."), look: "soft" as const }] : []),
      ],
      blocks, sources: [], leftOut: [t_("Only complete dates are used.")],
    },
    ics: calendarFile(days, a.year),
  };
}

/** The same for a calendar app that fetches it again and again: the living have their age on each day, of last year, this one and the next. */
export function calendarToFollow(t: Tree, ix: TreeIndex, a: WholeAsk, name: string): string {
  return calendarFile(daysOf(t, ix, { ...a, values: { ...a.values, month: 0, year: 0 } }, a.year + 1), a.year, name);
}

/** A letter-and-number name for a day that stays the same, and does not give away ids of the tree. */
function dayId(s: string): string {
  let a = 0x811c9dc5, b = 0x1234567;
  for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 0x01000193); b = Math.imul(b ^ s.charCodeAt(i), 0x5bd1e995) ^ (b >>> 13); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/** The days as a calendar file (iCalendar, RFC 5545), coming back every year. `follow`: its name, when an app fetches it by itself. */
function calendarFile(days: Day[], year: number, follow?: string): string {
  const esc = (s: string) => s.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n"), two = (n: number) => String(n).padStart(2, "0"), bytes = new TextEncoder();
  // no line longer than 75 bytes: the rest goes on the next, after a space
  const fold = (s: string) => { let out = "", n = 0; for (const c of s) { const k = bytes.encode(c).length; if (n + k > 74) { out += "\r\n "; n = 1; } out += c; n += k; } return out; };
  const stamp = `${year}0101T000000Z`;
  const event = (d: Day, year: number, age?: number) => {
    const leap = d.m === 2 && d.d === 29, day = leap ? new Date(Date.UTC(year, 2, 0)).getUTCDate() : d.d;
    const next = new Date(Date.UTC(year, d.m - 1, day + 1)), start = `${year}${two(d.m)}${two(day)}`, end = `${next.getUTCFullYear()}${two(next.getUTCMonth() + 1)}${two(next.getUTCDate())}`;
    const title = age && d.kind === "birth" ? tn(age, "{name} turns {n}", "{name} turns {n}", { name: d.name }) : age ? tn(age, "{name}, {n} year married", "{name}, {n} years married", { name: d.name }) : d.kind === "birth" ? t_("{name}, born {year}", { name: d.name, year: String(d.y) }) : d.kind === "wedding" ? t_("{name}, married {year}", { name: d.name, year: String(d.y) }) : t_("{name}, died {year}", { name: d.name, year: String(d.y) });
    return ["BEGIN:VEVENT", `UID:${d.kind}-${dayId(d.kind + d.id)}${age === undefined ? "" : `-${year}`}@atavus`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`,
      ...(age === undefined ? [`RRULE:FREQ=YEARLY${leap ? ";BYMONTH=2;BYMONTHDAY=-1" : ""}`] : []), `SUMMARY:${esc(title)}`, "TRANSP:TRANSPARENT", "END:VEVENT"];
  };
  const lines = days.flatMap((d) => (follow !== undefined && d.living ? [year - 1, year, year + 1].filter((y) => y >= d.y).flatMap((y) => event(d, y, y - d.y)) : d.y > year ? [] : event(d, year)));
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Atavus//EN", "CALSCALE:GREGORIAN", ...(follow === undefined ? [] : [`NAME:${esc(follow)}`, `X-WR-CALNAME:${esc(follow)}`, "REFRESH-INTERVAL;VALUE=DURATION:P1D", "X-PUBLISHED-TTL:P1D"]), ...lines, "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------- statistics

const average = (xs: number[]) => (xs.length ? decimal(xs.reduce((a, b) => a + b, 0) / xs.length) : "–");
const percent = (n: number, of: number) => (of ? (n && n < of ? Math.min(99, Math.max(1, Math.round((100 * n) / of))) : n ? 100 : 0) : 0);
/** The most common, with the biggest first. */
const top = (counts: Map<string, number>, n: number) => [...counts].sort((a, b) => b[1] - a[1] || compareText(a[0], b[0])).slice(0, n);
/** Written when a name is not known. */
const NO_NAME = /^(n\.? ?n\.?|\?+|ukjent|ukjend|unknown|okänd|ukendt|unbekannt|unnamed)$/i;
const more = (m: Map<string, number>, k: string | undefined) => { if (k && !NO_NAME.test(k)) m.set(k, (m.get(k) ?? 0) + 1); };
const ageIn = (from?: DateValue, to?: DateValue): number | undefined => { const s = ageAt(from, to); return s === undefined ? undefined : s.includes("<") ? 0 : Number(s.replace(/\D/g, "")); };
/** Ages outside these are mistakes in the tree, not lives. */
const OLDEST = 115, YOUNGEST_WED = 13;

export function statisticsReport(t: Tree, ix: TreeIndex, a: WholeAsk): ReportDoc {
  const r = reader(t, a), scope = a.values.scope ?? 0, blocks: Block[] = [];
  const ids = scope === 1 ? ancestorPeople(t, ix, a.person, 0, false).filter((id) => id === a.person || !(ix.partnerFamilies.get(a.person) ?? []).some((f) => r.partners(t.families.get(f)!).includes(id))) : scope === 2 ? descendantPeople(t, ix, a.person, 0) : [...t.persons.keys()];
  const inside = new Set(ids), people = ids.map((id) => t.persons.get(id)!), families = [...t.families.values()].filter((f) => r.partners(f).some((id) => inside.has(id)));
  const heading = (text: string, soft?: string) => blocks.push({ kind: "heading", text, soft });
  const bars = (rows: [string, number][], of?: number) => blocks.push({ kind: "bars", rows: rows.map(([label, n]) => ({ label, value: n, text: of ? `${percent(n, of)}%` : num(n) })), most: of });

  // one round over the people
  interface Century { births: number; ages: number[]; grown: number[]; men: number[]; women: number[]; children: number[] }
  const centuries = new Map<number, Century>(), century = (y: number) => { const c = Math.floor(y / 100) * 100; let x = centuries.get(c); if (!x) centuries.set(c, (x = { births: 0, ages: [], grown: [], men: [], women: [], children: [] })); return x; };
  const surnames = new Map<string, number>(), men = new Map<string, number>(), women = new Map<string, number>(), countries = new Map<string, number>(), regions = new Map<string, number>(), months = Array<number>(12).fill(0);
  const has = { date: 0, place: 0, dead: 0, deathDate: 0, deathPlace: 0, parents: 0, photo: 0, source: 0 }, sex = { M: 0, F: 0, other: 0 };
  const old: { p: Person; age: number }[] = [], birthOf = new Map<Id, DateValue | undefined>();
  // counting gives no one away, so private events count too
  const count = reader(t, { ...a, all: true });
  let living = 0;
  for (const p of people) {
    const b = count.of(p.eventRefs, "birth") ?? count.of(p.eventRefs, "christening") ?? count.of(p.eventRefs, "baptism"), d = count.of(p.eventRefs, "death") ?? count.of(p.eventRefs, "burial");
    birthOf.set(p.id, b?.date);
    sex[p.sex === "M" || p.sex === "F" ? p.sex : "other"]++;
    // "Living" in a copy without the living (hide-living.ts) is nobody's name
    const standIn = !a.names && a.living.has(p.id) && p.names.every((x) => !x.surnames.length);
    const n = p.names[0], given = standIn ? undefined : n?.given.trim().split(/\s+/)[0]?.replace(/[^\p{L}'’-]/gu, "");
    more(surnames, n ? surnameText(n) : undefined);
    if (p.sex !== "U") more(p.sex === "F" ? women : men, given);
    if (b?.date?.start?.y) has.date++;
    if (b?.placeId) { has.place++; const chain = placeChain(t, b.placeId, !a.all); more(countries, chain.at(-1)); if (chain.length > 2) more(regions, chain.slice(-2).join(", ")); }
    if (a.living.has(p.id)) living++;
    else { has.dead++; if (d?.date?.start?.y) has.deathDate++; if (d?.placeId) has.deathPlace++; }
    if ((ix.parentFamilies.get(p.id) ?? []).some((f) => r.partners(t.families.get(f)!).length === 2)) has.parents++;
    if (p.mediaRefs.some((x) => t.media.get(x.mediaId)?.path)) has.photo++;
    if (p.citationIds.length || p.names.some((x) => x.citationIds?.length) || p.eventRefs.some((x) => t.events.get(x.eventId)?.citationIds.length)) has.source++;
    const s = b?.date?.start;
    if (s?.y && !s.bc) {
      const c = century(s.y);
      c.births++;
      if (s.m && b!.type === "birth" && b!.date!.mod === "exact") months[s.m - 1]!++;
      const age = d ? ageIn(b!.date, d.date) : undefined;
      if (age !== undefined && age <= OLDEST) { c.ages.push(age); if (age >= 15) c.grown.push(age); if (r.shown(p.id) && r.of(p.eventRefs, d!.type)) old.push({ p, age }); }
    }
  }
  const big: { f: Family; n: number }[] = [], long: { f: Family; n: number }[] = [];
  for (const f of families) {
    const wed = count.of(f.eventRefs, "marriage")?.date, n = f.children.length;
    for (const id of r.partners(f)) {
      if (!inside.has(id)) continue;
      const b = birthOf.get(id), age = ageIn(b, wed), s = t.persons.get(id)!.sex;
      if (b?.start?.y && !b.start.bc && age !== undefined && age >= YOUNGEST_WED && age <= 100 && s !== "U") century(yearIn(b)!)[s === "F" ? "women" : "men"].push(age);
    }
    const y = r.partners(f).map((id) => birthOf.get(id)).filter((x) => !x?.start?.bc).map(yearIn).find(Boolean);
    if (n && y) century(y).children.push(n);
    if (n && r.partners(f).every(r.shown) && (a.all || !f.private)) big.push({ f, n });
    if (wed && r.partners(f).length === 2 && r.partners(f).every(r.shown) && (a.all || !f.private) && r.of(f.eventRefs, "marriage") && !f.eventRefs.some((x) => t.events.get(x.eventId)?.type === "divorce")) {
      const ends = r.partners(f).map((id) => { const e = t.persons.get(id)!; return ageIn(wed, r.of(e.eventRefs, "death")?.date); });
      if (ends.every((e) => e !== undefined)) { const years = Math.min(...(ends as number[])); if (years <= 85) long.push({ f, n: years }); }
    }
  }

  const fact = (k: string, x: string): Cell[] => [[{ text: k }], [{ text: x }]], kids = families.filter((f) => f.children.length);
  heading(t_("At a glance"));
  blocks.push({ kind: "table", look: "facts", rows: [
    fact(t_("People"), (sex.other ? t_("{n}: {men} men, {women} women, {other} not known", { n: people.length, men: sex.M, women: sex.F, other: sex.other }) : t_("{n}: {men} men, {women} women", { n: people.length, men: sex.M, women: sex.F }))), fact(t_("Counted as living"), num(living)),
    fact(t_("Families"), t_("{n}, {some} with children ({average} on average)", { n: families.length, some: kids.length, average: average(kids.map((f) => f.children.length)) })),
    ...(scope ? [] : [fact(t_("Facts"), num(t.events.size)), fact(t_("Places"), num(t.places.size)), fact(t_("Sources"), t_("{n}, used {times} times", { n: t.sources.size, times: t.citations.size })), fact(t_("Photos and documents"), num(t.media.size))]),
  ] });

  heading(t_("How complete it is"));
  bars([[t_("Birth or baptism date"), has.date], [t_("Birth or baptism place"), has.place], [t_("Both parents"), has.parents], [t_("A photo"), has.photo], [t_("A source"), has.source]], people.length);
  if (has.dead) { blocks.push({ kind: "lines", lines: [{ text: tn(has.dead, "Of the {n} who has died:", "Of the {n} who have died:"), look: "soft" }] }); bars([[t_("Death or burial date"), has.deathDate], [t_("Death or burial place"), has.deathPlace]], has.dead); }

  // how much of each generation is known, counting places: someone met twice fills two
  const known: [string, number, number][] = [];
  for (let gen = new Map<Id, number>([[a.person, 1]]), g = 1; g <= 12; g++) {
    const next = new Map<Id, number>();
    for (const [id, n] of gen) { const f = ix.parentFamilies.get(id)?.[0]; for (const p of f ? r.partners(t.families.get(f)!) : []) next.set(p, (next.get(p) ?? 0) + n); }
    const n = [...next.values()].reduce((x, y) => x + y, 0);
    if (!n) break;
    known.push([generationName(g, "parents"), n, 2 ** g]);
    gen = next;
  }
  if (known.length && scope !== 2) {
    heading(t_("Known ancestors of {name}", { name: r.about() }));
    blocks.push({ kind: "bars", most: 100, rows: known.map(([label, n, of]) => ({ label, value: (100 * n) / of, text: t_("{n} of {all}", { n, all: String(of) }) })) });
  }

  heading(t_("Names"));
  const list = (title: string, m: Map<string, number>, n: number) => { if (m.size) { blocks.push({ kind: "lines", lines: [{ text: title, look: "strong" }] }); bars(top(m, n)); } };
  list(t_("Surnames"), surnames, 15); list(t_("First names, men"), men, 10); list(t_("First names, women"), women, 10);

  const cs = [...centuries].filter(([, c]) => c.births).sort(([x], [y]) => x - y);
  if (cs.length) {
    heading(t_("Lives through time"), t_("by century of birth"));
    blocks.push({ kind: "table", look: "numbers", head: [t_("Born"), t_("People"), t_("Average age at death"), t_("Of those who reached 15"), t_("Men married at"), t_("Women married at"), t_("Children")], rows: cs.map(([y, c]) => [`${y}–${y + 99}`, num(c.births), average(c.ages), average(c.grown), average(c.men), average(c.women), average(c.children)].map((text) => [{ text }])) });
    blocks.push({ kind: "lines", lines: [{ text: t_("Averages of the people whose dates are known. Few of the children who died young are recorded in the oldest centuries. Children: per couple with any."), look: "soft" }] });
  }
  if (months.some(Boolean)) { heading(t_("Born in")); bars(MONTHS.map((m, i) => [say(m), months[i]!])); }
  if (countries.size) { heading(t_("Birthplaces")); list(t_("Countries"), countries, 10); list(t_("Regions"), regions, 15); }

  const life = (p: Person) => { const y = (d?: DateValue) => yearIn(d) ?? "?"; return `${y(birthOf.get(p.id))}–${y((r.of(p.eventRefs, "death") ?? r.of(p.eventRefs, "burial"))?.date)}`; };
  const pair = (f: Family) => listOf(r.partners(f).map((id) => personName(t.persons.get(id)!))) || t_("Parents not known");
  const best = <T,>(title: string, xs: T[], value: (x: T) => number, name: (x: T) => string, text: (x: T) => string) => {
    if (!xs.length) return;
    heading(title);
    blocks.push({ kind: "table", look: "records", rows: xs.sort((x, y) => value(y) - value(x)).slice(0, 10).map((x) => [[{ text: text(x), look: "strong" }], [{ text: name(x) }]]) });
  };
  best(t_("Oldest"), old, (x) => x.age, (x) => `${personName(x.p)} (${life(x.p)})`, (x) => tn(x.age, "{n} year", "{n} years"));
  best(t_("Longest marriages"), long, (x) => x.n, (x) => pair(x.f), (x) => tn(x.n, "{n} year", "{n} years"));
  best(t_("Most children"), big, (x) => x.n, (x) => pair(x.f), (x) => tn(x.n, "{n} child", "{n} children"));
  return {
    title: scope ? (scope < 2 ? t_("Ancestors of {name}", { name: r.about() }) : t_("Descendants of {name}", { name: r.about() })) : t_("The whole tree"), lead: [], blocks, sources: [],
    leftOut: [t_("Ages that cannot be right are not counted."), ...(a.all ? [] : [t_("Living people are counted, but not named among the oldest, the longest marriages and the largest families.")])],
  };
}
