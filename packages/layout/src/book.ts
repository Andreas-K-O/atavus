// What a chapter of a family book can be. The book page and the server go by
// this list: every report and every chart about one person is in it, so a new
// one of those is a new kind of chapter too.

import { t, tn, msg, say, inEnglish, type Marked, balanced, newId, noteHtml, REPORTS, readReportValues, type Book, type Chapter, type ReportOption } from "@atavus/model";
import { CHARTS, readValues, type ChartOption } from "./charts";

export interface ChapterKind {
  id: string;
  label: Marked;
  hint: Marked;
  group: Marked;
  /** A book has one at most. */
  once?: true;
  /** About someone, who can be chosen. */
  person?: true;
  /** About one of the person's families. */
  family?: true;
  /** Written by hand. */
  text?: true;
  /** Photos are picked for it. */
  photos?: true;
  /** People are picked for it. */
  people?: true;
  /** With these choices, people are picked for it too. */
  picks?(v: Record<string, number>): boolean;
  options: (ReportOption | ChartOption)[];
  /** The title when none is typed; without a name when it may not be said. */
  title(name?: string): string;
  /** Its headings are in the contents too: the generations. */
  parts?: true;
}

/** The book has these for all its chapters together. */
const TOGETHER = new Set(["sources", "sourceTexts", "index"]);
/** Birthdays are for a year, not for a book, and some are not about a person or are to be filled in. */
const REPORT_CHAPTERS = REPORTS.filter((k) => k.id !== "calendar" && !k.apart);
const TITLES: Record<string, (name?: string) => string> = {
  "ancestor-report": (n) => (n ? t("Ancestors of {name}", { name: n }) : t("Ancestors")),
  "descendant-report": (n) => (n ? t("Descendants of {name}", { name: n }) : t("Descendants")),
  "family-sheet": (n) => n ?? t("A family"),
  "person-report": (n) => n ?? t("One person"),
};
const once = (id: string, label: Marked, hint: Marked, options: ReportOption[] = []): ChapterKind => ({ id, label, hint, group: msg("The book"), once: true, options, title: () => say(label) });

const CAPTIONS: ReportOption = { id: "captions", label: msg("Captions"), start: 1 }, NAMES: ReportOption = { id: "names", label: msg("Who is in the photos"), start: 0 };

export const CHAPTERS: ChapterKind[] = [
  once("cover", msg("Cover"), msg("Title, author and a photo")),
  once("contents", msg("Contents"), msg("Every chapter with its page")),
  once("sources", msg("Sources"), msg("One numbered list for the whole book"), [{ id: "sourceTexts", label: msg("Words of the sources"), start: 0 }]),
  once("index", msg("Index of names"), msg("Everyone in the reports and charts, with their pages")),
  { id: "text", label: msg("Your own text"), hint: msg("A foreword, a story, memories, with photos if you like"), group: msg("Your own"), text: true, photos: true, title: () => t("Foreword"), options: [
    { id: "where", label: msg("Where the photos are"), start: 0, choices: [{ value: 0, label: msg("Photos through the text") }, { value: 1, label: msg("Photos before the text") }, { value: 2, label: msg("Photos after the text") }] },
    { id: "across", label: msg("How large the photos are"), start: 1, choices: [{ value: 1, label: msg("Large photos") }, { value: 2, label: msg("Two beside each other") }] },
    CAPTIONS, NAMES,
  ] },
  { id: "photos", label: msg("Photo pages"), hint: msg("Photos you pick, one to six on a page"), group: msg("Your own"), photos: true, title: () => t("Photos"), options: [
    { id: "per", label: msg("Photos on a page"), start: 2, choices: [1, 2, 4, 6].map((value) => ({ value, label: () => tn(value, "{n} on a page", "{n} on a page") })) }, CAPTIONS, NAMES,
  ] },
  { id: "portraits", label: msg("Portraits"), hint: msg("Fuller pages about people you pick"), group: msg("People"), people: true, parts: true, title: () => t("Portraits"), options: [
    { id: "photos", label: msg("Photos"), start: 6, choices: [{ value: 0, label: msg("Only the portrait") }, { value: 6, label: msg("Up to 6 more photos") }, { value: 99, label: msg("All their photos") }] },
    { id: "notes", label: msg("Biography and notes"), start: 1 }, { id: "every", label: msg("All facts"), start: 0 }, { id: "apart", label: msg("Everyone on a new page"), start: 1 },
  ] },
  ...REPORT_CHAPTERS.map((k): ChapterKind => ({
    id: k.id, label: k.label, hint: k.hint, group: msg("People"), person: true, ...(k.about === "family" && { family: true }), options: k.options.filter((o) => !TOGETHER.has(o.id)),
    title: TITLES[k.id] ?? (() => inEnglish(k.label)), ...((k.id === "ancestor-report" || k.id === "descendant-report") && { parts: true }),
  })),
  ...CHARTS.filter((k) => k.person).map((k): ChapterKind => ({ id: k.id, label: k.label, hint: k.hint, group: msg("Charts"), person: true, ...(k.picks && { picks: k.picks }), options: k.options, title: (n) => (n ? t("{chart} of {name}", { chart: say(k.label), name: n }) : say(k.label)) })),
];
export const chapterKind = (id: string): ChapterKind | undefined => CHAPTERS.find((k) => k.id === id);

