import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareFolder } from "@atavus/store";
import { lookAt, lostWithContainer, mountsIn, sameDisk } from "./folders";

let base: string, tree: string;
beforeEach(() => { base = mkdtempSync(join(tmpdir(), "atavus-folders-")); tree = join(base, "trees", "berg"); mkdirSync(tree, { recursive: true }); });
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("a folder for the second copy", () => {
  it("suggests a folder of its own, and makes nothing", async () => {
    const nas = join(base, "nas");
    mkdirSync(join(nas, "Photos"), { recursive: true });
    mkdirSync(join(nas, ".hidden"));
    writeFileSync(join(nas, "letter.txt"), "x");
    expect(await lookAt(tree, "me", nas, false)).toMatchObject({ path: nas, parent: base, folders: ["Photos"], use: join(nas, "berg") });
    expect(existsSync(join(nas, "berg"))).toBe(false);
    expect((await lookAt(tree, "me", join(nas, "Photos"), false)).use).toBe(join(nas, "Photos")); // empty

    // its own copies are found again, those of another tree left alone
    await prepareFolder(tree, join(nas, "berg"), "me");
    expect((await lookAt(tree, "me", nas, false)).use).toBe(join(nas, "berg"));
    expect((await lookAt(tree, "me", join(nas, "berg"), false)).use).toBe(join(nas, "berg"));
    expect((await lookAt(tree, "you", nas, false)).use).toBe(join(nas, "berg-2"));
    expect((await lookAt(tree, "you", join(nas, "berg"), false)).use).toBe(join(nas, "berg-2"));
    expect((await lookAt(tree, "", nas, false)).use).toBe(join(nas, "berg-2"));
  });
  it("says so when there is no such folder", async () => {
    expect(await lookAt(tree, "me", join(base, "gone"), false)).toMatchObject({ parent: base, error: "There is no such folder." });
    expect((await lookAt(tree, "me", "gone", false)).error).toBe("Give the full path.");
    expect((await lookAt(tree, "me", undefined, false)).places.length).toBeGreaterThan(1);
  });
  it("knows a folder on the same disk, also before it is made", async () => {
    expect(await sameDisk(tree, join(base, "new", "deeper"))).toBe(true);
  });
  it("finds the folders a container was given", async () => {
    const info = `4750 4678 0:85 / / rw - overlay overlay rw
4753 4750 0:427 / /dev rw - tmpfs tmpfs rw
4761 4750 8:2 /x /etc/hosts rw - ext4 /dev/sda2 rw
4760 4750 8:2 /var/lib/docker/volumes/v/_data /data rw master:1 - ext4 /dev/sda2 rw
4762 4750 0:82 /b /my\\040copies rw - cifs //nas/share rw
`;
    expect(mountsIn(info)).toEqual(["/data", "/my copies"]);
    const lost = (p: string) => lostWithContainer(p, mountsIn(info));
    expect(await Promise.all([lost("/my copies/berg"), lost("/data/x"), lost("/database"), lost("/my copies/../tmp"), lost("/tmp/x")])).toEqual([false, false, true, true, true]);
  });
});
