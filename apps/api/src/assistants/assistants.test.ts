// An AI app with a key: what it can ask, what it can't, how it connects, and the extension for Claude Desktop.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { exampleTree, type Profile } from "@atavus/model";
import { closeTree, openTree, saveTree } from "@atavus/store";
import { Accounts } from "../accounts/accounts";
import { buildServer } from "../server";
import type { SuggestionRow } from "../tree-state";
import { Trees } from "../trees";
import { extension, extensionFiles, plainName } from "./extension";
import { INSTRUCTIONS } from "./guide";
import { Assistants } from "./keys";

const root = mkdtempSync(join(tmpdir(), "atavus-assist-")), folder = join(root, "trees");
let trees: Trees, assistants: Assistants, open: FastifyInstance, closed: FastifyInstance, accounts: Accounts;
const keys: Record<string, string> = {};
beforeAll(async () => {
  for (const id of ["fam", "other"]) {
    const dir = join(folder, id), t = exampleTree(); mkdirSync(dir, { recursive: true });
    t.notes.set("n2", { id: "n2", type: "general", text: "Emigrated? See the census", format: "plain" } as never); t.persons.get("p1")!.noteIds.push("n2");
    t.notes.set("n3", { id: "n3", type: "general", text: "Quarrel over the will", format: "plain", private: true } as never); t.persons.get("p1")!.noteIds.push("n3");
    t.sources.set("s1", { id: "s1", title: "Parish register of Whitby", repositoryRefs: [], noteIds: [], mediaRefs: [] } as never);
    t.citations.set("c1", { id: "c1", sourceId: "s1", page: "p. 14", noteIds: [], mediaRefs: [] } as never); t.events.get(t.persons.get("p1")!.eventRefs[0]!.eventId)!.citationIds.push("c1");
    mkdirSync(join(dir, "media", "m1"), { recursive: true });
    for (const [m, who] of [["m1", "p1"], ["m2", "p20"]] as const) { t.media.set(m, { id: m, path: `m1/${m}.png`, originalPath: `${m}.png`, title: `Scan ${m}`, mime: "image/png", noteIds: [], citationIds: [] } as never); t.persons.get(who)!.mediaRefs.push({ mediaId: m }); }
    const store = openTree(dir); saveTree(store, t); closeTree(store);
    for (const m of ["m1", "m2"]) writeFileSync(join(dir, "media", "m1", `${m}.png`), `picture ${m}`);
  }
  trees = new Trees({ folder }); assistants = new Assistants(folder); accounts = new Accounts(join(root, "accounts.sqlite"));
  await accounts.setUp({ name: "Ada", username: "ada", password: "a made-up password" });
  open = await buildServer(trees, { assistants }); closed = await buildServer(trees, { assistants, accounts });
  for (const [k, p] of Object.entries({ both: { suggest: true }, look: {}, all: { suggest: true, living: true } })) keys[k] = assistants.add({ name: `Claude ${k}`, tree: "fam", ...p }).key;
}, 30_000);
afterAll(async () => { await open.close(); await closed.close(); await trees.close(); accounts.close(); rmSync(root, { recursive: true, force: true }); });

type Got = { content: { type: string; text: string; data?: string; mimeType?: string }[]; isError?: boolean };
const rpc = (method: string, params: object = {}, id: number | undefined = 1) => ({ jsonrpc: "2.0", ...(id !== undefined && { id }), method, params });
const send = (key: string, payload: object, headers: Record<string, string> = {}, method: "POST" | "GET" | "DELETE" = "POST") => closed.inject({ method, url: "/t/fam/api/mcp", headers: { "x-atavus-key": keys[key] ?? key, accept: "application/json, text/event-stream", ...headers }, ...(method === "POST" && { payload }) });
const ask = async (key: string, name: string, args: object = {}) => { const r = await send(key, rpc("tools/call", { name, arguments: args })), got = r.json().result as Got | undefined; expect(r.statusCode, r.body).toBe(200); return { ok: !!got && !got.isError, text: got?.content[0]!.text ?? r.body, got }; };
const said = async (name: string, args: object = {}) => { const r = await ask("both", name, args); expect(r.ok, r.text).toBe(true); return r.text; };
const refused = async (name: string, args: object = {}) => { const r = await ask("both", name, args); expect(r.ok, r.text).toBe(false); return r.text; };

