// Import a family tree file into a tree folder: GEDCOM (.ged, or .gdz/.zip
// with its media files), Gramps XML (.gramps), a Gramps package (.gpkg, XML
// plus all media files) or an Atavus archive (.atavus, restored as it was).
// Media from a package are copied into the tree's media folder as
// media/<first 2 chars of id>/<id>.<ext>, checked against Gramps' MD5.

import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { constants, gunzipSync } from "node:zlib";
import { importGedcom, type ImportReport as GedcomReport } from "@atavus/gedcom";
import { importGramps, type GrampsImportReport } from "@atavus/gramps";
import { buildIndex, checkTree, COLLECTIONS, summarize, treeCounts, type ImportReportBase, type Tree, did, t, type Collection } from "@atavus/model";
import { ARCHIVE_MARKERS, readArchive } from "./archive";
import { readTar } from "./tar";
import { ZipReader } from "./zip";
import { closeTree, openTree, restoreHistory, saveTree, setSetting, treeExists } from "./index";

export interface MediaReport {
  /** Files in the package. */
  filesInPackage: number;
  /** Media records whose file was found and copied in. */
  copied: number;
  /** Copied, but the MD5 differs from what Gramps recorded (file changed after it was linked). */
  checksumDiffers: string[];
  /** Media records with no file in the package (paths as Gramps had them). */
  missing: string[];
  /** Files in the package no media record points at; kept in media/unlinked/. */
  unlinked: string[];
  /** Media records sharing one file with another record (each gets a copy). */
  sharedFiles: number;
  bytes: number;
}

/** Reading an Atavus archive back in. */
export interface ArchiveReport extends ImportReportBase {
  format: "atavus";
  /** The archive holds the whole tree and its history (not a selection). */
  complete: boolean;
  exportedAt: string;
}

/** A name for the tree from the name of its file, without the date an export puts there. */
/** As they are called in the report of an import. */
const CHECKED: Record<Collection, string> = { persons: did("People"), families: did("Families"), events: did("Events"), places: did("Places"), sources: did("Sources"), citations: did("Citations"), repositories: did("Repositories"), notes: did("Notes"), media: did("Media") };
export const nameFrom = (file: string) => file.replace(/\.[^.]+$/, "").replace(/[ _-]+\d{4}-\d\d-\d\d(\b.*)?$/, "").trim().slice(0, 200) || t("Imported tree");

/** Something about the file the user can understand. */
export class ImportError extends Error {}
/** Reading the file, working out the records, copying photos, writing the tree. */
export type ImportStep = "read" | "records" | "photos" | "save";
type Kind = "ged" | "gramps" | "gpkg" | "atavus" | "gedzip";

/** What a file is, told by what is in it: names and endings get changed on the way. */
export function kindOfFile(file: string): Kind | undefined {
  const head = Buffer.alloc(64 * 1024), fd = openSync(file, "r");
  let n: number;
  try { n = readSync(fd, head, 0, head.length, 0); } finally { closeSync(fd); }
  let b: Buffer = head.subarray(0, n);
  if (b[0] === 0x50 && b[1] === 0x4b) {
    let z: ZipReader;
    try { z = new ZipReader(file); } catch { throw new ImportError(did("This zip file is damaged, or not all of it is here.")); }
    try { return ARCHIVE_MARKERS.some((m) => z.entries.has(m)) ? "atavus" : [...z.entries.keys()].some((e) => /\.ged$/i.test(e)) ? "gedzip" : undefined; } finally { z.close(); }
  }
  if (b[0] === 0x1f && b[1] === 0x8b) { try { b = gunzipSync(b, { finishFlush: constants.Z_SYNC_FLUSH }); } catch { throw new ImportError(did("This file is damaged.")); } }
  if (b.length > 262 && b.toString("latin1", 257, 262) === "ustar") return "gpkg";
  const text = b.subarray(0, 4096).toString("latin1").replace(/\0/g, "").replace(/^[^0-9<]{0,3}/, "").trimStart(); // UTF-16 and byte order marks too
  return /^0+ +HEAD\b/i.test(text) ? "ged" : text.startsWith("<") && /<database\b/.test(b.toString("latin1")) ? "gramps" : undefined;
}

export interface FileImportResult {
  tree: Tree;
  report: GedcomReport | GrampsImportReport | ArchiveReport;
  media?: MediaReport;
  ms: { read: number; import: number; media: number; save: number };
}

