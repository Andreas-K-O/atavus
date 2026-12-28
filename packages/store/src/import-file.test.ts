// All people here are made up.
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { checkOk } from "@atavus/model";
import { importTreeFile } from "./import-file";
import { closeTree, counts, loadTree, openTree } from "./index";
import { readTar } from "./tar";

// ---- a minimal tar writer (ustar, with PAX headers for long or non-ASCII names), for building test packages
function header(name: string, size: number, type: string): Buffer {
  const h = Buffer.alloc(512);
  h.write(name.slice(0, 99), 0, "utf8");
  h.write("0000644\0", 100); h.write("0000000\0", 108); h.write("0000000\0", 116);
  h.write(size.toString(8).padStart(11, "0") + "\0", 124);
  h.write("00000000000\0", 136);
  h.write("        ", 148);
  h.write(type, 156);
  h.write("ustar\0", 257); h.write("00", 263);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return h;
}
const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc((512 - (b.length % 512)) % 512)]);
function tar(files: [string, Buffer][]): Buffer {
  const parts: Buffer[] = [];
  for (const [name, data] of files) {
    if (Buffer.byteLength(name) > 99 || /[^\x00-\x7f]/.test(name)) {
      const rec = (k: string, v: string) => { const body = ` ${k}=${v}\n`; let len = Buffer.byteLength(body) + 1; len += String(len).length - 1; return `${len}${body}`; };
      const pax = Buffer.from(rec("path", name), "utf8");
      parts.push(header("PaxHeader", pax.length, "x"), pad(pax));
    }
    parts.push(header(name, data.length, "0"), pad(data));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

const md5 = (b: Buffer) => createHash("md5").update(b).digest("hex");
const photoA = Buffer.from("fake jpeg A");
const photoB = Buffer.from("fake png B");
const longDir = `Users/x/${"lange mappenavn/".repeat(8)}Bilder fra Ålesund`;

const xml = (objects: string) => `<?xml version="1.0" encoding="UTF-8"?>
<database xmlns="http://gramps-project.org/xml/1.7.2/">
  <header><created date="2026-01-01" version="6.0.6"/></header>
  <people>
    <person handle="_i1" id="I0001"><gender>F</gender><name type="Birth Name"><first>Kari</first><surname>Lien</surname></name>
      <objref hlink="_o1"/><objref hlink="_o2"/><objref hlink="_o3"/><objref hlink="_o4"/></person>
  </people>
  <objects>${objects}</objects>
</database>`;
const OBJECTS = `
    <object handle="_o1" id="O0001"><file src="Users/x/a.jpg" mime="image/jpeg" checksum="${md5(photoA)}" description="A"/></object>
    <object handle="_o2" id="O0002"><file src="${longDir}/b.png" mime="image/png" checksum="${md5(photoB)}" description="B"/></object>
    <object handle="_o3" id="O0003"><file src="Users/x/a.jpg" mime="image/jpeg" description="A again"/></object>
    <object handle="_o4" id="O0004"><file src="Users/x/gone.jpg" mime="image/jpeg" description="Missing"/></object>`;

describe("Gramps package import", () => {
  it("reads the package, files the photos and checks them", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "atavus-gpkg-"));
    try {
      const pkg = join(tmp, "test.gpkg");
      writeFileSync(pkg, gzipSync(tar([
        ["Users/x/a.jpg", photoA],
        [`${longDir}/b.png`, photoB],
        ["Users/x/extra.jpg", Buffer.from("not linked")],
        ["data.gramps", gzipSync(Buffer.from(xml(OBJECTS)))],
      ])));
      const dir = join(tmp, "tree");
      const r = await importTreeFile(pkg, dir);
      for (const c of r.report.checks) expect(checkOk(c), c.what).toBe(true);
      expect(r.media).toMatchObject({ filesInPackage: 3, copied: 3, sharedFiles: 1, missing: ["Users/x/gone.jpg"], unlinked: ["Users/x/extra.jpg"], checksumDiffers: [] });

      const s = openTree(dir);
      const t = loadTree(s);
      expect(counts(s)).toMatchObject({ persons: 1, media: 4 });
      closeTree(s);
      const byTitle = (title: string) => [...t.media.values()].find((m) => m.title === title)!;
      const a = byTitle("A"), b = byTitle("B"), again = byTitle("A again");
      expect(a.path).toBe(`${a.id.slice(0, 2)}/${a.id}.jpg`);
      expect(readFileSync(join(dir, "media", a.path!))).toEqual(photoA);
      expect(readFileSync(join(dir, "media", b.path!))).toEqual(photoB);
      expect(readFileSync(join(dir, "media", again.path!))).toEqual(photoA);
      expect(byTitle("Missing").path).toBeUndefined();
      expect(existsSync(join(dir, "media", "unlinked", "Users/x/extra.jpg"))).toBe(true);
      expect(existsSync(join(dir, "media", ".incoming"))).toBe(false);

      // a second import into the same folder needs replace
      await expect(importTreeFile(pkg, dir)).rejects.toThrow(/already holds a tree/);
      const again2 = await importTreeFile(pkg, dir, { replace: true });
      expect(again2.media!.copied).toBe(3);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("notices a photo that changed after Gramps linked it", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "atavus-gpkg-"));
    try {
      const pkg = join(tmp, "test.gpkg");
      const objects = OBJECTS.replace(md5(photoA), "0".repeat(32));
      writeFileSync(pkg, gzipSync(tar([["Users/x/a.jpg", photoA], [`${longDir}/b.png`, photoB], ["data.gramps", Buffer.from(xml(objects))]])));
      const r = await importTreeFile(pkg, join(tmp, "tree"));
      expect(r.media!.checksumDiffers).toEqual(["Users/x/a.jpg"]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("reads plain tar too", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "atavus-tar-"));
    try {
      const f = join(tmp, "x.tar");
      writeFileSync(f, tar([["a", Buffer.alloc(1000, 1)], ["b", Buffer.alloc(0)]]));
      const seen: [string, number][] = [];
      await readTar(f, (e) => { seen.push([e.name, e.data.length]); });
      expect(seen).toEqual([["a", 1000], ["b", 0]]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
