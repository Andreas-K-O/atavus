// Where the program keeps the trees (home.ts), on made-up folders: what is
// moved, and that nothing is lost when it goes wrong.
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, parse } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { choose, chosen, fit, move, suggested, treesIn, worry } from "./home";

let root: string, from: string, to: string;
const put = (path: string, text = path) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
/** Every file under a folder, and what is in it. */
const all = (dir: string, at = ""): Record<string, string> => (!existsSync(join(dir, at)) ? {} : Object.assign({}, ...readdirSync(join(dir, at), { withFileTypes: true }).map((e) => (e.isDirectory() ? all(dir, join(at, e.name)) : { [join(at, e.name).replaceAll("\\", "/")]: readFileSync(join(dir, at, e.name), "utf8") }))) as Record<string, string>);
const tree = (home: string, id: string, what = id) => { put(join(home, "trees", id, "tree.sqlite"), what); put(join(home, "trees", id, "media", "é bild.jpg"), `photo of ${what}`); };
// the files are really written, which takes its time when the disk is busy
vi.setConfig({ testTimeout: 30_000 });
const HOW = [["on one disk", false], ["to another disk", true]] as const;
const go = (otherDisk = false, a = from, b = to) => move(a, b, undefined, { otherDisk, patience: 0 });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "atavus-home-")); from = join(root, "program", "data"); to = join(root, "user", "Atavus"); mkdirSync(join(root, "user"));
  vi.stubEnv(process.platform === "win32" ? "USERPROFILE" : "HOME", join(root, "user"));
  tree(from, "one"); tree(from, "two"); put(join(from, "trees", "removed", "2026-01-01_10-00-00 old", "tree.sqlite"), "gone"); put(join(from, "trees", "assistants.json"), "keys");
  put(join(from, "places", "NO.txt"), "places"); put(join(from, "languages", "de.po"), "words"); put(join(from, "window-settings", "Preferences"), "theme"); put(join(from, "log.txt"), "log"); put(join(from, "mine.txt"), "not ours");
  return () => { vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }); };
});

describe("moving the trees", () => {
  it.each(HOW)("gets everything, %s", async (_, other) => {
    const { "log.txt": _log, "mine.txt": mine, ...ours } = all(from), parts: number[] = [];
    const said = await move(from, to, (p) => parts.push(p), { otherDisk: other, patience: 0 });
    expect(said.trees).toBe(2); expect(all(to)).toEqual(ours);
    expect(readFileSync(join(from, "mine.txt"), "utf8")).toBe(mine);
    if (other) { expect(all(said.kept!)).toEqual(ours); expect(parts.at(-1)).toBe(1); } else { expect(said.kept).toBeUndefined(); expect(readdirSync(from)).toEqual(["mine.txt"]); }
  });
  it.each(HOW)("writes over nothing that is there, %s", async (_, other) => {
    tree(to, "one", "another"); put(join(to, "trees", "assistants.json"), "other keys"); put(join(to, "places", "NO.txt"), "newer");
    await go(other);
    const now = all(to);
    expect([now["trees/one/tree.sqlite"], now["trees/one-2/tree.sqlite"], now["trees/two/tree.sqlite"]]).toEqual(["another", "one", "two"]);
    expect([now["trees/assistants.json"], now["places/NO.txt"]]).toEqual(["other keys", "newer"]);
  });
  it.runIf(process.platform === "win32")("takes ONE and one for the same folder on Windows", async () => {
    tree(to, "ONE", "another"); await go();
    expect([all(to)["trees/ONE/tree.sqlite"], all(to)["trees/one-2/tree.sqlite"]]).toEqual(["another", "one"]);
  });
  it("doesn't bring the keys of AI apps along when a tree gets another folder", async () => {
    tree(to, "one", "another"); await go();
    expect(existsSync(join(to, "trees", "assistants.json"))).toBe(false); expect(existsSync(join(from, "trees", "assistants.json"))).toBe(true);
  });
  // elsewhere a file in use can be moved
  it.runIf(process.platform === "win32").each(HOW)("leaves all as before when a file is in use, %s", async (_, other) => {
    const before = all(from); tree(to, "three"); const there = all(to), held = openSync(join(from, "trees", "two", "tree.sqlite"), "r+");
    try { await expect(go(other)).rejects.toThrow(/^The trees could not be moved, and are still in/); } finally { closeSync(held); }
    expect(all(from)).toEqual(before); expect(all(to)).toEqual(there);
  });
  it("can't be done into itself", async () => { await expect(go(false, from, join(from, "deeper"))).rejects.toThrow(/^One of the folders/); });
});

describe("the folder with the trees", () => {
  it("is chosen once, and found again", () => {
    expect(chosen()).toBeUndefined(); choose(join(root, "Ættetre")); expect(chosen()).toBe(join(root, "Ættetre"));
    put(join(root, "user", ".atavus"), `${join(root, "x")}\r\n`); expect(chosen()).toBe(join(root, "x")); // as earlier versions wrote it
    put(join(root, "user", ".atavus"), "nonsense"); expect(chosen()).toBeUndefined();
  });
  it("is a new or empty one, one with trees, or a new one in the folder picked", () => {
    const program = join(root, "program"), full = join(root, "full"), top = parse(root).root; put(join(full, "letter.txt")); mkdirSync(join(root, "empty"));
    expect(fit(join(root, "new"), program)).toBe(join(root, "new")); expect(fit(join(root, "empty"), program)).toBe(join(root, "empty"));
    expect(fit(full, program)).toBe(join(full, "Atavus")); expect(fit(from, program)).toBe(from); expect(fit(top, program)).toBe(join(top, "Atavus"));
    for (const bad of ["Atavus", "", join(full, "letter.txt"), join(program, "mine")]) expect(() => fit(bad, program), bad).toThrow();
    put(join(full, "Atavus", "letter.txt")); expect(() => fit(full, program)).toThrow(/another folder called Atavus/);
  });
  it("is never suggested where the program itself is", () => {
    expect(suggested(join(root, "program"))).toBe(to);
    expect(suggested(to)).toBe(join(root, "user", "Atavus trees")); expect(suggested(join(to, "Atavus"))).toBe(join(root, "user", "Atavus trees"));
  });
  it("counts the trees in it, not those that were removed", () => { expect(treesIn(from)).toBe(2); expect(treesIn(to)).toBe(0); });
  it("is warned about where a tree can be damaged", () => {
    expect(worry(to, {})).toBeUndefined();
    expect(worry(join(root, "Dropbox", "trees"), {})).toContain("Dropbox"); expect(worry(join(root, "Mobile Documents", "x"), {})).toContain("iCloud");
    expect(worry(join(root, "cloud", "trees"), { OneDrive: join(root, "cloud") })).toContain("OneDrive"); expect(worry(join(root, "cloudy"), { OneDrive: join(root, "cloud") })).toBeUndefined();
    if (process.platform === "win32") expect(worry("\\\\server\\share\\trees", {})).toContain("network");
  });
});
