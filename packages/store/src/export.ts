// Export a tree: choose what goes in (model/select.ts), write it in one of
// four formats, with the photos left out, linked or packed in, then read the
// file back and compare (verify.ts).
//
//   GEDCOM 5.5.1   .ged, or .zip with the photos in a media folder beside it
//   GEDCOM 7       .ged, or .gdz (GEDCOM 7's own zip, with the photos)
//   Gramps XML     .gramps (gzipped), or .gpkg (Gramps' package, with the photos)
//   Atavus archive   .atavus: everything, ids kept, for another Atavus or a backup

import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { importGedcom, writeGedcom, type GedcomVersion } from "@atavus/gedcom";
import { importGramps, writeGrampsXml } from "@atavus/gramps";
import { selectForExport, type Collection, type ExportSelection, type Id, type Media, type Tree, did } from "@atavus/model";
import { readArchive, writeArchive, type HistoryRow } from "./archive";
import { readTar, TarGzWriter } from "./tar";
import { verifyExport, type MediaCheck, type VerifyFormat, type VerifyReport } from "./verify";
import { ZipReader, ZipWriter } from "./zip";

export type ExportFormat = VerifyFormat;
export type PhotoMode = "none" | "links" | "files";

export const EXPORT_FORMATS: Record<ExportFormat, { label: string; plain: string; packed: string }> = {
  gedcom551: { label: "GEDCOM 5.5.1", plain: ".ged", packed: ".zip" },
  gedcom7: { label: "GEDCOM 7", plain: ".ged", packed: ".gdz" },
  gramps: { label: "Gramps XML", plain: ".gramps", packed: ".gpkg" },
  atavus: { label: "Atavus archive", plain: ".atavus", packed: ".atavus" },
};

export interface ExportOptions extends Omit<ExportSelection, "media"> {
  format: ExportFormat;
  photos?: PhotoMode;
  /** File name without extension. */
  name?: string;
}

export interface ExportSource {
  tree: Tree;
  /** The tree's media folder (Media.path is relative to it). */
  mediaDir: string;
  /** For the Atavus archive: settings and, for a whole-tree export, the history. */
  settings?: Record<string, unknown>;
  history?: HistoryRow[];
  schemaVersion?: number;
  /** How large a photo is, in pixels, the right way up. */
  pixels?: (m: Media) => { w: number; h: number } | undefined;
}

export interface ExportResult {
  file: string;
  name: string;
  bytes: number;
  format: ExportFormat;
  photos: PhotoMode;
  counts: Record<Collection, number>;
  living: number;
  reduced: number;
  leftOut: Record<Collection, number>;
  /** What the format couldn't hold, by kind. */
  losses: Record<string, number>;
  /** Media records whose file isn't in the tree's media folder. */
  missingFiles: string[];
  verify: VerifyReport;
  ms: { select: number; write: number; verify: number };
}

