// Who is where in a photo, as MyHeritage wrote it down: _POSITION (in pixels)
// for each person in a photo, and which portraits it cut out of larger photos.
// A GEDCOM file keeps it on the link to the photo (MediaRef.raw). A file that
// went through Gramps has it only in the "GEDCOM import" note of the person,
// where Gramps lists the lines it did not understand. Nothing here reads files:
// their sizes, in bytes and in pixels, come from the server.

import { faceCrop, faceOfPlace, isPicture, SURE, type FaceRow, type FacesIn, type Room } from "./faces";
import { fileVersion, turnBox, turnedPath, type Region } from "./media-edit";
import { portraitRef, type Id, type Media, type MediaRef, type Person, type RawTag, type Tree } from "./tree";

/** What MyHeritage says about one person's use of a photo, and not about the photo. */
export const PHOTO_USE: ReadonlySet<string> = new Set(["_POSITION", "_CUTOUT", "_PRIM_CUTOUT", "_PARENTRIN", "_PARENTPHOTO", "_PERSONALPHOTO", "_PRIM"]);
/** The note Gramps leaves on what it did not understand. */
export const IMPORT_NOTE = "GEDCOM import";

/** Someone's place in a photo, in pixels of the file as it first came. */
export interface TagFact { personId: Id; mediaId: Id; px: number[]; /** Their portrait that was cut out of it. */ cut?: Id }
type Block = Record<string, string>;

const numbers = (s: string | undefined) => { const n = (s ?? "").trim().split(/\s+/).map(Number); return n.length === 4 && n.every(Number.isFinite) && n[2]! > n[0]! && n[3]! > n[1]! ? n : undefined; };

/** The photos of one person as Gramps' note tells them, in the order of the file. Only the lines, whatever the language of the words around them. */
export function noteBlocks(texts: string[]): Block[] {
  const lines: [number, string, string][] = [];
  for (const text of texts) for (const l of text.split("\n")) { const m = /\s(\d+): 2 (_[A-Z_]+) ?(.*)$/.exec(l); if (m) lines.push([Number(m[1]), m[2]!, m[3]!.trim()]); }
  lines.sort((a, b) => a[0] - b[0]);
  const out: Block[] = [];
  for (const [, tag, value] of lines) { if (tag === "_FILESIZE") out.push({}); const b = out.at(-1); if (b) b[tag] = value; }
  return out;
}
const own = (list: readonly RawTag[] | undefined): Block => Object.fromEntries((list ?? []).map((r) => [r.tag, r.value]));

/** Every place that is written down somewhere. `bytes`: the size of the file as it first came, which ties the lines of a note to a photo. */
export function photoTagFacts(t: Tree, bytes: (m: Media) => number | undefined): TagFact[] {
  const out: TagFact[] = [];
  const add = (p: Person, found: { ref: MediaRef; b: Block; rin?: string }[]) => {
    for (const { ref, b, rin } of found) {
      const px = numbers(b._POSITION);
      if (!px) continue;
      const cut = rin && found.find((x) => x.b._CUTOUT && x.b._PARENTRIN === rin && x.ref.mediaId !== ref.mediaId)?.ref.mediaId;
      out.push({ personId: p.id, mediaId: ref.mediaId, px, ...(cut && { cut }) });
    }
  };
  for (const p of t.persons.values()) {
    if (!p.mediaRefs.length) continue;
    if (p.mediaRefs.some((r) => r.raw?.length)) add(p, p.mediaRefs.map((ref) => ({ ref, b: own(ref.raw), rin: own(t.media.get(ref.mediaId)?.raw)._PHOTO_RIN })));
    const texts = p.noteIds.flatMap((id) => { const n = t.notes.get(id); return n?.type === IMPORT_NOTE && n.text.includes("_POSITION") ? [n.text] : []; });
    if (!texts.length) continue;
    const blocks = noteBlocks(texts), size = p.mediaRefs.map((r) => { const m = t.media.get(r.mediaId); return m?.path ? bytes(m) : undefined; }), inOrder = blocks.length === size.length;
    add(p, blocks.flatMap((b, i) => {
      const n = Number(b._FILESIZE), at = inOrder && size[i] === n ? i : size.indexOf(n); // the photos may have been moved about since
      return at < 0 ? [] : [{ ref: p.mediaRefs[at]!, b, rin: b._PHOTO_RIN }];
    }));
  }
  return out;
}

