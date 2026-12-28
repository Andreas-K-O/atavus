import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyTree, type EditCommand, type Tree } from "@atavus/model";
import { closeTree, openTree, saveTree } from "@atavus/store";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../app";
import { TreeState } from "../tree-state";
import { drawnFaces } from "./drawn-face";
import type { FaceStatus } from "./faces";

let dir = "", app: FastifyInstance, state: TreeState;
afterEach(async () => { await app.close(); state.close(); rmSync(dir, { recursive: true, force: true }); });

const one = () => drawnFaces(600, 800, [{ x: 420, y: 500, s: 0.8 }]);
async function start(photos: Record<string, Buffer>) {
  dir = mkdtempSync(join(tmpdir(), "atavus-faces-"));
  const t: Tree = emptyTree("Faces"), blank = () => ({ noteIds: [], citationIds: [], mediaRefs: [] as { mediaId: string }[] });
  for (const id of ["ann", "bob"]) t.persons.set(id, { id, sex: "U", names: [{ given: id, surnames: [{ name: "Example" }] }], eventRefs: [], ...blank() });
  mkdirSync(join(dir, "media", "m"), { recursive: true });
  for (const [id, b] of Object.entries(photos)) {
    writeFileSync(join(dir, "media", "m", `${id}.jpg`), b);
    t.media.set(id, { id, path: `m/${id}.jpg`, originalPath: `${id}.jpg`, mime: "image/jpeg", ...blank() });
    t.persons.get("ann")!.mediaRefs.push({ mediaId: id });
  }
  const s = openTree(dir); saveTree(s, t); closeTree(s);
  state = new TreeState(dir); app = await buildApp(state); await app.ready();
}
const status = async () => (await app.inject("/api/faces")).json() as FaceStatus;
const settled = async (ok: (s: FaceStatus) => boolean) => { for (let i = 0; i < 300; i++) { const s = await status(); if (!s.run && ok(s)) return s; await new Promise((r) => setTimeout(r, 50)); } throw new Error("It did not end"); };
const edit = (command: EditCommand) => app.inject({ method: "POST", url: "/api/edit", payload: { command } });
const put = (payload: object) => app.inject({ method: "PUT", url: "/api/faces/settings", payload });
const upload = async (b: Buffer) => (await app.inject({ method: "POST", url: "/api/media/upload?name=new.jpg&owner=person:bob", headers: { "content-type": "application/octet-stream" }, payload: b })).json().mediaId as string;

describe("faces in photos", () => {
  it("are looked for when asked, and nothing is changed by it", async () => {
    await start({ alone: await one(), two: await drawnFaces(900, 500, [{ x: 200, y: 220, s: 1 }, { x: 650, y: 240, s: 0.9 }]), none: await drawnFaces(300, 300, []), broken: Buffer.from("no picture") });
    const before = state.version;
    expect(await status()).toMatchObject({ pictures: 4, looked: 0, run: null, options: { auto: false, use: false, room: "normal" } });
    await app.inject({ method: "POST", url: "/api/faces/look" });
    expect(await settled((s) => s.looked === 4)).toMatchObject({ unread: 1, faces: 3, counts: { portraits: 1, shown: 1, several: 1, turned: 0 } });
    expect(state.version).toBe(before);
    const r = (await app.inject("/api/faces/rows")).json().portraits[0];
    expect((r.region[0] + r.region[2]) / 2).toBeCloseTo(70, -0.5);
    expect((await edit({ cmd: "media.crops", crops: [{ mediaId: r.mediaId, personId: r.personId, region: r.region }] })).statusCode).toBe(200);
    expect((await status()).counts.portraits).toBe(0);
    // kept for the next time
    expect(Object.keys(JSON.parse(readFileSync(join(dir, "faces.json"), "utf8")).files)).toHaveLength(4);
  }, 30_000);

  it("are shown in one photo, and a crop can be looked at first", async () => {
    await start({ alone: await one() });
    expect((await app.inject("/api/media/alone/faces")).json()).toEqual({ looked: false, faces: [] });
    const f = (await app.inject({ method: "POST", url: "/api/media/alone/faces" })).json();
    expect(f).toMatchObject({ looked: true, faces: [{ sure: true }] });
    expect((await app.inject(`/api/media/alone/thumb?size=64&crop=${f.faces[0].region.join()}`)).statusCode).toBe(200);
    for (const bad of ["1,2,3", "50,0,10,100", "a,b,c,d", "0,0,200,100"]) expect((await app.inject(`/api/media/alone/thumb?crop=${bad}`)).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/media/nothing/faces" })).statusCode).toBe(404);
  }, 30_000);

  it("by itself: new photos are looked at, and used only when that is on too", async () => {
    await start({ alone: await one() });
    expect((await put({ room: "huge" })).statusCode).toBe(400);
    await put({ auto: true });
    await settled((s) => s.looked === 1);
    expect(state.tree.persons.get("ann")!.mediaRefs[0]).toEqual({ mediaId: "alone" });
    await put({ use: true });
    const id = await upload(await one());
    await settled((s) => s.looked === 2);
    expect(state.tree.persons.get("bob")!.mediaRefs[0]).toMatchObject({ mediaId: id, region: expect.any(Array) });
    expect(state.tree.persons.get("ann")!.mediaRefs[0]!.region).toBeUndefined(); // seen before that was on
    expect(state.history().entries[0]!.label).toBe("Cropped “new.jpg” around the face by itself");
    // undone is undone
    state.undo();
    await new Promise((r) => setTimeout(r, 2000));
    expect(state.tree.persons.get("bob")!.mediaRefs[0]).toEqual({ mediaId: id });
  }, 30_000);

  it("a photo on its side is turned upright, the first file kept, and undo brings it back", async () => {
    const side = await sharp(await one()).rotate(90).jpeg({ quality: 95 }).toBuffer();
    await start({ side });
    await app.inject({ method: "POST", url: "/api/faces/look" });
    await settled((s) => s.counts.turned === 1);
    const thumb = (v?: string) => app.inject({ url: `/api/media/side/thumb?view${v ? `&v=${v}` : ""}`, headers: { "if-none-match": '"0"' } });
    expect((await thumb()).statusCode).toBe(304);
    expect((await edit({ cmd: "media.turn", turns: [{ mediaId: "side", turn: 270 }] })).json().label).toBe("Turned “side.jpg”");
    expect(await sharp(join(dir, "media", "m", "side-t270.jpg")).metadata()).toMatchObject({ width: 600, height: 800 });
    expect(readFileSync(join(dir, "media", "m", "side.jpg")).equals(side)).toBe(true);
    const now = await thumb();
    expect([now.statusCode, now.headers.etag, now.headers["cache-control"]]).toEqual([200, '"270"', "private, no-cache"]);
    expect(await sharp(now.rawPayload).metadata()).toMatchObject({ width: 600, height: 800 });
    await app.inject({ method: "POST", url: "/api/faces/look" });
    expect((await settled((s) => s.looked === 1)).counts).toMatchObject({ turned: 0, portraits: 1 });
    state.undo();
    expect(state.tree.media.get("side")!.path).toBe("m/side.jpg");
    expect((await edit({ cmd: "media.turn", turns: [{ mediaId: "nothing", turn: 90 }] })).statusCode).toBe(400);
  }, 30_000);
});
