// Every kind of report. The menu, the report page and the server follow from
// this list: a new report is an entry here and a function that fills a
// ReportDoc.

import { t as t_, msg, type Marked, tn, say } from "../words";
import { placeChain, type TreeIndex } from "../index-tree";
import type { Id, Tree } from "../tree";
import { livingPeople } from "../select";
import type { ReportDoc } from "./doc";
import { familyTimeline, timelinePeople } from "./family-timeline";
import { familyFor, familySheet, sheetPeople } from "./family-sheet";
import { ancestorPeople, ancestorReport, descendantPeople, descendantReport } from "./lines";
import { lookPeople, lookReport, missingIn } from "./look-for";
import { ReportMaker, type ReportLiving } from "./maker";
import { listPeople, peopleList, type ChosenPeople } from "./people-list";
import { personPeople, personReport } from "./person";
import { placePeople, placeReport } from "./place";
import { questionPeople, questionsReport } from "./questions";
import { relatedPeople, relatedReport } from "./related";
import { relativePeople, relativesReport } from "./relatives";
import { sourcePeople, sourcesReport } from "./sources-report";
import { surnamePeople, surnameReport } from "./surname";
import { calendarReport, statisticsReport, type WholeAsk } from "./whole";

export interface ReportOption {
  /** In the address. photos, notes, sources and sourceTexts mean the same in every report. */
  id: string;
  label: Marked;
  /** Leave out for a yes or no. */
  choices?: { value: number; /** Show it with choiceLabel(). */ label: Marked | (() => string) }[];
  start: number;
}
export const choiceLabel = (l: Marked | (() => string)): string => (typeof l === "function" ? l() : say(l));
export type ReportValues = Record<string, number>;
export interface ReportAsk { person: Id; /** For reports about a family: which of the person's. */ family?: Id; /** For reports about a place. */ place?: Id; /** Its name and what it lies in: makeReport fills it in. */ chain?: string[]; /** For reports about people one chooses; without, everyone. */ people?: ChosenPeople; /** Typed in, where a report takes one. */ title?: string; /** The second person, for a report about two. */ other?: Id; /** For the report about sources: only this one. */ source?: Id; /** Typed in, with commas between several. */ surname?: string; /** What is put aside in What to look for (worthKey). */ aside?: Record<string, string>; /** What is missing in the whole tree: makeReport fills it in. */ missing?: ReadonlySet<string>; values: ReportValues }
interface KindBase {
  /** In the address and the menu; stays the same for good. */
  id: string;
  /** Marked with msg(), as the hint is: show them with say(). */ label: Marked;
  hint: Marked;
  /** place, people: whoever the report is asked for by does not matter. */ about: "person" | "family" | "place" | "people" | /** The person, and another. */ "two" | /** All sources, or one. */ "source" | "surname";
  options: ReportOption[];
  /** Whether it matters whom it is about, with these choices. Leave out for always. */
  needsPerson?(v: ReportValues): boolean;
  /** How much of living people it starts with, when it is of little use without them. */
  living?: ReportLiving;
  /** It needs no more than the name of whoever it is about: nothing to warn of when that is all there is. */
  nameOnly?: true;
  /** Only for those who may change the tree. */
  edits?: true;
  /** Not a chapter of a family book. */
  apart?: true;
}
/** A report about some people: made from a copy of the tree with only them, and nothing of the living that may not be shown. */
export interface PeopleReport extends KindBase {
  /** Everyone named in it. Only they are in the tree that make() gets. Nothing: there is nothing to report on. */
  people(t: Tree, ix: TreeIndex, a: ReportAsk): Id[] | undefined;
  make(m: ReportMaker, a: ReportAsk): ReportDoc;
}
/** A report over the whole tree: reads the tree itself, and asks who may be shown. ics: the same as a file for calendar programs. */
export interface WholeReport extends KindBase { whole(t: Tree, ix: TreeIndex, a: WholeAsk): { doc: ReportDoc; ics?: string } }
export type ReportKind = PeopleReport | WholeReport;

const yes = (id: string, label: Marked, start = 1): ReportOption => ({ id, label, start });
const PHOTOS = yes("photos", msg("Photos")), NOTES = yes("notes", msg("Notes")), SOURCES = yes("sources", msg("Sources")), TEXTS = yes("sourceTexts", msg("Words of the sources"), 0);

const INDEX = yes("index", msg("Index of names")), EVERY = yes("every", msg("All facts"), 0);
const generations = (start: number): ReportOption => ({ id: "generations", label: msg("Generations"), start, choices: [2, 3, 4, 5, 6, 8, 10, 15, 0].map((value) => ({ value, label: value ? () => tn(value, "{n} generation", "{n} generations") : msg("All generations") })) });

