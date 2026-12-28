import { describe, expect, it } from "vitest";
import {
  applyOps, buildIndex, buildProfile, checkTree, emptyTree, parseDateInput, repositorySummaries, runCommand, sourceDetail, sourceSummaries,
  type Citation, type EditCommand, type Tree,
} from "./index";

// made-up people: Ola Example (birth, a name, a family), Kari Sample; one parish book, one archive
function sample(): Tree {
  const t = emptyTree("t");
  const blank = { noteIds: [], citationIds: [], mediaRefs: [] };
  t.repositories.set("r1", { id: "r1", name: "Example Archive", ...blank });
  t.sources.set("s1", { id: "s1", title: "Parish book, Example parish 1870-1890", repositoryRefs: [{ repositoryId: "r1", callNumber: "A-12" }], ...blank });
  t.notes.set("nc", { id: "nc", text: "Read from a scan" });
  t.citations.set("c1", { id: "c1", sourceId: "s1", page: "p. 4", ...blank, noteIds: ["nc"] });
  t.events.set("eb", { id: "eb", type: "birth", date: parseDateInput("1880").value, ...blank, citationIds: ["c1"] });
  t.events.set("em", { id: "em", type: "marriage", ...blank });
  t.persons.set("ola", {
    id: "ola", sex: "M", ...blank, names: [{ given: "Ola", surnames: [{ name: "Example" }], citationIds: ["c1"] }],
    eventRefs: [{ eventId: "eb", role: "primary" }],
  });
  t.persons.set("kari", { id: "kari", sex: "F", ...blank, names: [{ given: "Kari", surnames: [{ name: "Sample" }] }], eventRefs: [] });
  t.families.set("f1", { id: "f1", type: "married", fatherId: "ola", motherId: "kari", children: [], eventRefs: [{ eventId: "em", role: "family" }], ...blank });
  return t;
}

function run(t: Tree, cmd: EditCommand) {
  const ch = runCommand(t, buildIndex(t), cmd);
  applyOps(t, ch.ops);
  expect(checkTree(t).filter((p) => p.severity === "error")).toEqual([]);
  return ch;
}
const snapshot = (t: Tree) => JSON.stringify(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v instanceof Map ? [...v].sort(([a], [b]) => (a < b ? -1 : 1)) : v])));

