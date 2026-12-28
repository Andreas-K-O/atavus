// Place lists against a made-up GeoNames server on this computer; made-up places in real country codes.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyTree, type Place } from "@atavus/model";
import { closeTree, openTree, saveTree, ZipWriter } from "@atavus/store";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../app";
import { TreeState } from "../tree-state";
import type { ListsStatus, MatchRow, Matches } from "./lists";

let id = 0;
const line = (country: string, name: string, lat: number, long: number, code: string, codes = "", people = 0) => { const [cls, f] = code.split("."), c = codes.split("."); return [++id, name, name, "", lat, long, cls, f, country, "", c[0] ?? "", c[1] ?? "", "", "", people, "", "", "", "2020-01-01"].join("\t"); };
const NO = [line("NO", "Testfylke", 60, 6, "A.ADM1", "01"), line("NO", "Prøvevik", 60, 6, "A.ADM2", "01.11"), line("NO", "Øvre Bakke", 60.01, 6.01, "S.FRM", "01.11"), line("NO", "Tvillingen", 60.05, 6, "S.FRM", "01.11"), line("NO", "Tvillingen", 59.9, 6.1, "S.FRM", "01.11")].join("\n");
const CZ = [line("CZ", "Testov", 50, 14, "P.PPL", "52", 9000)].join("\n");
const TOWNS = [line("SE", "Provstad", 59, 15, "P.PPL", "10", 7000), line("CZ", "Testov", 50, 14, "P.PPL", "52", 9000)].join("\n");

let root: string, state: TreeState, app: FastifyInstance, server: Server, url: string;
let files: Record<string, { body: Buffer; at: Date }> = {}, asked: { url: string; headers: Record<string, unknown> }[] = [], hang = false;
const zip = (name: string, text: string) => { const f = join(root, "made.zip"), z = new ZipWriter(f); z.add("readme.txt", "read me"); z.add(name, text, { compress: true }); z.close(); const b = readFileSync(f); rmSync(f); return b; };
const DAY = new Date("2026-01-05T03:00:00Z");

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "atavus-lists-"));
  const t = emptyTree("Made-up tree");
  const place = (pid: string, name: string, parent?: string, extra: Partial<Place> = {}) => t.places.set(pid, { id: pid, name, enclosedBy: parent ? [{ placeId: parent }] : [], noteIds: [], citationIds: [], mediaRefs: [], ...extra });
  place("no", "Norway"); place("f", "Testfylke", "no"); place("k", "Prøvevik", "f"); place("b", "Øvre Bakke", "k"); place("t", "Tvillingen", "k"); place("x", "Ingensteds", "k"); place("done", "Ferdig", "k", { lat: 1, long: 2 });
  place("se", "Sverige"); place("p", "Provstad", "se"); place("cs", "Czechoslovakia"); place("c", "Testov", "cs");
  t.events.set("e1", { id: "e1", type: "birth", placeId: "b", noteIds: [], citationIds: [], mediaRefs: [] } as never);
  const s = openTree(join(root, "tree")); saveTree(s, t); closeTree(s);
  state = new TreeState(join(root, "tree"));
  files = { "/NO.zip": { body: zip("NO.txt", NO), at: DAY }, "/cities500.zip": { body: zip("cities500.txt", TOWNS), at: DAY }, "/DE.zip": { body: Buffer.from("<html>not a zip"), at: DAY }, "/DK.zip": { body: zip("DK.txt", NO), at: DAY }, "/CZ.zip": { body: zip("CZ.txt", CZ), at: DAY } };
  server = createServer((q, r) => {
    asked.push({ url: q.url!, headers: q.headers });
    const f = files[q.url!];
    if (!f) { r.writeHead(404).end(); return; }
    const since = q.headers["if-modified-since"];
    if (since && new Date(since) >= f.at) { r.writeHead(304).end(); return; }
    r.writeHead(200, { "last-modified": f.at.toUTCString(), "content-length": f.body.length });
    if (hang) r.write(f.body.subarray(0, 10)); else r.end(f.body);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  app = await buildApp(state);
});
afterAll(async () => { await app?.close(); state?.close(); server?.closeAllConnections(); server?.close(); rmSync(root, { recursive: true, force: true }); });

