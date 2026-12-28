// Reports as web pages and as Word files, with their photos in them (the
// reports themselves are in model/reports).
import { ZipWriter } from "@atavus/store";
import sharp from "sharp";
import { filterField, filterPeople, filterSays, packCode, readFilter, ruleSays, say, surnameText, t, makeReport, type ChosenPeople, type PeopleFilter, type SavedFilter, pictureKey, picturesOf, reportHtml, reportWord, type Picture, type ReportAsk, type ReportKind, type ReportLiving, type WordFiles, type WordPicture } from "@atavus/model";
import { thumbnail } from "./thumbs";
import type { TreeState } from "./tree-state";

export const today = () => new Date().toLocaleDateString(packCode() === "en" ? "en-GB" : packCode(), { day: "numeric", month: "long", year: "numeric" });

/** The photos by pictureKey, each made into what is needed. */
async function load<T>(state: TreeState, list: (Picture & { size: number })[], into: (webp: Buffer) => T | Promise<T>): Promise<Map<string, T>> {
  const pictures = new Map<string, T>(), largest = new Map<string, (typeof list)[number]>();
  // one that is on several pages is there once, as large as the largest needs it
  for (const p of list) { const k = pictureKey(p), had = largest.get(k); if (!had || p.size > had.size) largest.set(k, p); }
  await Promise.all([...largest].map(async ([key, p]) => {
    const file = state.tree.media.get(p.mediaId)?.path;
    if (!file) return;
    try {
      const b = await thumbnail({ mediaDir: state.store.mediaDir, file, mediaId: p.mediaId, region: p.region, size: p.size, fit: p.whole ? "inside" : "cover" });
      pictures.set(key, await into(b));
    } catch { /* a picture that can't be read is left out */ }
  }));
  return pictures;
}
/** As addresses with the photo in them. */
export const loadPictures = (state: TreeState, list: (Picture & { size: number })[]) => load(state, list, (b) => `data:image/webp;base64,${b.toString("base64")}`);
/** For a Word file, which can't hold WebP. */
export const wordPictures = (state: TreeState, list: (Picture & { size: number })[]) => load(state, list, async (b): Promise<WordPicture> => {
  const { data, info } = await sharp(b).flatten({ background: "#ffffff" }).jpeg({ quality: 86 }).toBuffer({ resolveWithObject: true });
  return { data, type: "jpeg", w: info.width, h: info.height };
});

export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export function docx(files: WordFiles): Buffer {
  const zip = new ZipWriter();
  for (const [name, data] of files) zip.add(name, typeof data === "string" ? data : Buffer.from(data));
  zip.close();
  return zip.bytes();
}
/** For a file someone downloads: without what a file name can't have. */
export const attachment = (name: string) => `attachment; filename*=UTF-8''${encodeURIComponent(name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " -").slice(0, 120)).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;

/** Who a list is about (without a filter, everyone), from the filter in its address. saved: the filters of the tree; none for a viewer, who may not ask about what only editors see. null: not a filter. */
export function chosenPeople(state: TreeState, asked: string | undefined, living: ReportLiving, saved?: SavedFilter[]): ChosenPeople | null {
  let filter: ReturnType<typeof readFilter>;
  try { filter = asked ? readFilter(JSON.parse(asked)) : { rules: [] }; } catch { return null; }
  if (!filter || (!saved && filter.rules.some((r) => filterField(r.field)!.edits))) return null;
  const { tree, index } = state;
  if (!filter.rules.some(ruleSays)) return { ids: [...tree.persons.keys()].filter((id) => !state.hidden.has(id)), said: [t("Everyone in the tree")] };
  const home = state.homePersonId(), alive = living === "none" ? state.alive : undefined;
  const who = (id = home) => { const p = id ? tree.persons.get(id) : undefined, n = p?.names[0]; return !p || state.hidden.has(p.id) || (alive && (alive.has(p.id) || p.private)) ? t("one person") : (n && [n.given, surnameText(n)].filter(Boolean).join(" ")) || t("(no name)"); };
  const same = (f: PeopleFilter) => JSON.stringify([!!f.any, f.rules]), kept = saved?.find((f) => same(f) === same(filter)), [only, ...rest] = filter.rules;
  return {
    ids: filterPeople(tree, index, filter, { home, alive: state.alive, saved }).filter((id) => !state.hidden.has(id)), said: filterSays(filter, { who, saved }),
    name: kept?.name ?? (only?.field === "tag" && !only.not && !rest.length ? only.value : undefined),
  };
}

export async function reportPage(state: TreeState, kind: ReportKind, ask: ReportAsk, living: ReportLiving): Promise<{ title: string; html: string; hidden: boolean; ics?: string } | undefined> {
  const made = makeReport(kind, state.tree, state.index, ask, living, { alive: state.alive });
  if (!made) return undefined;
  const pictures = await loadPictures(state, picturesOf(made.doc));
  return { title: `${say(kind.label)}: ${made.doc.title}`, hidden: made.hidden, ...(made.ics && { ics: made.ics }), html: reportHtml(made.doc, { kind: say(kind.label), made: t("Made {date}.", { date: today() }), pictures }) };
}

export async function reportFile(state: TreeState, kind: ReportKind, ask: ReportAsk, living: ReportLiving, letter: boolean): Promise<{ title: string; file: Buffer } | undefined> {
  const made = makeReport(kind, state.tree, state.index, ask, living, { alive: state.alive });
  if (!made) return undefined;
  const pictures = await wordPictures(state, picturesOf(made.doc));
  return { title: `${say(kind.label)}: ${made.doc.title}`, file: docx(reportWord(made.doc, { kind: say(kind.label), made: t("Made {date}.", { date: today() }), letter, pictures })) };
}