describe("what an assistant can ask", () => {
  it("tells what there is, and finds people", async () => {
    const all = await said("search_conditions");
    for (const w of ["missing=", "ancestor=", "occupation"]) expect(all).toContain(w);
    for (const w of ["tag=", "todo=", "private=", "filter="]) expect(all).not.toContain(`\n  ${w}`);
    expect(await said("guide")).toContain("Never guess"); expect(INSTRUCTIONS.length).toBeLessThan(2000);
    expect(await said("tree_info")).toMatch(/Example family[\s\S]*Living people are hidden[\s\S]*look and suggest/);
    const find = (name?: string, ...conditions: string[]) => said("find_people", { name, conditions });
    expect(await find("Edmund Hartwel")).toMatch(/^1 person:\n\[p1\] Edmund Hartwell; born 3 Feb 1868, Whitby, England; died/);
    expect(await find("Hartwell", "birth=1895..1900 York")).toMatch(/^1 person:\n\[p6\]/);
    expect(await find(undefined, "ancestor=p11 2", "missing=parents")).toMatch(/^4 people/);
    expect(await find(undefined, "birth=..1870", "not:birth=whitby")).toMatch(/^1 person:\n\[p3\]/);
    expect(await said("find_people", { conditions: "fact=occupation" })).toMatch(/^\d+ people/); // one, not in a list
    expect(await find("Nobody")).toBe("No people found.");
    for (const c of ["tag=x", "zzz=1", "sex=Q", "fact=zebra", "ancestor=nobody", "York"]) await refused("find_people", { conditions: [c] });
    for (const [n, x] of [["find_people", {}], ["find_people", { name: 5, zzz: 1 }], ["find_people", { page: 0, name: "x" }], ["zzz", {}], ["toString", {}], ["person", {}], ["person", { person: "nobody" }], ["note", { note: "nope" }], ["source", { source: "nope" }], ["place", { place: "nope" }], ["view_file", { file: "nope" }], ["send_file", { path: "C:/x.png" }]] as const) await refused(n, x);
  });
  it("tells about someone, with sources, and without what is private", async () => {
    const p = await said("person", { person: "p1" });
    for (const w of ["Birth: 3 Feb 1868, Whitby, England", "{1} Parish register of Whitby; p. 14", "(source s1)", "See the census", "[p2] Clara Penrose", "Child: [p5]", "file m1 (png)", "Shipbuilder"]) expect(p).toContain(w);
    expect(p).not.toContain("Quarrel"); expect((await ask("all", "person", { person: "p1" })).text).not.toContain("Quarrel");
    await refused("note", { note: "n3" }); expect(await said("notes", { words: "quarrel" })).toMatch(/^No notes/);
    expect(await said("ancestors", { person: "p11", generations: 2 })).toMatch(/0 {2}\[p11\][\s\S]*1 {2}\[p5\][\s\S]*2 {2}\[p1\]/);
    expect(await said("descendants", { person: "p1", generations: "1" })).not.toContain("[p11]");
    expect(await said("related", { person: "p1", other: "p11" })).toMatch(/granddaughter|grandchild/);
    expect(await said("source", { source: "s1" })).toMatch(/p\. 14[\s\S]*Birth of Edmund Hartwell \[p1\]/);
    expect(await said("sources", { words: "whitby" })).toContain("source s1"); expect(await said("note", { note: "n2" })).toContain("census");
    expect(await said("places", { words: "york" })).toContain("place york"); expect(await said("place", { place: "york" })).toContain("York, England");
  });
  it("hides the living, unless the key may see them", async () => {
    for (const [n, x] of [["person", { person: "p20" }], ["person", { person: "p16" }], ["descendants", { person: "p12" }], ["related", { person: "p1", other: "p20" }], ["find_people", { conditions: ["birth=1980.."] }]] as const) expect(await said(n, x)).not.toMatch(/Maya|Nora|Castell|1990/);
    expect((await ask("all", "person", { person: "p20" })).text).toContain("Maya");
    const file = (key: string, m: string) => closed.inject({ method: "GET", url: `/t/fam/api/media/${m}/file`, headers: { "x-atavus-key": keys[key]! } });
    expect((await file("both", "m1")).body).toBe("picture m1"); expect((await file("both", "m2")).statusCode).toBe(404); expect((await file("all", "m2")).body).toBe("picture m2");
    expect(await refused("view_file", { file: "m2" })).toContain("no such file");
    await refused("suggest", { person: "p20", kind: "birth", date: "1990", text: "x" });
  });
  it("shows a scan, all of it or a part made larger", async () => {
    const at = join(folder, "fam", "media", "m1", "m1.png"), was = readFileSync(at);
    // left half black, right half white
    writeFileSync(at, await sharp({ create: { width: 4000, height: 2000, channels: 3, background: "#ffffff" } }).composite([{ input: { create: { width: 2000, height: 2000, channels: 3, background: "#000000" } }, left: 0, top: 0 }]).png().toBuffer());
    const view = async (part: object = {}) => { const [text, pic] = (await ask("both", "view_file", { file: "m1", ...part })).got!.content; expect(pic).toMatchObject({ type: "image", mimeType: "image/jpeg" }); const b = Buffer.from(pic!.data!, "base64"); return { text: text!.text, meta: await sharp(b).metadata(), light: (await sharp(b).stats()).channels[0]!.mean }; };
    const all = await view(); expect(all.meta).toMatchObject({ width: 1568, height: 784 }); expect(all.text).toMatch(/Scan m1\. Shown at 39%/); expect(Math.round(all.light)).toBeCloseTo(127, -1);
    const part = await view({ left: 60, top: 10, width: 30, height: 20 }); expect(part.meta).toMatchObject({ width: 1200, height: 400 }); expect(part.light).toBeGreaterThan(250); expect(part.text).toContain("full size");
    expect((await view({ left: 90, width: 100, height: 50 })).meta.width).toBe(400);
    await refused("view_file", { file: "m1", left: 100 }); await refused("view_file", { file: "m1", left: 120 });
    writeFileSync(at, "not a picture"); expect(await refused("view_file", { file: "m1" })).toContain("can't be read"); writeFileSync(at, was);
  });
  it("suggests, and nothing more", async () => {
    const before = (await open.inject("/t/fam/api/tree")).json().version, birth = { person: "p2", kind: "birth", date: "3 may 1871", place: "Truro, England" };
    expect(await said("suggest", { ...birth, text: "Baptisms, Truro, 1871" })).toMatch(/not in the tree[\s\S]*3 May 1871/);
    expect(await refused("suggest", { ...birth, text: "again" })).toContain("already");
    expect(await refused("suggest", birth)).toContain("where this is from");
    expect(await refused("suggest", { ...birth, date: "the day after", text: "x" })).toContain("can't be read");
    for (const bad of [{ kind: "zzz" }, { kind: "birth", given: "Ann" }, { kind: "birth" }, { kind: "relative", given: "Ann" }, { kind: "relative", given: "Ann", as: "aunt" }, { kind: "photo" }, { kind: "constructor" }, {}]) await refused("suggest", { person: "p2", text: "x", ...bad });
    await said("suggest", { person: "p2", kind: "relative", as: "parent", sex: "F", given: "Ann", birth_date: 1845, dead: true, text: "Census 1871" });
    expect((await open.inject("/t/fam/api/tree")).json().version).toBe(before);
    // the owner sees it, also where nobody signs in
    const all = (await open.inject("/t/fam/api/suggestions")).json() as { id: string }[];
    expect(all).toMatchObject([{ kind: "relative", birthDate: "1845", dead: true, by: { name: "Claude both" } }, { kind: "birth", birthDate: "3 may 1871" }]);
    await open.inject({ method: "PUT", url: `/t/fam/api/suggestions/${all[1]!.id}`, payload: { state: "no", text: "Wrong Clara" } });
    expect(await said("suggestions")).toMatch(/waiting: relative[\s\S]*not used \(“Wrong Clara”\)/);
    expect((await ask("all", "suggestions")).text).toMatch(/^No suggestions/); // another key's are not its own
    expect((await ask("all", "take_back", { suggestion: all[0]!.id })).ok).toBe(false); await said("take_back", { suggestion: all[0]!.id });
    expect((await ask("look", "suggest", { person: "p2", kind: "birth", date: "1871", text: "x" })).text).toContain("only for looking");
  });
});

