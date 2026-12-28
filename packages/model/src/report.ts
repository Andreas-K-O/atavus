// What every importer reports, so the user can see that nothing was lost.

import type { Collection } from "./tree";

export interface ImportCheck {
  what: string;
  inFile: number;
  imported: number;
  /** Why the numbers may differ on purpose (e.g. duplicate places merged). */
  note?: string;
}

export interface ImportReportBase {
  format: "gedcom" | "gramps" | "atavus";
  sourceProgram: string;
  /** What the file holds vs what was imported. A pair that differs without a note is a bug. */
  checks: ImportCheck[];
  counts: Record<Collection, number>;
  /** Paths kept as raw data because they aren't mapped, with how often. */
  unmapped: Record<string, number>;
  warnings: string[];
  /** Tree checker results (check.ts), counted by kind. */
  problems: Record<string, number>;
  ms: number;
}

export const checkOk = (c: ImportCheck) => c.inFile === c.imported || !!c.note;
