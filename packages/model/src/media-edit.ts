// Edits of photos and documents (milestone 6). A media record is one file in
// the tree's media folder (media/<2>/<id>.<ext>); people, families, events
// and places link to it, each with its own crop (the part of a group photo
// that shows that person). A person's first linked picture is their card
// photo. Files are never deleted by an edit, so every edit can be undone:
// removing a photo removes the record and its links; the file stays.

import { listOf } from "./join";
import { t as t_, did, didN } from "./words";
import { compareText } from "./locale";
import { dateText } from "./dates";
import { dateOf, EditError, ownerName, ownerRecord, setPrivate, str, type EditCommand, type Owner, type Tx } from "./edit";
import type { TreeIndex } from "./index-tree";
import { eventLabel, surnameText } from "./labels";
import { holders, usesPrivately } from "./parts";
import { notesOf, sourceNumbers, type ProfileNote, type ProfileSource } from "./profile";
import { portraitRef, type Event, type Family, type Id, type Media, type MediaRef, type Person, type Place, type Tree } from "./tree";

/** A crop in percent of the picture: [left, top, right, bottom]. */
export type Region = [number, number, number, number];
/** What a photo can be linked to. */
export type MediaOwner = Owner | { kind: "place"; id: Id };

export type MediaCommand =
  /** A file the server has just put in the media folder becomes a photo or document of `owner`. */
  | {
      cmd: "media.add"; mediaId: Id; owner: MediaOwner;
      file: { path: string; name: string; mime: string; checksum?: string };
      title?: string; date?: string; region?: Region;
    }
  /** Title and date of a photo. */
  | { cmd: "media.save"; mediaId: Id; title?: string; date?: string; private?: boolean }
  /**
   * Link a photo to someone (or something), or change the crop of an existing link (`region: null` takes it away).
   * `mark`: where they are in it, a dot or a square; without a `region` with it the crop follows, where it has to.
   */
  | { cmd: "media.link"; mediaId: Id; owner: MediaOwner; region?: Region | null; mark?: number[] | null }
  /** Take a photo off one person, family, event or place. The photo stays in the tree. */
  | { cmd: "media.unlink"; mediaId: Id; owner: MediaOwner }
  /** Make a photo someone's card photo (their first). */
  | { cmd: "media.primary"; personId: Id; mediaId: Id }
  /** Remove a photo from the tree: off everything, and the record goes. The file stays on disk. */
  | { cmd: "media.remove"; mediaId: Id }
  /** Files found for photos that had none; they are in the media folder already. */
  | { cmd: "media.files"; files: { mediaId: Id; ext: string; checksum?: string }[] }
  /** The part that shows someone, for many photos at once. `auto`: the program did it by itself. */
  | { cmd: "media.crops"; crops: { mediaId: Id; personId: Id; region: Region }[]; auto?: boolean }
  /** Where people are in many photos at once, as another program wrote it down (photo-tags.ts). `cut`: their portrait that was cut out of it. */
  | { cmd: "media.tags"; tags: { mediaId: Id; personId: Id; mark: number[]; cut?: Id }[] }
  /** Another photo in the box of many people at once, and the part of it. */
  | { cmd: "media.boxes"; boxes: { mediaId: Id; personId: Id; region: Region }[] }
  /** Turn pictures clockwise, with every crop. The server makes the turned files first (apps/api/src/faces/turn.ts); the first file stays. */
  | { cmd: "media.turn"; turns: { mediaId: Id; turn: 90 | 180 | 270; checksum?: string }[] };

/** Files we accept, by extension, with their type. */
export const MEDIA_TYPES: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", tif: "image/tiff", tiff: "image/tiff",
  bmp: "image/bmp", heic: "image/heic", avif: "image/avif",
  pdf: "application/pdf", txt: "text/plain", rtf: "application/rtf", doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", odt: "application/vnd.oasis.opendocument.text",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", mp4: "video/mp4", mov: "video/quicktime",
};