describe("the connection", () => {
  const NEW = "2026-07-28", meta = (v = NEW) => ({ _meta: { "io.modelcontextprotocol/protocolVersion": v, "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } });
  const modern = (method: string, params: object = {}, headers: object = {}) => send("both", rpc(method, { ...params, ...meta() }), { "mcp-protocol-version": NEW, "mcp-method": method, ...headers });
  it("greets apps of before", async () => {
    const hi = async (v: string) => (await send("both", rpc("initialize", { protocolVersion: v, capabilities: {}, clientInfo: { name: "t", version: "1" } }))).json().result;
    expect(await hi("2025-06-18")).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "atavus" }, instructions: INSTRUCTIONS });
    expect((await hi("2099-01-01")).protocolVersion).toBe("2025-11-25"); expect((await hi(NEW)).protocolVersion).toBe("2025-11-25");
    const told = await send("both", { jsonrpc: "2.0", method: "notifications/initialized" }, { "mcp-protocol-version": "2025-06-18" }); expect(told.statusCode).toBe(202); expect(told.body).toBe("");
    const list = (await send("both", rpc("tools/list"), { "mcp-protocol-version": "2025-06-18" })).json().result; expect(list.resultType).toBeUndefined(); expect(list.tools.length).toBeGreaterThan(15);
    expect((await send("both", rpc("ping"))).json().result).toEqual({}); expect((await send("both", rpc("prompts/list"))).json().error.code).toBe(-32601);
    for (const m of ["GET", "DELETE"] as const) { const r = await send("both", {}, {}, m); expect(r.statusCode).toBe(405); expect(r.headers.allow).toBe("POST"); }
    for (const bad of [[rpc("ping")], { hello: 1 }]) expect((await send("both", bad)).statusCode).toBe(400);
  });
  it("speaks the newest, and says so when it doesn't", async () => {
    expect((await modern("server/discover")).json().result).toMatchObject({ resultType: "complete", supportedVersions: expect.arrayContaining([NEW]), capabilities: { tools: {} }, instructions: INSTRUCTIONS, cacheScope: "private", ttlMs: expect.any(Number), _meta: { "io.modelcontextprotocol/serverInfo": { name: "atavus" } } });
    expect((await modern("tools/list")).json().result).toMatchObject({ resultType: "complete", ttlMs: expect.any(Number) });
    const call = { name: "tree_info", arguments: {} };
    for (const name of ["tree_info", `=?base64?${Buffer.from("tree_info").toString("base64")}?=`]) expect((await modern("tools/call", call, { "mcp-name": name })).json().result).toMatchObject({ resultType: "complete", content: [{ type: "text" }] });
    for (const h of [{ "mcp-name": "suggest" }, { "mcp-method": "ping" }, { "mcp-protocol-version": "2025-11-25" }]) { const r = await modern("tools/call", call, { "mcp-name": "tree_info", ...h }); expect(r.statusCode).toBe(400); expect(r.json().error.code).toBe(-32020); }
    const other = await send("both", rpc("server/discover", meta("2030-01-01")), { "mcp-protocol-version": "2030-01-01", "mcp-method": "server/discover" });
    expect(other.statusCode).toBe(400); expect(other.json().error).toMatchObject({ code: -32022, data: { requested: "2030-01-01" } });
    expect((await modern("zzz")).statusCode).toBe(404); expect((await modern("tools/call", { name: "zzz" }, { "mcp-name": "zzz" })).json().error.code).toBe(-32602);
  });
  it("lists only what the key may do", async () => {
    const list = async (key: string, h = {}) => (await send(key, rpc("tools/list"), h)).json().result.tools as { name: string; annotations: { readOnlyHint: boolean }; inputSchema: { required?: string[]; properties: object } }[];
    const names = async (key: string, h = {}) => (await list(key, h)).map((t) => t.name);
    expect(await names("both")).toEqual(expect.arrayContaining(["suggest", "file_commands", "guide"])); expect(await names("both")).not.toContain("send_file");
    expect(await names("both", { "x-atavus-extension": "1" })).toEqual(expect.arrayContaining(["suggest", "send_file"])); expect(await names("both", { "x-atavus-extension": "1" })).not.toContain("file_commands");
    for (const n of ["suggest", "take_back", "suggestions", "send_file"]) expect(await names("look", { "x-atavus-extension": "1" })).not.toContain(n);
    expect((await list("both")).filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)).toEqual(["suggest", "take_back"]);
    for (const t of await list("both")) for (const k of t.inputSchema.required ?? []) expect(t.inputSchema.properties).toHaveProperty(k);
  });
  it("takes the key as a token too, and no other website", async () => {
    const as = (headers: Record<string, string>) => closed.inject({ method: "POST", url: "/t/fam/api/mcp", headers, payload: rpc("ping") });
    expect((await as({ authorization: `Bearer ${keys.both!}` })).statusCode).toBe(200); expect((await as({ authorization: "Bearer other" })).statusCode).toBe(401);
    expect((await as({ "x-atavus-key": keys.both!, origin: "https://example.org" })).statusCode).toBe(403);
  });
  it("gives a ticket that is only for files, for a while", async () => {
    const text = await said("file_commands"), ticket = /x-atavus-key: (atavus_files_\S+)"/.exec(text)![1]!; expect(text).not.toContain(keys.both!); expect(text).toMatch(/"http:\/\/\S+\/t\/fam\/api\/mcp\/file\?name=NAME"/);
    const go = async (method: "GET" | "POST", url: string) => (await closed.inject({ method, url, headers: { "x-atavus-key": ticket, "content-type": "application/octet-stream" }, ...(method === "POST" && { payload: "x" }) })).statusCode;
    expect(await go("GET", "/t/fam/api/media/m1/file")).toBe(200); expect(await go("POST", "/t/fam/api/mcp/file?name=x.png")).toBe(400); // let in, but no picture
    expect(await go("POST", "/t/fam/api/mcp")).toBe(403); expect(await go("GET", "/t/fam/api/graph")).toBe(403); expect(await go("GET", "/t/other/api/media/m1/file")).toBe(404); expect(await go("GET", "/api/trees")).toBe(403);
    expect(assistants.let(ticket, Date.now() + 14 * 60_000)?.may).toBe("files"); expect(assistants.let(ticket, Date.now() + 16 * 60_000)).toBeUndefined();
    const { key, it: gone } = assistants.add({ name: "Gone", tree: "fam" }), t2 = assistants.ticket(gone.id); assistants.remove(gone.id); expect(assistants.let(t2)).toBeUndefined(); expect(assistants.let(key)).toBeUndefined();
    expect((await ask("look", "file_commands")).text).not.toContain("mcp/file");
  });
});

