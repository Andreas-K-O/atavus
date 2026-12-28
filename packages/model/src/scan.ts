// A change together with the file it is from: a scan that was suggested with a
// fact goes along when the fact is approved, as one change.

import { t, did } from "./words";
import { EditError, ownerName, run, type EditCommand, type Tx } from "./edit";
import { mediaAdd, mediaLink } from "./media-edit";
import { citeAll, type CiteInput } from "./sources";
import type { Id, Person } from "./tree";

export type ScanCommand = {
  cmd: "with.scan"; /** What it is a scan for; nothing when only the file is added. */ command?: EditCommand;
  /** Who gets the file, unless the command makes or links someone: then it is about them. */ personId: Id;
  /** Without `file` it is one of the tree's already; with it too, when it came along with something else in the same change. */
  media: { mediaId: Id; file?: { path: string; name: string; mime: string; checksum?: string }; title?: string; date?: string };
  /** What the file shows: its own sources. */ cites?: CiteInput[];
  /** A picture of them, and not a record about them. */ picture?: boolean;
};

export function withScan(tx: Tx, c: ScanCommand): string {
  if (c.command?.cmd === "with.scan" || !c.media) throw new EditError(t("Not a change."));
  const were = new Set(tx.made<Person>("persons").map((x) => x.id)), label = c.command && run(tx, c.command), linked = [c.command, ...(c.command?.cmd === "batch" ? c.command.commands : [])].find((x) => x?.cmd === "relation.add");
  const id = tx.made<Person>("persons").find((x) => !were.has(x.id))?.id ?? (linked?.cmd === "relation.add" ? linked.relativeId : c.personId), owner = { kind: "person" as const, id };
  const p = tx.get<Person>("persons", id, "person"), { mediaId, file, title, date } = c.media, had = p.mediaRefs.some((r) => r.mediaId === mediaId);
  if (file && !tx.peek("media", mediaId)) mediaAdd(tx, { cmd: "media.add", mediaId, owner, file, title, date });
  else if (!had) mediaLink(tx, { cmd: "media.link", mediaId, owner });
  if (!had && !c.picture) p.mediaRefs.find((r) => r.mediaId === mediaId)!.paper = true;
  if (c.cites?.length) citeAll(tx, [{ kind: "media", id: mediaId }], c.cites);
  return label ?? (title ? did("Added {photo} to {whose}", { photo: `“${title.slice(0, 60)}”`, whose: ownerName(tx, owner) }) : did("Added a photo to {whose}", { whose: ownerName(tx, owner) }));
}