const quote = (s: string) => `“${s.length > 60 ? `${s.slice(0, 57)}…` : s}”`;
const mediaName = (m: Media) => quote(m.title || m.originalPath.split(/[\\/]/).pop() || "photo");

function ownerOf(tx: Tx, o: MediaOwner): { rec: Person | Family | Event | Place; label: string } {
  if (o?.kind === "place") {
    const p = tx.get<Place>("places", o.id, "place");
    return { rec: p, label: p.name };
  }
  return { rec: ownerRecord(tx, o as Owner), label: ownerName(tx, o as Owner) };
}

function region(v: unknown): Region | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.length !== 4 || !v.every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 100)) {
    throw new EditError(t_("The crop must be four numbers from 0 to 100."));
  }
  const [l, t, r, b] = v.map((x) => Math.round(x * 10) / 10) as Region;
  if (r - l < 1 || b - t < 1) throw new EditError(t_("The crop is too small."));
  return [l, t, r, b];
}

function markOf(v: unknown): number[] {
  if (!Array.isArray(v) || (v.length !== 2 && v.length !== 4) || !v.every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 100)) {
    throw new EditError(t_("A mark is a dot (two numbers) or a square (four), from 0 to 100."));
  }
  const m = v.map((x) => Math.round(x * 10) / 10);
  if (m.length === 4 && (m[2]! - m[0]! < 0.5 || m[3]! - m[1]! < 0.5)) throw new EditError(t_("The square is too small."));
  return m;
}
/** Where in the picture someone is, as far as it is known. */
export const placeInPhoto = (r: { mark?: number[]; region?: Region } | undefined): number[] | undefined => r?.mark ?? r?.region;
const middle = (m: number[]): [number, number] => (m.length === 2 ? [m[0]!, m[1]!] : [(m[0]! + m[2]!) / 2, (m[1]! + m[3]!) / 2]);

/** The crop that goes with a new mark: the one there is when the mark is in it, else some room around a square, and none for a dot. */
function cropFor(mark: number[], old: Region | undefined): Region | undefined {
  const [x, y] = middle(mark);
  if (old && x >= old[0] && x <= old[2] && y >= old[1] && y <= old[3]) return old;
  if (mark.length === 2) return undefined;
  const w = mark[2]! - mark[0]!, h = mark[3]! - mark[1]!, k = Math.min(1.6, 100 / w, 100 / h);
  const from = (c: number, side: number) => Math.min(Math.max(c - side / 2, 0), 100 - side), l = from(x, w * k), t = from(y, h * k);
  return region([l, t, Math.min(100, l + w * k), Math.min(100, t + h * k)]);
}

export function mediaAdd(tx: Tx, c: Extract<EditCommand, { cmd: "media.add" }>): string {
  if (typeof c.mediaId !== "string" || !/^[\w-]{8,64}$/.test(c.mediaId)) throw new EditError(t_("Bad photo id."));
  if (tx.peek("media", c.mediaId)) throw new EditError(t_("That photo is already in the tree."));
  const path = str(c.file?.path, t_("File"), 500);
  if (!path || path.includes("..") || path.startsWith("/") || /^[a-z]:/i.test(path)) throw new EditError(t_("Bad file path."));
  const { rec, label } = ownerOf(tx, c.owner);
  const m = tx.create<Media>("media", {
    id: c.mediaId, path, originalPath: str(c.file.name, t_("File name"), 500) ?? path,
    noteIds: [], citationIds: [], mediaRefs: [],
  });
  const mime = str(c.file.mime, t_("Type"), 200);
  if (mime) m.mime = mime;
  if (c.file.checksum) m.checksum = str(c.file.checksum, t_("Checksum"), 100);
  const title = str(c.title, t_("Title"), 500);
  if (title) m.title = title;
  const d = dateOf(c.date, t_("Date"));
  if (d) m.date = d;
  const ref: MediaRef = { mediaId: m.id };
  const r = region(c.region);
  if (r) ref.region = r;
  rec.mediaRefs.push(ref);
  return did("Added {photo} to {whose}", { photo: mediaName(m), whose: label });
}