it("a key opens its own tree and nothing else, with or without logins", async () => {
  for (const server of [open, closed]) {
    const go = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, key = keys.all!) => (await server.inject({ method, url, headers: { "x-atavus-key": key }, ...(method !== "GET" && { payload: {} }) })).statusCode;
    for (const [m, u] of [["GET", "/api/trees"], ["GET", "/api/assistants"], ["POST", "/api/assistants"], ["GET", "/api/users"], ["POST", "/api/login"], ["DELETE", "/api/trees/fam"], ["GET", "/api/work"], ["GET", "/t/fam/api/graph"], ["GET", "/t/fam/api/tree"], ["POST", "/t/fam/api/edit"], ["POST", "/t/fam/api/undo"], ["POST", "/t/fam/api/export"],
      ["GET", "/t/fam/api/suggestions"], ["PUT", "/t/fam/api/settings"], ["GET", "/t/fam/api/backups"], ["GET", "/t/fam/api/media/m1"]] as const) expect(await go(m, u), `${m} ${u}`).toBe(403);
    expect(await go("POST", "/t/other/api/mcp")).toBe(404); expect(await go("POST", "/t/none/api/mcp")).toBe(404);
    expect(await go("POST", "/t/fam/api/mcp", "atavus_wrong")).toBe(401); expect(await go("GET", "/api/trees", "")).toBe(401);
    // people have no use for it
    expect((await server.inject({ method: "POST", url: "/t/fam/api/mcp", payload: {} })).statusCode).toBe(server === open ? 403 : 401);
  }
  const cookie = `atavus_session=${accounts.signIn(accounts.byUsername("ada")!.id)}`;
  expect((await closed.inject({ method: "GET", url: "/api/assistants" })).statusCode).toBe(401);
  // a key is not made more by whoever is signed in beside it
  expect((await closed.inject({ method: "GET", url: "/api/trees", headers: { cookie, "x-atavus-key": keys.all! } })).statusCode).toBe(403);
  expect((await closed.inject({ method: "POST", url: "/t/fam/api/mcp", headers: { cookie }, payload: rpc("ping") })).statusCode).toBe(403);
  const list = (await closed.inject({ method: "GET", url: "/api/assistants", headers: { cookie } }));
  expect(list.json()).toHaveLength(3); expect(list.body).not.toMatch(/hash|atavus_/);
});

