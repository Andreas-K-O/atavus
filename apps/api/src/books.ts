// Family books: kept with the tree as a setting, so backups and undoing a
// restore have them too, and made into one long page for the browser to cut.

import { chapterKind, readBook } from "@atavus/layout/book";
import type { ChartData } from "@atavus/layout/chart";
import { chartKind, readValues } from "@atavus/layout/charts";
import { smallest } from "@atavus/layout/paper";
import { bookHtml, bookWord, dateText, photoCaption, portraitsReport, type BookPhoto, bookPage, chartOnPage, displayName, makeReport, notePlain, pictureKey, picturesOf, readReportValues, reportKind, type Book, type Chapter, type ChapterContent, type Picture, type WordPicture, years, t, tn } from "@atavus/model";
import type { Charts } from "./charts/charts";
import sharp from "sharp";
import { docx, loadPictures, today, wordPictures } from "./reports";
import type { TreeState } from "./tree-state";

const KEY = "books";
/** Letters smaller than this are hard to read, in points. */
const READABLE = 4.5;
const POINTS = 72 / 25.4;

export function books(state: TreeState): Book[] {
  return Object.values(state.getSetting<Record<string, unknown>>(KEY) ?? {}).flatMap((x) => readBook(x) ?? []);
}
export function saveBook(state: TreeState, b: Book) { state.setSetting(KEY, { ...state.getSetting<Record<string, unknown>>(KEY), [b.id]: b }); }
export function removeBook(state: TreeState, id: string): boolean {
  const all = { ...state.getSetting<Record<string, unknown>>(KEY) };
  if (!(id in all)) return false;
  delete all[id];
  state.setSetting(KEY, all);
  return true;
}

/** notes: by chapter, what to know about it. coverLiving: the photo on the cover shows someone living. */
export interface BookMade { html: string; titles: Record<string, string>; notes: Record<string, string>; coverLiving: boolean }

