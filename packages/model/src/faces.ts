// Faces found in photos (the finding itself is in apps/api/src/faces): the crop
// that makes a good portrait of a face, and what can be suggested with it.
// Nothing here changes the tree.

import type { TreeIndex } from "./index-tree";
import { fileVersion, type Region } from "./media-edit";
import { portraitRef, type Id, type Media, type Tree } from "./tree";

/** Left, top, width and height in percent of the picture, and how sure it is, 0 to 100. */
export type FaceBox = [x: number, y: number, w: number, h: number, sure: number];
/** What was found in one picture. */
export interface FacesIn {
  /** Size of the picture in pixels, upright by what the file says. */ w: number; h: number;
  faces: FaceBox[];
  /** The picture lies on its side: turned this far clockwise it is upright. */ turn?: Turn;
}
export type Turn = 90 | 180 | 270;
/** From here on it is a face, as good as always. */
export const SURE = 80;

/** How much there is around the face: the side of the crop, in heights of the face. */
export const ROOMS = { close: 2.2, normal: 2.9, wide: 3.7 } as const;
export type Room = keyof typeof ROOMS;
/** Fewer pixels than this make no portrait. */
const LEAST = 60;

/**
 * A square around a face, with the hair and the shoulders: the face about in
 * the middle, a little below it, with room for the hair. Near the edge of the picture the face may be somewhat to one side
 * (more so upwards, as in any portrait), then the square gets a little smaller;
 * beyond that it only moves. Room matters more than the exact middle.
 */
export function faceCrop([x, y, w, h]: FaceBox | number[], pic: { w: number; h: number }, room: Room = "normal"): Region {
  const px = (v: number) => (v / 100) * pic.w, py = (v: number) => (v / 100) * pic.h;
  const face = Math.max(py(h!), px(w!) * 1.25), cx = px(x! + w! / 2), cy = py(y! + h! / 2) - face * 0.06;
  const want = face * ROOMS[room], about = Math.min(cx / 0.42, (pic.w - cx) / 0.42, cy / 0.38, (pic.h - cy) / 0.42);
  const side = Math.min(Math.max(Math.min(want, about), want * 0.9), pic.w, pic.h);
  const put = (c: number, all: number) => Math.min(Math.max(c - side / 2, 0), all - side), l = put(cx, pic.w), t = put(cy, pic.h);
  const pct = (v: number, all: number) => Math.min(100, Math.max(0, Math.round((v / all) * 1000) / 10));
  return [pct(l, pic.w), pct(t, pic.h), pct(l + side, pic.w), pct(t + side, pic.h)];
}

/** What a box in the tree shows of a picture without a crop: a square from the top, in the middle. */
function uncropped(pic: { w: number; h: number }): Region {
  const s = Math.min(pic.w, pic.h), l = ((pic.w - s) / 2 / pic.w) * 100;
  return [l, 0, 100 - l, (s / pic.h) * 100];
}
/** The box shows this face well as it is: about in the middle, whole, and large enough. Then there is nothing to suggest. */
function fine([x, y, w, h]: FaceBox, pic: { w: number; h: number }, room: Room): boolean {
  const [l, t, r, b] = uncropped(pic), across = (x + w / 2 - l) / (r - l), down = (y + h / 2 - t) / (b - t), part = h / (b - t);
  return Math.abs(across - 0.5) < 0.1 && down > 0.33 && down < 0.6 && y + h < b && part > 0.72 / ROOMS[room];
}

/** The face a crop was made for: the one whose middle is nearest to the middle of the crop. */
export function faceOfCrop(r: Region, faces: FaceBox[]): number {
  let best = -1, least = Infinity;
  faces.forEach(([x, y, w, h], i) => {
    const cx = x + w / 2, cy = y + h / 2;
    if (cx < r[0] || cx > r[2] || cy < r[1] || cy > r[3] || (r[3] - r[1]) > h * 6) return;
    const d = Math.hypot(cx - (r[0] + r[2]) / 2, cy - (r[1] + r[3]) / 2);
    if (d < least) { least = d; best = i; }
  });
  return best;
}

/** The face someone is marked on: the one a dot is on (or close to), or a square is around. */
export function faceOfPlace(at: number[], faces: FaceBox[]): number {
  if (at.length === 4) return faceOfCrop(at as Region, faces);
  let best = -1, least = 1;
  faces.forEach(([x, y, w, h], i) => {
    const d = Math.max(Math.abs(at[0]! - x - w / 2) / w, Math.abs(at[1]! - y - h / 2) / h);
    if (d < least) { least = d; best = i; }
  });
  return best;
}

// ---------------------------------------------------------------- what can be suggested

export interface FaceRow { mediaId: Id; title?: string; /** See fileVersion. */ v?: string }
export interface PortraitRow extends FaceRow { personId: Id; region: Region; /** It is what their box in the tree shows. */ shown?: true }
export interface SeveralRow extends FaceRow { faces: number; /** Linked, and nobody has said which face is theirs. */ people: Id[] }
export interface TurnRow extends FaceRow { turn: Turn }
export interface FaceRows { portraits: PortraitRow[]; several: SeveralRow[]; turned: TurnRow[] }

export const isPicture = (m: Media | undefined): m is Media & { path: string } => !!m?.path && (m.mime ?? "image/").startsWith("image/");

/** `known`: what was found in a file. `no`: what someone said no to, as "crop:…", "who:…" and "turn:…" with the id of the photo. */
export function faceRows(t: Tree, ix: TreeIndex, known: (path: string) => FacesIn | undefined, room: Room, no: Record<string, unknown>): FaceRows {
  const out: FaceRows = { portraits: [], several: [], turned: [] };
  for (const m of t.media.values()) {
    const k = isPicture(m) ? known(m.path) : undefined;
    if (!k?.faces.length) continue;
    const v = fileVersion(m), row: FaceRow = { mediaId: m.id, ...(m.title && { title: m.title }), ...(v && { v }) };
    if (k.turn) { if (!(`turn:${m.id}` in no)) out.turned.push({ ...row, turn: k.turn }); continue; }
    const sure = k.faces.filter((f) => f[4] >= SURE);
    if (!sure.length) continue;
    const people = [...new Set((ix.usedBy.get(m.id) ?? []).filter((u) => u.collection === "persons").map((u) => u.id))];
    const without = people.filter((id) => !t.persons.get(id)!.mediaRefs.find((r) => r.mediaId === m.id)?.region);
    if (!without.length) continue;
    if (people.length === 1 && sure.length === 1) {
      const region = faceCrop(sure[0]!, k, room), side = ((region[2] - region[0]) / 100) * k.w;
      if (side < LEAST || fine(sure[0]!, k, room) || `crop:${m.id}` in no) continue;
      const first = portraitRef(t, t.persons.get(people[0]!));
      out.portraits.push({ ...row, personId: people[0]!, region, ...(first?.mediaId === m.id && { shown: true as const }) });
    } else if (!(`who:${m.id}` in no)) {
      const unmarked = without.filter((id) => !t.persons.get(id)!.mediaRefs.find((r) => r.mediaId === m.id)?.mark);
      if (unmarked.length) out.several.push({ ...row, faces: sure.length, people: unmarked });
    }
  }
  return out;
}