export function mediaSave(tx: Tx, c: Extract<EditCommand, { cmd: "media.save" }>): string {
  const m = tx.get<Media>("media", c.mediaId, "photo");
  if (c.title !== undefined) { const t = str(c.title, t_("Title"), 500); if (t) m.title = t; else delete m.title; }
  if (c.date !== undefined) { const d = dateOf(c.date, t_("Date"), m.date); if (d) m.date = d; else delete m.date; }
  if (c.private !== undefined) setPrivate(tx, m, c.private);
  return did("Changed {photo}", { photo: mediaName(m) });
}

export function mediaLink(tx: Tx, c: Extract<EditCommand, { cmd: "media.link" }>): string {
  const m = tx.get<Media>("media", c.mediaId, "photo");
  const { rec, label } = ownerOf(tx, c.owner);
  let ref = rec.mediaRefs.find((r) => r.mediaId === m.id);
  const isNew = !ref, moved = !!ref?.mark, square = ref?.mark?.length === 4;
  if (!ref) { ref = { mediaId: m.id }; rec.mediaRefs.push(ref); }
  if (c.mark) {
    if (c.owner.kind !== "person" || !isImage(m)) throw new EditError(t_("Only people can be marked, and only in a picture."));
    ref.mark = markOf(c.mark);
    // a square that is only moved does not crop a photo that was shown whole
    if (c.region === undefined && (ref.region || !square)) { const r = cropFor(ref.mark, ref.region); if (r) ref.region = r; else delete ref.region; }
  } else if (c.mark === null) delete ref.mark;
  if (c.region !== undefined) { const r = region(c.region); if (r) ref.region = r; else delete ref.region; }
  if (c.mark) return moved ? did("Moved the mark of {whose} in {photo}", { whose: label, photo: mediaName(m) }) : did("Marked {whose} in {photo}", { whose: label, photo: mediaName(m) });
  if (c.mark === null && !isNew) return did("Took the mark of {whose} off {photo}", { whose: label, photo: mediaName(m) });
  return isNew ? did("Linked {photo} to {whose}", { photo: mediaName(m), whose: label }) : did("Changed the crop of {photo} for {whose}", { photo: mediaName(m), whose: label });
}

export function mediaUnlink(tx: Tx, c: Extract<EditCommand, { cmd: "media.unlink" }>): string {
  const m = tx.get<Media>("media", c.mediaId, "photo");
  const { rec, label } = ownerOf(tx, c.owner);
  if (!rec.mediaRefs.some((r) => r.mediaId === m.id)) throw new EditError(t_("That photo is not linked here any more: reload."));
  rec.mediaRefs = rec.mediaRefs.filter((r) => r.mediaId !== m.id);
  return did("Took {photo} off {whose}", { photo: mediaName(m), whose: label });
}

export function mediaPrimary(tx: Tx, c: Extract<EditCommand, { cmd: "media.primary" }>): string {
  const p = tx.get<Person>("persons", c.personId, "person");
  const i = p.mediaRefs.findIndex((r) => r.mediaId === c.mediaId);
  if (i < 0) throw new EditError(t_("That photo is not linked to this person any more: reload."));
  const m = tx.get<Media>("media", c.mediaId, "photo");
  if (!(m.mime ?? "image/").startsWith("image/")) throw new EditError(t_("Only a picture can be the profile photo."));
  const [ref] = p.mediaRefs.splice(i, 1);
  delete ref!.paper;
  p.mediaRefs.unshift(ref!);
  return did("Made {photo} the profile photo of {whose}", { photo: mediaName(m), whose: ownerName(tx, { kind: "person", id: p.id }) });
}

