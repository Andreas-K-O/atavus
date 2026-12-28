// A second tree with everything the first one has: records, settings, history
// and photos. Its backups are its own: neither the backups nor the folder for
// second copies go along.

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { copyMedia } from "./backup";
import { closeTree, getTreeMeta, openTree, setTreeMeta, type TreeStore } from "./index";

/** `dir` must not hold a tree yet. */
export async function copyTree(from: TreeStore, dir: string, name: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  from.db.exec(`VACUUM INTO '${join(dir, "tree.sqlite").replace(/'/g, "''")}'`);
  const s = openTree(dir);
  try {
    await copyMedia(from.mediaDir, s.mediaDir);
    setTreeMeta(s, { ...getTreeMeta(s), name });
  } finally { closeTree(s); }
}