/** Compare paths as Gramps writes them in the XML and in the package: slashes, case, leading "./" or "/". */
const normPath = (p: string) => p.replace(/\\/g, "/").replace(/^\.?\/+/, "").replace(/^[a-z]:\//i, "").toLowerCase();

/** An archive is taken over as it is, so its ids and paths must not lead out of the tree's folder. */
function refuseOddPaths(tree: Tree) {
  for (const c of COLLECTIONS) for (const id of tree[c].keys()) if (!/^[\w-]{1,100}$/.test(id)) throw new ImportError(did("This archive is damaged: it has a record with an odd id."));
  for (const m of tree.media.values()) if (m.path && (/^[\\/]|:/.test(m.path) || m.path.split(/[\\/]/).includes(".."))) throw new ImportError(did("This archive is damaged: it has a photo outside its own folder."));
}

const gunzipIfNeeded = (b: Buffer) => (b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b);

export async function importTreeFile(file: string, dir: string, opts: { replace?: boolean; name?: string; /** What the user calls the file, when it is kept under another name. */ fileName?: string; onProgress?: (step: ImportStep, done?: number, total?: number) => void } = {}): Promise<FileImportResult> {
  if (treeExists(dir) && !opts.replace) throw new Error(`${dir} already holds a tree; pass replace to overwrite it`);
  const fileName = opts.fileName ?? basename(file), kind = kindOfFile(file), tell = opts.onProgress ?? (() => {});
  if (!kind) throw new ImportError(did("This is not a family tree file that can be read. Use a GEDCOM file (.ged, .gdz or .zip), a Gramps file (.gramps or .gpkg) or an Atavus archive (.atavus)."));
  if (opts.replace && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  const name = opts.name ?? nameFrom(fileName);
  tell("read");
  const t0 = performance.now();
  const store = openTree(dir);
  try {
    let tree: Tree;
    let report: GedcomReport | GrampsImportReport | ArchiveReport;
    let restore: (() => void) | undefined;
    let media: MediaReport | undefined;
    let t1: number, t2: number, t3: number;

    if (kind === "ged") {
      const bytes = readFileSync(file);
      t1 = performance.now();
      tell("records");
      ({ tree, report } = importGedcom(bytes, { name }));
      t2 = t3 = performance.now();
    } else if (kind === "gramps") {
      const xml = gunzipIfNeeded(readFileSync(file)).toString("utf8");
      t1 = performance.now();
      tell("records");
      ({ tree, report } = importGramps(xml, { name }));
      t2 = t3 = performance.now();
    } else if (kind === "gpkg") {
      // 1. unpack: XML in memory, media files into a staging folder
      const staging = join(store.mediaDir, ".incoming");
      mkdirSync(staging, { recursive: true });
      let xml: string | undefined;
      const staged = new Map<string, { tmp: string; name: string; md5: string; size: number }>();
      let n = 0;
      const total = statSync(file).size;
      await readTar(file, (e) => {
        if (e.name === "data.gramps" || e.name.endsWith("/data.gramps")) { xml = gunzipIfNeeded(e.data).toString("utf8"); return; }
        const tmp = join(staging, `${n++}`);
        writeFileSync(tmp, e.data);
        staged.set(normPath(e.name), { tmp, name: e.name, md5: createHash("md5").update(e.data).digest("hex"), size: e.size });
      }, (bytes) => tell("read", bytes, total));
      if (!xml) throw new ImportError(did("There is no family tree in this package (no data.gramps)."));
      t1 = performance.now();
      tell("records");
      ({ tree, report } = importGramps(xml, { name }));
      t2 = performance.now();

      // 2. file each media record's file under its id
      media = { filesInPackage: staged.size, copied: 0, checksumDiffers: [], missing: [], unlinked: [], sharedFiles: 0, bytes: 0 };
      const used = new Map<string, string>(); // package path → where its file went first
      for (const m of tree.media.values()) {
        const key = normPath(m.originalPath);
        const f = staged.get(key);
        if (!f) { media.missing.push(m.originalPath); continue; }
        const fileExt = (extname(f.name) || ".bin").toLowerCase();
        const rel = `${m.id.slice(0, 2)}/${m.id}${fileExt}`;
        const dest = join(store.mediaDir, rel);
        mkdirSync(dirname(dest), { recursive: true });
        const first = used.get(key);
        if (first) { copyFileSync(first, dest); media.sharedFiles++; } // two records, one file: each gets its own copy
        else { renameSync(f.tmp, dest); used.set(key, dest); }
        m.path = rel;
        media.copied++;
        media.bytes += f.size;
        m.checksum ??= f.md5;
        if (m.checksum.toLowerCase() !== f.md5) media.checksumDiffers.push(m.originalPath);
      }
      for (const [key, f] of staged) {
        if (used.has(key)) continue;
        const dest = join(store.mediaDir, "unlinked", f.name.replace(/\.\.+/g, "_"));
        mkdirSync(dirname(dest), { recursive: true });
        renameSync(f.tmp, dest);
        media.unlinked.push(f.name);
      }
      rmSync(staging, { recursive: true, force: true });
      t3 = performance.now();
    } else if (kind === "atavus") {
      // an Atavus archive: the same tree again, ids, settings and history included
      const a = readArchive(file, { checkMedia: true });
      try {
        t1 = performance.now();
        tell("records");
        tree = a.tree;
        if (opts.name) tree.meta.name = opts.name;
        refuseOddPaths(tree);
        const counts = treeCounts(tree);
        report = {
          format: "atavus", sourceProgram: a.manifest.program, counts, unmapped: {}, ms: 0,
          checks: COLLECTIONS.map((c) => ({ what: CHECKED[c], inFile: a.manifest.counts[c] ?? 0, imported: counts[c] })),
          warnings: a.damaged.map((d) => did("Damaged or missing in the archive: {file}", { file: d })),
          problems: summarize(checkTree(tree, buildIndex(tree))),
          complete: a.manifest.complete, exportedAt: a.manifest.exportedAt,
        };
        t2 = performance.now();
        media = { filesInPackage: a.mediaPaths.length, copied: 0, checksumDiffers: [], missing: [], unlinked: [], sharedFiles: 0, bytes: 0 };
        let done = 0;
        for (const p of a.mediaPaths) {
          tell("photos", done++, a.mediaPaths.length);
          const safe = p.replace(/\\/g, "/").split("/").filter((x) => x && x !== "." && x !== "..").join("/");
          const b = a.zip.get(`media/${p}`);
          if (!b || !safe) continue;
          const dest = join(store.mediaDir, safe);
          mkdirSync(dirname(dest), { recursive: true });
          writeFileSync(dest, b);
          media.copied++;
          media.bytes += b.length;
        }
        for (const m of tree.media.values()) if (m.path && !a.mediaPaths.includes(m.path)) media.missing.push(m.path);
        const { settings, history } = a;
        restore = () => {
          for (const [k, v] of Object.entries(settings)) setSetting(store, k, v);
          if (history.length) restoreHistory(store, history);
        };
        t3 = performance.now();
      } finally { a.zip.close(); }
    } else {
      // GEDCOM in a zip with its media files (GEDCOM 7's .gdz, or a .ged with a media folder)
      const z = new ZipReader(file);
      try {
        const gedName = z.entries.has("gedcom.ged") ? "gedcom.ged" : [...z.entries.keys()].find((n) => /\.ged$/i.test(n));
        if (!gedName) throw new ImportError(did("There is no GEDCOM file (.ged) in this zip file."));
        const bytes = z.get(gedName)!;
        t1 = performance.now();
        tell("records");
        ({ tree, report } = importGedcom(bytes, { name }));
        t2 = performance.now();
        const byPath = new Map([...z.entries.keys()].filter((n) => n !== gedName).map((n) => [normPath(n), n]));
        media = { filesInPackage: byPath.size, copied: 0, checksumDiffers: [], missing: [], unlinked: [], sharedFiles: 0, bytes: 0 };
        const used = new Set<string>();
        let done = 0;
        for (const m of tree.media.values()) {
          tell("photos", done++, tree.media.size);
          const entry = byPath.get(normPath(m.originalPath));
          if (!entry) { media.missing.push(m.originalPath); continue; }
          const b = z.get(entry)!;
          const rel = `${m.id.slice(0, 2)}/${m.id}${(extname(entry) || ".bin").toLowerCase()}`;
          const dest = join(store.mediaDir, rel);
          mkdirSync(dirname(dest), { recursive: true });
          writeFileSync(dest, b);
          if (used.has(entry)) media.sharedFiles++;
          used.add(entry);
          m.path = rel;
          m.checksum ??= createHash("md5").update(b).digest("hex");
          media.copied++;
          media.bytes += b.length;
        }
        for (const [, n] of byPath) if (!used.has(n)) media.unlinked.push(n);
        t3 = performance.now();
      } finally { z.close(); }
    }
    if (!tree.persons.size && !tree.families.size) throw new ImportError(did("There are no people in this file."));
    tell("save");

    if (kind !== "atavus") {
      tree.meta.importedFrom = fileName;
      tree.meta.importedAt = new Date().toISOString();
    }
    saveTree(store, tree);
    restore?.();
    const t4 = performance.now();
    return {
      tree, report, ...(media ? { media } : {}),
      ms: { read: Math.round(t1 - t0), import: Math.round(t2 - t1), media: Math.round(t3 - t2), save: Math.round(t4 - t3) },
    };
  } finally {
    closeTree(store);
  }
}