const md5 = (b: Buffer) => createHash("md5").update(b).digest("hex");
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** Names for media files inside a package: the original file name, made unique. */
function packageNames(media: Iterable<Media>, folder: string): Map<Id, string> {
  const out = new Map<Id, string>();
  const taken = new Set<string>();
  for (const m of media) {
    if (!m.path) continue;
    let base = basename((m.originalPath || m.path).replace(/\\/g, "/")).replace(/[\u0000-\u001f<>:"|?*]/g, "_").trim() || `${m.id}${extname(m.path)}`;
    if (!extname(base) && extname(m.path)) base += extname(m.path);
    const stem = base.slice(0, base.length - extname(base).length), ext = extname(base);
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} (${n})${ext}`;
    taken.add(name.toLowerCase());
    out.set(m.id, `${folder}/${name}`);
  }
  return out;
}

/** What is typed by hand may name someone who is left out here: books, suggestions, filters, what was said about relatives' files and one's own events on the timeline go along only when everyone does. */
function withoutBooks(settings: Record<string, unknown> = {}, o: Pick<ExportOptions, "scope" | "living" | "privateRecords">): Record<string, unknown> {
  const everyone = (o.scope?.kind ?? "all") === "all" && (o.living ?? "full") === "full" && o.privateRecords !== false;
  return everyone ? settings : Object.fromEntries(Object.entries(settings).flatMap(([k, v]) => (k === "books" || k.startsWith("relative:") || k === "suggestions" || k === "suggestedFiles" || k === "filters" ? [] : k === "history" && v && typeof v === "object" ? [[k, { ...v, own: [] }]] : [[k, v]])));
}

export async function exportTree(src: ExportSource, opts: ExportOptions, outDir: string): Promise<ExportResult> {
  const photos = opts.photos ?? "links";
  const t0 = performance.now();
  const sel = selectForExport(src.tree, { ...opts, media: photos !== "none" });
  const A = sel.tree;
  const t1 = performance.now();
  const whole = (opts.scope?.kind ?? "all") === "all" && (opts.living ?? "full") === "full" && opts.privateRecords !== false && opts.notes !== false && opts.sources !== false && photos !== "none";
  const packed = photos === "files";
  const fmt = EXPORT_FORMATS[opts.format];
  const stamp = new Date().toISOString().slice(0, 10);
  const name = `${(opts.name ?? src.tree.meta.name ?? "tree").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim() || "tree"} ${stamp}${packed ? fmt.packed : fmt.plain}`;
  const file = join(outDir, name);
  if (existsSync(file)) rmSync(file);

  const fileOf = (m: Media) => join(src.mediaDir, m.path ?? "");
  const hasFile = (m: Media) => !!m.path && existsSync(fileOf(m));
  const missingFiles = [...A.media.values()].filter((m) => m.path && !hasFile(m)).map((m) => m.path!);
  const inPackage = packed ? packageNames([...A.media.values()].filter(hasFile), "media") : new Map<Id, string>();
  /** Links-only exports point at where each file was when it was imported, or else where it is now. */
  const linkOf = (m: Media) => inPackage.get(m.id) ?? (m.originalPath || (m.path ? fileOf(m) : ""));

  let losses: Record<string, number> = {};
  let verify: VerifyReport;
  const media: MediaCheck = { expected: inPackage.size, found: 0, damaged: [], missing: [] };
  const wantSha = new Map<string, string>(); // package path → checksum of the tree's file
  const t2 = { v: 0 };

  if (opts.format === "gedcom551" || opts.format === "gedcom7") {
    const version: GedcomVersion = opts.format === "gedcom7" ? "7.0" : "5.5.1";
    const gedName = opts.format === "gedcom7" ? "gedcom.ged" : name.replace(/\.zip$/, ".ged");
    const w = writeGedcom(A, { version, mediaFile: linkOf, fileName: gedName, pixels: src.pixels });
    losses = w.losses;
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(w.text, "utf8")]);
    if (packed) {
      const zip = new ZipWriter(file);
      try {
        zip.add(gedName, bytes);
        for (const [id, p] of inPackage) { const b = readFileSync(fileOf(A.media.get(id)!)); wantSha.set(p, sha(b)); zip.add(p, b); }
        zip.close();
      } catch (e) { zip.abort(); throw e; }
    } else writeFileSync(file, bytes);
    t2.v = performance.now();
    // read back
    let gedBytes: Buffer = bytes;
    if (packed) {
      const z = new ZipReader(file);
      try {
        gedBytes = z.get(gedName) ?? Buffer.alloc(0);
        for (const [p, want] of wantSha) {
          let b: Buffer | undefined;
          try { b = z.get(p); } catch { media.damaged.push(p); continue; }
          if (!b) media.missing.push(p); else if (sha(b) !== want) media.damaged.push(p); else media.found++;
        }
      } finally { z.close(); }
    }
    const back = importGedcom(gedBytes, { name: A.meta.name });
    const tag: Partial<Record<Collection, string>> = { persons: "INDI", families: "FAM", sources: "SOUR", repositories: "REPO", media: "OBJE", notes: "NOTE" };
    verify = verifyExport({
      format: opts.format, expected: A, found: back.tree, writes: w.writes, ...(packed ? { media } : {}),
      idMap: (c, id) => (tag[c] && w.refOf.has(id) ? back.idOf.get(`${tag[c]}:${w.refOf.get(id)}`) : undefined),
    });
  } else if (opts.format === "gramps") {
    const sums = new Map<Id, string>();
    const bufs = new Map<Id, Buffer>();
    if (packed) for (const id of inPackage.keys()) { const b = readFileSync(fileOf(A.media.get(id)!)); bufs.set(id, b); sums.set(id, md5(b)); }
    const w = writeGrampsXml(A, { mediaSrc: linkOf, mediaChecksum: (m) => sums.get(m.id) });
    losses = w.losses;
    if (packed) {
      const tar = new TarGzWriter(file);
      await tar.add("data.gramps", Buffer.from(w.xml, "utf8"));
      for (const [id, p] of inPackage) { const b = bufs.get(id)!; wantSha.set(p, sha(b)); await tar.add(p, b); bufs.delete(id); }
      await tar.close();
    } else writeFileSync(file, gzipSync(Buffer.from(w.xml, "utf8")));
    t2.v = performance.now();
    let xml = "";
    if (packed) {
      await readTar(file, (e) => {
        if (e.name === "data.gramps") { xml = e.data.toString("utf8"); return; }
        const want = wantSha.get(e.name);
        if (want === undefined) return;
        if (sha(e.data) !== want) media.damaged.push(e.name); else media.found++;
        wantSha.delete(e.name);
      });
      media.missing.push(...wantSha.keys());
    } else xml = gunzipSync(readFileSync(file)).toString("utf8");
    const back = importGramps(xml, { name: A.meta.name });
    verify = verifyExport({
      format: "gramps", expected: A, found: back.tree, ...(packed ? { media } : {}),
      idMap: (_c, id) => { const h = w.handleOf.get(id); return h ? back.idOf.get(h) : undefined; },
    });
  } else {
    const zip = new ZipWriter(file);
    try {
      writeArchive(zip, {
        tree: A, settings: whole ? src.settings ?? {} : withoutBooks(src.settings, opts), ...(whole && src.history ? { history: src.history } : {}),
        ...(packed ? { mediaDir: src.mediaDir } : {}), schemaVersion: src.schemaVersion ?? 0, complete: whole,
      });
      zip.close();
    } catch (e) { zip.abort(); throw e; }
    t2.v = performance.now();
    const back = readArchive(file, { checkMedia: packed });
    try {
      if (packed) {
        const want = new Set([...A.media.values()].filter(hasFile).map((m) => m.path!));
        media.expected = want.size;
        for (const p of want) if (back.mediaPaths.includes(p)) media.found++; else media.missing.push(p);
        media.damaged = back.damaged.filter((d) => d.startsWith("media/"));
      }
      verify = verifyExport({ format: "atavus", expected: A, found: back.tree, idMap: (_c, id) => id, ...(packed ? { media } : {}) });
      const damaged = back.damaged.filter((d) => !d.startsWith("media/"));
      if (damaged.length) { verify.ok = false; verify.differences.push({ what: did("Files in the archive that don't match their checksum"), count: damaged.length, examples: damaged.slice(0, 5) }); }
    } finally { back.zip.close(); }
  }
  if (photos === "links" && A.media.size) losses[did("Photo files (links only: the files themselves are not in the export)")] = A.media.size;
  if (packed && missingFiles.length) losses[did("Photos whose file is missing from the tree's media folder")] = missingFiles.length;

  const counts = Object.fromEntries(Object.entries(A).filter(([k]) => k !== "meta").map(([k, m]) => [k, (m as Map<Id, unknown>).size])) as Record<Collection, number>;
  return {
    file, name, bytes: statSync(file).size, format: opts.format, photos, counts,
    living: sel.living, reduced: sel.reduced, leftOut: sel.leftOut, losses, missingFiles, verify,
    ms: { select: Math.round(t1 - t0), write: Math.round(t2.v - t1), verify: Math.round(performance.now() - t2.v) },
  };
}
