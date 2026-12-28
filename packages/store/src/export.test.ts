// All people here are made up.
import { afterAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importGedcom, syntheticGedcom } from "@atavus/gedcom";
import {
  emptyTree, gedcomDateText, livingPeople, selectForExport, sortKey,
  type DatePart, type DateValue, type Event, type Family, type Media, type MediaRef, type Note, type Person, type Place, type Tree,
} from "@atavus/model";
import { readArchive } from "./archive";
import { exportTree, type ExportFormat, type PhotoMode } from "./export";
import { importTreeFile } from "./import-file";
import { allSettings, closeTree, fullHistory, loadTree, openTree, recordChange, saveTree, setSetting } from "./index";
import { ZipReader, ZipWriter } from "./zip";

const tmp = mkdtempSync(join(tmpdir(), "atavus-export-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// ---------------------------------------------------------------- a made-up family with the hard cases

const date = (mod: DateValue["mod"], start?: DatePart, end?: DatePart, extra: Partial<DateValue> = {}): DateValue => {
  const d = { mod, ...(start ? { start } : {}), ...(end ? { end } : {}), ...extra } as DateValue;
  return { ...d, text: mod === "text" ? extra.text ?? "" : gedcomDateText(d), sort: sortKey(start) };
};
const ann = { noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] as { mediaId: string; region?: [number, number, number, number] }[] };

function sampleTree(mediaDir: string): Tree {
  const t = emptyTree("Testfamily");
  let n = 0;
  const id = (p: string) => `${p}-${String(++n).padStart(4, "0")}-0000-0000-000000000000`;
  const place = (name: string, inside?: string, extra: Partial<Place> = {}): string => {
    const p: Place = { id: id("pl"), name, enclosedBy: inside ? [{ placeId: inside }] : [], ...structuredClone(ann), ...extra };
    t.places.set(p.id, p);
    return p.id;
  };
  const land = place("Testland", undefined, { type: "Country" });
  const county = place("Mockshire", land, { type: "County" });
  const farm = place("Nowhere Farm", county, { type: "Farm", lat: 60.5, long: -5.25 });
  const note = (text: string, extra: Partial<Note> = {}) => { const x: Note = { id: id("no"), text, ...extra }; t.notes.set(x.id, x); return x.id; };
  const repo = { id: id("re"), name: "Imaginary Archive", address: "1 Fake Street\nMocktown", urls: ["https://example.invalid/archive"], ...structuredClone(ann) };
  t.repositories.set(repo.id, repo);
  const src = { id: id("so"), title: "Parish book of Nowhere", author: "A. Scribe", repositoryRefs: [{ repositoryId: repo.id, callNumber: "PB-1" }], ...structuredClone(ann) };
  t.sources.set(src.id, src);
  const cite = (page: string, confidence?: 0 | 1 | 2 | 3 | 4) => {
    const c = { id: id("ci"), sourceId: src.id, page, ...(confidence !== undefined ? { confidence } : {}), date: date("exact", { y: 1901, m: 2, d: 3 }), ...structuredClone(ann) };
    t.citations.set(c.id, c);
    return c.id;
  };
  const sharedCite = cite("p. 12", 3);
  const ev = (type: Event["type"], d?: DateValue, placeId?: string, extra: Partial<Event> = {}) => {
    const e: Event = { id: id("ev"), type, ...(d ? { date: d } : {}), ...(placeId ? { placeId } : {}), ...structuredClone(ann), ...extra };
    t.events.set(e.id, e);
    return e.id;
  };
  const person = (given: string, surname: string, sex: Person["sex"], events: [string, string?][], extra: Partial<Person> = {}): Person => {
    const p: Person = {
      id: id("pe"), sex, names: [{ given, surnames: surname ? [{ name: surname }] : [] }],
      eventRefs: events.map(([eventId, age]) => ({ eventId, role: "primary" as const, ...(age ? { age } : {}) })), ...structuredClone(ann), ...extra,
    };
    t.persons.set(p.id, p);
    return p;
  };
  // media: two photo files on disk, one missing
  mkdirSync(join(mediaDir, "ab"), { recursive: true });
  const media = (file: string | undefined, title: string, original: string): Media => {
    const m: Media = { id: id("me"), originalPath: original, title, mime: "image/jpeg", ...(file ? { path: file } : {}), ...structuredClone(ann) };
    if (file) writeFileSync(join(mediaDir, file), Buffer.from(`fake jpeg bytes for ${title} ${"x".repeat(200)}`));
    t.media.set(m.id, m);
    return m;
  };
  const photo1 = media("ab/photo1.jpg", "Wedding", "C:/Old program/Photos/wedding.jpg");
  const photo2 = media("ab/photo2.jpg", "Portrait", "D:/Other/wedding.jpg"); // same file name as photo1: must be made unique
  const lost = media("ab/gone.jpg", "Lost photo", "lost.jpg");
  rmSync(join(mediaDir, "ab/gone.jpg"), { force: true });

  const birth = ev("birth", date("exact", { y: 1850, m: 3, d: 12 }), farm, { citationIds: [sharedCite] });
  const dad = person("Ola Testmann", "", "M", [[birth], [ev("death", date("about", { y: 1920 }), county, { cause: "Old age" }), "70"]], {
    names: [{ given: "Ola Testmann", surnames: [{ name: "Olsen", origin: "Patronymic" }, { name: "Nowhere", origin: "Location", primary: true }], nickname: "Big O", call: "Ola" },
      { type: "aka", given: "Ole", surnames: [{ name: "Testson", prefix: "van" }], date: date("before", { y: 1900 }) }],
    uid: "ABCDEF0123456789ABCDEF0123456789", noteIds: [note("A long note. " + "word ".repeat(80) + "\nSecond line\n@ starts with at", { styles: [{ name: "bold", ranges: [[0, 6]] }] })],
    citationIds: [sharedCite], mediaRefs: [{ mediaId: photo1.id, region: [10, 10, 50, 60] }, { mediaId: lost.id }],
    attributes: [{ type: "Description", value: "Tall" }, { type: "Nickname", value: "O" }],
    raw: [{ tag: "_CUSTOM", value: "kept from an import", children: [{ tag: "_SUB", value: "child", children: [] }] }],
    changed: "2020-05-06T07:08:09", tags: ["Ask the cousins", "Bed & breakfast <1900>"],
  });
  const mum = person("Kari", "Fiction", "F", [[ev("birth", date("between", { y: 1850 }, { y: 1852 }))], [ev("burial", date("text", undefined, undefined, { text: "the spring after the flood" }))]]);
  const wedding = ev("marriage", date("exact", { y: 1875, m: 6, d: 1, dualYear: undefined }, undefined, { calendar: "julian" }), farm, { description: "In the barn" });
  const witness = person("Wit", "Ness", "U", [[ev("birth", date("estimated", { y: 1840 }))]]);
  witness.eventRefs.push({ eventId: wedding, role: "witness", noteIds: [note("Signed with a cross")] });
  t.events.get(wedding)!.attributes = [{ type: "Witness", value: "Some One" }, { type: "Took part", value: "Little One (Flower girl)" }, { type: "Weather", value: "Rain" }];
  const kid = person("Anna", "Olsen", "F", [[ev("birth", date("exact", { y: 1876, m: 1, d: 30 }), farm)], [ev("occupation", date("fromTo", { y: 1900 }, { y: 1910 }), undefined, { description: "Teacher" })]]);
  // who took part, and people who aren't family
  dad.eventRefs.push({ eventId: kid.eventRefs[1]!.eventId, role: "custom", customRole: "Her first pupil" });
  witness.eventRefs.push({ eventId: kid.eventRefs[0]!.eventId, role: "godparent" }, { eventId: dad.eventRefs[1]!.eventId, role: "informant" });
  witness.tags = ["Ask the cousins"];
  witness.links = [{ personId: dad.id, relation: "Neighbour" }, { personId: kid.id, relation: "Landlord of the summer house", noteIds: [note("Until 1899")], citationIds: [cite("p. 3")] }];
  kid.links = [{ personId: witness.id, relation: "Friend" }, { personId: mum.id, relation: "friend" }];
  const adoptee = person("Per", "Unknown", "X", [[ev("birth", date("exact", { y: 1749, dualYear: 50, m: 2, d: 1 }))], [ev("death", date("calculated", { y: 1800 }))]], { private: true });
  const bioMum = person("Lone", "Mother", "F", [[ev("death", date("after", { y: 1760 }))]]);
  const living = person("Young", "Person", "M", [[ev("birth", date("exact", { y: 1990, m: 1, d: 1 }), farm)]], { mediaRefs: [{ mediaId: photo2.id }] });
  const undated = person("No", "Dates", "F", []); // child of the living one: counts as living too
  const fam = (fatherId: string | undefined, motherId: string | undefined, children: Family["children"], extra: Partial<Family> = {}): Family => {
    const f: Family = { id: id("fa"), ...(fatherId ? { fatherId } : {}), ...(motherId ? { motherId } : {}), type: "married", children, eventRefs: [], ...structuredClone(ann), ...extra };
    t.families.set(f.id, f);
    return f;
  };
  const main = fam(dad.id, mum.id, [{ personId: kid.id }, { personId: adoptee.id, fatherRel: "adopted", motherRel: "adopted" }],
    { eventRefs: [{ eventId: wedding, role: "family" }], citationIds: [sharedCite], noteIds: [note("Family note")], uid: "FAMUID" });
  const bio = fam(undefined, bioMum.id, [{ personId: adoptee.id }], { type: "unknown" });
  adoptee.preferredParentFamilyId = main.id;
  void bio;
  fam(living.id, undefined, [{ personId: undated.id, fatherRel: "step" }], { type: "unknown" });
  fam(kid.id, living.id, [], { type: "unmarried" }); // odd on purpose: a partner without children
  note("A note no one links to");
  t.meta.homePersonId = kid.id;
  return t;
}

const mediaDir = join(tmp, "media");
const tree = sampleTree(mediaDir);
const settings = { view: { ancestorGens: 3 }, other: { a: 1 } };

async function run(format: ExportFormat, photos: PhotoMode, more = {}) {
  const out = join(tmp, `${format}-${photos}-${Math.random().toString(36).slice(2, 6)}`);
  mkdirSync(out, { recursive: true });
  return exportTree({ tree, mediaDir, settings, history: [], schemaVersion: 2 }, { format, photos, year: 2026, ...more }, out);
}

describe("export and read back", () => {
  for (const format of ["gedcom551", "gedcom7", "gramps", "atavus"] as ExportFormat[]) {
    for (const photos of ["none", "links", "files"] as PhotoMode[]) {
      it(`${format}, photos: ${photos}`, async () => {
        const r = await run(format, photos);
        if (!r.verify.ok) console.error(JSON.stringify({ checks: r.verify.checks.filter((c) => !c.ok), diffs: r.verify.differences, media: r.verify.media }, null, 2));
        expect(r.verify.ok).toBe(true);
        expect(r.counts.persons).toBe(tree.persons.size);
        if (photos === "files") {
          expect(r.verify.media).toMatchObject({ expected: 2, found: 2, damaged: [], missing: [] });
          expect(r.missingFiles).toEqual(["ab/gone.jpg"]);
        }
        if (photos === "none") expect(r.counts.media).toBe(0);
        if (format === "atavus") expect(r.losses).toEqual(photos === "links" ? { "Photo files (links only: the files themselves are not in the export)": 3 } : photos === "files" ? { "Photos whose file is missing from the tree's media folder": 1 } : {});
        else expect(Object.keys(r.losses).length).toBeGreaterThan(0);
      });
    }
  }

  it("GEDCOM: has where people are in photos, in pixels for others and as it is for ourselves", async () => {
    const t = structuredClone(tree), refs = [...t.persons.values()].filter((p) => p.mediaRefs.length).map((p) => p.mediaRefs[0]!), [a, b] = refs as [MediaRef, MediaRef];
    for (const r of refs) { delete r.region; delete r.mark; }
    Object.assign(a, { mark: [10.5, 20, 30.5, 60], region: [5, 10, 45, 70], cut: "from", raw: [{ tag: "_POSITION", value: "1 2 3 4", children: [] }, { tag: "_PRIM", value: "Y", children: [] }] } satisfies Partial<MediaRef>);
    Object.assign(b, { mark: [33.3, 44.4], paper: true });
    for (const format of ["gedcom551", "gedcom7"] as const) for (const size of [{ w: 1000, h: 500 }, undefined]) {
      const out = join(tmp, `squares-${format}-${size?.w}`);
      mkdirSync(out, { recursive: true });
      const r = await exportTree({ tree: t, mediaDir, pixels: () => size }, { format, photos: "links" }, out), text = readFileSync(r.file, "utf8");
      expect([format, r.verify.differences]).toEqual([format, []]);
      expect(text.match(/_POSITION .*/g)).toEqual(size ? ["_POSITION 105 100 305 300"] : null);
      expect(/2 CROP\r?\n3 TOP 50\r?\n3 LEFT 50\r?\n3 HEIGHT 300\r?\n3 WIDTH 400/.test(text)).toBe(format === "gedcom7" && !!size);
      const back = [...importGedcom(text).tree.persons.values()].flatMap((p) => p.mediaRefs).map(({ mediaId: _, ...x }) => x).filter((x) => Object.keys(x).length);
      expect(back).toEqual([{ mark: [10.5, 20, 30.5, 60], region: [5, 10, 45, 70], cut: "from", raw: [{ tag: "_PRIM", value: "Y", children: [] }] }, { mark: [33.3, 44.4], paper: true }]);
      expect(Object.keys(r.losses).filter((l) => /photos$|crops/i.test(l))).toEqual([]);
    }
  });

  it("GEDCOM: lists what the format can't hold", async () => {
    const r = await run("gedcom551", "links");
    expect(r.losses).toMatchObject({
      "Details on events (Gramps event attributes)": 1,
      "Sex \"other\" (GEDCOM 5.5.1 has only male, female, unknown)": 1,
      "Citations used in several places (written once for each use)": 2,
      "Call names": 1,
    });
    const g7 = await run("gedcom7", "links");
    expect(g7.losses["Double-dated years (GEDCOM 7 has no 1750/51)"]).toBe(1);
    expect(g7.losses["Sex \"other\" (GEDCOM 5.5.1 has only male, female, unknown)"]).toBeUndefined();
  });

  it("GEDCOM: who took part is written with the event, and links with the person", async () => {
    const text = async (f: ExportFormat) => readFileSync((await run(f, "links")).file, "utf8").replace(/\r/g, "");
    const g5 = await text("gedcom551"), g7 = await text("gedcom7");
    expect(g5).toMatch(/\n2 _ASSO @[^@]+@\n3 RELA Witness\n3 NOTE @/);
    expect(g5).toContain("\n2 _ASSO Little One\n3 RELA Flower girl");
    expect(g5).toMatch(/\n1 ASSO @[^@]+@\n2 RELA Landlord of the summer house\n2 NOTE @.*\n2 SOUR @/);
    expect(g7).toMatch(/\n2 ASSO @[^@]+@\n3 ROLE GODP/);
    expect(g7).toContain("\n2 ASSO @VOID@\n3 PHRASE Little One\n3 ROLE OTHER\n4 PHRASE Flower girl");
    expect(g7).toMatch(/\n1 ASSO @[^@]+@\n2 ROLE NGHBR/);
  });

  it("GEDCOM 5.5.1 lines stay within 255 characters; GEDCOM 7 has no CONC", async () => {
    const r = await run("gedcom551", "links");
    const text = readFileSync(r.file, "utf8");
    expect(text.split("\r\n").every((l) => l.length <= 255)).toBe(true);
    expect(text).toContain("CONC");
    expect(text).toContain("@@ starts with at");
    const r7 = await run("gedcom7", "links");
    const t7 = readFileSync(r7.file, "utf8");
    expect(t7).not.toContain(" CONC ");
    expect(t7).toContain("2 VERS 7.0");
    expect(t7).toContain("DATE JULIAN 1 JUN 1875");
    expect(t7).toMatch(/\n2 DATE\n3 PHRASE the spring after the flood/);
  });

  it("packages the photos under their own file names, made unique", async () => {
    const r = await run("gedcom7", "files");
    const z = new ZipReader(r.file);
    expect([...z.entries.keys()].sort()).toEqual(["gedcom.ged", "media/wedding (2).jpg", "media/wedding.jpg"]);
    z.close();
    expect(r.name).toMatch(/\.gdz$/);
  });

  it("an Atavus archive restores the same tree: ids, settings, history and photos", async () => {
    const dir = join(tmp, "source-tree");
    const s = openTree(dir);
    const copy = structuredClone(tree);
    saveTree(s, copy);
    mkdirSync(join(s.mediaDir, "ab"), { recursive: true });
    for (const f of ["photo1.jpg", "photo2.jpg"]) writeFileSync(join(s.mediaDir, "ab", f), readFileSync(join(mediaDir, "ab", f)));
    setSetting(s, "view", { ancestorGens: 4 });
    recordChange(s, { label: "A made-up change", ops: [] });
    const out = join(tmp, "archive-out");
    mkdirSync(out, { recursive: true });
    const r = await exportTree({ tree: loadTree(s), mediaDir: s.mediaDir, settings: allSettings(s), history: fullHistory(s), schemaVersion: 2 }, { format: "atavus", photos: "files" }, out);
    expect(r.verify.ok).toBe(true);
    closeTree(s);

    const back = await importTreeFile(r.file, join(tmp, "restored"));
    expect(back.media).toMatchObject({ copied: 2 });
    // one from before the program was called Atavus
    const was = new ZipReader(r.file), old = new ZipWriter(join(tmp, "from-before.oftb"));
    for (const e of was.entries.keys()) old.add(e.replace("atavus-archive", "oftb-archive"), e === "atavus-archive.json" ? was.get(e)!.toString("utf8").replace('"atavus-archive"', '"oftb-archive"') : was.get(e)!);
    old.close(); was.close();
    expect((await importTreeFile(join(tmp, "from-before.oftb"), join(tmp, "from-before"))).media).toMatchObject({ copied: 2 });
    const s2 = openTree(join(tmp, "restored"));
    const t2 = loadTree(s2);
    for (const c of ["persons", "families", "events", "places", "notes", "media"] as const) {
      const sorted = (m: Map<string, unknown>) => JSON.stringify([...m].sort(([a], [b]) => a.localeCompare(b)));
      expect(sorted(t2[c])).toBe(sorted(tree[c]));
    }
    expect(t2.meta.homePersonId).toBe(tree.meta.homePersonId);
    expect(allSettings(s2)).toEqual({ view: { ancestorGens: 4 } });
    expect(fullHistory(s2).map((h) => h.label)).toEqual(["A made-up change"]);
    expect(readFileSync(join(s2.mediaDir, "ab", "photo1.jpg"))).toEqual(readFileSync(join(mediaDir, "ab", "photo1.jpg")));
    closeTree(s2);
  });

  it("family books go along with everyone, not when someone is left out", async () => {
    const books = { b1: { id: "b1", title: "A living name" } };
    const kept = async (more: object) => {
      const out = join(tmp, `books-${Math.random().toString(36).slice(2, 8)}`);
      mkdirSync(out, { recursive: true });
      const r = await exportTree({ tree, mediaDir, settings: { ...settings, books }, history: [], schemaVersion: 2 }, { format: "atavus", photos: "links", year: 2026, ...more }, out);
      const a = readArchive(r.file, {});
      a.zip.close();
      return [Object.keys(a.settings).sort().join(), "books" in a.settings];
    };
    expect(await kept({})).toEqual(["books,other,view", true]);
    expect(await kept({ notes: false })).toEqual(["books,other,view", true]);
    for (const less of [{ living: "name" }, { living: "exclude" }, { privateRecords: false }, { scope: { kind: "ancestors", personId: tree.meta.homePersonId } }]) expect(await kept(less)).toEqual(["other,view", false]);
  });

  it("own events on the timeline go along with everyone, and which countries are shown always", async () => {
    const history = { sets: { US: "on" }, own: [{ from: 1900, text: "A living name" }] };
    const kept = async (more: object) => {
      const out = join(tmp, `history-${Math.random().toString(36).slice(2, 8)}`);
      mkdirSync(out, { recursive: true });
      const r = await exportTree({ tree, mediaDir, settings: { history }, history: [], schemaVersion: 2 }, { format: "atavus", photos: "links", year: 2026, ...more }, out);
      const a = readArchive(r.file, {});
      a.zip.close();
      return a.settings.history;
    };
    expect(await kept({})).toEqual(history);
    expect(await kept({ living: "name" })).toEqual({ ...history, own: [] });
  });

  it("a GEDCOM zip imports with its photos", async () => {
    const r = await run("gedcom7", "files");
    const back = await importTreeFile(r.file, join(tmp, "from-gdz"));
    expect(back.media).toMatchObject({ copied: 2, missing: ["lost.jpg"] });
    expect(back.report.counts.persons).toBe(tree.persons.size);
  });

  it("finds a damaged file", async () => {
    const r = await run("atavus", "files");
    const bytes = readFileSync(r.file);
    const at = bytes.indexOf(Buffer.from("fake jpeg bytes for Wedding"));
    bytes[at] = "F".charCodeAt(0);
    writeFileSync(r.file, bytes);
    expect(() => new ZipReader(r.file).get("media/ab/photo1.jpg")).toThrow(/damaged/);
  });
});

describe("what goes in", () => {
  const people = (t: Tree) => [...t.persons.values()].map((p) => p.names[0]!.given).sort();

  it("works out who is living", () => {
    const living = livingPeople(tree, undefined, 2026);
    expect(people({ ...tree, persons: new Map([...tree.persons].filter(([id]) => living.has(id))) } as Tree)).toEqual(["No", "Young"]);
  });

  it("living people: name only, or left out", () => {
    const named = selectForExport(tree, { living: "name", year: 2026 });
    expect(named.reduced).toBe(2);
    const young = [...named.tree.persons.values()].find((p) => p.names[0]!.given === "Young")!;
    expect(young).toMatchObject({ eventRefs: [], mediaRefs: [], living: true });
    expect([...named.tree.families.values()].find((f) => f.fatherId === young.id)?.eventRefs).toEqual([]);
    const out = selectForExport(tree, { living: "exclude", year: 2026 });
    expect(people(out.tree)).not.toContain("Young");
    expect(out.leftOut.persons).toBe(2);
    // the family of the living partner and their child goes; the one with a dead partner and no children goes too
    for (const f of out.tree.families.values()) for (const pid of [f.fatherId, f.motherId, ...f.children.map((c) => c.personId)]) if (pid) expect(out.tree.persons.has(pid)).toBe(true);
  });

  it("private records, notes, sources and photos can be left out", () => {
    const r = selectForExport(tree, { privateRecords: false, notes: false, sources: false, media: false });
    expect(people(r.tree)).not.toContain("Per");
    expect(r.tree.notes.size + r.tree.citations.size + r.tree.sources.size + r.tree.repositories.size + r.tree.media.size).toBe(0);
    for (const p of r.tree.persons.values()) expect(p.noteIds.length + p.citationIds.length + p.mediaRefs.length).toBe(0);
  });

  it("the whole tree keeps records nothing links to", () => {
    const r = selectForExport(tree);
    expect(r.tree.notes.size).toBe(tree.notes.size);
    expect(JSON.stringify([...r.tree.persons.values()])).toBe(JSON.stringify([...tree.persons.values()]));
  });

  it("a branch: ancestors or descendants of one person", () => {
    const kid = [...tree.persons.values()].find((p) => p.names[0]!.given === "Anna")!;
    const up = selectForExport(tree, { scope: { kind: "ancestors", personId: kid.id } });
    expect(people(up.tree)).toEqual(["Anna", "Kari", "Ola Testmann"]);
    expect(up.tree.notes.size).toBeLessThan(tree.notes.size); // the unlinked note is not part of a branch
    const dad = [...tree.persons.values()].find((p) => p.names[0]!.given === "Ola Testmann")!;
    const down = selectForExport(tree, { scope: { kind: "descendants", personId: dad.id, gens: 1 } });
    // the children's partners come along (Anna's partner), not their parents
    expect(people(down.tree)).toEqual(["Anna", "Kari", "Ola Testmann", "Per", "Young"]);
  });
});

describe("a big tree", () => {
  it("16,000 made-up people round-trip through every format", async () => {
    const big = importGedcom(syntheticGedcom({ persons: 16000 })).tree;
    for (const format of ["gedcom551", "gedcom7", "gramps", "atavus"] as ExportFormat[]) {
      const out = join(tmp, `big-${format}`);
      mkdirSync(out, { recursive: true });
      const r = await exportTree({ tree: big, mediaDir: join(tmp, "none") }, { format, photos: "links" }, out);
      if (!r.verify.ok) console.error(format, JSON.stringify({ checks: r.verify.checks.filter((c) => !c.ok), diffs: r.verify.differences }, null, 2));
      expect(r.verify.ok).toBe(true);
      expect(existsSync(r.file)).toBe(true);
    }
  }, 120_000);
});

describe("zip", () => {
  it("writes and reads many files, with names in any language", () => {
    const f = join(tmp, "t.zip");
    const z = new ZipWriter(f);
    for (let i = 0; i < 300; i++) z.add(`dir/fil-æøå-${i}.txt`, `content ${i} `.repeat(i));
    z.close();
    const r = new ZipReader(f);
    expect(r.entries.size).toBe(300);
    expect(r.get("dir/fil-æøå-299.txt")!.toString()).toBe("content 299 ".repeat(299));
    r.close();
  });
});