it("is given once, kept without the key itself, and taken back", async () => {
  const make = (payload: object) => open.inject({ method: "POST", url: "/api/assistants", payload });
  for (const bad of [{ name: "", tree: "fam", address: "http://x" }, { name: "A", tree: "none", address: "http://x" }, { name: "A", tree: "fam", address: "x" }, { name: "A", tree: "fam", address: "file:///x" }, { name: "A", tree: "fam", address: "http://a:b@x" }]) expect((await make(bad)).statusCode).toBe(400);
  const r = await make({ name: "Codex", tree: "fam", suggest: true, address: "http://127.0.0.1:5181/anything" });
  expect(r.json()).toMatchObject({ name: "Codex", address: "http://127.0.0.1:5181/t/fam/api/mcp", called: "atavus-fam" }); expect(assistants.find(r.json().key)?.name).toBe("Codex");
  const file = await open.inject({ method: "POST", url: "/api/assistants/extension", payload: { key: r.json().key, address: r.json().address } }); expect(file.rawPayload.subarray(0, 2).toString()).toBe("PK");
  expect((await open.inject({ method: "POST", url: "/api/assistants/extension", payload: { key: "atavus_no", address: "http://x" } })).statusCode).toBe(400);
  const made = assistants.list()[0]!; expect(made).toMatchObject({ name: "Codex", tree: "fam", suggest: true, living: false });
  const { key, it: it2 } = assistants.add({ name: "Later", tree: "other" });
  expect(readFileSync(join(folder, "assistants.json"), "utf8")).not.toContain(key);
  expect(new Assistants(folder).who(key)?.name).toBe("Later"); // after a new start
  await open.inject({ method: "DELETE", url: `/api/assistants/${made.id}` }); expect(assistants.list().some((k) => k.id === made.id)).toBe(false);
  assistants.forgetTree("other"); expect(assistants.who(key)).toBeUndefined(); void it2;
});