const MONTHS = [msg("January"), msg("February"), msg("March"), msg("April"), msg("May"), msg("June"), msg("July"), msg("August"), msg("September"), msg("October"), msg("November"), msg("December")];

export const REPORTS: ReportKind[] = [
  {
    id: "person-report", label: msg("Person report"), hint: msg("Everything about one person, to print"), about: "person", options: [PHOTOS, NOTES, SOURCES, TEXTS],
    people: (t, ix, a) => personPeople(t, ix, a.person),
    make: (m, a) => personReport(m, a.person),
  },
  {
    id: "family-sheet", label: msg("Family group sheet"), hint: msg("One couple and their children on a page"), about: "family", options: [yes("every", msg("All facts and notes"), 0), PHOTOS, NOTES, SOURCES],
    people: (t, ix, a) => { const f = familyFor(ix, a.person, a.family); return f ? sheetPeople(t, ix, f) : undefined; },
    make: (m, a) => familySheet(m, a.family!, !!a.values.every),
  },
  {
    id: "ancestor-report", label: msg("Ancestor report"), hint: msg("Ancestors numbered generation by generation"), about: "person",
    options: [generations(4), EVERY, yes("children", msg("Children of each couple"), 0), PHOTOS, { ...NOTES, start: 0 }, SOURCES, INDEX],
    people: (t, ix, a) => ancestorPeople(t, ix, a.person, a.values.generations!, !!a.values.children),
    make: (m, { person, values: v }) => ancestorReport(m, person, { generations: v.generations!, every: !!v.every, children: !!v.children, index: !!v.index }),
  },
  {
    id: "descendant-report", label: msg("Descendant report"), hint: msg("Descendants with their families, numbered"), about: "person",
    options: [generations(3), { id: "numbers", label: msg("Numbers"), start: 0, choices: [{ value: 0, label: msg("Numbers by line: 1.2.3") }, { value: 1, label: msg("Numbers counting on: 1, 2, 3") }] }, EVERY, PHOTOS, { ...NOTES, start: 0 }, SOURCES, INDEX],
    people: (t, ix, a) => descendantPeople(t, ix, a.person, a.values.generations!),
    make: (m, { person, values: v }) => descendantReport(m, person, { generations: v.generations!, every: !!v.every, byLine: !v.numbers, index: !!v.index }),
  },
  {
    id: "relatives", label: msg("Relatives"), hint: msg("Everyone around one person, by how they are related"), about: "person", apart: true, nameOnly: true,
    options: [
      { id: "up", label: msg("How far up"), start: 3, choices: [{ value: 1, label: msg("From the parents down") }, { value: 2, label: msg("From the grandparents down") }, { value: 3, label: msg("From the great-grandparents down") }, { value: 4, label: msg("From 4 generations up") }, { value: 6, label: msg("From 6 generations up") }, { value: 0, label: msg("From all ancestors") }] },
      { id: "down", label: msg("How far down"), start: 4, choices: [{ value: 1, label: msg("Their children") }, { value: 2, label: msg("Down to grandchildren") }, { value: 3, label: msg("Down to great-grandchildren") }, { value: 4, label: msg("4 generations down") }, { value: 0, label: msg("All descendants") }] },
      yes("partners", msg("Whom they married")), yes("inlaws", msg("The partner's family")), { ...SOURCES, start: 0 },
    ],
    people: (t, ix, a) => relativePeople(t, ix, a.person, a.values),
    make: (m, a) => relativesReport(m, a.person, a.values),
  },
  {
    id: "related", label: msg("How two people are related"), hint: msg("The line between them, with everyone in it"), about: "two", apart: true,
    options: [{ id: "ways", label: msg("How many ways"), start: 1, choices: [{ value: 1, label: msg("Every way they are related") }, { value: 0, label: msg("Only the nearest way") }] }, SOURCES],
    people: (t, ix, a) => (a.other && a.other !== a.person && t.persons.has(a.other) ? relatedPeople(t, ix, a.person, a.other, a.values) : undefined),
    make: (m, a) => relatedReport(m, a.person, a.other!, a.values),
  },
  {
    id: "family-timeline", label: msg("Timeline of a family"), hint: msg("What happened to all of them, in order"), about: "family", apart: true,
    options: [
      { id: "down", label: msg("Who"), start: 1, choices: [{ value: 1, label: msg("The couple and their children") }, { value: 2, label: msg("Also the grandchildren") }, { value: 3, label: msg("Also the great-grandchildren") }] },
      yes("births", msg("Births and baptisms")), yes("weddings", msg("Weddings")), yes("deaths", msg("Deaths and burials")), yes("others", msg("Homes, work and other facts")), NOTES, SOURCES,
    ],
    people: (t, ix, a) => (a.family ? timelinePeople(t, ix, a.family, a.values) : undefined),
    make: (m, a) => familyTimeline(m, a.family!, a.values),
  },
  {
    id: "look-for", label: msg("To look for"), hint: msg("Where the lines stop, what is missing and what there is to do, to take to an archive"), about: "person", apart: true, edits: true, nameOnly: true,
    options: [
      { id: "who", label: msg("Who"), start: 0, choices: [{ value: 0, label: msg("The ancestors") }, { value: 1, label: msg("The ancestors, and their brothers and sisters") }] },
      { id: "by", label: msg("Arranged by"), start: 0, choices: [{ value: 0, label: msg("Closest first") }, { value: 1, label: msg("Place by place") }] },
      yes("parents", msg("Parents")), yes("birth", msg("Date of birth")), yes("place", msg("Place of birth")), yes("death", msg("Date of death")), yes("source", msg("A source"), 0), yes("old", msg("Also those born before 1600"), 0),
      { id: "todos", label: msg("To do"), start: 2, choices: [{ value: 2, label: msg("The whole to-do list") }, { value: 1, label: msg("Only what there is to do about them") }, { value: 0, label: msg("Without the to-do list") }] },
      yes("room", msg("Empty column to write in")),
    ],
    people: (t, ix, a) => lookPeople(t, ix, a.person, a.values),
    make: (m, a) => lookReport(m, a.person, a.missing!, a.values),
  },
  {
    id: "questions", label: msg("Questions for a relative"), hint: msg("What is known about their closest family, with room to fill in the rest"), about: "person", living: "all", apart: true,
    options: [
      yes("siblings", msg("Brothers and sisters")), yes("partners", msg("Partner and children")), yes("grandparents", msg("Grandparents")), yes("stories", msg("Questions about the family")),
      { id: "room", label: msg("Room to write"), start: 2, choices: [{ value: 2, label: msg("Some empty lines") }, { value: 5, label: msg("Many empty lines") }] },
    ],
    people: (t, ix, a) => questionPeople(t, ix, a.person),
    make: (m, a) => questionsReport(m, a.person, a.values),
  },
  {
    id: "people-list", label: msg("List of people"), hint: msg("Everyone who fits a filter or has a tag, with the columns you choose"), about: "people", apart: true,
    options: [
      { id: "sort", label: msg("Sorted by"), start: 0, choices: [{ value: 0, label: msg("Sorted by surname") }, { value: 1, label: msg("Sorted by given name") }, { value: 2, label: msg("Sorted by birth") }, { value: 3, label: msg("Sorted by death") }] },
      yes("born", msg("Born")), yes("died", msg("Died")), yes("parents", msg("Parents")), yes("partners", msg("Partners")), yes("children", msg("Number of children"), 0), yes("sex", msg("Sex"), 0), yes("age", msg("Age at death"), 0), yes("work", msg("Occupation"), 0),
      yes("room", msg("Empty column to write in"), 0), { ...SOURCES, start: 0 },
    ],
    people: (t, ix, a) => listPeople(t, ix, chosen(t, a).ids),
    make: (m, a) => peopleList(m, a.people!, a.title, a.values),
  },
  {
    id: "place", label: msg("Place report"), hint: msg("Everyone who was born, married, lived or died at a farm or in a parish, by year"), about: "place", apart: true,
    options: [
      { id: "by", label: msg("Arranged by"), start: 0, choices: [{ value: 0, label: msg("Year by year") }, { value: 1, label: msg("Place by place") }] },
      yes("inside", msg("Also the places inside it")), yes("births", msg("Births and baptisms")), yes("weddings", msg("Weddings")), yes("deaths", msg("Deaths and burials")), yes("others", msg("Homes, work and other facts")), NOTES, SOURCES,
    ],
    people: (t, ix, a) => (a.place && t.places.has(a.place) ? placePeople(t, ix, a.place, a.values) : undefined),
    make: (m, a) => placeReport(m, a.place!, a.chain!, a.values),
  },
  {
    id: "surname", label: msg("Surname report"), hint: msg("Everyone with a surname: when, where, and who belongs together"), about: "surname", apart: true,
    options: [
      { id: "by", label: msg("Arranged by"), start: 0, choices: [{ value: 0, label: msg("Family by family") }, { value: 1, label: msg("Sorted by birth") }, { value: 2, label: msg("Sorted by given name") }] },
      yes("similar", msg("Also other ways to spell it")), yes("other", msg("Also as another name they had")), yes("when", msg("When they were born")), yes("where", msg("Where they are found")), yes("parents", msg("Parents")), { ...SOURCES, start: 0 },
    ],
    people: (t, ix, a) => surnamePeople(t, ix, a.surname ?? "", a.values),
    make: (m, a) => surnameReport(m, a.surname ?? "", a.values),
  },
  {
    id: "source-report", label: msg("Sources and what they say"), hint: msg("Each source, and what is known from it"), about: "source", apart: true, needsPerson: (v) => v.who !== 0,
    options: [
      { id: "who", label: msg("Whose"), start: 0, choices: [{ value: 0, label: msg("The whole tree") }, { value: 1, label: msg("Only one person") }, { value: 2, label: msg("One person and all the ancestors") }] },
      yes("facts", msg("What is known from each")), yes("texts", msg("Words of the sources"), 0), { ...NOTES, start: 0 },
    ],
    people: (t, ix, a) => (a.source && !t.sources.has(a.source) ? undefined : sourcePeople(t, ix, a.person, a.source, a.values)),
    make: (m, a) => sourcesReport(m, a.person, a.source, a.values),
  },
  {
    id: "calendar", label: msg("Birthdays and anniversaries"), hint: msg("Who was born or married on each day"), about: "person", living: "all", needsPerson: (v) => v.who !== 0,
    options: [
      { id: "who", label: msg("Whose"), start: 0, choices: [{ value: 0, label: msg("The whole tree") }, { value: 2, label: msg("Family, from the grandparents down") }, { value: 3, label: msg("Family, from the great-grandparents down") }] },
      { id: "month", label: msg("Month"), start: 0, choices: [{ value: 0, label: msg("The whole year") }, ...MONTHS.map((label, i) => ({ value: i + 1, label }))] },
      { id: "year", label: msg("Year"), start: 0, choices: [{ value: 0, label: msg("This year") }, { value: 1, label: msg("Next year") }] },
      yes("births", msg("Birthdays")), yes("weddings", msg("Weddings")), yes("everyone", msg("Also of those who have died"), 0), yes("deaths", msg("Days of death"), 0),
    ],
    whole: calendarReport,
  },
  {
    id: "statistics", label: msg("Statistics"), hint: msg("Names, ages, places and how complete the tree is"), about: "person",
    options: [{ id: "scope", label: msg("Who is counted"), start: 0, choices: [{ value: 0, label: msg("The whole tree") }, { value: 1, label: msg("Only the ancestors") }, { value: 2, label: msg("Only the descendants") }] }],
    whole: (t, ix, a) => ({ doc: statisticsReport(t, ix, a) }),
  },
];
const chosen = (t: Tree, a: ReportAsk): ChosenPeople => a.people ?? { ids: [...t.persons.keys()], said: [t_("Everyone in the tree")] };
export const reportKind = (id: string): ReportKind | undefined => REPORTS.find((k) => k.id === id);