/** Where the file of a photo is kept. */
export const mediaPath = (id: Id, ext: string) => `${id.slice(0, 2)}/${id}.${ext}`;
export function mediaFiles(tx: Tx, c: Extract<EditCommand, { cmd: "media.files" }>): string {
  if (!Array.isArray(c.files) || !c.files.length) throw new EditError(t_("No files."));
  for (const f of c.files) {
    const mime = MEDIA_TYPES[f.ext];
    if (!mime) throw new EditError(t_("Files of this kind can't be added."));
    const m = tx.get<Media>("media", f.mediaId, "photo");
    if (m.path) throw new EditError(t_("This photo has a file already."));
    m.path = mediaPath(m.id, f.ext);
    m.mime = mime;
    if (f.checksum) m.checksum = f.checksum;
  }
  return didN(c.files.length, "Added the file of a photo", "Added the files of {n} photos");
}

export function mediaCrops(tx: Tx, c: Extract<EditCommand, { cmd: "media.crops" }>): string {
  if (!Array.isArray(c.crops) || !c.crops.length) throw new EditError(t_("Nothing to crop."));
  for (const x of c.crops) {
    const ref = tx.get<Person>("persons", x.personId, "person").mediaRefs.find((r) => r.mediaId === x.mediaId), r = region(x.region);
    if (!ref || !r) throw new EditError(t_("One of the photos is not linked there any more: reload."));
    ref.region = r;
  }
  const n = c.crops.length, photo = mediaName(tx.get<Media>("media", c.crops[0]!.mediaId, "photo"));
  return c.auto ? didN(n, "Cropped {photo} around the face by itself", "Cropped {n} photos around the face by itself", { photo }) : didN(n, "Cropped {photo} around the face", "Cropped {n} photos around the face", { photo });
}

export function mediaTags(tx: Tx, c: Extract<EditCommand, { cmd: "media.tags" }>): string {
  if (!Array.isArray(c.tags) || !c.tags.length) throw new EditError(t_("Nothing to tag."));
  for (const x of c.tags) {
    const refs = tx.get<Person>("persons", x.personId, "person").mediaRefs, ref = refs.find((r) => r.mediaId === x.mediaId), cut = x.cut && refs.find((r) => r.mediaId === x.cut);
    if (!ref || !isImage(tx.get<Media>("media", x.mediaId, "photo"))) throw new EditError(t_("One of the photos is not linked there any more: reload."));
    ref.mark = markOf(x.mark);
    if (cut && cut !== ref) { ref.cut = "from"; cut.cut = "out"; }
    if (ref.raw) { ref.raw = ref.raw.filter((r) => r.tag !== "_POSITION"); if (!ref.raw.length) delete ref.raw; } // it is the mark now
  }
  const n = c.tags.length;
  return didN(n, "Marked {whose} in a photo, as in MyHeritage", "Marked {n} places of people in photos, as in MyHeritage", { whose: ownerName(tx, { kind: "person", id: c.tags[0]!.personId }) });
}

export function mediaBoxes(tx: Tx, c: Extract<EditCommand, { cmd: "media.boxes" }>): string {
  if (!Array.isArray(c.boxes) || !c.boxes.length) throw new EditError(t_("No photos."));
  for (const x of c.boxes) {
    const p = tx.get<Person>("persons", x.personId, "person"), i = p.mediaRefs.findIndex((r) => r.mediaId === x.mediaId), r = region(x.region);
    if (i < 0 || !r || !isImage(tx.get<Media>("media", x.mediaId, "photo"))) throw new EditError(t_("One of the photos is not linked there any more: reload."));
    const [ref] = p.mediaRefs.splice(i, 1);
    ref!.region = r;
    delete ref!.paper;
    p.mediaRefs.unshift(ref!);
  }
  const n = c.boxes.length;
  return didN(n, "Made the larger photo the profile photo of {whose}", "Made the larger photo the profile photo of {n} people", { whose: ownerName(tx, { kind: "person", id: c.boxes[0]!.personId }) });
}