it("suggests with the source and a scan, which one yes puts in the tree", async () => {
  const png = await sharp({ create: { width: 30, height: 40, channels: 3, background: "#ddccaa" } }).png().toBuffer();
  const upload = async (key: string, name = "scan.png", payload = png) => { const r = await closed.inject({ method: "POST", url: `/t/fam/api/mcp/file?name=${name}`, headers: { "x-atavus-key": keys[key]!, "content-type": "application/octet-stream" }, payload }); return { code: r.statusCode, text: r.body, id: /suggest: (\S+)/.exec(r.body)?.[1] ?? "" }; };
  const rows = async () => (await open.inject("/t/fam/api/suggestions")).json() as SuggestionRow[];
  const post = async (url: string, payload: object) => (await open.inject({ method: "POST", url: `/t/fam/api${url}`, payload })).json() as { changed?: boolean; mediaId?: string; label?: string; error?: string };
  const { id: file } = await upload("both"); expect(file).toBeTruthy();
  expect((await upload("look")).code).toBe(400); expect((await upload("both", "a.svg")).code).toBe(400); expect((await upload("both", "a.png", Buffer.from("no"))).code).toBe(400);
  expect((await open.inject({ method: "POST", url: "/t/fam/api/mcp/file?name=a.png", headers: { "content-type": "application/octet-stream" }, payload: png })).statusCode).toBe(403);
  const from = { source: "Baptisms, Truro", page: "p. 9", url: "https://example.org/9", recorded: "12 May 1871", sure: "high", says: "Born 3 May" };
  // no text is needed beside a source
  expect(await said("suggest", { person: "p2", kind: "birth", date: "3 May 1871", ...from, file })).toMatch(/source and the file go along[\s\S]*12 May 1871/);
  expect(await refused("suggest", { person: "p2", kind: "birth", date: "3 May 1871", ...from, file })).toContain("already");
  await said("suggest", { person: "p2", kind: "relative", as: "sibling", sex: "F", given: "Ann", birth_date: "1873", source: "Baptisms, Truro", file });
  const x = "x", b = { kind: "birth", date: "1871" };
  for (const bad of [{ ...b, page: "p. 9", text: x }, { ...b, source: x, sure: "maybe" }, { ...b, source: x, recorded: "the day after" }, { ...b, source: x, file: "nothing" }, { ...b, source: x, url: "ftp://x" },
    { kind: "other", text: x, file }, { kind: "other", text: x, source: x }, { kind: "source", source: x, fact: "nothing" }, { kind: "source", text: x }, { kind: "photo", text: x }]) await refused("suggest", { person: "p2", ...bad });
  expect((await ask("all", "suggest", { person: "p2", ...b, source: x, file })).ok).toBe(false); // another key's file
  expect(await refused("suggest", { person: "p2", kind: "source", source: x, file: "m2" })).toContain("no such file"); // a photo of someone who is hidden
  const [ann, birth] = await rows(); expect(birth).toMatchObject({ source: { title: "Baptisms, Truro", url: "https://example.org/9", confidence: 3 }, file: { name: "scan.png" } });
  expect((await open.inject(`/t/fam/api/suggestions/${birth!.id}/photo?file`)).rawPayload.equals(png)).toBe(true);

  const media = async () => ((await open.inject("/t/fam/api/media-list")).json() as { id: string }[]).map((m) => m.id), before = await media();
  const cites = [{ source: { title: "Baptisms, Truro" }, page: "p. 9", reuse: true }], person = async (id: string) => (await open.inject(`/t/fam/api/persons/${id}`)).json() as Profile;
  const e = (await person("p2")).events.find((x) => x.type === "birth")!;
  expect(await post("/edit", { command: { cmd: "event.save", owner: { kind: "person", id: "p2" }, type: "birth", eventId: e.id, date: "nonsense", place: { id: "none" } }, suggestion: birth!.id, scan: { cites } })).toHaveProperty("error");
  expect(await media()).toEqual(before);
  expect(await post("/edit", { command: { cmd: "event.save", owner: { kind: "person", id: "p2" }, type: "birth", eventId: e.id, date: "3 May 1871", cites }, suggestion: birth!.id, scan: { title: "Baptism", cites } })).toMatchObject({ changed: true });
  const added = (await media()).filter((m) => !before.includes(m)); expect(added).toHaveLength(1);
  const clara = await person("p2"); expect(clara.media.map((m) => m.title)).toContain("Baptism"); expect(clara.sources.filter((x) => x.title === "Baptisms, Truro")).toHaveLength(1);
  // the same scan again is the same photo
  await post("/edit", { command: { cmd: "person.add", person: { given: "Ann", sex: "F", birthDate: "1873", cites }, relative: { personId: "p2", as: "sibling" } }, suggestion: ann!.id, scan: { cites } });
  expect(await media()).toHaveLength(before.length + 1); expect((await rows()).slice(0, 2).map((s) => s.state)).toEqual(["yes", "yes"]);

  // a source for what is there, with a scan of the tree itself; and a picture
  const text = await said("person", { person: "p1" }), fact = /Birth: .*\(fact (\S+)\)/.exec(text)![1]!;
  await said("suggest", { person: "p1", kind: "source", fact, source: "s1", page: "p. 15", file: "m1" }); await said("suggest", { person: "p1", kind: "source", fact: "name", source: "s1" });
  await said("suggest", { person: "p1", kind: "photo", title: "At the yard", source: "Album", file });
  const [photo, , forBirth] = await rows(); expect(forBirth).toMatchObject({ sourceTitle: "Parish register of Whitby", factLabel: "Birth", file: { mediaId: "m1" } });
  expect((await open.inject(`/t/fam/api/suggestions/${forBirth!.id}/photo?file`)).body).toBe("picture m1");
  expect(await post(`/suggestions/${photo!.id}/photo`, { title: "At the yard", cites: [{ source: { title: "Album" }, reuse: true }] })).toMatchObject({ changed: true, mediaId: added[0] });
  await said("take_back", { suggestion: forBirth!.id }); expect(existsSync(join(folder, "fam", "media", "m1", "m1.png"))).toBe(true);
});

