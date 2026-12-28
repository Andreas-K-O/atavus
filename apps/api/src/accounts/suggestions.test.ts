// Suggesting a change as someone who can only look, and answering it.
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { exampleTree } from "@atavus/model";
import { closeTree, openTree, saveTree } from "@atavus/store";
import { buildServer } from "../server";
import { Trees } from "../trees";
import type { SuggestionRow } from "../tree-state";
import { Accounts } from "./accounts";

const root = mkdtempSync(join(tmpdir(), "atavus-suggest-")), PASSWORD = "a made-up password";
let trees: Trees, accounts: Accounts, server: FastifyInstance;
const cookies: Record<string, string> = {};
beforeAll(async () => {
  const dir = join(root, "trees", "fam"); mkdirSync(dir, { recursive: true });
  const store = openTree(dir); saveTree(store, exampleTree()); closeTree(store);
  trees = new Trees({ folder: join(root, "trees") }); accounts = new Accounts(join(root, "accounts.sqlite")); server = await buildServer(trees, { accounts });
  await accounts.setUp({ name: "Ada", username: "ada", password: PASSWORD });
  for (const [name, role] of [["Vi", "editor"], ["Lo", "viewer"], ["Max", "viewer"]] as const) {
    const { token } = accounts.invite(name, "Ada", false, { fam: role }, true);
    await accounts.accept(token, { name, username: name.toLowerCase(), password: PASSWORD });
  }
  for (const u of ["ada", "vi", "lo", "max"]) cookies[u] = `atavus_session=${accounts.signIn(accounts.byUsername(u)!.id)}`;
}, 30_000);
afterAll(async () => { await server.close(); await trees.close(); accounts.close(); rmSync(root, { recursive: true, force: true }); });

const call = async (as: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) => { const r = await server.inject({ method, url: `/t/fam/api${url}`, headers: { cookie: cookies[as] }, ...(payload && { payload }) }); return { code: r.statusCode, body: r.json() }; };
const list = async (as: string) => (await call(as, "GET", "/suggestions")).body as SuggestionRow[];
const suggest = async (as: string, x: object) => (await call(as, "POST", "/suggestions", { personId: "p1", ...x })).body.id as string;
const waiting = async (as: string) => (await server.inject({ method: "GET", url: "/api/trees/fam/last-change", headers: { cookie: cookies[as] } })).json().suggestions;

it("goes from one who looks to those who edit, and is saved when approved", async () => {
  const before = (await call("lo", "GET", "/tree")).body.version;
  const id = await suggest("lo", { kind: "name", given: "Zelda", text: "She told me" });
  expect((await call("lo", "GET", "/tree")).body.version).toBe(before); // nothing in the tree is different
  expect(await list("max")).toEqual([]);
  expect(await list("vi")).toMatchObject([{ id, state: "open", by: { name: "Lo" }, given: "Zelda", person: { id: "p1" } }]);
  expect([await waiting("vi"), await waiting("lo")]).toEqual([1, undefined]);
  const command = { cmd: "person.update", personId: "p1", names: [{ index: 0, given: "Zelda", surnames: [] }] };
  expect((await call("lo", "POST", "/edit", { command, suggestion: id })).code).toBe(403);
  expect((await call("lo", "PUT", `/suggestions/${id}`, { state: "yes" })).code).toBe(403);
  expect((await call("vi", "POST", "/edit", { command, suggestion: id })).body.label).toMatch(/\(suggested by Lo\)$/);
  expect(await list("lo")).toMatchObject([{ state: "yes", answer: { by: "Vi" }, now: { given: "Zelda" } }]);
  // not twice, also when both have it open
  expect(await call("ada", "POST", "/edit", { command, suggestion: id })).toMatchObject({ code: 400, body: { error: "Vi has answered this one already." } });
  expect((await call("vi", "GET", "/history")).body.entries).toHaveLength(1);
  // what the tree has already is no change, but it is answered
  const same = await suggest("lo", { kind: "name", given: "Zelda" });
  expect((await call("vi", "POST", "/edit", { command, suggestion: same })).body).toMatchObject({ ok: true, changed: false });
  expect(await waiting("vi")).toBe(0);
  // undone, it waits again
  await call("vi", "POST", "/undo");
  expect((await list("lo")).find((s) => s.id === id)).toMatchObject({ state: "open" }); expect(await waiting("vi")).toBe(1);
  await call("vi", "POST", "/redo");
  expect((await list("lo")).find((s) => s.id === id)).toMatchObject({ state: "yes", answer: { by: "Vi" } });
});

