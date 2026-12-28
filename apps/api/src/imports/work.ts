// The thread's side of imports.ts: reads the file into a new tree folder and
// writes down how it went.

import { parentPort, workerData } from "node:worker_threads";
import { did, IMPORT_NOTE, isWebLink } from "@atavus/model";
import { closeTree, ImportError, importTreeFile, openTree, setSetting, type ImportStep } from "@atavus/store";
import { NEW_TAGS } from "../faces/new-tags";
import type { ImportJob, ImportSummary, WorkMessage } from "./imports";

const job = workerData as ImportJob, say = (m: WorkMessage) => parentPort!.postMessage(m);
/** Longest list of files kept in the report. */
const MOST = 20_000;

let last = 0, was: ImportStep | undefined;
try {
  const { tree, report: r, media, ms } = await importTreeFile(job.file, job.dir, {
    name: job.name, fileName: job.fileName,
    onProgress: (step, done, total) => { const now = Date.now(); if (step !== was || now - last > 200) { was = step; last = now; say({ step, done, total }); } },
  });
  const lost = [...tree.media.values()].filter((m) => !m.path).map((m) => m.originalPath || m.title || "?");
  const summary: ImportSummary = {
    file: job.fileName, at: new Date().toISOString(), format: r.format, program: r.sourceProgram, name: tree.meta.name, people: tree.persons.size,
    checks: r.checks, unmapped: r.unmapped, warnings: r.warnings, problems: r.problems,
    files: { copied: media?.copied ?? 0, bytes: media?.bytes ?? 0, missing: lost.filter((p) => !isWebLink(p)).slice(0, MOST), web: lost.filter(isWebLink).length, changed: (media?.checksumDiffers ?? []).slice(0, MOST), unlinked: (media?.unlinked ?? []).slice(0, MOST) },
    ms: ms.read + ms.import + ms.media + ms.save,
  };
  const s = openTree(job.dir);
  // who is where in the photos, from MyHeritage: taken in when the tree is opened, by what has files then (faces/faces.ts)
  const tagged = [...tree.persons.values()].some((p) => p.mediaRefs.some((r) => r.raw?.some((x) => x.tag === "_POSITION"))) || [...tree.notes.values()].some((n) => n.type === IMPORT_NOTE && n.text.includes("_POSITION"));
  try { setSetting(s, "importReport", summary); if (tagged) setSetting(s, NEW_TAGS, "new"); } finally { closeTree(s); }
  say({ summary });
} catch (e) {
  const code = (e as NodeJS.ErrnoException)?.code;
  say({ error: e instanceof ImportError ? e.message : code === "ENOSPC" ? did("The disk is full.") : did("This file can't be read. It may be damaged."), ...(e instanceof ImportError ? {} : { detail: String((e as Error)?.stack ?? e) }) });
}
