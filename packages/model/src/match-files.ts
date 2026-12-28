// Which file belongs to which photo, when a tree names photos by where they
// were on another computer: the file name must be the same, and of several with
// that name the one with the most folders in common.

import type { Id } from "./tree";

const parts = (p: string) => p.normalize("NFC").replace(/\\/g, "/").toLowerCase().split("/").filter(Boolean);
/** A link to a website instead of a file. */
export const isWebLink = (path: string) => /^(https?|ftp):\/\//i.test(path);

export interface FileMatches { /** Photo → place in the list of files. */ found: Map<Id, number>; /** Several files fit equally well. */ unsure: Id[] }

export function matchFiles(missing: { id: Id; path: string }[], files: { path: string; size: number }[]): FileMatches {
  const byName = new Map<string, { i: number; at: string[] }[]>();
  files.forEach((f, i) => { const at = parts(f.path), name = at.at(-1); if (name) (byName.get(name) ?? byName.set(name, []).get(name)!).push({ i, at }); });
  const common = (a: string[], b: string[]) => { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; };
  const best = missing.flatMap(({ id, path }) => {
    const at = parts(path), all = (byName.get(at.at(-1) ?? "") ?? []).map((f) => ({ i: f.i, score: common(at, f.at) }));
    if (!all.length) return [];
    const top = Math.max(...all.map((x) => x.score)), fit = all.filter((x) => x.score === top).map((x) => x.i);
    return [{ id, path: at.join("/"), top, fit }];
  });
  // a file goes to the photo it fits best; to several only when they name the very same file
  const claim = new Map<number, { top: number; paths: Set<string> }>();
  for (const b of best) for (const i of b.fit) {
    const c = claim.get(i);
    if (!c || c.top < b.top) claim.set(i, { top: b.top, paths: new Set([b.path]) }); else if (c.top === b.top) c.paths.add(b.path);
  }
  const found = new Map<Id, number>(), unsure: Id[] = [];
  for (const b of best) {
    const mine = b.fit.filter((i) => claim.get(i)!.top === b.top);
    if (!mine.length) continue; // it belongs to another photo with that name
    const same = mine.every((i) => files[i]!.size === files[mine[0]!]!.size);
    if (same && claim.get(mine[0]!)!.paths.size === 1) found.set(b.id, mine[0]!); else unsure.push(b.id);
  }
  return { found, unsure };
}