export interface TagRow extends FaceRow { personId: Id; mark: number[]; cut?: Id; /** Why it may be wrong. */ doubt?: "outside" | "side" | "noFace" }
/** Upright pixels of the file as it first came; `side`: the file itself says that it has to be turned. */
export interface PixelSize { w: number; h: number; side?: true }

/** The places nobody has marked yet, in percent. Those of nearly the whole picture say nothing, and are left out. */
export function tagRows(t: Tree, facts: readonly TagFact[], size: (path: string) => PixelSize | undefined, known: (path: string) => FacesIn | undefined, no: Readonly<Record<string, unknown>> = {}): TagRow[] {
  const out: TagRow[] = [];
  for (const { personId, mediaId, px, cut } of facts) {
    const m = t.media.get(mediaId), ref = t.persons.get(personId)?.mediaRefs.find((r) => r.mediaId === mediaId);
    if (!ref || ref.mark || !isPicture(m) || `tag:${mediaId}:${personId}` in no) continue;
    const { first, turn } = turnedPath(m.path, 0), s = size(first);
    if (!s) continue;
    const pct = (v: number, all: number) => Math.min(100, Math.max(0, (v / all) * 100)), [l, u, r, b] = px as Region;
    let mark: Region = [pct(l, s.w), pct(u, s.h), pct(r, s.w), pct(b, s.h)];
    if (mark[2] - mark[0] < 0.5 || mark[3] - mark[1] < 0.5 || (mark[2] - mark[0]) * (mark[3] - mark[1]) > 9000) continue;
    if (turn) mark = turnBox(mark, turn);
    mark = mark.map((n) => Math.round(n * 10) / 10) as Region;
    const k = known(m.path), sure = k?.faces.filter((f) => f[4] >= SURE) ?? [];
    const doubt = l < -2 || u < -2 || r > s.w * 1.02 || b > s.h * 1.02 ? "outside" : s.side || k?.turn ? "side"
      : sure.length && !sure.some(([x, y, w, h]) => x + w / 2 >= mark[0] && x + w / 2 <= mark[2] && y + h / 2 >= mark[1] && y + h / 2 <= mark[3]) ? "noFace" : undefined;
    const v = fileVersion(m);
    out.push({ mediaId, personId, mark, ...(m.title && { title: m.title }), ...(v && { v }), ...(cut && { cut }), ...(doubt && { doubt }) });
  }
  return out;
}

export interface LargerRow extends FaceRow { personId: Id; region: Region; /** The photo their box shows now. */ now: Id; nowV?: string }
/** A box around a head, as people draw them, is this much higher than the face in it. */
const HEAD = 1.95;
/** Less to gain than this is not worth a change. */
const MORE = 1.2;

/** People whose box shows a tight cut-out, while the photo it was cut from has more around the face. */
export function largerRows(t: Tree, size: (path: string) => PixelSize | undefined, known: (path: string) => FacesIn | undefined, room: Room, no: Readonly<Record<string, unknown>> = {}): LargerRow[] {
  const out: LargerRow[] = [];
  for (const p of t.persons.values()) {
    const now = portraitRef(t, p);
    if (now?.cut !== "out" || now.region) continue;
    const from = p.mediaRefs.find((r) => r.cut === "from" && r.mark?.length === 4), m = from && t.media.get(from.mediaId);
    if (!from?.mark || !isPicture(m) || `box:${m.id}:${p.id}` in no) continue;
    const at = turnedPath(m.path, 0), s = size(at.first);
    if (!s) continue;
    const pic = at.turn % 180 ? { w: s.h, h: s.w } : s, [l, u, r, b] = from.mark as Region, k = known(m.path);
    const faces = k && !k.turn ? k.faces.filter((f) => f[4] >= SURE) : [], face = faces[faceOfPlace(from.mark, faces)];
    // no face was found, or nobody looked: about where it is in the box around the head
    const h = (b - u) / HEAD, w = Math.min(r - l, ((h * pic.h * 0.75) / pic.w)), region = faceCrop(face ?? [(l + r) / 2 - w / 2, (u + b) / 2 - h / 2, w, h], pic, room);
    const side = ((region[2] - region[0]) / 100) * pic.w, was = Math.min(((r - l) / 100) * pic.w, ((b - u) / 100) * pic.h);
    if (side < was * MORE) continue;
    const v = fileVersion(m), nowV = fileVersion(t.media.get(now.mediaId)!);
    out.push({ mediaId: m.id, personId: p.id, region, now: now.mediaId, ...(m.title && { title: m.title }), ...(v && { v }), ...(nowV && { nowV }) });
  }
  return out;
}
