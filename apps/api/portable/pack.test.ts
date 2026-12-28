// The server put together into a few files, as Docker and the .exe run it: that
// it starts from there, and finds its threads and all that lies beside it.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
// @ts-expect-error: a script without types
import { pack } from "./pack.mjs";

const root = mkdtempSync(join(tmpdir(), "atavus-packed-")), app = join(root, "app");
let server: ChildProcess, url = "", log = "";
beforeAll(async () => {
  await pack(app, { accounts: true, site: false });
  const port = await new Promise<number>((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); }); });
  url = `http://127.0.0.1:${port}`;
  // nothing of where the tests run: only what a new container has
  server = spawn(process.execPath, ["server.mjs"], { cwd: app, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: root, TMPDIR: root, HOST: "127.0.0.1", PORT: String(port), ATAVUS_TREES: join(root, "data/trees"), ATAVUS_LOGIN: "off", ATAVUS_URL: url } });
  for (const s of [server.stdout!, server.stderr!]) s.on("data", (d) => (log += d));
  for (let i = 0; ; i++) { if (await fetch(`${url}/api/health`).then((r) => r.ok, () => false)) return; if (i > 150 || server.exitCode !== null) throw new Error(`It did not start:\n${log}`); await new Promise((ok) => setTimeout(ok, 100)); }
}, 60_000);
afterAll(async () => {
  if (server?.exitCode === null) { const gone = new Promise((ok) => server.once("exit", ok)); server.kill(); await gone; }
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it("runs by itself, with its threads", async () => {
  expect(existsSync(join(app, "src")) || existsSync(join(app, "node_modules/tsx"))).toBe(false);
  const { id } = await (await fetch(`${url}/api/trees`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ example: true }) })).json() as { id: string };
  const get = (path: string) => fetch(`${url}/t/${id}/api/${path}`);
  expect(((await (await fetch(`${url}/api/languages`)).json()) as { list: unknown[] }).list.length).toBeGreaterThan(5);
  // a report, with Word; a chart, made in a thread; one to share, with the viewer in it
  const word = await get("reports/person-report/word?person=p20");
  expect([word.status, Buffer.from(await word.arrayBuffer()).subarray(0, 2).toString()]).toEqual([200, "PK"]);
  const pdf = await get("charts/chart.pdf?person=p20");
  expect([pdf.status, Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()], log).toEqual([200, "%PDF-"]);
  const page = await get("charts/chart.html?person=p20");
  expect([page.status, (await page.text()).includes("<script")]).toEqual([200, true]);
  // a file that comes in, read in a thread of its own
  const ged = "0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Ann /Example/\n1 SEX F\n0 TRLR\n";
  expect((await fetch(`${url}/api/import?file=small.ged&name=Small`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: ged })).status).toBe(200);
  let how: { tree?: string; error?: string } = {};
  for (let i = 0; i < 100 && !how.tree && !how.error; i++) { await new Promise((ok) => setTimeout(ok, 100)); how = await (await fetch(`${url}/api/import`)).json() as typeof how; }
  expect(how.error).toBeUndefined();
  expect(((await (await fetch(`${url}/t/${how.tree}/api/tree`)).json()) as { people?: number })).toBeTruthy();
  expect(log).not.toMatch(/"level":[56]0/);
}, 30_000);

it("has what an owner runs on the server itself", async () => {
  const said = await new Promise<string>((ok) => { let out = ""; const p = spawn(process.execPath, ["restore.mjs"], { cwd: app, env: { ...process.env, ATAVUS_ACCOUNTS: join(root, "accounts.sqlite") } }); p.stdout.on("data", (d) => (out += d)); p.on("close", () => ok(out)); });
  expect(said).toContain("There are no backups of the accounts yet.");
});
