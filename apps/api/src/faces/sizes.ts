// How large the files of photos are, in bytes and in pixels. Read once: the
// file of a photo never changes (a turned one is another file).

import { statSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { turnedPath, type Media, type PixelSize } from "@atavus/model";

export class Sizes {
  private inBytes = new Map<string, number>();
  private inPixels = new Map<string, PixelSize | undefined>();
  constructor(private readonly dir: string) {}

  /** Of the file as it first came. */
  bytes = (m: Media): number | undefined => {
    const { first } = turnedPath(m.path!, 0);
    let n = this.inBytes.get(first);
    if (n === undefined) { n = statSync(join(this.dir, first), { throwIfNoEntry: false })?.size; if (n !== undefined) this.inBytes.set(first, n); }
    return n;
  };
  pixels = (path: string) => this.inPixels.get(path);
  /** Read those not read yet; only the start of each file is needed. */
  async read(paths: Iterable<string>) {
    const todo = [...new Set(paths)].filter((p) => !this.inPixels.has(p));
    await Promise.all(Array.from({ length: Math.min(8, todo.length) }, async () => {
      for (let p = todo.pop(); p !== undefined; p = todo.pop()) {
        const s = await sharp(join(this.dir, p)).metadata().then(({ width: w, height: h, orientation: o = 1 }): PixelSize => (o > 4 ? { w: h, h: w, side: true } : { w, h, ...(o > 1 && { side: true as const }) }), () => undefined);
        this.inPixels.set(p, s);
      }
    }));
  }
}
