// What the owner changed in the list of sites to search on (model/search-sites.ts):
// one file beside the place lists, the same for all trees.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { t, badSiteUrl, readSiteChoice, type SiteChoice } from "@atavus/model";

const file = (dir: string) => join(dir, "search-sites.json");
export function siteChoice(dir: string): SiteChoice {
  try { return readSiteChoice(JSON.parse(readFileSync(file(dir), "utf8"))); } catch { return readSiteChoice(null); }
}
/** Saves it, or says what is wrong with it. */
export function saveSiteChoice(dir: string, x: unknown): SiteChoice | string {
  const c = (x && typeof x === "object" ? x : {}) as Partial<SiteChoice>;
  for (const url of [...Object.values(c.urls ?? {}), ...(Array.isArray(c.own) ? c.own : []).map((s) => s?.url)]) { const bad = badSiteUrl(url); if (bad) return bad; }
  const clean = readSiteChoice(x);
  if (clean.own.length < (Array.isArray(c.own) ? c.own.length : 0)) return t("Give the site a name.");
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${file(dir)}.part`, JSON.stringify(clean, null, 2));
  renameSync(`${file(dir)}.part`, file(dir));
  return clean;
}
