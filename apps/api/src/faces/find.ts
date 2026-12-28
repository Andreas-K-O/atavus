// Finds the faces in a picture, on this computer: YuNet, a small network by
// Shiqi Yu and others (MIT; from the OpenCV Zoo), run by onnxruntime-web.
// The picture is looked at in several sizes, because the network only knows
// faces of about 10 to 300 pixels, and turned when nothing is found: photos are
// often scanned lying on their side.

import { readFileSync } from "node:fs";
import * as ort from "onnxruntime-web/wasm";
import sharp, { type OutputInfo, type Sharp } from "sharp";
import type { FaceBox, FacesIn, Turn } from "@atavus/model";

const S = 640, STEP = 480, LARGE = 1600, LEAST = 0.6, SURE = 0.8;
ort.env.wasm.numThreads = 1; // the work is shared out by picture (faces.ts)
let session: Promise<ort.InferenceSession> | undefined;
/** The network, read once. Fails when a part of the program is missing, which is no fault of a picture. */
export const network = () => (session ??= ort.InferenceSession.create(readFileSync(new URL("./yunet.onnx", import.meta.url))));

interface Found { x: number; y: number; w: number; h: number; s: number }
interface Raw { data: Buffer; w: number; h: number }

/** One look at a picture of at most 640 × 640. */
async function look({ data, w, h }: Raw): Promise<Found[]> {
  const t = new Float32Array(3 * S * S), n = S * S, found: Found[] = [];
  for (let y = 0; y < h; y++) for (let x = 0, i = y * w * 3, o = y * S; x < w; x++, i += 3, o++) { t[o] = data[i + 2]!; t[o + n] = data[i + 1]!; t[o + 2 * n] = data[i]!; }
  const out = await (await network()).run({ input: new ort.Tensor("float32", t, [1, 3, S, S]) });
  const part = (name: string) => out[name]!.data as Float32Array, one = (v: number) => Math.min(1, Math.max(0, v));
  for (const k of [8, 16, 32]) {
    const cls = part(`cls_${k}`), obj = part(`obj_${k}`), box = part(`bbox_${k}`), across = S / k;
    for (let i = 0; i < cls.length; i++) {
      const s = Math.sqrt(one(cls[i]!) * one(obj[i]!));
      if (s < LEAST) continue;
      const bw = Math.exp(box[i * 4 + 2]!) * k, bh = Math.exp(box[i * 4 + 3]!) * k;
      found.push({ x: ((i % across) + box[i * 4]!) * k - bw / 2, y: (Math.floor(i / across) + box[i * 4 + 1]!) * k - bh / 2, w: bw, h: bh, s });
    }
  }
  return found;
}

/** The same face found more than once: the surest stays. */
function once(all: Found[]): Found[] {
  const same = (a: Found, b: Found) => {
    const both = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)), A = a.w * a.h, B = b.w * b.h;
    return both / (A + B - both) > 0.3 || both / Math.min(A, B) > 0.4;
  };
  const out: Found[] = [];
  for (const f of all.sort((a, b) => b.s - a.s)) if (!out.some((o) => same(o, f))) out.push(f);
  return out;
}
const best = (l: Found[]) => l.reduce((m, f) => Math.max(m, f.s), 0);

/** Throws when the file can't be read as a picture. */
export async function findFaces(file: string): Promise<FacesIn> {
  // upright by what the file says, and no larger than is any use
  const src = sharp(file, { failOn: "none" }), { width = 0, height = 0, orientation = 1 } = await src.metadata(), [W, H] = orientation >= 5 ? [height, width] : [width, height];
  const plain = (s: Sharp) => s.flatten({ background: "#fff" }).toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const raw = ({ data, info }: { data: Buffer; info: OutputInfo }): Raw => {
    if (info.channels === 3) return { data, w: info.width, h: info.height };
    const rgb = Buffer.alloc(info.width * info.height * 3); // grey: the same three times
    for (let i = 0, n = info.width * info.height; i < n; i++) rgb.fill(data[i * info.channels]!, i * 3, i * 3 + 3);
    return { data: rgb, w: info.width, h: info.height };
  };
  const base = raw(await plain(src.rotate().resize(LARGE, LARGE, { fit: "inside", withoutEnlargement: true })));
  const from = (r: Raw) => sharp(r.data, { raw: { width: r.w, height: r.h, channels: 3 } });
  const sized = async (r: Raw, max: number, most: number) => {
    const k = Math.min(max / r.w, max / r.h, most);
    return k === 1 ? r : raw(await plain(from(r).resize(Math.max(1, Math.round(r.w * k)), Math.max(1, Math.round(r.h * k)), { fit: "fill" })));
  };
  const at = (l: Found[], r: Raw, dx = 0, dy = 0): Found[] => l.map((f) => ({ x: (f.x + dx) / r.w, y: (f.y + dy) / r.h, w: f.w / r.w, h: f.h / r.h, s: f.s }));
  const whole = await sized(base, S, 2), small = await sized(base, 224, 1);
  let all = [...at(await look(whole), whole), ...at(await look(small), small)];
  // a large picture also piece by piece, for the small faces in it; one that is cut by the edge of a piece is whole in the next
  if (Math.max(base.w, base.h) > 700) for (let y = 0; y === 0 || y + 160 < base.h; y += STEP) for (let x = 0; x === 0 || x + 160 < base.w; x += STEP) {
    const w = Math.min(S, base.w - x), h = Math.min(S, base.h - y), piece = raw(await plain(from(base).extract({ left: x, top: y, width: w, height: h })));
    all.push(...at((await look(piece)).filter((f) => !((f.x < 3 && x > 0) || (f.y < 3 && y > 0) || (f.x + f.w > w - 3 && x + w < base.w) || (f.y + f.h > h - 3 && y + h < base.h))), base, x, y));
  }
  all = once(all);
  let turn: Turn | undefined;
  if (best(all) < SURE) {
    // not made larger here: small coats of arms would seem to have faces
    const flat = await sized(base, S, 1);
    let sure = Math.max(SURE, best(all) + 0.1);
    for (const a of [270, 90, 180] as const) {
      const r = raw(await plain(from(flat).rotate(a))), l = once(at(await look(r), r)), s = best(l);
      if (s < sure) continue;
      sure = s; turn = a;
      // where they are in the picture as it is now
      all = l.map((f) => (a === 90 ? { x: f.y, y: 1 - f.x - f.w, w: f.h, h: f.w, s: f.s } : a === 180 ? { ...f, x: 1 - f.x - f.w, y: 1 - f.y - f.h } : { x: 1 - f.y - f.h, y: f.x, w: f.h, h: f.w, s: f.s }));
    }
  }
  const pct = (v: number) => Math.round(v * 10000) / 100;
  return { w: W, h: H, faces: all.map((f): FaceBox => [pct(f.x), pct(f.y), pct(f.w), pct(f.h), Math.round(f.s * 100)]), ...(turn && { turn }) };
}