const call = async (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: object) => { const r = await app.inject({ method, url: `/api/${path}`, ...(payload && { payload }) }); return { code: r.statusCode, ...(r.json() as object) } as Record<string, never> & { code: number; error?: string }; };
const status = async () => (await app.inject("/api/place-lists")).json() as ListsStatus;
const idle = () => vi.waitFor(async () => { const s = await status(); expect(s.job).toBeNull(); return s; }, { timeout: 10_000, interval: 20 });
const matches = () => vi.waitFor(async () => { const r = await app.inject("/api/place-matches"); expect(r.statusCode).toBe(200); const m = r.json() as Matches; if (!m.ready) throw new Error("not yet"); return m; }, { timeout: 30_000, interval: 50 });
const of = (rows: MatchRow[], pid: string) => rows.find((r) => r.id === pid);
const listsHere = async () => (await status()).lists.filter((l) => l.date).map((l) => l.code).sort();
const dir = () => join(root, "geonames");

describe("place lists", () => {
  it("counts the places of the tree by country, with those of a country that is no more", async () => {
    const s = await status(), l = (c: string) => s.lists.find((x) => x.code === c)!;
    expect(l("NO")).toMatchObject({ places: 6, events: 1, maybe: 0 });
    expect(l("SE")).toMatchObject({ places: 1 });
    expect([l("CZ"), l("SK")]).toMatchObject([{ places: 0, maybe: 1 }, { places: 0, maybe: 1 }]);
    expect(s.source).toMatch(/^https:\/\/download\.geonames\.org\//);
    expect(existsSync(dir())).toBe(false); // nothing is made until something is asked for
  });
  it("takes only a web address as another source", async () => {
    for (const source of ["file:///c:/x", "nonsense", "https://u:p@example.org/", "https://example.org/?a=1"]) expect((await call("PUT", "place-lists/source", { source })).code).toBe(400);
    expect((await call("PUT", "place-lists/source", { source: url })).code).toBe(200);
    expect(await status()).toMatchObject({ source: url, ownSource: true });
  });
  it("downloads the ticked ones, one after the other, and says which failed and why", async () => {
    expect((await call("POST", "place-lists/download", { codes: ["../x"] })).code).toBe(400);
    expect((await call("POST", "place-lists/download", { codes: ["NO", "DE", "DK", "FR", "towns"] })).code).toBe(200);
    const s = await idle();
    expect(s.last!.added).toEqual(["NO", "towns"]);
    expect(s.last!.failed).toEqual([
      { code: "DE", error: "This is not a zip file that can be read." }, { code: "DK", error: "This is not a GeoNames list of places." }, { code: "FR", error: "There is no such list at this address." },
    ]);
    expect(await listsHere()).toEqual(["NO", "towns"]);
    expect(s.lists.find((l) => l.code === "NO")!.date).toBe(DAY.toISOString());
    expect(readdirSync(dir()).filter((n) => n.includes("part"))).toEqual([]);
    // nothing about the tree goes along
    expect(asked.map((a) => a.url)).toEqual(["/NO.zip", "/DE.zip", "/DK.zip", "/FR.zip", "/cities500.zip"]);
    for (const a of asked) expect(JSON.stringify(a.headers)).not.toMatch(/made-up|tree|atavus|atavus/i);
  });
  it("finds the places, from the towns where there is no list of the country's own", async () => {
    const m = await matches();
    expect(m.placed).toBe(1);
    expect(of(m.rows, "b")).toMatchObject({ verdict: "clear", events: 1, country: "NO", chain: "Øvre Bakke, Prøvevik, Testfylke, Norway", spots: [{ name: "Øvre Bakke", kind: "farm", within: "Prøvevik, Testfylke" }] });
    expect(m.rows[0]!.id).toBe("b"); // most facts first
    expect(of(m.rows, "t")!.verdict).toBe("several");
    expect(of(m.rows, "t")!.spots).toHaveLength(2);
    expect(of(m.rows, "x")).toMatchObject({ verdict: "around", spots: [{ name: "Prøvevik" }] });
    expect(of(m.rows, "p")).toMatchObject({ verdict: "clear", only: "towns" });
    expect(of(m.rows, "c")).toMatchObject({ verdict: "check", why: "country guessed", country: "CZ" });
    expect(of(m.rows, "done")).toBeUndefined();
  });
  it("puts many on the map as one change, taken back with one undo, and does not read the lists again for it", async () => {
    const sets = [{ placeId: "b", lat: 60.01, long: 6.01 }, { placeId: "x", lat: 60, long: 6, approx: true }];
    expect((await call("POST", "edit", { command: { cmd: "places.locate", sets } }))).toMatchObject({ code: 200, label: "Put 2 places on the map" });
    expect(state.tree.places.get("x")).toMatchObject({ lat: 60, approx: true });
    const m = (await app.inject("/api/place-matches")).json() as Matches; // ready at once
    expect(m).toMatchObject({ ready: true, placed: 3 });
    expect(m.ready && of(m.rows, "b")).toBeUndefined();
    await call("POST", "undo");
    expect(state.tree.places.get("b")!.lat).toBeUndefined();
    expect(state.tree.places.get("x")!.approx).toBeUndefined();
    expect((await call("POST", "edit", { command: { cmd: "places.locate", sets: [{ placeId: "b", lat: 91, long: 0 }] } })).code).toBe(400);
    expect((await call("POST", "edit", { command: { cmd: "places.locate", sets: [] } })).code).toBe(400);
  });
  it("remembers a no to these spots", async () => {
    const row = of((await matches()).rows, "t")!;
    expect((await call("PUT", "marks", { list: "notThere", key: "t", value: row.key })).code).toBe(200);
    expect(of((await matches()).rows, "t")!.no).toBe(true);
    await call("PUT", "marks", { list: "notThere", key: "t", value: "1,2" }); // it was said to other spots
    expect(of((await matches()).rows, "t")!.no).toBeUndefined();
  });
  it("updates only what is newer", async () => {
    expect((await call("POST", "place-lists/update")).code).toBe(200);
    expect((await idle()).last).toMatchObject({ added: [], same: ["towns", "NO"], failed: [] });
    files["/NO.zip"] = { body: zip("NO.txt", `${NO}\n${line("NO", "Ingensteds", 60.02, 6.02, "S.FRM", "01.11")}`), at: new Date("2026-02-01T03:00:00Z") };
    await call("POST", "place-lists/update");
    expect((await idle()).last).toMatchObject({ added: ["NO"], same: ["towns"] });
    expect(of((await matches()).rows, "x")).toMatchObject({ verdict: "clear" });
  });
  it("keeps the old list when an update goes wrong or is stopped", async () => {
    files["/NO.zip"] = { body: Buffer.concat([files["/NO.zip"]!.body.subarray(0, 60), Buffer.alloc(40), files["/NO.zip"]!.body.subarray(100)]), at: new Date("2026-03-01T03:00:00Z") };
    await call("POST", "place-lists/update");
    expect((await idle()).last!.failed).toEqual([{ code: "NO", error: "The zip file is damaged, or has no list in it." }]);
    hang = true;
    await call("POST", "place-lists/update");
    await vi.waitFor(async () => expect((await status()).job?.got).toBe(10), { timeout: 5000, interval: 20 });
    await call("POST", "place-lists/cancel");
    expect((await idle()).last).toMatchObject({ cancelled: true, failed: [] });
    hang = false;
    expect(await listsHere()).toEqual(["NO", "towns"]);
    expect(readdirSync(dir()).filter((n) => n.includes("part"))).toEqual([]);
  });
  it("loads a file by hand, and only one that is a list", async () => {
    const send = (name: string, payload: Buffer) => app.inject({ method: "POST", url: `/api/place-lists/file?name=${name}&date=${DAY.getTime()}`, headers: { "content-type": "application/octet-stream" }, payload });
    expect((await send("photo.zip", files["/CZ.zip"]!.body)).statusCode).toBe(400);
    expect((await send("CZ.txt", Buffer.from("hello"))).statusCode).toBe(400);
    expect((await send("..%2FCZ.zip", files["/CZ.zip"]!.body)).json()).toEqual({ code: "CZ" });
    expect((await status()).lists.find((l) => l.code === "CZ")!.date).toBe(DAY.toISOString());
    expect(readdirSync(root).sort()).toEqual(["geonames", "tree"]);
  });
  it("removes a list; positions stay", async () => {
    expect((await call("DELETE", "place-lists/FR")).code).toBe(400);
    expect((await call("DELETE", "place-lists/NO")).code).toBe(200);
    expect(await listsHere()).toEqual(["CZ", "towns"]);
    expect(of((await matches()).rows, "b")).toMatchObject({ verdict: "none" });
    expect(state.tree.places.get("done")!.lat).toBe(1);
  });
});
