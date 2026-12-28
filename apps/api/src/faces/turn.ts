// The files of turned pictures. The file as it first came is never changed: a
// turned one is made from it, beside it, so turning on loses nothing and can be undone.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { t, tn, EditError, isPicture, turnedPath, type EditCommand } from "@atavus/model";
import type { TreeState } from "../tree-state";

type Turn = Extract<EditCommand, { cmd: "media.turn" }>;
const MOST = 1000;

/** Make the files a turn needs; the command comes back with their checksums. */
export async function makeTurned(state: TreeState, c: Turn): Promise<Turn> {
  if (!Array.isArray(c.turns) || c.turns.length > MOST) throw new EditError(tn(MOST, "At most {n} photo at a time.", "At most {n} photos at a time."));
  const turns: Turn["turns"] = [];
  for (const { mediaId, turn } of c.turns) {
    const m = state.tree.media.get(mediaId);
    if (!isPicture(m) || ![90, 180, 270].includes(turn)) throw new EditError(t("Only a picture can be turned."));
    const to = turnedPath(m.path, turn), file = join(state.store.mediaDir, to.path);
    if (!existsSync(file)) {
      try {
        const buf = await sharp(join(state.store.mediaDir, to.first), { failOn: "none" }).rotate().rotate(to.turn).keepExif().keepIccProfile()
          .jpeg({ quality: 93, force: false }).webp({ quality: 93, force: false }).tiff({ compression: "lzw", force: false }).toBuffer();
        writeFileSync(`${file}.tmp`, buf);
        renameSync(`${file}.tmp`, file);
      } catch { throw new EditError(m.title ? t("{title} can't be turned: files of this kind can't be written.", { title: m.title }) : t("One of the photos can't be turned: files of this kind can't be written.")); }
    }
    turns.push({ mediaId, turn, checksum: createHash("md5").update(readFileSync(file)).digest("hex") });
  }
  return { cmd: "media.turn", turns };
}