/** A turned picture is a file of its own, beside the first one: <id>-t90.jpg. */
const TURNED = /-t(90|180|270)(?=\.[^./]+$)/;
/** The file of a photo once it is turned (further), and the file as it first came, which it is made from. */
export function turnedPath(path: string, turn: number): { path: string; first: string; turn: number } {
  const first = path.replace(TURNED, ""), all = (Number(TURNED.exec(path)?.[1] ?? 0) + turn) % 360;
  return { first, turn: all, path: all ? first.replace(/(\.[^./]+)$/, `-t${all}$1`) : first };
}
/** Tells apart the files a photo has had, for addresses that are kept by browsers. */
export const fileVersion = (m: Pick<Media, "path">): string | undefined => TURNED.exec(m.path ?? "")?.[1];

/** Where a box is once the picture is turned clockwise. */
export const turnBox = ([l, t, r, b]: Region, turn: number): Region => (turn === 90 ? [100 - b, l, 100 - t, r] : turn === 180 ? [100 - r, 100 - b, 100 - l, 100 - t] : [t, 100 - r, b, 100 - l]);

export function mediaTurn(tx: Tx, c: Extract<EditCommand, { cmd: "media.turn" }>): string {
  if (!Array.isArray(c.turns) || !c.turns.length) throw new EditError(t_("Nothing to turn."));
  for (const x of c.turns) {
    if (![90, 180, 270].includes(x.turn)) throw new EditError(t_("A picture is turned by a quarter, a half or three quarters."));
    const m = tx.get<Media>("media", x.mediaId, "photo");
    if (!m.path || !isImage(m)) throw new EditError(t_("Only a picture can be turned."));
    m.path = turnedPath(m.path, x.turn).path;
    if (x.checksum) m.checksum = str(x.checksum, t_("Checksum"), 100); else delete m.checksum;
    for (const u of tx.usersOf(m.id)) for (const r of tx.get<{ mediaRefs?: MediaRef[] }>(u.c, u.id).mediaRefs ?? []) {
      if (r.mediaId !== m.id) continue;
      const round = (v: Region) => v.map((n) => Math.round(n * 10) / 10) as Region;
      if (r.region) r.region = round(turnBox(r.region, x.turn));
      if (r.mark) { const [a, b, c2 = a, d = b] = r.mark, f = round(turnBox([a!, b!, c2!, d!], x.turn)); r.mark = r.mark.length === 2 ? f.slice(0, 2) : f; }
    }
  }
  return didN(c.turns.length, "Turned {photo}", "Turned {n} photos", { photo: mediaName(tx.get<Media>("media", c.turns[0]!.mediaId, "photo")) });
}

export function mediaRemove(tx: Tx, c: Extract<EditCommand, { cmd: "media.remove" }>): string {
  const m = tx.get<Media>("media", c.mediaId, "photo");
  const users = tx.usersOf(m.id);
  for (const u of users) {
    const rec = tx.get<{ mediaRefs?: MediaRef[] }>(u.c, u.id);
    if (Array.isArray(rec.mediaRefs)) rec.mediaRefs = rec.mediaRefs.filter((r) => r.mediaId !== m.id);
  }
  tx.remove("media", m.id);
  return users.length ? didN(users.length, "Removed {photo} from {n} place it was used", "Removed {photo} from {n} places it was used", { photo: mediaName(m) }) : did("Removed {photo}", { photo: mediaName(m) });
}

// ---------------------------------------------------------------- reading

export interface MediaSummary {
  id: Id; title?: string; file: string; mime?: string; date?: string;
  /** The file is in the media folder. */
  hasFile: boolean;
  /** See fileVersion. */
  v?: string;
  /** People linked to it, and everything linked (families, events, places too). */
  people: number; uses: number;
}

export interface MediaUse {
  owner: MediaOwner; label: string; personId?: Id; region?: Region; /** See MediaRef. */ mark?: number[];
  /** For people: this is their card photo. */
  primary?: boolean;
}

export interface MediaDetail {
  id: Id; ref?: string; title?: string; date: string; file: string; originalPath: string; mime?: string;
  hasFile: boolean; isImage: boolean; private?: true; /** See fileVersion. */ v?: string;
  uses: MediaUse[];
  notes: ProfileNote[];
  sources: ProfileSource[];
}