export function readChapterValues(k: ChapterKind, asked: Record<string, unknown>): Record<string, number> {
  const report = REPORTS.find((r) => r.id === k.id), chart = CHARTS.find((c) => c.id === k.id);
  const all = report ? readReportValues(report, asked) : chart ? readValues(chart, asked) : Object.fromEntries(k.options.map((o) => { const v = asked[o.id] === undefined ? NaN : Number(asked[o.id]); return [o.id, (o.choices?.map((c) => c.value) ?? [0, 1]).includes(v) ? v : o.start]; }));
  return Object.fromEntries(k.options.map((o) => [o.id, all[o.id]!]));
}

export const newChapter = (kind: string, person?: string, values: Record<string, unknown> = {}): Chapter => {
  const k = chapterKind(kind)!;
  return { id: newId(), kind, ...(k.person && person && { person }), ...(k.people && { people: person ? [person] : [] }), ...(k.photos && { photos: [] }), ...(k.text && { html: "" }), values: readChapterValues(k, values) };
};

export type BookStart = "ancestors" | "descendants" | "empty";
/** A new book. name: of the person, and of the couple for a book about descendants. */
export function newBook(start: BookStart, person?: string, name = ""): Book {
  const chapters = start === "empty" ? [newChapter("cover"), newChapter("contents")] : [
    newChapter("cover"), newChapter("contents"),
    ...(start === "ancestors" ? [newChapter("fan", person), newChapter("ancestor-report", person, { generations: 5, children: 1 })] : [newChapter("descendant-chart", person, { down: 2 }), newChapter("descendant-report", person, { generations: 5 })]),
    newChapter("sources"), newChapter("index"),
  ];
  return { id: newId(), title: start === "ancestors" ? t("The ancestors of {name}", { name }) : start === "descendants" ? t("The family of {name}", { name }) : t("Our family"), subtitle: "", author: "", paper: "a4", bound: false, living: "names", chapters };
}

/** At most this many books, and chapters in one. */
export const MOST_BOOKS = 200, MOST_CHAPTERS = 100, MOST_PHOTOS = 500, MOST_PEOPLE = 200;
/** Letters in one text, formatting included. A longer one is refused, not cut: nobody's words get lost. */
export const MOST_TEXT = 1_000_000;
const ID = /^[\w-]{1,60}$/;
/** A book as sent or stored, with only what belongs in one. Nothing when it is not a book. */
export function readBook(raw: unknown): Book | undefined {
  const b = raw as Partial<Record<keyof Book, unknown>> | null | undefined;
  if (!b || typeof b !== "object" || typeof b.id !== "string" || !ID.test(b.id) || !Array.isArray(b.chapters) || b.chapters.length > MOST_CHAPTERS) return undefined;
  const text = (x: unknown, most: number) => (typeof x === "string" ? x.slice(0, most) : ""), id = (x: unknown) => (typeof x === "string" && x && x.length <= 100 ? x : undefined);
  const seen = new Set<string>(), chapters: Chapter[] = [];
  for (const c of b.chapters as (Partial<Record<keyof Chapter, unknown>> | null)[]) {
    const k = chapterKind(String(c?.kind));
    if (!c || !k || typeof c.id !== "string" || !ID.test(c.id) || seen.has(c.id) || (k.once && chapters.some((x) => x.kind === k.id))) continue;
    seen.add(c.id);
    const title = text(c.title, 200), person = k.person && id(c.person), family = k.family && id(c.family);
    if (typeof c.html === "string" && c.html.length > MOST_TEXT) return undefined;
    const html = k.text && { html: typeof c.html === "string" && c.html.trim() ? balanced(noteHtml(c.html)) : "" };
    const photos = k.photos && { photos: (Array.isArray(c.photos) ? c.photos : []).slice(0, MOST_PHOTOS).flatMap((x: { id?: unknown; caption?: unknown } | null) => { const p = id(x?.id); return p ? [{ id: p, ...(typeof x!.caption === "string" && { caption: x!.caption.slice(0, 500) }) }] : []; }) };
    const people = (k.people || (k.picks && Array.isArray(c.people))) && { people: [...new Set((Array.isArray(c.people) ? c.people : []).flatMap((x) => id(x) ?? []))].slice(0, MOST_PEOPLE) };
    chapters.push({ id: c.id, kind: k.id, ...(title && { title }), ...(person && { person }), ...(family && { family }), ...html, ...photos, ...people, values: readChapterValues(k, (c.values ?? {}) as Record<string, unknown>) });
  }
  const photo = id(b.photo);
  return {
    id: b.id, title: text(b.title, 200), subtitle: text(b.subtitle, 300), author: text(b.author, 200), ...(photo && { photo }),
    paper: b.paper === "a5" ? "a5" : "a4", bound: b.bound === true, living: b.living === "all" || b.living === "none" ? b.living : "names", chapters,
  };
}
