// Several trees at once, on made-up ones.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { emptyTree, parseDateInput } from "@atavus/model";
import { closeTree, listBackups, openTree, saveTree } from "@atavus/store";
import { buildServer } from "./server";
import { Trees, type RemovedTree, type TreeDetails, type TreeRow, type TreesOptions, type TreeStakes } from "./trees";

let root: string, trees: Trees, server: FastifyInstance;
const blank = { noteIds: [], citationIds: [], mediaRefs: [] };
function make(dir: string, name: string, given: string) {
  const t = emptyTree(name);
  t.events.set("b", { id: "b", type: "birth", date: parseDateInput("12 Mar 1850").value, ...blank });
  t.persons.set("p", { id: "p", sex: "F", names: [{ given, surnames: [{ name: "Example" }] }], eventRefs: [{ eventId: "b", role: "primary" }], ...blank });
  const s = openTree(join(root, dir)); saveTree(s, t); closeTree(s);
}
const start = async (o: Partial<TreesOptions> = {}) => { trees = new Trees({ folder: join(root, "trees"), single: join(root, "own"), ...o }); server = await buildServer(trees); };
const get = async <T = never>(url: string) => { const r = await server.inject(url); return { code: r.statusCode, body: r.json() as T }; };
const send = async (method: "POST" | "PUT", url: string, payload: object = {}) => { const r = await server.inject({ method, url, payload }); return { code: r.statusCode, body: r.json() as { error?: string } }; };
const rename = (id: string, given: string) => send("POST", `/t/${id}/api/edit`, { command: { cmd: "person.update", personId: "p", names: [{ index: 0, given, surnames: [{ name: "Example" }] }] } });
const names = async () => (await get<TreeRow[]>("/api/trees")).body.map((t) => t.id);
const said = async (id: string) => JSON.stringify((await get(`/t/${id}/api/persons/p`)).body);

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "atavus-trees-"));
  make("own", "Own tree", "Anna"); make("trees/one", "Tree one", "Berta"); make("trees/Två & tre", "Tree two", "Clara");
  await start();
});
afterEach(async () => { await server.close(); await trees.close(); rmSync(root, { recursive: true, force: true }); });

describe("where the trees are", () => {
  it("is told and moved only when the .exe started the program", async () => {
    expect((await get<{ dir: null }>("/api/home")).body.dir).toBeNull();
    expect((await send("POST", "/api/home/move")).code).toBe(404);
    let asked = ""; const other = await buildServer(trees, { home: { dir: root, ask: (l) => { asked += l; } } });
    expect((await other.inject("/api/home")).json()).toEqual({ dir: root });
    expect((await other.inject({ method: "POST", url: "/api/home/move", headers: { cookie: "atavus-language=nb" } })).statusCode).toBe(200);
    await vi.waitFor(() => expect(asked).toBe("nb"));
    await other.close();
  });
});

