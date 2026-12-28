// Importing files as new trees, on the made-up example family.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { exampleTree, IMPORT_NOTE, parseDateInput, type Tree } from "@atavus/model";
import { allSettings, closeTree, exportTree, nameFrom, openTree, SCHEMA_VERSION, type ExportOptions } from "@atavus/store";
import { mayDo } from "../accounts/access";
import { buildServer } from "../server";
import { Trees, type TreeRow } from "../trees";
import type { AsideChecks, AsideFile, AsideKept } from "./aside";
import type { ImportStatus, ImportSummary } from "./imports";

let root: string, trees: Trees, server: FastifyInstance, picture: Buffer;
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "atavus-import-"));
  trees = new Trees({ folder: join(root, "trees") });
  server = await buildServer(trees);
  picture = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#a63" } }).jpeg().toBuffer();
});
afterEach(async () => { await server.close(); await trees.close(); rmSync(root, { recursive: true, force: true }); });

const type = { "content-type": "application/octet-stream" };
const status = async () => (await server.inject("/api/import")).json() as ImportStatus | null;
const send = (file: string, payload: Buffer, more = "") => server.inject({ method: "POST", url: `/api/import?file=${encodeURIComponent(file)}${more}`, headers: type, payload });
const over = async (): Promise<ImportStatus> => { for (;;) { const s = await status(); if (s && (s.tree || s.error)) return s; await new Promise((r) => setTimeout(r, 30)); } };
const list = async () => (await server.inject("/api/trees")).json() as TreeRow[];
const left = () => { try { return readdirSync(join(root, "trees")).filter((n) => n.startsWith(".")); } catch { return []; } };

/** The example family with one photo, written as a file. */
async function written(o: Partial<ExportOptions>, change?: (t: Tree) => void) {
  const tree = exampleTree(), media = join(root, "media"), out = join(root, `out-${o.format}-${o.photos}`);
  mkdirSync(join(media, "ph"), { recursive: true }); mkdirSync(out, { recursive: true });
  writeFileSync(join(media, "ph", "photo-0001.jpg"), picture);
  tree.media.set("photo-0001", { id: "photo-0001", path: "ph/photo-0001.jpg", originalPath: "C:\\Pictures\\garden.jpg", mime: "image/jpeg", title: "Garden", noteIds: [], citationIds: [], mediaRefs: [] });
  tree.persons.get("p20")!.mediaRefs.push({ mediaId: "photo-0001" });
  change?.(tree);
  const r = await exportTree({ tree, mediaDir: media, settings: {}, history: [], schemaVersion: SCHEMA_VERSION }, { format: "gedcom551", photos: "files", ...o } as ExportOptions, out);
  return readFileSync(r.file);
}

