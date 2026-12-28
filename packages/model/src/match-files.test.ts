import { describe, expect, it } from "vitest";
import { matchFiles } from "./match-files";

const run = (missing: string[], files: (string | [string, number])[]) => {
  const list = files.map((f) => (typeof f === "string" ? { path: f, size: 1 } : { path: f[0], size: f[1] }));
  const r = matchFiles(missing.map((path) => ({ id: path, path })), list);
  return { found: Object.fromEntries([...r.found].map(([id, i]) => [id, list[i]!.path])), unsure: r.unsure };
};

describe("files for photos known by name", () => {
  it("go by file name, whatever the slashes, case and folders", () => {
    expect(run(["C:\\Pictures\\Old\\Farm.JPG", "/home/x/none.jpg"], ["photos/farm.jpg", "photos/other.jpg"])).toEqual({ found: { "C:\\Pictures\\Old\\Farm.JPG": "photos/farm.jpg" }, unsure: [] });
  });
  it("go by letters, however they are composed", () => {
    expect(Object.keys(run(["a/Zoé.jpg".normalize("NFC")], ["b/Zoé.jpg".normalize("NFD")]).found)).toHaveLength(1);
  });
  it("of several with the name, the one with most folders in common", () => {
    expect(run(["C:/p/smith/1.jpg", "C:/p/jones/1.jpg"], ["all/jones/1.jpg", "all/smith/1.jpg"]).found).toEqual({ "C:/p/smith/1.jpg": "all/smith/1.jpg", "C:/p/jones/1.jpg": "all/jones/1.jpg" });
  });
  it("are left out when it can't be told", () => {
    expect(run(["q/1.jpg"], [["a/1.jpg", 5], ["b/1.jpg", 6]])).toEqual({ found: {}, unsure: ["q/1.jpg"] });
    expect(run(["q/1.jpg", "r/1.jpg"], ["a/1.jpg"]).found).toEqual({}); // one file, two different photos
  });
  it("copies of one file are as good as one", () => {
    expect(run(["q/1.jpg"], [["a/1.jpg", 5], ["b/1.jpg", 5]]).found).toEqual({ "q/1.jpg": "a/1.jpg" });
  });
  it("a file that belongs to one photo is not given to another", () => {
    expect(run(["p/smith/1.jpg", "p/jones/1.jpg"], ["all/smith/1.jpg"]).found).toEqual({ "p/smith/1.jpg": "all/smith/1.jpg" });
  });
});
