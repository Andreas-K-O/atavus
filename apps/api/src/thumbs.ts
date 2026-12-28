// Card photos: small square thumbnails, cropped to the region chosen for the
// person (Gramps' photo crop), made on first request and cached in the tree
// folder (media/.thumbs), so they survive restarts and live in the Docker volume.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { fileVersion } from "@atavus/model";

const running = new Map<string, Promise<Buffer>>();
let active = 0;
const queue: (() => void)[] = [];
const MAX_PARALLEL = 4;

async function slot<T>(f: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) await new Promise<void>((r) => queue.push(r));
  active++;
  try { return await f(); } finally { active--; queue.shift()?.(); }
}

export interface ThumbRequest {
  mediaDir: string;
  /** Path inside the media folder. */
  file: string;
  mediaId: string;
  /** Crop in percent [left, top, right, bottom], as Gramps stores it. */
  region?: [number, number, number, number];
  size: number;
  /** cover: a square (cards, gallery); inside: the whole picture within size × size (viewer). */
  fit?: "cover" | "inside";
}

/** WebP thumbnail bytes; made once, then read from the cache. */
export function thumbnail(req: ThumbRequest): Promise<Buffer> {
  const regionKey = req.region ? req.region.join("_") : "full";
  const fit = req.fit ?? "cover";
  const turned = fileVersion({ path: req.file });
  const name = `${req.mediaId}${turned ? `-t${turned}` : ""}-${regionKey}-${req.size}${fit === "inside" ? "-in" : ""}.webp`;
  const dir = join(req.mediaDir, ".thumbs", req.mediaId.slice(0, 2));
  const path = join(dir, name);
  if (existsSync(path)) return Promise.resolve(readFileSync(path));
  let p = running.get(path);
  if (!p) {
    p = slot(async () => {
      // decode once (turned upright by its EXIF orientation), then crop and shrink
      const { data, info } = await sharp(join(req.mediaDir, req.file), { failOn: "none" }).rotate().toBuffer({ resolveWithObject: true });
      let img = sharp(data);
      if (req.region) {
        const [l, t, r, b] = req.region;
        const left = Math.round((info.width * Math.min(l, r)) / 100), top = Math.round((info.height * Math.min(t, b)) / 100);
        const width = Math.min(info.width - left, Math.round((info.width * Math.abs(r - l)) / 100));
        const height = Math.min(info.height - top, Math.round((info.height * Math.abs(b - t)) / 100));
        if (width > 1 && height > 1) img = img.extract({ left, top, width, height });
      }
      // faces sit in the upper part of most portraits: crop towards the top
      const out = await (fit === "inside"
        ? img.resize(req.size, req.size, { fit: "inside", withoutEnlargement: true }).webp({ quality: 82 })
        : img.resize(req.size, req.size, { fit: "cover", position: req.region ? "centre" : "north" }).webp({ quality: 78 })
      ).toBuffer();
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${path}.tmp`, out);
      renameSync(`${path}.tmp`, path);
      return out;
    }).finally(() => running.delete(path));
    running.set(path, p);
  }
  return p;
}