it("is answered with no, opened again, or taken back", async () => {
  const id = await suggest("lo", { kind: "other", text: "The photo is of her sister" });
  expect((await call("max", "DELETE", `/suggestions/${id}`)).code).toBe(400);
  expect((await call("vi", "PUT", `/suggestions/${id}`, { state: "no", text: " It is her " })).code).toBe(200);
  expect((await list("lo"))[0]).toMatchObject({ state: "no", answer: { by: "Vi", text: "It is her" } });
  expect((await call("lo", "DELETE", `/suggestions/${id}`)).code).toBe(400);
  await call("vi", "PUT", `/suggestions/${id}`, { state: "open" });
  expect((await list("lo"))[0]).not.toHaveProperty("answer");
  expect((await call("lo", "DELETE", `/suggestions/${id}`)).code).toBe(200);
  expect((await list("lo")).some((s) => s.id === id)).toBe(false);
});

it("takes a photo, which is in the tree when it is approved", async () => {
  const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#884422" } }).png().toBuffer();
  const send = async (as: string, q: string, body = png) => { const r = await server.inject({ method: "POST", url: `/t/fam/api/suggestions/photo?personId=p1&${q}`, headers: { cookie: cookies[as], "content-type": "application/octet-stream" }, payload: body }); return { code: r.statusCode, body: r.json() }; };
  const photo = async (as: string, id: string, q = "") => { const r = await server.inject({ method: "GET", url: `/t/fam/api/suggestions/${id}/photo${q}`, headers: { cookie: cookies[as] } }); return { code: r.statusCode, type: r.headers["content-type"], raw: r.rawPayload }; };
  const media = async () => (await call("vi", "GET", "/media-list")).body.length as number, before = await media(), kept = (id: string) => existsSync(join(root, "trees", "fam", "suggested", `${id}.png`));
  const { id } = (await send("lo", "name=her.png&title=By%20the%20sea&date=1910")).body;
  expect(await media()).toBe(before);
  expect((await photo("vi", id, "?file")).raw.equals(png)).toBe(true); expect((await photo("lo", id)).type).toBe("image/webp"); expect((await photo("max", id)).code).toBe(404);
  expect((await call("lo", "POST", `/suggestions/${id}/photo`, {})).code).toBe(403);
  expect((await call("vi", "POST", `/suggestions/${id}/photo`, { title: "At the sea", date: "sometime" })).body.changed).toBe(true);
  expect(await media()).toBe(before + 1); expect((await list("lo"))[0]).toMatchObject({ state: "yes", kind: "photo", file: { name: "her.png" } });
  expect((await call("vi", "POST", `/suggestions/${id}/photo`, {})).code).toBe(400); expect(await media()).toBe(before + 1);
  await call("vi", "POST", "/undo"); expect(await media()).toBe(before);
  expect(kept(id)).toBe(true); expect((await call("lo", "DELETE", `/suggestions/${id}`)).code).toBe(200); expect(kept(id)).toBe(false);
  for (const [q, body] of [["name=a.svg", png], ["name=a.exe", png], ["name=a.png", Buffer.from("no picture")], ["name=a.pdf", png], ["name=a.png&date=" + "9".repeat(5000), png]] as const) expect((await send("lo", q, body)).code, q.slice(0, 20)).toBe(400);
  expect((await call("lo", "POST", "/suggestions", { personId: "p1", kind: "photo" })).code).toBe(400);
  for (let i = 0; i < 20; i++) expect((await send("max", "name=x.png")).code).toBe(200);
  expect((await send("max", "name=x.png")).code).toBe(400);
  for (const s of await list("max")) await call("max", "DELETE", `/suggestions/${s.id}`);
});