describe("several trees", () => {
  it("are listed without being opened, the one used last first", async () => {
    mkdirSync(join(root, "trees", "empty")); mkdirSync(join(root, "trees", "bad")); writeFileSync(join(root, "trees", "bad", "tree.sqlite"), "nonsense");
    const rows = (await get<TreeRow[]>("/api/trees")).body;
    expect(rows.map((t) => [t.id, t.name, t.people, !!t.problem])).toEqual([["bad", "bad", 0, true], ["own", "Own tree", 1, false], ["one", "Tree one", 1, false], ["Två & tre", "Tree two", 1, false]]);
    expect(trees.isOpen("one")).toBe(false);
    await said("one");
    expect(((await names())[0])).toBe("one");
    expect((await get(`/t/bad/api/tree`)).code).toBe(500);
    expect((await get("/api/trees")).code).toBe(200);
  });

  it("each have their own address, and there is no other way in", async () => {
    expect(await said("one")).toContain("Berta");
    expect(await said(encodeURIComponent("Två & tre"))).toContain("Clara");
    expect(await said("own")).toContain("Anna");
    for (const url of ["/t/none/api/tree", "/t/..%2Fown/api/tree", "/t/%2e%2e/api/tree", "/api/tree", "/api/persons/p", "/t/one/api/nothing"]) expect([url, (await get(url)).code]).toEqual([url, 404]);
  });

  it("keep edits, undo and files apart", async () => {
    expect((await rename("one", "Changed")).code).toBe(200);
    expect(await said("one")).toContain("Changed");
    expect(await said("own")).not.toContain("Changed");
    expect((await send("POST", "/t/own/api/undo")).code).toBe(409);
    const up = await server.inject({ method: "POST", url: "/t/own/api/media/upload?name=a.txt&owner=person:p", headers: { "content-type": "application/octet-stream" }, payload: Buffer.from("hello") });
    const { mediaId } = up.json() as { mediaId: string };
    expect([up.statusCode, (await server.inject(`/t/own/api/media/${mediaId}/file`)).body, (await server.inject(`/t/one/api/media/${mediaId}/file`)).statusCode]).toEqual([200, "hello", 404]);
    expect((await send("POST", "/t/one/api/undo")).code).toBe(200);
    expect(await said("one")).toContain("Berta");
  });

  it("write dates their own way, also when asked at the same time", async () => {
    await send("PUT", "/t/one/api/tree-settings", { name: "Tree one", livingAge: 110, dateFormat: "iso", country: "US" });
    await send("PUT", "/t/own/api/tree-settings", { name: "Own tree", livingAge: 110, dateFormat: "dotted", country: "" });
    const all = await Promise.all(Array.from({ length: 30 }, (_, i) => server.inject(`/t/${i % 2 ? "one" : "own"}/api/${i % 3 ? "persons/p" : "reports/person-report?person=p"}`)));
    all.forEach((r, i) => { expect(r.statusCode).toBe(200); expect([i, r.body.includes("1850-03-12"), r.body.includes("12.03.1850")]).toEqual([i, !!(i % 2), !(i % 2)]); });
  });

  it("are closed when there are too many or they are not used, never while in use", async () => {
    await server.close(); await trees.close(); await start({ most: 2 });
    const held = await trees.use("own");
    await said("one"); await said(encodeURIComponent("Två & tre"));
    await trees.use("one").then((x) => x.done()); // waits until it has closed, then opens it again
    expect([trees.isOpen("own"), trees.isOpen("one")]).toEqual([true, true]);
    trees.tidy(Date.now() + 31 * 60_000);
    expect([trees.isOpen("own"), trees.isOpen("one")]).toEqual([true, false]);
    held.done();
    trees.tidy(Date.now() + 31 * 60_000);
    expect(trees.isOpen("own")).toBe(false);
    expect(await said("own")).toContain("Anna");
  });

  it("are backed up when they close with changes", async () => {
    const backups = () => { const s = openTree(join(root, "trees/one")); try { return listBackups(s); } finally { closeTree(s); } };
    await said("one"); await server.close(); await trees.close();
    expect(backups()).toHaveLength(0);
    await start(); await rename("one", "First"); await rename("one", "Second"); await server.close(); await trees.close();
    expect(backups().map((b) => b.info?.last?.label !== undefined)).toEqual([true, false]);
    await start();
    expect(await said("one")).toContain("Second");
  });

  it("get their second copies also when closed", async () => {
    const copies = join(root, "copies"); mkdirSync(copies);
    expect((await send("PUT", "/t/one/api/backups/settings", { folder: copies, every: "hour" })).code).toBe(200);
    // one folder is for one tree
    expect((await send("PUT", "/t/own/api/backups/settings", { folder: copies })).code).toBe(400);
    trees.tidy(Date.now() + 31 * 60_000);
    await trees.copyWhatIsDue(Date.now() + 60_000);
    const config = () => JSON.parse(readFileSync(join(root, "trees/one/backup.json"), "utf8")) as { copied?: { file: string }; tested?: object };
    expect(config().copied).toBeUndefined(); // changed a moment ago: not yet
    await trees.copyWhatIsDue(Date.now() + 11 * 60_000);
    expect(existsSync(join(copies, "backups", config().copied!.file))).toBe(true);
    const at = config().copied!.file;
    await trees.copyWhatIsDue(Date.now() + 3 * 3600_000); // nothing changed since
    expect(config().copied!.file).toBe(at);
    // and are tried, here and there; the accounts are put beside them
    expect(config().tested).toMatchObject({ here: { file: at, persons: 1 }, folder: { file: at, persons: 1 } });
    const file = join(root, "accounts-2026-01-02_03-04-05.sqlite"); writeFileSync(file, "made up");
    await trees.keepBeside(file); await trees.keepBeside(file);
    expect(readdirSync(join(copies, "accounts"))).toEqual(["accounts-2026-01-02_03-04-05.sqlite"]);
  });

  it("are made, with a first person or as an example", async () => {
    const made = async (payload: object) => { const r = await send("POST", "/api/trees", payload); return { code: r.code, id: (r.body as { id?: string }).id ?? "", error: r.body.error }; };
    const a = await made({ name: " Père & fils: 1/2 ", person: { given: "Dora", surname: "Example", sex: "F", birthDate: "1 May 1900" } }), b = await made({ name: "Père fils 1 2", person: { given: "Emil", sex: "M" } });
    expect([a.id, b.id, (await made({ name: "removed", person: { given: "X", sex: "U" } })).id, (await made({ name: "***", person: { given: "X", sex: "U" } })).id]).toEqual(["père-fils-1-2", "père-fils-1-2-2", "removed-tree", "tree"]);
    const info = (await get<{ name: string; homePersonId: string }>(`/t/${encodeURIComponent(a.id)}/api/tree`)).body;
    expect(info.name).toBe("Père & fils: 1/2");
    expect(JSON.stringify((await get(`/t/${encodeURIComponent(a.id)}/api/persons/${info.homePersonId}`)).body)).toContain("Dora");
    for (const bad of [{}, { name: "A" }, { name: "", person: { given: "X", sex: "U" } }, { name: "A", person: { sex: "U" } }, { name: "A", person: { given: "X", sex: "Q" } }, { name: "A", person: { given: "X", sex: "U", birthPlace: { id: "none" } } }]) expect([bad, (await made(bad)).code]).toEqual([bad, 400]);
    const ex = (await made({ example: true })).id;
    expect((await get<{ counts: object }>(`/t/${ex}/api/tree`)).body.counts).toMatchObject({ persons: 21, families: 7 });
    expect((await get<object[]>(`/t/${ex}/api/data-check`)).body).toEqual([]);
    expect((await get<{ findings: object[] }>(`/t/${ex}/api/consistency`)).body.findings).toEqual([]);
    expect(readdirSync(join(root, "trees")).filter((n) => n.startsWith("."))).toEqual([]);
  });

  it("are renamed and copied with their photos, not with their backups", async () => {
    const up = await server.inject({ method: "POST", url: "/t/one/api/media/upload?name=a.txt&owner=person:p", headers: { "content-type": "application/octet-stream" }, payload: Buffer.from("hello") });
    const { mediaId } = up.json() as { mediaId: string };
    await send("PUT", "/t/one/api/backups/settings", { folder: join(root, "copies") });
    await send("POST", "/t/one/api/backups");
    expect((await send("PUT", "/api/trees/one", { name: "Renamed" })).code).toBe(200);
    expect((await send("PUT", "/api/trees/one", { name: " " })).code).toBe(400);
    expect((await get<{ name: string }>("/t/one/api/tree")).body.name).toBe("Renamed");
    const id = ((await send("POST", "/api/trees/one/copy", { name: "The copy" })).body as { id?: string }).id!;
    expect([id, (await get<{ name: string }>(`/t/${id}/api/tree`)).body.name, (await server.inject(`/t/${id}/api/media/${mediaId}/file`)).body]).toEqual(["the-copy", "The copy", "hello"]);
    expect((await get<{ folder: null; backups: object[] }>(`/t/${id}/api/backups`)).body).toMatchObject({ folder: null, backups: [] });
    await rename(id, "Other");
    expect(await said("one")).toContain("Berta");
    expect((await get<TreeDetails>("/api/trees/one/details")).body).toMatchObject({ media: 1, backupAt: expect.any(String) as string, bytes: expect.any(Number) as number });
    expect((await get("/api/trees/none/details")).code).toBe(404);
  });

  it("say what would be lost with one, and what the other that is like it lacks", async () => {
    const id = ((await send("POST", "/api/trees/one/copy", { name: "Nearly one" })).body as { id: string }).id, stakes = async (of: string) => (await get<TreeStakes>(`/api/trees/${of}/stakes`)).body;
    expect(await stakes("one")).toMatchObject({ people: 1, like: { name: "Nearly one", people: 1, onlyHere: { people: 0, changes: 0, records: 0 } } });
    expect(await stakes("one")).not.toHaveProperty("copy");
    await send("POST", `/t/${id}/api/edit`, { command: { cmd: "person.add", person: { given: "New", sex: "U" } } });
    expect((await stakes(id)).like).toMatchObject({ name: "Tree one", onlyHere: { people: 1, changes: 1, records: 1 } });
    expect((await stakes("one")).like).toMatchObject({ name: "Nearly one", people: 2, onlyHere: { people: 0, changes: 0, records: 0 } });
    await rename(id, "Berta Maria"); // changed there later: nothing is lost with the older one
    expect((await stakes("one")).like).toMatchObject({ onlyHere: { changes: 0, records: 0 } });
    expect((await stakes("own")).like).toMatchObject({ onlyHere: { people: 0, changes: 0, records: 1 } }); // the same id, but someone else: not the same tree
    const alone = (await send("POST", "/api/trees", { name: "Alone", person: { given: "Dina", sex: "F" } })).body as unknown as { id: string };
    expect(await stakes(alone.id)).not.toHaveProperty("like"); // shares nobody
    // a copy in the second folder counts while it is there, and is the latest until something changes
    const folder = join(root, "second");
    await send("PUT", `/t/${id}/api/backups/settings`, { folder });
    await send("POST", `/t/${id}/api/backups/copy`);
    await vi.waitFor(async () => expect((await stakes(id)).copy).toMatchObject({ latest: true }), 5000);
    await send("POST", `/t/${id}/api/edit`, { command: { cmd: "person.add", person: { given: "Newer", sex: "U" } } });
    expect((await stakes(id)).copy).toMatchObject({ latest: false });
    rmSync(folder, { recursive: true, force: true });
    expect(await stakes(id)).not.toHaveProperty("copy");
    expect((await get("/api/trees/none/stakes")).code).toBe(404);
  });

  it("are put aside, put back, and deleted for good", async () => {
    const del = async (url: string) => (await server.inject({ method: "DELETE", url })).statusCode;
    await rename("one", "Changed");
    const held = await trees.use("one");
    expect(await del("/api/trees/one")).toBe(400); // in use
    held.done();
    expect(await del("/api/trees/one")).toBe(200);
    expect(await del("/api/trees/own")).toBe(200);
    expect([(await get("/t/one/api/tree")).code, await names()]).toEqual([404, ["Två & tre"]]);
    const gone = (await get<RemovedTree[]>("/api/trees/removed")).body;
    expect(gone.map((r) => r.name).sort()).toEqual(["Own tree", "Tree one"]);
    make("trees/one", "Another", "Dina"); // its place was taken meanwhile
    const back = await send("POST", `/api/trees/removed/${encodeURIComponent(gone.find((r) => r.name === "Tree one")!.file)}`);
    expect(back.body).toEqual({ id: "one-2" });
    expect(await said("one-2")).toContain("Changed");
    const own = encodeURIComponent(gone.find((r) => r.name === "Own tree")!.file);
    expect((await get("/api/trees/removed/" + own + "/stakes")).body).toMatchObject({ people: 1 });
    expect(await del(`/api/trees/removed/${own}`)).toBe(200);
    expect(await del(`/api/trees/removed/${own}`)).toBe(400);
    for (const bad of ["..", "..%2F..%2Fone", "one", "2026-01-01_00-00-00%20..%2F..%2Fone"]) expect([200, 201]).not.toContain(await del(`/api/trees/removed/${bad}`));
    expect((await get<RemovedTree[]>("/api/trees/removed")).body).toEqual([]);
    expect((await names()).sort()).toEqual(["Två & tre", "one", "one-2"]);
  });
});
