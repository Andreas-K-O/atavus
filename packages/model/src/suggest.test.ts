import { describe, expect, it } from "vitest";
import { applyOps, runCommand, type EditCommand } from "./edit";
import { exampleTree } from "./example";
import { buildIndex } from "./index-tree";
import { portraitRef } from "./tree";
import { readSuggestion, suggestedCite, suggestedDate, suggestionNow } from "./suggest";

describe("suggestions", () => {
  it("keeps what belongs to its kind and nothing else", () => {
    expect(readSuggestion({ personId: "p", kind: "birth", birthDate: " 3 may 1850 ", birthPlace: " ", deathDate: "1900", state: "yes", by: { id: "x" }, text: "On the stone" }))
      .toEqual({ personId: "p", kind: "birth", birthDate: "3 may 1850", text: "On the stone" });
    expect(readSuggestion({ personId: "p", kind: "relative", as: "child", sex: "M", given: "Tom", deathDate: "1900" })).toEqual({ personId: "p", kind: "relative", as: "child", sex: "M", given: "Tom", deathDate: "1900", dead: true });
  });
  it("refuses what says nothing, is too long or is no suggestion", () => {
    for (const bad of [undefined, 1, {}, { personId: "p", kind: "toString" }, { personId: "p", kind: "birth" }, { personId: "p", kind: "name", given: " " }, { personId: "p", kind: "other" },
      { personId: "p", kind: "relative", given: "Tom" }, { personId: "p", kind: "relative", as: "constructor", given: "Tom" }, { personId: "p", kind: "relative", as: "child" },
      { personId: "p", kind: "name", given: 3 }, { personId: "p", kind: "other", text: "x".repeat(4001) }]) expect(() => readSuggestion(bad)).toThrow();
  });
  it("carries the record it is from", () => {
    const read = (source: unknown, x: object = {}) => readSuggestion({ personId: "p", kind: "birth", birthDate: "1850", source, ...x }).source;
    expect(read({ title: " Census ", author: "", page: "p. 1", url: "see https://example.org/a?b=1&utm_source=x", date: "1851", confidence: 3, text: "Born here", zzz: 1 }))
      .toEqual({ title: "Census", page: "p. 1", url: "https://example.org/a?b=1", date: "1851", confidence: 3, text: "Born here" });
    expect(read({ id: "s1", title: "x" })).toEqual({ id: "s1" }); expect(read(undefined)).toBeUndefined();
    for (const bad of [{}, 1, { title: 3 }, { title: "x", url: "javascript:alert(1)" }, { title: "x", confidence: 9 }, { title: "x".repeat(501) }]) expect(() => read(bad)).toThrow();
    expect(() => read({ title: "x" }, { kind: "other", text: "y" })).toThrow(/by hand/);
    expect(() => readSuggestion({ personId: "p", kind: "source" })).toThrow(/title/);
    expect(readSuggestion({ personId: "p", kind: "source", fact: "name", source: { title: "x" } })).toEqual({ personId: "p", kind: "source", fact: "name", source: { title: "x" } });
    expect(suggestedCite({ id: "s1", page: "p. 1", url: "https://example.org/a" })).toMatchObject({ source: { id: "s1" }, page: "p. 1, https://example.org/a", reuse: true });
  });
  it("is saved with its source and its scan as one change", () => {
    const t = exampleTree(), go = (cmd: EditCommand) => { const c = runCommand(t, buildIndex(t), cmd); applyOps(t, c.ops); return c; };
    const before = structuredClone(t), cites = [{ source: { title: "Census 1901" }, page: "p. 3", reuse: true }], media = { mediaId: "scan-0001", file: { path: "sc/scan.png", name: "scan.png", mime: "image/png" }, title: "Census" };
    const p = t.persons.get("p1")!, was = portraitRef(t, p)?.mediaId;
    const first = go({ cmd: "with.scan", personId: "p1", media, cites, command: { cmd: "event.save", owner: { kind: "person", id: "p1" }, type: "residence", date: "1901", cites } });
    expect(first.label).toMatch(/^Added residence for/i);
    const now = t.persons.get("p1")!, cite = t.events.get(now.eventRefs.at(-1)!.eventId)!.citationIds;
    expect(cite).toHaveLength(1); expect(t.media.get("scan-0001")!.citationIds).toEqual(cite); // one citation for both
    expect(now.mediaRefs.at(-1)).toEqual({ mediaId: "scan-0001", paper: true }); expect(portraitRef(t, now)?.mediaId).toBe(was);
    // the same scan for a new relative
    const second = go({ cmd: "with.scan", personId: "p1", media: { mediaId: "scan-0001" }, cites, command: { cmd: "person.add", person: { given: "Una", sex: "F", birthDate: "1899", deathDate: "1950", cites }, relative: { personId: "p1", as: "child" } } });
    const una = [...t.persons.values()].find((x) => x.names[0]!.given === "Una")!;
    expect(una.mediaRefs).toEqual([{ mediaId: "scan-0001", paper: true }]); expect(portraitRef(t, una)).toBeUndefined();
    expect(una.eventRefs.map((r) => t.events.get(r.eventId)!.citationIds)).toEqual([cite, cite]);
    expect([...t.sources.values()].filter((s) => s.title === "Census 1901")).toHaveLength(1);
    // chosen by hand it may be their portrait
    const third = go({ cmd: "media.primary", personId: una.id, mediaId: "scan-0001" }); expect(portraitRef(t, t.persons.get(una.id))?.mediaId).toBe("scan-0001");
    for (const c of [third, second, first]) applyOps(t, c.ops, "undo");
    expect(t).toEqual(before);
    expect(() => runCommand(t, buildIndex(t), { cmd: "with.scan", personId: "p1", media: { mediaId: "nothing" } })).toThrow();
  });
  it("shows what the tree says now", () => {
    const t = exampleTree(), now = [...t.persons.keys()].map((id) => suggestionNow(t, id));
    expect(now.every((n) => n.given)).toBe(true);
    expect(now.some((n) => n.birthDate && n.birthPlace)).toBe(true);
    expect(suggestionNow(t, "nobody")).toEqual({});
    expect(suggestedDate("3 may 1850")).toBe("3 May 1850"); expect(suggestedDate("long ago")).toBe("long ago");
  });
});