/** What is in the chapters, whatever it is made into. photo: the cover's, when it is still there. */
async function contents(state: TreeState, charts: Charts, b: Book) {
  const { tree, index, graph } = state, { livingAge } = state.options(), page = bookPage(b), living = state.alive;
  const hidden = (id: string) => living.has(id) || !!tree.persons.get(id)?.private;
  const texts = b.chapters.find((c) => c.kind === "sources")?.values.sourceTexts ?? 0, wantSources = b.chapters.some((c) => c.kind === "sources") ? 1 : 0;
  const titles: Record<string, string> = {}, notes: Record<string, string> = {}, pictures: (Picture & { size: number })[] = [];

  const mention = (id: string) => { const p = graph.persons.get(id)!; return { id, given: p.given || "(no name)", surname: p.surname || "(no surname)", years: b.living !== "all" && hidden(id) ? "" : years(p) }; };
  const inPhoto = (id: string) => (index.usedBy.get(id) ?? []).flatMap((u) => (u.collection === "persons" ? [u.id] : []));
  const showsLiving = (id: string) => inPhoto(id).some(hidden);
  /** A photo with what is said under it: what was typed, else its title and date in the tree, and who is in it. */
  const photoOf = (x: { id: string; caption?: string }, v: Record<string, number>): BookPhoto | undefined => {
    const m = tree.media.get(x.id);
    if (!m?.path || !(m.mime ?? "image/").startsWith("image/")) return undefined;
    const people = v.names ? [...new Set(inPhoto(x.id))].filter((id) => b.living !== "none" || !hidden(id)).map((id) => graph.persons.get(id)!) : [];
    // a title in the tree may name someone who is not to be named
    const quiet = b.living === "none" && showsLiving(x.id), said = !v.captions ? "" : x.caption !== undefined ? x.caption.trim() : quiet ? "" : [photoCaption(m.title), dateText(m.date)].filter(Boolean).join(", ");
    return {
      mediaId: x.id, caption: [said, people.map(displayName).filter((n) => !said.includes(n)).join(", ")].filter(Boolean).join(said.endsWith(".") ? " " : ". "),
      people: people.map((p) => mention(p.id)),
    };
  };

  const write = async (c: Chapter): Promise<ChapterContent | undefined> => {
    const kind = chapterKind(c.kind)!, title = c.title || kind.title(), person = c.person;
    if (kind.people) {
      const there = (c.people ?? []).filter((id) => tree.persons.has(id)), gone = (c.people ?? []).length - there.length;
      if (gone) notes[c.id] = tn(gone, "One person is no longer in the tree and left out.", "{n} people are no longer in the tree and left out.");
      if (!there.length) { notes[c.id] ??= t("Choose whom it is about."); return undefined; }
      const v = c.values, doc = portraitsReport(tree, index, there, b.living, { photos: true, notes: !!v.notes, sources: !!wantSources, sourceTexts: !!texts }, { every: !!v.every, photos: v.photos!, apart: !!v.apart }, livingAge);
      const closed = b.living === "all" ? 0 : there.filter(hidden).length;
      if (closed) notes[c.id] ??= tn(closed, "One of them counts as living or private, so the details are left out.", "{n} of them count as living or private, so the details are left out.");
      pictures.push(...picturesOf(doc));
      return { is: "report", title, doc, parts: true };
    }
    if (kind.photos) {
      const photos = (c.photos ?? []).flatMap((x) => photoOf(x, c.values) ?? []), gone = (c.photos ?? []).length - photos.length;
      const closed = b.living === "all" ? 0 : photos.filter((x) => showsLiving(x.mediaId)).length;
      if (gone) notes[c.id] = tn(gone, "One photo is no longer in the tree and left out.", "{n} photos are no longer in the tree and left out.");
      else if (closed) notes[c.id] = tn(closed, "One photo shows someone who counts as living. Printed all the same, since you chose it.", "{n} photos show someone who counts as living. Printed all the same, since you chose them.");
      const written = !!notePlain(c.html ?? "");
      if (kind.text ? !photos.length && !written : !photos.length) { notes[c.id] ??= kind.text ? t("Nothing is written yet.") : t("Pick some photos."); return undefined; }
      const per = kind.text ? 0 : c.values.per!;
      for (const x of photos) pictures.push({ mediaId: x.mediaId, whole: true, size: per === 1 ? 1600 : per >= 4 ? 900 : 1200 });
      return kind.text ? { is: "text", title, html: written ? c.html! : "", photos, where: c.values.where!, across: c.values.across! } : { is: "photos", title, photos, per };
    }
    if (!kind.person) return { is: c.kind as "cover", title };
    if (!person || !tree.persons.has(person)) { notes[c.id] = person ? t("This person is no longer in the tree. Choose someone else.") : t("Choose whom it is about."); return undefined; }
    const report = reportKind(c.kind);
    if (report) {
      const made = makeReport(report, tree, index, { person, family: c.family, values: { ...readReportValues(report, c.values), sources: wantSources, sourceTexts: texts, index: 0 } }, b.living, { livingAge });
      if (!made) { notes[c.id] = t("This person has no family in the tree. Choose someone else."); return undefined; }
      // in a list of generations the living are to be expected; a chapter about one is nearly empty
      if (made.hidden && !kind.parts && c.kind !== "statistics") notes[c.id] = t("Counts as living or is private, so the details are left out.");
      pictures.push(...picturesOf(made.doc));
      return { is: "report", title: c.title || kind.title(made.doc.title), doc: made.doc, parts: !!kind.parts };
    }
    const chart = chartKind(c.kind)!, ask = { kind: chart, person, values: readValues(chart, c.values), people: (c.people ?? [person]).filter((id) => tree.persons.has(id)) };
    const data = JSON.parse(await charts.chart(ask)) as ChartData, svg = await charts.svg(ask, { photos: true, living: b.living, plain: true });
    const [, w, h] = /<svg[^>]* width="([\d.]+)" height="([\d.]+)"/.exec(svg) ?? [], on = chartOnPage(page, Number(w), Number(h));
    if (smallest(data) * on.scale * POINTS < READABLE) notes[c.id] = t("The smallest names are hard to read at this size. Fewer generations make them larger.");
    const name = b.living === "none" && hidden(person) ? undefined : displayName(graph.persons.get(person)!);
    return { is: "chart", title: c.title || kind.title(name), src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`, w: Number(w), h: Number(h),
      people: data.ids.filter((id) => graph.persons.has(id) && (b.living !== "none" || !hidden(id))).map(mention) };
  };

  // one after the other: each report is worked out in one go, and the server has others to answer in between
  const parts: (ChapterContent | undefined)[] = [];
  for (const c of b.chapters) {
    const made = await write(c);
    parts.push(made);
    titles[c.id] = made?.title ?? c.title ?? chapterKind(c.kind)!.title();
    await new Promise((r) => setImmediate(r));
  }
  const photo = b.photo && tree.media.has(b.photo) ? b.photo : undefined;
  if (photo) pictures.push({ mediaId: photo, size: 1600, whole: true });
  return { parts, pictures, photo, titles, notes, coverLiving: !!photo && b.living !== "all" && showsLiving(photo) };
}

export async function makeBook(state: TreeState, charts: Charts, b: Book): Promise<BookMade> {
  const { parts, pictures, photo, ...about } = await contents(state, charts, b);
  return { html: bookHtml({ ...b, photo }, parts, { made: t("Made {date}.", { date: today() }), pictures: await loadPictures(state, pictures) }), ...about };
}

/** Along the longest side of a chart, in pixels: sharp on paper, and not too much for the program that opens it. */
const CHART_PIXELS = 3600;
/** The book as a Word file, with the charts as pictures. */
export async function bookFile(state: TreeState, charts: Charts, b: Book): Promise<Buffer> {
  const { parts, pictures, photo } = await contents(state, charts, b), drawn = new Map<number, WordPicture>();
  for (const [i, c] of parts.entries()) if (c?.is === "chart") {
    const svg = Buffer.from(c.src.slice(c.src.indexOf(",") + 1), "base64"), scale = CHART_PIXELS / Math.max(c.w, c.h);
    const { data, info } = await sharp(svg, { density: Math.min(2400, 72 * scale), limitInputPixels: false, unlimited: true }).resize(Math.round(c.w * scale), Math.round(c.h * scale), { fit: "fill" })
      .flatten({ background: "#ffffff" }).png().toBuffer({ resolveWithObject: true });
    drawn.set(i, { data, type: "png", w: info.width, h: info.height });
  }
  return docx(bookWord({ ...b, photo }, parts, { made: t("Made {date}.", { date: today() }), pictures: await wordPictures(state, pictures), charts: drawn }));
}