describe("importing a file as a new tree", () => {
  it("reads every format, whatever the file is called, and keeps a report", async () => {
    for (const [format, photos, name] of [["gedcom551", "links", "Family 2026-01-02.ged"], ["gedcom551", "files", "a.zip"], ["gedcom7", "files", "a.gdz"], ["gramps", "links", "a.gramps"], ["gramps", "files", "a.gpkg"], ["atavus", "files", "a.atavus"], ["atavus", "files", "from-before.oftb"], ["gramps", "files", "wrong ending.ged"]] as const) {
      const r = await send(name, await written({ format, photos }));
      expect([name, r.statusCode]).toEqual([name, 200]);
      const s = await over();
      expect([name, s.error, s.summary?.people, s.summary?.files.copied]).toEqual([name, undefined, 21, photos === "files" ? 1 : 0]);
      expect(s.summary!.checks.filter((c) => c.inFile !== c.imported && !c.note)).toEqual([]);
      expect(((await server.inject(`/t/${encodeURIComponent(s.tree!)}/api/import-report`)).json() as ImportSummary).file).toBe(name);
    }
    expect((await list()).map((t) => t.name)).toContain("Family");
    expect(left()).toEqual([]);
  }, 60_000);

  it("brings in who is where in the photos, as MyHeritage wrote it down: from its own file, and from the note Gramps left", async () => {
    const lines = (pos: string, bytes: number) => `Records not imported into INDI (individual) Gramps ID I1:\n\nLine ignored as not understood      Line    43: 2 _FILESIZE ${bytes}\nLine ignored as not understood      Line    45: 2 _POSITION ${pos}\nLine ignored as not understood      Line    46: 2 _PHOTO_RIN MH:P1`;
    for (const [format, change] of [
      ["gedcom551", (t: Tree) => { t.persons.get("p20")!.mediaRefs[0]!.raw = [{ tag: "_POSITION", value: "2 2 6 6", children: [] }]; }],
      ["gramps", (t: Tree) => { t.notes.set("n-log", { id: "n-log", type: IMPORT_NOTE, text: lines("2 2 6 6", picture.length) }); t.persons.get("p20")!.noteIds.push("n-log"); }],
    ] as [ExportOptions["format"], (t: Tree) => void][]) {
      await send(`${format}.zip`.replace("gramps.zip", "b.gpkg"), await written({ format }, change));
      const s = await over(), at = `/t/${encodeURIComponent(s.tree!)}/api`;
      expect([format, s.error]).toEqual([format, undefined]);
      const people = (await server.inject(`${at}/lists/people`)).json(); // opens the tree
      expect(people).toBeTruthy();
      let labels: string[] = [];
      for (let i = 0; i < 100 && !labels.length; i++) { await new Promise((r) => setTimeout(r, 30)); labels = ((await server.inject(`${at}/history`)).json() as { entries: { label: string }[] }).entries.map((e) => e.label); }
      expect([format, labels]).toEqual([format, ["Marked Maya Castell in a photo, as in MyHeritage"]]);
      const media = (await server.inject(`${at}/media-list`)).json() as { id: string }[];
      expect(((await server.inject(`${at}/media/${media[0]!.id}`)).json() as { uses: { mark?: number[] }[] }).uses.map((u) => u.mark)).toEqual([[25, 25, 75, 75]]);
      // and out again, in pixels
      const { tree, done } = await trees.use(s.tree!, "server");
      try { expect(readFileSync((await tree.state.export({ format: "gedcom551", photos: "links" })).file, "utf8").match(/^\d (_POSITION|_ATAVUS_MARK) .*/gm)).toEqual(["2 _POSITION 2 2 6 6", "2 _ATAVUS_MARK 25 25 75 75"]); } finally { done(); }
    }
  }, 30_000);

  it("takes the name it is given", async () => {
    await send("x.ged", await written({ photos: "links" }), "&name=Our%20family");
    expect((await over()).tree).toBe("our-family");
    expect((await list())[0]!.name).toBe("Our family");
  });

  it("says what is wrong with a file, and leaves nothing behind", async () => {
    const zip = await written({ format: "gedcom7" }), pkg = await written({ format: "gramps" });
    for (const [name, body, says] of [
      ["a.jpg", picture, "not a family tree file"], ["a.ged", Buffer.from("hello"), "not a family tree file"], ["a.zip", zip.subarray(0, zip.length / 2), "damaged"], ["a.gpkg", pkg.subarray(0, pkg.length / 2), "damaged"],
      ["a.ged", Buffer.from("0 HEAD\n1 GEDC\n2 VERS 5.5.1\n0 TRLR\n"), "no people"],
    ] as const) {
      expect((await send(name, body)).statusCode).toBe(200);
      const s = await over();
      expect([name, s.error]).toEqual([name, expect.stringContaining(says)]);
      expect(s.error).not.toMatch(/[A-Z]:\\|Error:/);
    }
    expect([await list(), left()]).toEqual([[], []]);
    expect((await server.inject({ method: "POST", url: "/api/import", headers: type, payload: "x" })).statusCode).toBe(400);
  }, 30_000);

  it("can be cancelled halfway, and takes one file at a time", async () => {
    await server.listen({ port: 0, host: "127.0.0.1" });
    const { port } = server.server.address() as AddressInfo;
    const req = request({ port, host: "127.0.0.1", method: "POST", path: "/api/import?file=big.ged", headers: { ...type, "content-length": 5_000_000 } });
    req.on("error", () => {});
    req.write(Buffer.alloc(1000));
    while (!((await status())?.done)) await new Promise((r) => setTimeout(r, 20));
    expect((await send("b.ged", Buffer.from("x"))).json()).toMatchObject({ error: expect.stringContaining("Another file") });
    await server.inject({ method: "DELETE", url: `/api/import/${(await status())!.id}` });
    expect([await status(), left(), await list()]).toEqual([null, [], []]);
    req.destroy();
    // and while it is being read
    await send("c.gpkg", await written({ format: "gramps" }));
    await server.inject({ method: "DELETE", url: `/api/import/${(await status())!.id}` });
    expect([await status(), left()]).toEqual([null, []]);
    // a connection that breaks
    const cut = request({ port, host: "127.0.0.1", method: "POST", path: "/api/import?file=cut.ged", headers: { ...type, "content-length": 5_000_000 } });
    cut.on("error", () => {}); cut.write(Buffer.alloc(1000));
    while (!((await status())?.done)) await new Promise((r) => setTimeout(r, 20));
    cut.destroy();
    expect((await over()).error).toContain("did not come through whole");
    expect(left()).toEqual([]);
  }, 30_000);

  it("adds the files of photos afterwards, as one change", async () => {
    await send("x.ged", await written({ photos: "links" }));
    const t = `/t/${encodeURIComponent((await over()).tree!)}`, missing = async () => (await server.inject(`${t}/api/media-missing`)).json() as { id: string; path: string }[];
    const [m] = await missing();
    expect(m!.path).toContain("garden.jpg");
    expect((await server.inject({ method: "POST", url: `${t}/api/media/${m!.id}/file?name=garden.jpg`, headers: type, payload: "no picture" })).statusCode).toBe(400);
    expect((await server.inject({ method: "POST", url: `${t}/api/media/${m!.id}/file?name=garden.exe`, headers: type, payload: picture })).statusCode).toBe(400);
    expect((await server.inject({ method: "POST", url: `${t}/api/media/files`, payload: { files: [{ mediaId: m!.id, ext: "jpg" }] } })).statusCode).toBe(400); // nothing there yet
    const f = await server.inject({ method: "POST", url: `${t}/api/media/${m!.id}/file?name=Garden.JPG`, headers: type, payload: picture });
    expect((await server.inject({ method: "POST", url: `${t}/api/media/files`, payload: { files: [{ mediaId: m!.id, ...(f.json() as object) }] } })).json()).toMatchObject({ changed: true });
    expect(await missing()).toEqual([]);
    expect((await server.inject(`${t}/api/media/${m!.id}/file`)).rawPayload.equals(picture)).toBe(true);
    expect((await server.inject({ method: "POST", url: `${t}/api/undo` })).statusCode).toBe(200);
    expect(await missing()).toHaveLength(1);
  });

  it("reads a file for a tree that is there, beside it, and changes nothing in it", async () => {
    const id = await trees.createExample(), t = `/t/${id}`, aside = async () => (await server.inject(`${t}/api/aside`)).json() as AsideFile | null, file = async () => (await server.inject(`${t}/api/aside/file`)).json() as { file: string } | null;
    const people = async () => ((await server.inject(`${t}/api/tree`)).json() as { counts: { persons: number }; version: number });
    expect([await aside(), await file()]).toEqual([null, null]);
    expect((["editor", "viewer"] as const).some((r) => mayDo(r, "GET", "/api/aside") || mayDo(r, "GET", "/api/aside/file") || mayDo(r, "DELETE", "/api/aside") || mayDo(r, "POST", "/api/aside/answer") || mayDo(r, "GET", "/api/aside/compare"))).toBe(false); // it names the living
    const was = await people(), body = await written({ photos: "files" });
    expect((await send("a.ged", body, "&into=nowhere")).statusCode).toBe(404);
    expect((await send("cousins.zip", body, `&into=${id}`)).statusCode).toBe(200);
    expect(await over()).toMatchObject({ tree: id, into: true, summary: { people: 21 } });
    const a = (await aside())!;
    expect([a.file, a.people, a.here.length, a.look.length, a.fresh.length, a.differs.length]).toEqual(["cousins.zip", 21, 21, 0, 0, 0]);
    expect(await file()).toMatchObject({ file: "cousins.zip" });
    expect(await people()).toEqual(was);
    expect((await list()).map((x) => x.id)).toEqual([id]); // it is no tree of its own
    // someone goes from the tree: then they are new in the file
    const gone = await server.inject({ method: "POST", url: `${t}/api/edit`, payload: { command: { cmd: "person.remove", personId: "p20" } } });
    expect([gone.statusCode, gone.body]).toEqual([200, expect.stringContaining("Maya")]);
    expect((await aside())!.fresh.map((p) => [p.name, p.of, p.known])).toEqual([["Maya Castell", "daughter of Leo Castell", true]]);
    // what is said about it is kept with the file, also when the tree has been closed; nothing of it is a change to the tree
    const maya = (await aside())!.fresh[0]!.id, leo = (await aside())!.here.find((p) => p.a.name === "Leo Castell")!, now = await people();
    const say = async (answer: unknown, at: unknown = (a as AsideFile).at) => server.inject({ method: "POST", url: `${t}/api/aside/answer`, payload: { at, answer } });
    expect((await say({ do: "tick", ids: [maya], on: false })).json()).toMatchObject({ fresh: [{ id: maya, comes: false }] });
    expect((await say({ do: "not", a: leo.a.id, b: leo.b })).json()).toMatchObject({ said: [{ a: { name: "Leo Castell" }, b: "p19", same: false }] });
    trees.tidy(Date.now() + 1e9);
    while (trees.isOpen(id)) await new Promise((r) => setTimeout(r, 20));
    expect(await aside()).toMatchObject({ said: [{ same: false }], here: { length: 19 } });
    for (const bad of [{ do: "burn" }, { do: "tick", ids: [1], on: true }, { do: "choose", ids: ["x"], as: "all" }, { do: "same", a: leo.a.id, b: "nobody" }, null]) expect((await say(bad)).statusCode).toBe(400);
    expect((await say({ do: "tick", ids: [maya], on: true }, "another time")).json()).toMatchObject({ error: expect.stringContaining("Another file") });
    expect((await server.inject(`${t}/api/aside/compare?a=${leo.a.id}&b=p19`)).json()).toMatchObject({ a: { name: "Leo Castell" }, b: { name: "Leo Castell" } });
    expect((await server.inject(`${t}/api/aside/compare?a=nobody`)).statusCode).toBe(404);
    expect((await people()).counts).toEqual(now.counts);
    // bringing it in: told first, a backup, one change with the photo's file, and nothing left to bring in; one undo
    await say({ do: "forget", a: leo.a.id, b: leo.b });
    await say({ do: "tick", ids: [maya], on: true });
    const bring = (what: string, payload: object = { source: "Cousins" }) => server.inject({ method: "POST", url: `${t}/api/aside/${what}`, payload: { at: (a as AsideFile).at, ...payload } });
    const photos = async () => ((await server.inject(`${t}/api/media-list`)).json() as { id: string }[]).map((m) => m.id), pics = await photos();
    const before = await people(), backups = () => readdirSync(join(root, "trees", id, "backups")).filter((n) => n.endsWith(".sqlite")).length, had = backups();
    expect((await bring("preview")).json()).toMatchObject({ people: 1, linked: 2, photos: 1, waiting: 0, left: 0 });
    expect((await people()).version).toBe(before.version);
    expect([(await bring("bring", { source: 7 })).statusCode, (await bring("bring", { at: "x" })).statusCode]).toEqual([400, 400]);
    const done = (await bring("bring")).json() as { label: string; people: string[]; seq: number };
    expect(done).toMatchObject({ label: "Brought in 1 person from cousins.zip", people: [expect.any(String)], report: { people: 1, photos: 1 } });
    expect([(await people()).counts.persons, backups()]).toEqual([before.counts.persons + 1, had + 1]);
    const back = (await photos()).find((x) => !pics.includes(x));
    expect((await server.inject(`${t}/api/media/${back}/file`)).rawPayload.equals(picture)).toBe(true);
    expect(await aside()).toMatchObject({ brought: done.people, fresh: [], here: { length: 21 } });
    expect((await bring("bring")).json()).toMatchObject({ error: expect.stringContaining("nothing to bring in") });
    expect((await server.inject({ method: "POST", url: `${t}/api/undo` })).statusCode).toBe(200);
    expect((await people()).counts).toEqual(before.counts);
    expect(await aside()).toMatchObject({ brought: [], fresh: [{ name: "Maya Castell", comes: true }] });
    expect((["editor", "viewer"] as const).some((r) => mayDo(r, "POST", "/api/aside/bring") || mayDo(r, "POST", "/api/aside/preview"))).toBe(false);
    // a file that can't be read leaves the one before; another one takes its place
    await send("bad.ged", Buffer.from("hello"), `&into=${id}`);
    expect((await over()).error).toContain("not a family tree file");
    expect(await file()).toMatchObject({ file: "cousins.zip" });
    await send("second.ged", await written({ photos: "links" }), `&into=${id}`);
    await over();
    expect(await aside()).toMatchObject({ file: "second.ged", said: [] });
    expect((await server.inject({ method: "DELETE", url: `${t}/api/aside` })).statusCode).toBe(200);
    expect([await aside(), readdirSync(join(root, "trees", id)).filter((n) => n.startsWith("aside")), left()]).toEqual([null, [], []]);
  }, 60_000);

  it("checks what came in for mistakes and for people who are here twice", async () => {
    const id = await trees.createExample(), t = `/t/${id}`, get = async <T,>(u: string) => (await server.inject(`${t}${u}`)).json() as T, post = (u: string, payload: object) => server.inject({ method: "POST", url: `${t}${u}`, payload });
    const checks = () => get<AsideChecks>("/api/aside/checks"), edit = (command: object) => post("/api/edit", { command });
    // a mistake that was here before is not the file's
    const say = (await edit({ cmd: "event.save", owner: { kind: "person", id: "p7" }, type: "occupation", date: "1990" }));
    expect(say.statusCode).toBe(200);
    await edit({ cmd: "person.remove", personId: "p21" });
    const rest = { noteIds: [], citationIds: [], mediaRefs: [] };
    await send("cousins.ged", await written({ photos: "links" }, (f) => {
      // Simon is born before his mother, and Maya is there a second time
      for (const r of f.persons.get("p21")!.eventRefs) { const e = f.events.get(r.eventId)!; if (e.type === "birth") e.date = parseDateInput("1950").value; }
      f.events.set("e-m2", { id: "e-m2", type: "birth", date: parseDateInput("1990").value, ...rest });
      f.persons.set("m2", { ...structuredClone(f.persons.get("p20")!), id: "m2", uid: undefined, eventRefs: [{ eventId: "e-m2", role: "primary" }], mediaRefs: [] });
      [...f.families.values()].find((x) => x.children.some((c) => c.personId === "p20"))!.children.push({ personId: "m2" });
    }), `&into=${id}`);
    expect((await over()).error).toBeUndefined();
    const v = await get<AsideFile>("/api/aside");
    expect([v.checked, await checks()]).toEqual([false, { findings: [], pairs: [] }]);
    expect((await post("/api/aside/bring", { at: v.at, source: "" })).statusCode).toBe(200);
    const c = await checks(), names = c.findings.map((f) => f.kind);
    expect(names).toContain("born-before-parent");
    expect(c.findings.some((f) => f.people.includes("p7"))).toBe(false);
    expect((await get<{ findings: unknown[] }>("/api/consistency")).findings.length).toBeGreaterThan(c.findings.length);
    expect([v.look.length, c.pairs]).toMatchObject([0, [{ a: "p20" }]]);
    // merged: the page says that the second one in the file stays out, and then nothing is left to bring in
    {
      const p = c.pairs[0]!, now = await get<AsideFile>("/api/aside"), a = now.here.find((x) => x.b === p.b)!.a.id;
      expect((await edit({ cmd: "person.merge", keepId: p.a, mergeId: p.b })).statusCode).toBe(200);
      expect((await post("/api/aside/answer", { at: v.at, answer: { do: "tick", ids: [a], on: false } })).json()).toMatchObject({ fresh: [{ id: a, comes: false }] });
      expect([(await checks()).pairs, (await post("/api/aside/preview", { at: v.at })).json()]).toMatchObject([[], { people: 0, left: 1 }]);
      await post("/api/undo", {});
    }
    // marked as right it goes; undone all of it goes
    const f = c.findings[0]!;
    await server.inject({ method: "PUT", url: `${t}/api/marks`, payload: { list: "right", key: f.key, value: f.mark ?? f.detail } });
    expect((await checks()).findings.map((x) => x.key)).not.toContain(f.key);
    expect((await get<AsideFile>("/api/aside")).checked).toBe(true);
    await post("/api/undo", {});
    expect(await checks()).toEqual({ findings: [], pairs: [] });
    // said about the file to be someone else: not asked again when they are in, nor in the list of duplicates
    const second = (await get<AsideFile>("/api/aside")).fresh.find((p) => p.name === "Maya Castell")!.id;
    await post("/api/aside/answer", { at: v.at, answer: { do: "not", a: second, b: "p20" } });
    await post("/api/aside/answer", { at: v.at, answer: { do: "tick", ids: [second], on: true } });
    expect((await post("/api/aside/bring", { at: v.at, source: "" })).statusCode).toBe(200);
    expect((await get<AsideFile>("/api/aside")).here.some((p) => p.a.id === second)).toBe(true);
    expect([(await checks()).pairs, (await get<{ notSame: string[] }>("/api/duplicates")).notSame]).toMatchObject([[], [expect.stringContaining("p20")]]);
    expect((["editor", "viewer"] as const).some((r) => mayDo(r, "GET", "/api/aside/checks"))).toBe(false);
  }, 60_000);

  it("remembers what was said about a relative's file, and shows only what is new in the next one", async () => {
    const id = await trees.createExample(), t = `/t/${id}`, get = async <T,>(u: string) => (await server.inject(`${t}${u}`)).json() as T, post = (u: string, payload: object) => server.inject({ method: "POST", url: `${t}${u}`, payload });
    const view = () => get<AsideFile>("/api/aside"), kept = () => get<AsideKept[]>("/api/aside/remembered"), answer = (at: string, x: object) => post("/api/aside/answer", { at, answer: x });
    const read = async (name: string, change?: (t: Tree) => void) => { await send(name, await written({ photos: "none" }, change), `&into=${id}`); await over(); return view(); };
    const cousin = (more = false) => (f: Tree) => {
      for (const [n, given] of [["n1", "Konrad"], ["n2", "Rosa"], ...(more ? [["n3", "Thea"]] : [])] as [string, string][]) {
        f.persons.set(n, { ...structuredClone(f.persons.get("p20")!), id: n, uid: undefined, sex: "U", eventRefs: [], mediaRefs: [], names: [{ given, surnames: [{ name: "Castell" }] }] });
        [...f.families.values()].find((x) => x.children.some((c) => c.personId === "p20"))!.children.push({ personId: n });
      }
    };
    const v = await read("cousin.ged", cousin());
    expect([v.since, v.fresh.map((p) => p.name), await kept()]).toEqual([undefined, ["Konrad Castell", "Rosa Castell"], []]);
    // put away without an answer and without remembering: nothing is kept
    await server.inject({ method: "DELETE", url: `${t}/api/aside` });
    expect(await kept()).toEqual([]);
    const w = await read("cousin.ged", cousin()), konrad = w.fresh.find((p) => p.name.startsWith("Konrad"))!.id;
    await answer(w.at, { do: "tick", ids: [konrad], on: false });
    expect((await post("/api/aside/bring", { at: w.at, source: "" })).statusCode).toBe(200);

    // a newer one takes its place: Rosa is here, Konrad was left out, only Thea is new
    const x = await read("cousin 2.ged", cousin(true));
    expect(x.since).toMatchObject({ file: "cousin.ged" });
    expect(x.brought).toEqual([]); // from this file, that is
    expect(x.fresh.map((p) => [p.name, p.comes, p.before]).sort()).toEqual([["Konrad Castell", false, true], ["Thea Castell", true, undefined]]);
    expect(await kept()).toMatchObject([{ file: "cousin.ged", people: 23, same: 1, left: 1 }]);
    await vi.waitFor(() => expect(readdirSync(join(root, "trees", id)).filter((n) => n.startsWith("aside."))).toEqual([]));

    // as if it were from someone else, and back; an answer about this file stays
    const thea = x.fresh.find((p) => p.name.startsWith("Thea"))!.id, one = x.since!.id, use = (a: unknown, at = x.at) => post("/api/aside/remembered", { at, id: a });
    await answer(x.at, { do: "tick", ids: [thea], on: false });
    const none = (await use(null)).json() as AsideFile;
    expect([none.since, none.fresh.map((p) => [p.name, p.comes, p.before]).sort()]).toEqual([undefined, [["Konrad Castell", true, undefined], ["Thea Castell", false, undefined]]]);
    expect(((await use(one)).json() as AsideFile).fresh.filter((p) => p.before)).toHaveLength(1);
    expect([(await use("nobody")).statusCode, (await use(one, "another time")).statusCode, (await use(undefined)).statusCode]).toEqual([400, 400, 400]);

    // put away and remembered: still one for this relative, now with Thea too
    expect((await server.inject({ method: "DELETE", url: `${t}/api/aside?remember=1` })).statusCode).toBe(200);
    expect([await view(), await kept()]).toMatchObject([null, [{ id: one, file: "cousin 2.ged", people: 24, same: 1, left: 2 }]]);
    const y = await read("cousin 3.ged", cousin(true));
    expect([y.since?.file, y.fresh.every((p) => p.before && !p.comes)]).toEqual(["cousin 2.ged", true]);

    // in a copy of everything, but not in one where someone is left out
    const has = async (o: object) => { const r = await trees.use(id, "server"); try { const e = await r.tree.state.export({ format: "atavus", photos: "none", ...o } as ExportOptions); await send("copy.atavus", readFileSync(e.file)); } finally { r.done(); } const s = openTree(join(root, "trees", (await over()).tree!)); try { return Object.keys(allSettings(s)).some((k) => k.startsWith("relative:")); } finally { closeTree(s); } };
    expect([await has({}), await has({ living: "exclude" })]).toEqual([true, false]);

    // forgotten: the answers that are used now stay, but nothing is set apart
    const forget = () => server.inject({ method: "DELETE", url: `${t}/api/aside/remembered/${encodeURIComponent(one)}` });
    expect([(await forget()).statusCode, (await forget()).statusCode, await kept()]).toEqual([200, 400, []]);
    const z = await view();
    expect([z.since, z.fresh.some((p) => p.before), z.fresh.some((p) => p.comes)]).toEqual([undefined, false, false]);
    expect((["editor", "viewer"] as const).some((r) => mayDo(r, "GET", "/api/aside/remembered") || mayDo(r, "POST", "/api/aside/remembered") || mayDo(r, "DELETE", "/api/aside/remembered/:id"))).toBe(false); // it names the living
  }, 60_000);

  it("puts another tree of this server beside one, and brings in from it", async () => {
    await send("theirs.zip", await written({ photos: "files" }, (f) => {
      f.persons.get("p20")!.names[0]!.given = "Maya Louise";
      const p = structuredClone(f.persons.get("p20")!); // someone new, with a photo of their own
      p.id = "n1"; p.uid = undefined; p.names[0]!.given = "Konrad"; p.sex = "M"; p.eventRefs = []; p.mediaRefs = [{ mediaId: "photo-0002" }];
      f.persons.set("n1", p);
      [...f.families.values()].find((x) => x.children.some((c) => c.personId === "p20"))!.children.push({ personId: "n1" });
      writeFileSync(join(root, "media", "ph", "photo-0002.jpg"), Buffer.concat([picture, Buffer.from("x")]));
      f.media.set("photo-0002", { ...f.media.get("photo-0001")!, id: "photo-0002", path: "ph/photo-0002.jpg", originalPath: "k.jpg" });
    }));
    const theirs = (await over()).tree!, mine = await trees.createExample(), get = async <T,>(u: string, id = mine) => (await server.inject(`/t/${id}${u}`)).json() as T;
    const post = (u: string, payload: object, id = mine) => server.inject({ method: "POST", url: `/t/${id}${u}`, payload }), read = async () => { const r = await server.inject({ method: "POST", url: "/api/import/tree", payload: { from: theirs, into: mine } }); expect(r.statusCode).toBe(200); return over(); };
    const name = (await list()).find((t) => t.id === theirs)!.name;
    expect(await read()).toMatchObject({ tree: mine, into: true, from: theirs, file: name });
    const v = await get<AsideFile>("/api/aside");
    expect(v).toMatchObject({ from: theirs, file: name, people: 22, checked: false });
    expect([v.here.length, v.look.length, v.fresh.map((p) => p.name)]).toEqual([21, 0, ["Konrad Castell"]]);
    const konrad = v.fresh[0]!.id;
    expect(readdirSync(join(root, "trees", mine, "aside", "media"), { recursive: true }).filter((f) => String(f).endsWith(".jpg"))).toHaveLength(2);
    // read again it is as they are now, and what was said is still there
    await post("/api/aside/answer", { at: v.at, answer: { do: "tick", ids: [konrad], on: false } });
    const maya = v.here.find((p) => p.b === "p20")!.a.id;
    expect((await post("/api/edit", { command: { cmd: "event.save", owner: { kind: "person", id: maya }, type: "occupation", description: "Baker" } }, theirs)).statusCode).toBe(200);
    await read();
    const w = await get<AsideFile>("/api/aside");
    expect([w.at === v.at, w.fresh]).toMatchObject([false, [{ id: konrad, comes: false }]]);
    expect(w.here.find((p) => p.b === "p20")!.adds).toBeGreaterThan(0);
    await post("/api/aside/answer", { at: w.at, answer: { do: "tick", ids: [konrad], on: true } });
    const b = (await post("/api/aside/bring", { at: w.at, source: "" })).json() as { people: string[] };
    // they keep their id, and their photo is a file of this tree
    expect(b.people).toEqual([konrad]);
    const p = await server.inject(`/t/${mine}/api/persons/${konrad}/photo`);
    expect(p.statusCode).toBe(200);
    // over there it is as it was, and once they are put away here their photos are still there
    expect((await list()).find((t) => t.id === theirs)!.people).toBe(22);
    await server.inject({ method: "DELETE", url: `/t/${mine}/api/aside` });
    expect((await server.inject(`/t/${theirs}/api/persons/${konrad}/photo`)).statusCode).toBe(200);
    // the other way round they know each other, also under another name
    await post("/api/edit", { command: { cmd: "person.remove", personId: "p1" } });
    await server.inject({ method: "POST", url: "/api/import/tree", payload: { from: mine, into: theirs } });
    await over();
    expect((await get<AsideFile>("/api/aside", theirs)).here.some((x) => x.a.id === konrad && x.b === konrad)).toBe(true);
    for (const payload of [{ from: mine, into: mine }, { from: "nowhere", into: mine }, { from: mine }, {}]) expect((await server.inject({ method: "POST", url: "/api/import/tree", payload })).statusCode).toBeGreaterThanOrEqual(400);
  }, 60_000);

  it("names a tree after its file", () => {
    expect(["Smith_2026-12-20.gpkg", "My tree.ged", "2026-12-20.ged", ".ged", "Smith-2026-12-20-14-05-33.gramps"].map(nameFrom)).toEqual(["Smith", "My tree", "2026-12-20", "Imported tree", "Smith"]);
  });
});