it("is called something every app takes, whatever the tree is called", () => {
  for (const [tree, name] of [["fam", "atavus-fam"], ["blåbær-ødegård", "atavus-blabaer-odegard"], ["müller-o'brien", "atavus-muller-o-brien"], ["a-very-long-name-of-a-family", "atavus-a-very-long-name-of"]] as const) expect(plainName(tree)).toBe(name);
  for (const tree of ["семья", "家族", "x"]) expect(plainName(tree)).toMatch(/^atavus-[0-9a-f]{6}$/);
  expect(plainName("家族")).not.toBe(plainName("家谱"));
});

describe("the extension for Claude Desktop", () => {
  const dir = join(root, "with space");
  const put = async (address: string, suggest = true) => { for (const [n, body] of await extensionFiles({ id: "fam", tree: "Example family", suggest, address, key: keys.both! }, join(import.meta.dirname, "../../../web/public"))) { mkdirSync(dirname(join(dir, n)), { recursive: true }); writeFileSync(join(dir, n), body); } };
  /** Starts it as the app does, sends lines, and gives the answers by id once it has ended. */
  const talk = (...lines: (object | string)[]) => new Promise<Map<unknown, { result?: Got & Record<string, unknown>; error?: { code: number; message: string } }>>((ok) => {
    const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")).server.mcp_config as { command: string; args: string[] };
    const p = spawn(process.execPath, m.args.map((x) => x.replace("${__dirname}", dir)), { cwd: root }); let out = "";
    p.stdout.setEncoding("utf8").on("data", (d: string) => { out += d; }); p.on("close", () => ok(new Map(out.trim().split("\n").filter(Boolean).map((l) => { const x = JSON.parse(l); return [x.id, x]; }))));
    p.stdin.end(lines.map((l) => `${typeof l === "string" ? l : JSON.stringify(l)}\n`).join(""));
  });
  const hi = rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } }, 1), call = (id: number, name: string, args: object = {}) => rpc("tools/call", { name, arguments: args }, id);
  it("passes on what is asked, and sends a scan from the disk", async () => {
    await put(`${await open.listen({ port: 0, host: "127.0.0.1" })}/t/fam/api/mcp`);
    expect(JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"))).toMatchObject({ manifest_version: "0.3", name: "atavus-fam", icon: "icon.png", author: { name: "Atavus" } }); expect((await extension({ id: "fam", tree: "T", suggest: true, address: "x", key: "x" })).subarray(0, 2).toString()).toBe("PK");
    const scan = join(root, "my scan é.png"), text = join(root, "private.txt"); writeFileSync(text, "x"); writeFileSync(scan, await sharp({ create: { width: 9, height: 9, channels: 3, background: "#123456" } }).png().toBuffer());
    const got = await talk(hi, { jsonrpc: "2.0", method: "notifications/initialized" }, rpc("tools/list", {}, 2), call(3, "find_people", { name: "Hélène" }), call(4, "send_file", { path: scan }), call(5, "send_file", { path: text }), call(6, "send_file", { path: "scan.png" }), call(7, "person", { person: "nobody" }), call(8, "send_file", { path: join(root, "none.png") }), "not json",
      rpc("tools/call", { name: "tree_info", arguments: {}, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } }, 9));
    expect(got.get(1)!.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "atavus" } }); expect(JSON.stringify(got.get(2))).toContain("send_file"); expect(got.get(3)!.result!.content[0]!.text).toContain("Hélène Laurier");
    expect(got.get(4)!.result!.content[0]!.text).toMatch(/Sent my scan é\.png\. .*: [\w-]{36}$/);
    for (const [i, w] of [[5, "Only pictures"], [6, "whole path"], [7, "Nobody here"], [8, "can't be read"]] as const) { expect(got.get(i)!.result!.isError).toBe(true); expect(got.get(i)!.result!.content[0]!.text).toContain(w); }
    expect(got.get(null)!.error!.code).toBe(-32700); expect(got.get(9)!.result).toMatchObject({ resultType: "complete" }); expect(got.size).toBe(10);
  });
  it("starts while Atavus is closed, and says so when asked", async () => {
    await put("http://127.0.0.1:9/t/fam/api/mcp");
    const got = await talk(hi, rpc("tools/list", {}, 2), call(3, "tree_info"), rpc("ping", {}, 4), rpc("zzz", {}, 5));
    expect(got.get(1)!.result).toMatchObject({ protocolVersion: "2025-06-18", instructions: INSTRUCTIONS }); expect(JSON.stringify(got.get(2)!.result)).toContain("find_people");
    expect(got.get(3)!.result).toMatchObject({ isError: true }); expect(got.get(3)!.result!.content[0]!.text).toContain("whether it is open"); expect(got.get(4)!.result).toEqual({}); expect(got.get(5)!.error).toBeTruthy();
  });
});
