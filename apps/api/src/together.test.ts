// Two editors, an owner and a viewer in one tree at the same time.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { Accounts } from "./accounts/accounts";
import { buildServer } from "./server";
import { Trees } from "./trees";

const root = mkdtempSync(join(tmpdir(), "atavus-together-")), PASSWORD = "a made-up password";
let trees: Trees, accounts: Accounts, server: FastifyInstance, id: string;
const cookies: Record<string, string> = {};
const call = async (who: string, method: "GET" | "POST", url: string, payload?: object, page = `page-${who}`) => {
  const r = await server.inject({ method, url, headers: { cookie: cookies[who]!, "x-atavus-page": page }, ...(payload && { payload }) });
  return { code: r.statusCode, body: r.json() }; // eslint-disable-line
};
const edit = (who: string, command: object, more: object = {}, page?: string) => call(who, "POST", `/t/${id}/api/edit`, { command, ...more }, page);
const name = (personId: string, given: string) => ({ cmd: "person.update", personId, names: [{ index: 0, given, surnames: [{ name: "Hartwell" }] }] });
const sex = (personId: string, s: string) => ({ cmd: "person.update", personId, sex: s });
const last = async (who: string) => (await call(who, "GET", `/api/trees/${id}/last-change`)).body;
const version = async () => (await call("ada", "GET", `/t/${id}/api/tree`)).body.version as number;
const person = async (p: string) => { const x = (await call("ada", "GET", `/t/${id}/api/persons/${p}`)).body; return [x.names[0].input.given, x.sex]; };
const undo = (who: string, body?: object) => call(who, "POST", `/t/${id}/api/undo`, body);

beforeAll(async () => {
  trees = new Trees({ folder: join(root, "trees") }); accounts = new Accounts(join(root, "accounts.sqlite")); server = await buildServer(trees, { accounts });
  id = await trees.createExample();
  await accounts.setUp({ name: "Ada", username: "ada", password: PASSWORD });
  for (const [n, role] of [["bo", "editor"], ["cy", "editor"], ["vi", "viewer"]] as const) { const { token } = accounts.invite(n, "Ada", false, { [id]: role }); await accounts.accept(token, { name: n, username: n, password: PASSWORD }); }
  for (const n of ["ada", "bo", "cy", "vi"]) cookies[n] = `atavus_session=${accounts.signIn(accounts.byUsername(n)!.id)}`;
});
afterAll(async () => { await server.close(); await trees.close(); accounts.close(); rmSync(root, { recursive: true, force: true }); });

describe("two editors in one tree", () => {
  it("hear of each other's changes; a viewer only hears that there was one", async () => {
    const base = await version(), r = await edit("bo", name("p1", "Edwin"), { base });
    expect(r.body.version).toBeGreaterThan(base);
    expect(await last("cy")).toEqual({ version: r.body.version, page: "page-bo", by: "bo", label: "Changed name of Edwin Hartwell", kind: "edit", suggestions: 0 });
    expect(await last("vi")).toEqual({ version: r.body.version });
  });
  it("are asked when both changed the same thing, and only then", async () => {
    const base = await version();
    await edit("bo", name("p2", "Clare"), { base });
    const r = await edit("cy", name("p2", "Klara"), { base });
    expect(r.code).toBe(409);
    expect(r.body.conflict).toMatchObject({ by: "bo", rows: [{ what: "Name", theirs: "Clare Hartwell", mine: "Klara Hartwell" }], removing: false });
    expect((await person("p2"))[0]).toBe("Clare");
    expect((await edit("cy", sex("p2", "X"), { base })).code).toBe(200); // something else about the same person
    expect((await edit("bo", name("p2", "Clara"), { base })).code).toBe(200); // your own changes are no one else's
    expect((await edit("bo", name("p2", "Cla"), { base }, "another-tab")).code).toBe(409); // but another tab is
    expect((await edit("cy", name("p2", "Klara"), { base: r.body.conflict.version, force: true })).code).toBe(200);
    expect(await person("p2")).toEqual(["Klara", "X"]);
  });
  it("undo their own, and an owner anyone's", async () => {
    await edit("bo", name("p5", "Bo made this")); await edit("cy", sex("p5", "X")); await edit("cy", sex("p6", "X"));
    expect((await undo("bo")).body.label).toContain("Bo made this");
    expect(await person("p5")).toEqual(["Arthur", "X"]);
    const h = (await call("bo", "GET", `/t/${id}/api/history`)).body, cys = h.entries.find((e: { by: string; undone: boolean }) => e.by === "cy" && !e.undone);
    expect(cys).toMatchObject({ mine: false, may: false }); expect(h.redo).toContain("Bo made this");
    expect((await undo("bo", { seq: cys.seq })).body.error).toContain("Only an owner");
    expect((await call("cy", "POST", `/t/${id}/api/redo`)).code).toBe(409); // cy has undone nothing
    expect((await undo("ada", { seq: cys.seq })).code).toBe(200);
    expect(await person("p6")).toEqual(["Beatrice", "F"]);
    expect((await call("bo", "POST", `/t/${id}/api/redo`)).body.label).toContain("Bo made this"); // cy's changes meanwhile did not lose it
    expect(await person("p5")).toEqual(["Bo made this", "X"]);
  });
  it("can't undo what someone else has changed again", async () => {
    await edit("bo", name("p8", "First")); await edit("cy", name("p8", "Second"));
    const r = await undo("bo");
    expect(r.code).toBe(409); expect(r.body.error).toMatch(/cy has changed the same thing since/);
    expect((await person("p8"))[0]).toBe("Second");
  });
  it("still knows what others changed when the tree was closed meanwhile", async () => {
    const base = await version();
    await edit("bo", name("p9", "Before"));
    const { tree, done } = await trees.use(id); done(); void tree;
    trees.tidy(Date.now() + 1e9);
    while (trees.isOpen(id)) await new Promise((r) => setTimeout(r, 20));
    expect((await last("cy")).version).toBeUndefined(); // asking does not open it
    expect(await version()).toBeGreaterThan(base);
    expect((await edit("cy", name("p9", "After"), { base })).code).toBe(409);
    expect((await edit("bo", name("p9", "After"), { base })).code).toBe(200);
  });
});