export function readReportValues(k: ReportKind, asked: Record<string, unknown>): ReportValues {
  return Object.fromEntries(k.options.map((o) => {
    const v = asked[o.id] === undefined ? NaN : Number(asked[o.id]);
    return [o.id, (o.choices?.map((c) => c.value) ?? [0, 1]).includes(v) ? v : o.start];
  }));
}

/** A report, or nothing when there is nothing to report on. hidden: the one it is about is among those left out. */
export function makeReport(k: ReportKind, t: Tree, ix: TreeIndex, ask: ReportAsk, living: ReportLiving, opts: { livingAge?: number; year?: number; /** Who counts as living, when that is known already. */ alive?: ReadonlySet<Id> } = {}): { doc: ReportDoc; hidden: boolean; ics?: string } | undefined {
  if ("whole" in k) {
    const year = opts.year ?? new Date().getFullYear();
    return { ...k.whole(t, ix, { person: ask.person, values: ask.values, living: opts.alive ?? livingPeople(t, ix, year, opts.livingAge), all: living === "all", names: living !== "none", year }), hidden: false };
  }
  const alive = opts.alive ?? livingPeople(t, ix, opts.year, opts.livingAge);
  const a: ReportAsk = k.id === "look-for" ? { ...ask, missing: missingIn(t, ix, alive, ask.aside) } : k.about === "family" ? { ...ask, family: familyFor(ix, ask.person, ask.family) } : k.about === "people" ? { ...ask, people: chosen(t, ask) } : k.about === "place" ? { ...ask, chain: [t.places.get(ask.place!)?.name ?? "", ...placeChain(t, ask.place, living !== "all").slice(living !== "all" && t.places.get(ask.place!)?.private ? 0 : 1)] } : ask, people = k.people(t, ix, a), v = a.values;
  if (!people) return undefined;
  const m = new ReportMaker(t, ix, people, living, { photos: v.photos !== 0, notes: v.notes !== 0, sources: v.sources !== 0, sourceTexts: !!v.sourceTexts }, opts.livingAge, opts.year, alive);
  const f = a.family ? t.families.get(a.family) : undefined;
  return { doc: k.make(m, a), hidden: (k.about === "family" ? [f?.fatherId, f?.motherId] : k.about === "person" && !k.nameOnly ? [a.person] : []).some((id) => !!id && m.hidden.has(id)) };
}
