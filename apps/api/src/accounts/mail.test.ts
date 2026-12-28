// Telling people by e-mail about suggestions: who, what about, and what not.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { exampleTree } from "@atavus/model";
import { closeTree, openTree, saveTree } from "@atavus/store";
import { buildServer } from "../server";
import { Trees } from "../trees";
import { Accounts } from "./accounts";
import { mailFrom, Notices, type Letter } from "./mail";

const root = mkdtempSync(join(tmpdir(), "atavus-mail-")), PASSWORD = "a made-up password";
let trees: Trees, accounts: Accounts, server: FastifyInstance, notices: Notices, sent: Letter[] = [];
const cookies: Record<string, string> = {};
beforeAll(async () => {
  const dir = join(root, "trees", "fam"); mkdirSync(dir, { recursive: true });
  const store = openTree(dir); saveTree(store, exampleTree()); closeTree(store);
  trees = new Trees({ folder: join(root, "trees") }); accounts = new Accounts(join(root, "accounts.sqlite"));
  server = await buildServer(trees, { accounts, mail: async (l) => sent.push(l), url: "https://family.example.org/" });
  notices = new Notices({ accounts, send: async (l) => sent.push(l), treeName: () => "The example", url: "https://family.example.org/", wait: 1e6 });
  trees.onSuggestion = (t, w, s) => notices.suggestion(t, w, s);
  await accounts.setUp({ name: "Ada", username: "ada", password: PASSWORD });
  for (const [name, role] of [["Vi", "editor"], ["Lo", "viewer"], ["Max", "viewer"]] as const) {
    const { token } = accounts.invite(name, "Ada", false, { fam: role }, true);
    await accounts.accept(token, { name, username: name.toLowerCase(), password: PASSWORD });
  }
  for (const u of ["ada", "vi", "lo", "max"]) cookies[u] = `atavus_session=${accounts.signIn(accounts.byUsername(u)!.id)}`;
}, 30_000);
afterAll(async () => { await server.close(); await trees.close(); accounts.close(); rmSync(root, { recursive: true, force: true }); });

const call = async (as: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) => { const r = await server.inject({ method, url, headers: { cookie: cookies[as] }, ...(payload && { payload }) }); return { code: r.statusCode, body: r.json() }; };
const suggest = async (as: string) => (await call(as, "POST", "/t/fam/api/suggestions", { personId: "p1", kind: "name", given: "Zelda", text: "zqsecret" })).body.id as string;
const flush = async () => { sent = []; await notices.flush(); return sent; };

it("keeps an address, and only a real one", async () => {
  expect((await call("vi", "GET", "/api/me")).body).toMatchObject({ mail: true, user: { notices: true } });
  for (const bad of ["vi", "a@b", "a b@example.org", "a@example.org, b@example.org", "a@example.org\nBcc: b@example.org", "x <a@example.org>"]) expect((await call("vi", "POST", "/api/me/mail", { email: bad, notices: true })).code, bad).toBe(400);
  for (const u of ["ada", "vi", "lo", "max"]) expect((await call(u, "POST", "/api/me/mail", { email: ` ${u}@example.org `, notices: u !== "ada" })).code).toBe(200);
  expect((await call("vi", "GET", "/api/me")).body.user).toMatchObject({ email: "vi@example.org", notices: true });
});

it("tells those who edit, then whoever suggested it, and never about whom", async () => {
  const a = await suggest("lo"), b = await suggest("lo"), gone = await suggest("max");
  await call("max", "DELETE", `/t/fam/api/suggestions/${gone}`);
  const news = await flush();
  expect(news.map((l) => l.to)).toEqual(["vi@example.org"]); // Ada doesn't want any
  expect(news[0]).toMatchObject({ subject: "2 suggestions for The example" });
  expect(news[0]!.text).toContain("Lo made 2 suggestions"); expect(news[0]!.text).toContain("https://family.example.org/t/fam/#l=suggestions");
  expect(news[0]!.text).not.toMatch(/Zelda|zqsecret/);
  expect(await flush()).toEqual([]);
  await call("vi", "PUT", `/t/fam/api/suggestions/${a}`, { state: "no", text: "zqsecret" }); await call("vi", "PUT", `/t/fam/api/suggestions/${b}`, { state: "yes" });
  const answers = await flush();
  expect(answers.map((l) => l.to)).toEqual(["lo@example.org"]);
  expect(answers[0]!.text).toContain("a suggestion of yours was approved, one was not used"); expect(answers[0]!.text).not.toContain("zqsecret");
  // answered before anyone was told: only the answer
  const c = await suggest("max"); await call("vi", "PUT", `/t/fam/api/suggestions/${c}`, { state: "yes" });
  expect((await flush()).map((l) => l.to)).toEqual(["max@example.org"]);
});

it("sends a test to oneself, not one after the other", async () => {
  sent = [];
  expect((await call("vi", "POST", "/api/me/mail/test", {})).code).toBe(200);
  expect((await call("vi", "POST", "/api/me/mail/test", {})).code).toBe(429);
  expect(sent.map((l) => l.to)).toEqual(["vi@example.org"]);
  await call("lo", "POST", "/api/me/mail", { email: "", notices: true });
  expect((await call("lo", "POST", "/api/me/mail/test", {})).code).toBe(400);
});

it("speaks to a mail server, and never gives it a password in the open", async () => {
  expect(mailFrom({})).toBeUndefined(); expect(() => mailFrom({ ATAVUS_MAIL_HOST: "x" })).toThrow(/FROM/);
  const heard: string[] = [];
  const smtp = createServer((c) => {
    let data = false;
    c.on("error", () => {}); c.write("220 test\r\n");
    c.on("data", (d) => { for (const line of d.toString().split("\r\n").filter(Boolean)) { heard.push(line); if (data) { if (line === ".") { data = false; c.write("250 ok\r\n"); } } else if (line === "DATA") { data = true; c.write("354 go\r\n"); } else c.write(line === "QUIT" ? "221 bye\r\n" : "250 ok\r\n"); } });
  });
  await new Promise<void>((r) => smtp.listen(0, "127.0.0.1", r));
  const env = { ATAVUS_MAIL_HOST: "127.0.0.1", ATAVUS_MAIL_PORT: String((smtp.address() as { port: number }).port), ATAVUS_MAIL_FROM: "tree@example.org" }, letter = { to: "vi@example.org", subject: "Hello", text: "A line" };
  await mailFrom(env)!(letter);
  expect(heard).toEqual(expect.arrayContaining(["MAIL FROM:<tree@example.org>", "RCPT TO:<vi@example.org>", "A line", "Subject: Hello"]));
  heard.length = 0;
  await expect(mailFrom({ ...env, ATAVUS_MAIL_USER: "u", ATAVUS_MAIL_PASSWORD: "zqpass" })!(letter)).rejects.toThrow();
  expect(heard.join("\n")).not.toMatch(/AUTH|zqpass/);
  smtp.close();
});

it("adds the e-mail columns to accounts from before", async () => {
  const file = join(root, "old.sqlite"), a = new Accounts(file);
  await a.setUp({ name: "Ada", username: "ada", password: PASSWORD }); a.close();
  const db = new DatabaseSync(file);
  db.exec("ALTER TABLE users DROP COLUMN email; ALTER TABLE users DROP COLUMN notices; UPDATE meta SET value = '2' WHERE key = 'schema'"); db.close();
  const b = new Accounts(file);
  expect(b.byUsername("ada")).toMatchObject({ name: "Ada", notices: true }); expect(b.byUsername("ada")).not.toHaveProperty("email");
  b.close();
});
