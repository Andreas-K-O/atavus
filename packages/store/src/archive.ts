// The Atavus archive (.atavus): a complete copy of a tree, for moving it between
// Atavus servers and for backups. A zip of plain files, readable by anyone:
//
//   atavus-archive.json        what this is: format version, tree name, counts, checksums
//   records/<kind>.jsonl     every record exactly as stored, one JSON object per line
//   settings.json            the tree's settings (view, home person)
//   history.jsonl            the change history (undo), oldest first; full exports only
//   media/<path>             the photo and document files, as stored in the tree
//
// Ids are kept, so a restored tree is the same tree: links, settings and
// history all still fit.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { COLLECTIONS, emptyTree, type Collection, type Op, type Tree, type TreeMeta } from "@atavus/model";
import { ZipReader, type ZipWriter } from "./zip";

export const ARCHIVE_FORMAT = "atavus-archive";
export const ARCHIVE_VERSION = 1;
/** What says that a zip is an archive; the second is from before the program was called Atavus. */
export const ARCHIVE_MARKERS = ["atavus-archive.json", "oftb-archive.json"];

export interface ArchiveManifest {
  format: typeof ARCHIVE_FORMAT;
  version: number;
  /** The tree database's schema version when written. */
  schemaVersion: number;
  exportedAt: string;
  program: string;
  meta: TreeMeta;
  counts: Record<Collection, number>;
  /** True when the archive holds the whole tree (and its history); false for a selection. */
  complete: boolean;
  /** SHA-256 of every file in the archive except this one. */
  files: Record<string, { bytes: number; sha256: string }>;
}

export interface HistoryRow { at: string; label: string; ops: Op[]; undone: boolean }

export interface ArchiveInput {
  tree: Tree;
  settings: Record<string, unknown>;
  history?: HistoryRow[];
  /** Folder holding the media files (Media.path is relative to it); leave out to write no files. */
  mediaDir?: string;
  schemaVersion: number;
  complete: boolean;
}

export const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** Write the archive's files into an open zip. Returns the manifest and which media files were missing. */
export function writeArchive(zip: ZipWriter, a: ArchiveInput): { manifest: ArchiveManifest; missingFiles: string[] } {
  const files: ArchiveManifest["files"] = {};
  const put = (name: string, data: Buffer | string) => {
    const b = typeof data === "string" ? Buffer.from(data, "utf8") : data;
    zip.add(name, b);
    files[name] = { bytes: b.length, sha256: sha256(b) };
  };
  for (const c of COLLECTIONS) put(`records/${c}.jsonl`, [...a.tree[c].values()].map((o) => JSON.stringify(o)).join("\n") + (a.tree[c].size ? "\n" : ""));
  put("settings.json", JSON.stringify(a.settings, null, 2));
  if (a.history) put("history.jsonl", a.history.map((h) => JSON.stringify(h)).join("\n") + (a.history.length ? "\n" : ""));
  const missingFiles: string[] = [];
  if (a.mediaDir) {
    const done = new Set<string>();
    for (const m of a.tree.media.values()) {
      if (!m.path || done.has(m.path)) continue;
      done.add(m.path);
      const src = join(a.mediaDir, m.path);
      if (!existsSync(src)) { missingFiles.push(m.path); continue; }
      put(`media/${m.path}`, readFileSync(src));
    }
  }
  const manifest: ArchiveManifest = {
    format: ARCHIVE_FORMAT, version: ARCHIVE_VERSION, schemaVersion: a.schemaVersion, exportedAt: new Date().toISOString(),
    program: "Atavus", meta: a.tree.meta,
    counts: Object.fromEntries(COLLECTIONS.map((c) => [c, a.tree[c].size])) as Record<Collection, number>,
    complete: a.complete, files,
  };
  zip.add("atavus-archive.json", JSON.stringify(manifest, null, 2));
  return { manifest, missingFiles };
}

export interface ReadArchive {
  manifest: ArchiveManifest;
  tree: Tree;
  settings: Record<string, unknown>;
  history: HistoryRow[];
  /** Media files in the archive, by their path in the tree's media folder. */
  mediaPaths: string[];
  zip: ZipReader;
  /** Files whose size or checksum differs from the manifest, or that are missing. */
  damaged: string[];
}

/** Open an archive and read its records (media files stay in the zip: read them with zip.get("media/" + path)). */
export function readArchive(file: string, opts: { checkMedia?: boolean } = {}): ReadArchive {
  const zip = new ZipReader(file);
  try {
    const mf = ARCHIVE_MARKERS.map((m) => zip.get(m)).find(Boolean);
    if (!mf) throw new Error("Not an Atavus archive (no atavus-archive.json)");
    const manifest = JSON.parse(mf.toString("utf8")) as ArchiveManifest;
    if (manifest.format !== ARCHIVE_FORMAT && (manifest.format as string) !== "oftb-archive") throw new Error("Not an Atavus archive");
    if (manifest.version > ARCHIVE_VERSION) throw new Error(`This archive was written by a newer Atavus (archive version ${manifest.version})`);
    const damaged: string[] = [];
    const read = (name: string): Buffer | undefined => {
      const b = zip.get(name);
      const want = manifest.files[name];
      if (want && (!b || b.length !== want.bytes || sha256(b) !== want.sha256)) damaged.push(name);
      return b;
    };
    const tree = emptyTree(manifest.meta.name);
    tree.meta = manifest.meta;
    for (const c of COLLECTIONS) {
      const b = read(`records/${c}.jsonl`);
      if (!b) { damaged.push(`records/${c}.jsonl`); continue; }
      const map = tree[c] as Map<string, unknown>;
      for (const line of b.toString("utf8").split("\n")) {
        if (!line.trim()) continue;
        const o = JSON.parse(line) as { id: string };
        map.set(o.id, o);
      }
    }
    const settings = JSON.parse(read("settings.json")?.toString("utf8") ?? "{}") as Record<string, unknown>;
    const hb = read("history.jsonl");
    const history = hb ? hb.toString("utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as HistoryRow) : [];
    const mediaPaths = [...zip.entries.keys()].filter((n) => n.startsWith("media/")).map((n) => n.slice(6));
    if (opts.checkMedia) for (const p of mediaPaths) read(`media/${p}`);
    for (const name of Object.keys(manifest.files)) if (!zip.entries.has(name) && !damaged.includes(name)) damaged.push(name);
    return { manifest, tree, settings, history, mediaPaths, zip, damaged };
  } catch (e) {
    zip.close();
    throw e;
  }
}