const isImage = (m: Media) => (m.mime ?? "image/").startsWith("image/");

export function mediaSummaries(t: Tree, ix: TreeIndex): MediaSummary[] {
  return [...t.media.values()].map((m) => {
    const users = ix.usedBy.get(m.id) ?? [];
    const s: MediaSummary = {
      id: m.id, file: m.originalPath.split(/[\\/]/).pop() ?? m.originalPath, hasFile: !!m.path,
      people: new Set(users.filter((u) => u.collection === "persons").map((u) => u.id)).size, uses: users.length,
    };
    if (m.title) s.title = m.title;
    if (m.mime) s.mime = m.mime;
    const v = fileVersion(m);
    if (v) s.v = v;
    if (m.date) s.date = dateText(m.date);
    return s;
  });
}

function personLabel(t: Tree, id?: Id) {
  const n = id ? t.persons.get(id)?.names[0] : undefined;
  return (n && [n.given, surnameText(n)].filter(Boolean).join(" ")) || "(no name)";
}

export function mediaDetail(t: Tree, ix: TreeIndex, id: Id): MediaDetail | undefined {
  const m = t.media.get(id);
  if (!m) return undefined;
  const seen = new Set<string>();
  const uses: MediaUse[] = [];
  for (const u of ix.usedBy.get(id) ?? []) {
    if (seen.has(`${u.collection}:${u.id}`)) continue;
    seen.add(`${u.collection}:${u.id}`);
    const rec = (t[u.collection] as Map<Id, { mediaRefs?: MediaRef[] }>).get(u.id);
    const ref = rec?.mediaRefs?.find((r) => r.mediaId === id);
    const use = ((): MediaUse | undefined => {
      switch (u.collection) {
        case "persons": {
          const p = rec as Person;
          const first = portraitRef(t, p);
          return { owner: { kind: "person", id: u.id }, label: personLabel(t, u.id), personId: u.id, ...(first?.mediaId === id && isImage(m) ? { primary: true } : {}) };
        }
        case "families": {
          const f = rec as Family;
          return { owner: { kind: "family", id: u.id }, label: t_("Family of {names}", { names: listOf([f.fatherId, f.motherId].filter(Boolean).map((x) => personLabel(t, x))) }), personId: f.fatherId ?? f.motherId };
        }
        case "events": {
          const e = rec as Event;
          const o = [...holders(t, ix, e.id).main, ...holders(t, ix, e.id).others].find((x) => t.persons.has(x.id));
          return { owner: { kind: "event", id: u.id }, label: o ? t_("{fact} of {name}", { fact: eventLabel(e), name: personLabel(t, o.id) }) : eventLabel(e), ...(o ? { personId: o.id } : {}) };
        }
        case "places": return { owner: { kind: "place", id: u.id }, label: t_("Place: {name}", { name: (rec as Place).name }) };
        default: return undefined; // sources, citations, notes: shown in their own pages
      }
    })();
    if (use) { if (ref?.region) use.region = ref.region; if (ref?.mark) use.mark = ref.mark; uses.push(use); }
  }
  uses.sort((a, b) => Number(!a.personId) - Number(!b.personId) || compareText(a.label, b.label));
  const { sources, cite } = sourceNumbers(t, ix);
  cite(m.citationIds, { target: { kind: "media", id }, label: m.title || t_("The photo or document") });
  const out: MediaDetail = {
    id: m.id, date: dateText(m.date), file: m.originalPath.split(/[\\/]/).pop() ?? m.originalPath, originalPath: m.originalPath,
    hasFile: !!m.path, isImage: isImage(m), uses, notes: notesOf(t, m.noteIds), sources,
  };
  if (m.ref) out.ref = m.ref;
  if (m.title) out.title = m.title;
  if (m.mime) out.mime = m.mime;
  const v = fileVersion(m);
  if (v) out.v = v;
  if (m.private || usesPrivately(t, ix, id)) out.private = true;
  return out;
}