describe("sources and citations", () => {
  it("cites an existing source on a fact, a name, a person and a family event", () => {
    const t = sample();
    const ch = run(t, { cmd: "citation.save", target: { kind: "event", id: "eb" }, source: { id: "s1" }, page: "p. 5", date: "3 Apr 1880", confidence: 3 });
    expect(ch.label).toBe("Added “Parish book, Example parish 1870-1890” as a source for Birth of Ola Example");
    const added = t.events.get("eb")!.citationIds.at(-1)!;
    expect(t.citations.get(added)).toMatchObject({ sourceId: "s1", page: "p. 5", confidence: 3, date: { text: "3 APR 1880" } });

    run(t, { cmd: "citation.save", target: { kind: "person", id: "ola", nameIndex: 0 }, source: { id: "s1" }, page: "p. 9" });
    expect(t.persons.get("ola")!.names[0]!.citationIds).toHaveLength(2);
    run(t, { cmd: "citation.save", target: { kind: "person", id: "kari" }, source: { id: "s1" } });
    expect(t.persons.get("kari")!.citationIds).toHaveLength(1);
    const fam = run(t, { cmd: "citation.save", target: { kind: "event", id: "em" }, source: { id: "s1" } });
    expect(fam.label).toContain("Marriage of Ola Example and Kari Sample");
  });

  it("makes a new source on the spot", () => {
    const t = sample();
    const ch = run(t, { cmd: "citation.save", target: { kind: "person", id: "kari" }, source: { title: "Census 1900", author: "Statistics office" }, page: "Household 12" });
    expect(ch.ops.filter((o) => o.c === "sources" && o.before === null)).toHaveLength(1);
    const s = [...t.sources.values()].find((x) => x.title === "Census 1900")!;
    expect(s).toMatchObject({ author: "Statistics office", repositoryRefs: [] });
  });

  it("saves a new fact together with its sources, and uses the last source again", () => {
    const t = sample();
    const book = { source: { title: "Parish book 2", author: "" }, page: "p. 7", date: "1 May 1900", confidence: 3 as const, text: "" };
    const kari = { kind: "person" as const, id: "kari" };
    run(t, { cmd: "batch", commands: [
      { cmd: "event.save", owner: kari, type: "birth", date: "1882", cites: [book] },
      { cmd: "event.save", owner: kari, type: "death", date: "1900", cites: [{ ...book, reuse: true }] },
    ] });
    const of = (type: string) => t.persons.get("kari")!.eventRefs.map((r) => t.events.get(r.eventId)!).find((e) => e.type === type)!;
    expect(of("birth").citationIds).toHaveLength(1);
    expect(of("death").citationIds).toEqual(of("birth").citationIds); // one citation, for both
    expect([...t.sources.values()].filter((s) => s.title === "Parish book 2")).toHaveLength(1);
    const id = [...t.sources.values()].find((s) => s.title === "Parish book 2")!.id, n = t.citations.size;
    // again on the same fact: nothing happens
    expect(run(t, { cmd: "citation.save", target: { kind: "event", id: of("birth").id }, ...book, source: { id }, reuse: true }).ops).toEqual([]);
    // another page of the same source, and without being asked to use it again: citations of their own
    run(t, { cmd: "citation.save", target: { kind: "event", id: "eb" }, ...book, source: { id }, page: "p. 8", reuse: true });
    run(t, { cmd: "citation.save", target: { kind: "event", id: "eb" }, ...book, source: { id } });
    expect(t.citations.size).toBe(n + 2);
    expect(() => run(t, { cmd: "event.save", owner: kari, type: "burial", date: "1901", cites: "x" as never })).toThrow("list");
  });

  it("edits a shared citation once, everywhere", () => {
    const t = sample();
    run(t, { cmd: "citation.save", citationId: "c1", page: "p. 4, no. 17", confidence: null, text: "Ola, son of …" });
    expect(t.citations.get("c1")).toMatchObject({ page: "p. 4, no. 17", text: "Ola, son of …", noteIds: ["nc"] });
    const prof = buildProfile(t, buildIndex(t), "ola")!;
    expect(prof.sources).toHaveLength(1);
    expect(prof.sources[0]!.uses).toBe(2);
    expect(prof.sources[0]!.on.map((o) => o.label).sort()).toEqual(["Birth", "Name: Ola Example"]);
    expect(prof.sources[0]!.input).toMatchObject({ page: "p. 4, no. 17", text: "Ola, son of …" });
  });

  it("takes a citation off one thing, and removes it (with its notes) when nothing uses it", () => {
    const t = sample();
    run(t, { cmd: "citation.remove", target: { kind: "person", id: "ola", nameIndex: 0 }, citationId: "c1" });
    expect(t.persons.get("ola")!.names[0]!.citationIds).toBeUndefined();
    expect(t.citations.has("c1")).toBe(true); // the birth still uses it
    const ch = run(t, { cmd: "citation.remove", target: { kind: "event", id: "eb" }, citationId: "c1" });
    expect(ch.label).toBe("Removed “Parish book, Example parish 1870-1890” as a source for Birth of Ola Example");
    expect(t.events.get("eb")!.citationIds).toEqual([]);
    expect(t.citations.has("c1")).toBe(false);
    expect(t.notes.has("nc")).toBe(false);
    expect(t.sources.has("s1")).toBe(true); // the source stays in the library
  });

  it("removes a source with its citations, from everything that used them; undo brings it all back", () => {
    const t = sample();
    const before = snapshot(t);
    const ch = run(t, { cmd: "source.remove", sourceId: "s1" });
    expect(ch.label).toBe("Removed source “Parish book, Example parish 1870-1890” and 1 citation");
    expect(t.sources.size).toBe(0);
    expect(t.citations.size).toBe(0);
    expect(t.events.get("eb")!.citationIds).toEqual([]);
    expect(t.persons.get("ola")!.names[0]!.citationIds).toEqual([]);
    expect(t.repositories.has("r1")).toBe(true);
    applyOps(t, ch.ops, "undo");
    expect(snapshot(t)).toBe(before);
  });

  it("edits a source and its repository", () => {
    const t = sample();
    run(t, { cmd: "source.save", sourceId: "s1", title: "Parish book 1870-1890", author: "The parish priest", callNumber: "A-12b" });
    expect(t.sources.get("s1")).toMatchObject({ title: "Parish book 1870-1890", author: "The parish priest", repositoryRefs: [{ repositoryId: "r1", callNumber: "A-12b" }] });
    run(t, { cmd: "source.save", sourceId: "s1", title: "Parish book 1870-1890", repository: { name: "Digital archive" } });
    const s = t.sources.get("s1")!;
    expect(t.repositories.get(s.repositoryRefs[0]!.repositoryId)!.name).toBe("Digital archive");
    run(t, { cmd: "source.save", sourceId: "s1", title: "Parish book 1870-1890", repository: null });
    expect(t.sources.get("s1")!.repositoryRefs).toEqual([]);
    const add = run(t, { cmd: "source.save", title: "Family bible" });
    expect(add.label).toBe("Added source “Family bible”");
  });

  it("removes a repository but keeps its sources", () => {
    const t = sample();
    const ch = run(t, { cmd: "repository.remove", repositoryId: "r1" });
    expect(ch.label).toBe("Removed “Example Archive” (its 1 source stays)");
    expect(t.sources.get("s1")!.repositoryRefs).toEqual([]);
    run(t, { cmd: "repository.save", name: "Town library", urls: ["https://example.org", " "] });
    expect([...t.repositories.values()][0]).toMatchObject({ name: "Town library", urls: ["https://example.org"] });
  });

  it("refuses what can't be right", () => {
    const t = sample();
    const err = (cmd: EditCommand) => { try { runCommand(t, buildIndex(t), cmd); return ""; } catch (e) { return (e as Error).message; } };
    expect(err({ cmd: "citation.save", target: { kind: "person", id: "ola" } })).toBe("Choose a source.");
    expect(err({ cmd: "citation.save", source: { id: "s1" } })).toBe("Say what the source is for.");
    expect(err({ cmd: "citation.save", target: { kind: "person", id: "ola" }, source: { title: " " } })).toBe("Give the source a title.");
    expect(err({ cmd: "citation.save", citationId: "c1", confidence: 7 as never })).toBe("Unknown confidence.");
    expect(err({ cmd: "citation.remove", target: { kind: "person", id: "kari" }, citationId: "c1" })).toBe("That source is not linked here any more: reload.");
    expect(err({ cmd: "citation.save", target: { kind: "person", id: "ola", nameIndex: 3 }, source: { id: "s1" } })).toBe("The names changed meanwhile: reload.");
    expect(err({ cmd: "source.save", title: "" })).toBe("Give the source a title.");
    expect(err({ cmd: "source.remove", sourceId: "nope" })).toBe("That source no longer exists.");
    expect((t.citations.get("c1") as Citation).page).toBe("p. 4");
  });

  it("lists sources and says what each citation is used for", () => {
    const t = sample();
    run(t, { cmd: "citation.save", target: { kind: "event", id: "em" }, source: { id: "s1" }, page: "p. 30" });
    const ix = buildIndex(t);
    expect(sourceSummaries(t, ix)).toEqual([{ id: "s1", title: "Parish book, Example parish 1870-1890", repository: "Example Archive", citations: 2, uses: 3 }]);
    expect(repositorySummaries(t, ix)).toEqual([{ id: "r1", name: "Example Archive", sources: 1 }]);
    const d = sourceDetail(t, ix, "s1")!;
    expect(d.repository).toEqual({ id: "r1", name: "Example Archive", callNumber: "A-12" });
    const c1 = d.citations.find((c) => c.id === "c1")!;
    expect(c1.usedBy.map((u) => u.label).sort()).toEqual(["Birth of Ola Example", "Name: Ola Example"]);
    expect(c1.usedBy.every((u) => u.personId === "ola")).toBe(true);
    expect(c1.notes).toHaveLength(1);
    expect(d.citations.find((c) => c.page === "p. 30")!.usedBy).toEqual([{ label: "Marriage: Ola Example and Kari Sample", personId: "ola" }]);
  });
});
