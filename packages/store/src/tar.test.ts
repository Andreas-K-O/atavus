import { mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readTar, TarGzWriter } from "./tar";

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "atavus-tar-")); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const write = async (file: string) => {
  const w = new TarGzWriter(file);
  await w.add("data.gramps", "made up");
  // larger than what is read at a time, and not to be packed smaller
  await w.add("photo.jpg", Buffer.from(Array.from({ length: 3_000_000 }, (_, i) => (i * 7919 + (i >> 3) * 31) & 255)));
  await w.close();
};

describe("tar", () => {
  // Windows won't rename a folder while a file in it is open. Replacing the file itself fails only in some versions
  // of Node, the one in the Windows program among them
  it("lets go of the file after reading it, so it can be made again", async () => {
    const [folder, moved] = [join(dir, "whole"), join(dir, "whole-moved")], file = join(folder, "a.gpkg");
    mkdirSync(folder);
    await write(file);
    const names: string[] = [];
    await readTar(file, (e) => { names.push(e.name); });
    expect(names).toEqual(["data.gramps", "photo.jpg"]);
    renameSync(folder, moved);
  });

  it("lets go of the file also when reading stops halfway", async () => {
    const [folder, moved] = [join(dir, "half"), join(dir, "half-moved")], file = join(folder, "a.gpkg");
    mkdirSync(folder);
    await write(file);
    await expect(readTar(file, () => { throw new Error("enough"); })).rejects.toThrow("enough");
    renameSync(folder, moved);
  });

  it("says so when the file can't be written, and stops nothing else", async () => {
    const w = new TarGzWriter(join(dir, "no such folder", "a.gpkg"));
    await new Promise((r) => setTimeout(r, 50)); // an error nobody has asked about yet
    await expect((async () => { await w.add("a", Buffer.alloc(5_000_000, 1)); await w.close(); })()).rejects.toThrow(/ENOENT/);
  });

  it("says so when the file can't be read", async () => {
    await expect(readTar(join(dir, "nothing.gpkg"), () => {})).rejects.toThrow(/ENOENT/);
  });
});