it("approves many as one change, and says no to many", async () => {
  const png = await sharp({ create: { width: 12, height: 10, channels: 3, background: "#228844" } }).png().toBuffer();
  const send = async () => (await server.inject({ method: "POST", url: "/t/fam/api/suggestions/photo?personId=p8&name=x.png", headers: { cookie: cookies.lo, "content-type": "application/octet-stream" }, payload: png })).json().id as string;
  const version = async () => (await call("vi", "GET", "/tree")).body.version as number, media = async () => (await call("vi", "GET", "/media-list")).body.length as number, had = await media();
  const ids = [await suggest("lo", { personId: "p8", kind: "death", deathDate: "3 Mar 1991" }), await send(), await send(), await suggest("lo", { personId: "p9", kind: "name", given: "Zeno" })], hand = await suggest("lo", { kind: "other", text: "Hm" });
  const states = async () => { const all = await list("vi"); return ids.map((id) => all.find((s) => s.id === id)!.state); };
  for (const what of ["plan", "approve", "no"]) expect((await call("lo", "POST", `/suggestions/${what}`, { ids })).code).toBe(403);
  const before = await version(), plan = (await call("vi", "POST", "/suggestions/plan", { ids: [...ids, hand] })).body;
  expect(plan).toMatchObject({ version: before, ready: ids.map((id) => ({ id })), look: [{ id: hand }] }); expect(await version()).toBe(before); expect(await media()).toBe(had);
  // only what was looked at, with the tree as it was
  expect((await call("vi", "POST", "/suggestions/approve", { ids, version: before - 1 })).code).toBe(400); expect((await call("vi", "POST", "/suggestions/approve", { ids: [...ids, hand], version: before })).code).toBe(400);
  expect((await call("vi", "POST", "/suggestions/approve", { ids: [], version: before })).code).toBe(400); expect(await media()).toBe(had); expect(await states()).toEqual(["open", "open", "open", "open"]);
  expect((await call("vi", "POST", "/suggestions/approve", { ids, version: before })).body).toMatchObject({ changed: true, label: "Approved 4 suggestions by Lo" });
  expect(await media()).toBe(had + 1); expect(await states()).toEqual(["yes", "yes", "yes", "yes"]);
  expect((await call("vi", "GET", "/history")).body.entries[0].label).toBe("Approved 4 suggestions by Lo");
  // undone and redone together
  await call("vi", "POST", "/undo"); expect(await states()).toEqual(["open", "open", "open", "open"]); expect(await media()).toBe(had);
  await call("vi", "POST", "/redo"); expect(await states()).toEqual(["yes", "yes", "yes", "yes"]); await call("vi", "POST", "/undo");
  expect((await call("vi", "POST", "/suggestions/no", { ids: [ids[0], "none"] })).code).toBe(400); expect((await states())[0]).toBe("open"); // all or none
  expect((await call("vi", "POST", "/suggestions/no", { ids: [...ids, hand], text: "Not sure" })).code).toBe(200);
  expect(await states()).toEqual(["no", "no", "no", "no"]); expect((await list("lo"))[0]).toMatchObject({ state: "no", answer: { by: "Vi", text: "Not sure" } });
  for (const bad of [undefined, "x", [1], Array.from({ length: 501 }, () => "x")]) expect((await call("vi", "POST", "/suggestions/plan", { ids: bad })).code).toBe(400);
});

it("refuses nonsense, and more than anyone could answer", async () => {
  for (const bad of [{ kind: "other" }, { kind: "name", given: "x", personId: "nobody" }, { kind: "zzz" }]) expect((await call("lo", "POST", "/suggestions", { personId: "p1", ...bad })).code).toBe(400);
  expect((await call("vi", "PUT", "/suggestions/none", { state: "yes" })).code).toBe(400);
  expect((await call("vi", "PUT", "/suggestions/none", { state: "x" })).code).toBe(400);
  for (let i = 0; i < 100; i++) await suggest("max", { kind: "other", text: `${i}` });
  expect((await call("max", "POST", "/suggestions", { personId: "p1", kind: "other", text: "one more" })).code).toBe(400);
});
