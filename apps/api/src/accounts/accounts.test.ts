import { createServer, type Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildServer } from "../server";
import { Trees } from "../trees";
import { EDITOR, mayDo, VIEWER } from "./access";
import { Accounts, type Access } from "./accounts";
import { Tries } from "./login";
import { oidcFrom } from "./oidc";
import { loginWanted } from "./settings";

const root = mkdtempSync(join(tmpdir(), "atavus-accounts-"));
const PASSWORD = "a made-up password", cookieFrom = (r: { headers: Record<string, unknown> }) => String([r.headers["set-cookie"]].flat().find((c) => String(c).startsWith("atavus_session="))).split(";")[0]!;
let trees: Trees, accounts: Accounts, server: FastifyInstance, idp: Server, a: string, b: string;
/** What the outside service says next. */
let outsider: Record<string, unknown> = {}, nonce = "", asked: URLSearchParams | undefined;

const send = async (method: string, url: string, cookie = "", payload?: object, headers = {}) => {
  const r = await server.inject({ method: method as "GET", url, headers: { ...(cookie && { cookie }), ...headers }, ...(payload && { payload }) });
  let body: any; try { body = r.json(); } catch { body = r.body; } // eslint-disable-line
  return { code: r.statusCode, body, headers: r.headers, cookie: r.headers["set-cookie"] ? cookieFrom(r) : "" };
};
const join_ = async (owner: string, name: string, access: Access) => {
  const { token } = (await send("POST", "/api/users/invite", owner, { name, access })).body;
  return (await send("POST", "/api/link/accept", "", { token, name, username: name, password: PASSWORD })).cookie;
};
let ada = "", ed = "", vi = "";

beforeAll(async () => {
  idp = createServer((req, res) => {
    const me = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`, json = (x: unknown) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(x)); };
    if (req.url === "/.well-known/openid-configuration") return json({ issuer: me, authorization_endpoint: `${me}/auth`, token_endpoint: `${me}/token`, userinfo_endpoint: `${me}/info` });
    if (req.url === "/info") return json(outsider);
    let body = ""; req.on("data", (d) => (body += d)); req.on("end", () => {
      asked = new URLSearchParams(body);
      const claims = { iss: me, aud: "atavus", exp: Date.now() / 1000 + 60, nonce, sub: outsider.sub };
      json({ access_token: "x", id_token: `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s` });
    });
  });
  // a free port, but not one of those fetch refuses to talk to ("bad port")
  for (;;) {
    await new Promise<void>((ok) => idp.listen(0, "127.0.0.1", ok));
    if (await fetch(`http://127.0.0.1:${(idp.address() as AddressInfo).port}/info`).then(() => true, () => false)) break;
    await new Promise((ok) => idp.close(ok));
  }
  const web = join(root, "web"); mkdirSync(join(web, "assets"), { recursive: true });
  writeFileSync(join(web, "index.html"), "<p>the app</p>"); writeFileSync(join(web, "assets", "a.js"), "1");
  trees = new Trees({ folder: join(root, "trees") }); accounts = new Accounts(join(root, "accounts.sqlite"));
  server = await buildServer(trees, { accounts, webDir: web, url: "https://family.test", oidc: oidcFrom({ ATAVUS_URL: "https://family.test/", ATAVUS_OIDC_ISSUER: `http://127.0.0.1:${(idp.address() as AddressInfo).port}`, ATAVUS_OIDC_CLIENT_ID: "atavus", ATAVUS_OIDC_CLIENT_SECRET: "s", ATAVUS_OIDC_NAME: "Home", ATAVUS_OIDC_OWNERS: "admins", ATAVUS_OIDC_EDITORS: "family" }) });
  a = await trees.createExample(); b = await trees.createExample();
});
afterAll(async () => { await server.close(); await trees.close(); accounts.close(); idp.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });

describe("signing in", () => {
  it("shows nothing until there is an owner, and makes only one that way", async () => {
    expect((await send("GET", "/api/me")).body).toEqual({ login: true, setUp: true, user: null, sso: "Home" });
    for (const url of ["/api/trees", `/t/${a}/api/tree`, `/t/${a}/api/persons/p20`, "/api/work", "/api/users", "/api/import"]) expect((await send("GET", url)).code, url).toBe(401);
    expect((await send("GET", "/")).body).toContain("the app");
    expect((await send("GET", "/assets/a.js")).code).toBe(200);
    expect((await send("GET", "/join")).code).toBe(200);
    expect((await send("POST", "/api/setup", "", { name: "Ada", username: "Ada", password: "" })).body.error).toBe("Choose a password.");
    const two = await Promise.all(["ada", "eve"].map((username) => send("POST", "/api/setup", "", { name: username, username, password: PASSWORD })));
    expect(two.map((r) => r.code).sort()).toEqual([200, 409]);
    if (two[0]!.code !== 200) { accounts.setAccess(accounts.users()[0]!.id, true, {}, true); throw new Error("the first asked should be the first served"); }
    ada = two[0]!.cookie;
    expect((await send("GET", "/api/me", ada)).body.user).toMatchObject({ username: "ada", owner: true, password: true });
    expect((await send("GET", "/api/trees", ada)).body.map((t: { role: string }) => t.role)).toEqual(["owner", "owner"]);
  });
  it("takes the right password only, and slows down guessing", async () => {
    expect((await send("POST", "/api/login", "", { username: " ADA ", password: PASSWORD })).code).toBe(200);
    for (const username of ["ada", "nobody"]) expect((await send("POST", "/api/login", "", { username, password: "wrong" })).body.error).toBe("The user name or password is not right.");
    for (let i = 0; i < 4; i++) await send("POST", "/api/login", "", { username: "ada", password: "wrong" });
    expect((await send("POST", "/api/login", "", { username: "ada", password: PASSWORD })).code).toBe(429);
    let now = 0; const t = new Tries(() => now); t.add([["x", 1]]);
    expect(t.wait([["x", 1]])).toBe(15); now = 15 * 60_000; expect(t.wait([["x", 1]])).toBe(0);
  }, 20_000); // eight passwords, each slow to work out on purpose: too slow for 5 s when all tests run at once
  it("keeps the cookie from scripts and other sites, and forgets it when signing out", async () => {
    const r = await server.inject({ method: "POST", url: "/api/link/look", headers: { origin: "https://evil.test", host: "family.test" }, payload: {} });
    expect(r.statusCode).toBe(403);
    expect((await send("POST", "/api/logout", "", {}, { "sec-fetch-site": "same-site" })).code).toBe(403);
    expect((await send("POST", "/api/logout", "", {}, { origin: "null" })).code).toBe(403);
    const token = accounts.signIn(accounts.users()[0]!.id), out = await send("POST", "/api/logout", `atavus_session=${token}`, {}, { origin: "https://family.test", host: "inside:5181" });
    expect(out.code).toBe(200);
    expect(String(out.headers["set-cookie"])).toMatch(/HttpOnly; SameSite=Lax; Max-Age=0; Secure/);
    expect((await send("GET", "/api/trees", `atavus_session=${token}`)).code).toBe(401);
    const old = accounts.signIn(accounts.users()[0]!.id);
    expect(accounts.session(old, Date.now() + 31 * 86_400_000)).toBeUndefined();
    expect(accounts.session(old, Date.now() + 2 * 86_400_000)?.renew).toBe(true);
  });
});

describe("invitations and roles", () => {
  it("lets someone in with a link, once, to what they were given", async () => {
    const { token, link } = (await send("POST", "/api/users/invite", ada, { name: "Vi", access: { [a]: "viewer" } })).body;
    expect(link).toMatchObject({ name: "Vi", by: "ada" });
    expect((await send("POST", "/api/link/look", "", { token })).body).toMatchObject({ kind: "invite", name: "Vi", trees: ["Example family"] });
    expect((await send("POST", "/api/link/accept", "", { token, name: "Vi", username: "ada", password: PASSWORD })).body.error).toContain("already");
    vi = (await send("POST", "/api/link/accept", "", { token, name: "Vi", username: "vi", password: PASSWORD })).cookie;
    expect((await send("POST", "/api/link/accept", "", { token, name: "X", username: "x", password: PASSWORD })).code).toBe(404);
    expect((await send("GET", "/api/trees", vi)).body).toMatchObject([{ id: a, role: "viewer" }]);
    ed = await join_(ada, "ed", { [a]: "editor" });
    expect((await send("POST", "/api/users/invite", ed, { name: "X", owner: true })).code).toBe(403);
  });
  it("shows a viewer the tree, and lets them change nothing", async () => {
    for (const url of ["tree", "graph", "persons/p20", "lists/people", "charts/fan?person=p20", "reports/statistics"]) expect((await send("GET", `/t/${a}/api/${url}`, vi)).code, url).toBe(200);
    expect((await send("GET", `/t/${a}/api/tree`, vi)).body.role).toBe("viewer");
    const no: [string, string][] = [["POST", "edit"], ["POST", "undo"], ["PUT", "home"], ["POST", "export"], ["GET", "exports"], ["GET", "backups"], ["GET", "%62ackups"], ["GET", "history"], ["DELETE", "backups/x"], ["PUT", "tree-settings"], ["POST", "media/upload?name=a.png&owner=person:p20"]];
    for (const [m, url] of no) expect((await send(m, `/t/${a}/api/${url}`, vi, m === "GET" ? undefined : {})).code, url).toBe(403);
    // a tree they may not see is no different from one that isn't there
    expect((await send("GET", `/t/${b}/api/tree`, vi)).body).toEqual((await send("GET", "/t/nothing/api/tree", vi)).body);
    for (const [m, url] of [["DELETE", `/api/trees/${a}`], ["POST", "/api/trees"], ["GET", "/api/trees/removed"], ["GET", "/api/import"], ["GET", "/api/users"], ["GET", `/api/trees/${a}/details`]] as const) expect((await send(m, url, vi, m === "POST" ? { example: true } : undefined)).code, url).toBe(403);
  });
  it("lets an editor edit, and writes down who did it", async () => {
    const edit = (cookie: string, given: string) => send("POST", `/t/${a}/api/edit`, cookie, { command: { cmd: "person.add", person: { given, surname: "Test", sex: "U" } } });
    expect((await edit(ed, "One")).code).toBe(200);
    expect((await edit(ada, "Two")).code).toBe(200);
    expect((await send("GET", `/t/${a}/api/history`, ed)).body.entries.slice(0, 2).map((e: { by: string }) => e.by)).toEqual(["ada", "ed"]);
    expect((await send("PUT", `/t/${a}/api/backups/settings`, ed, { folder: null })).code).toBe(403);
    expect((await send("POST", `/t/${b}/api/undo`, ed)).code).toBe(404);
  });
  it("keeps how each likes to see the tree apart", async () => {
    await send("PUT", `/t/${a}/api/settings`, vi, { view: { ancestorGens: 2 } });
    expect((await send("GET", `/t/${a}/api/settings`, vi)).body.view).toEqual({ ancestorGens: 2 });
    expect((await send("GET", `/t/${a}/api/settings`, ed)).body.view).toBeNull();
    // the stars are each their own too, and neither takes the other away
    await send("PUT", `/t/${a}/api/settings`, vi, { stars: ["p20"] });
    expect((await send("GET", `/t/${a}/api/settings`, vi)).body).toEqual({ view: { ancestorGens: 2 }, stars: ["p20"] });
    await send("PUT", `/t/${a}/api/settings`, vi, { view: { ancestorGens: 3 } });
    expect((await send("GET", `/t/${a}/api/settings`, vi)).body).toEqual({ view: { ancestorGens: 3 }, stars: ["p20"] });
    expect((await send("GET", `/t/${a}/api/settings`, ed)).body.stars).toEqual([]);
  });
  it("changes at once, and there is always an owner", async () => {
    const id = (n: string) => accounts.byUsername(n)!.id;
    expect((await send("PUT", `/api/users/${id("ada")}`, ada, { access: { [a]: "viewer" } })).body.error).toContain("must be an owner");
    expect((await send("DELETE", `/api/users/${id("ada")}`, ada)).code).toBe(400);
    await send("PUT", `/api/users/${id("ed")}`, ada, { access: { "*": "viewer" } });
    expect((await send("GET", `/t/${b}/api/tree`, ed)).body.role).toBe("viewer");
    expect((await send("POST", `/t/${a}/api/undo`, ed)).code).toBe(403);
    const reset = (await send("POST", `/api/users/${id("vi")}/reset`, ada)).body.token;
    expect((await send("GET", "/api/trees", vi)).code).toBe(200);
    const again = await send("POST", "/api/link/accept", "", { token: reset, password: `${PASSWORD} 2` });
    expect((await send("GET", "/api/trees", vi)).code).toBe(401);
    vi = again.cookie;
    expect((await send("POST", "/api/me/password", vi, { current: `${PASSWORD} 2`, password: "abc" })).code).toBe(200); // any length
    expect((await send("POST", "/api/me/password", vi, { current: "abc", password: `${PASSWORD} 2` })).code).toBe(200);
    expect((await send("POST", "/api/me/password", vi, { current: "wrong", password: PASSWORD })).code).toBe(400);
    expect((await send("POST", "/api/me/password", vi, { current: `${PASSWORD} 2`, password: PASSWORD })).code).toBe(200);
    await send("DELETE", `/api/users/${id("ed")}`, ada);
    expect((await send("GET", "/api/trees", ed)).code).toBe(401);
  });
  it("gives nobody access to a new tree at the address of an old one", async () => {
    const id = await trees.createExample(), who = await join_(ada, "old", { [id]: "editor" });
    expect((await send("GET", `/t/${id}/api/tree`, who)).code).toBe(200);
    expect((await send("DELETE", `/api/trees/${id}`, ada)).code).toBe(200);
    expect(await trees.createExample()).toBe(id);
    expect((await send("GET", `/t/${id}/api/tree`, who)).code).toBe(404);
  });
  it("knows every address on its lists", async () => {
    const { tree, done } = await trees.use(a);
    for (const r of [...VIEWER, ...EDITOR]) { const [method, url] = r.split(" "); expect(tree.app.hasRoute({ method: method as "GET", url: url! }), r).toBe(true); }
    done();
    expect(mayDo("editor", "GET", "/api/something-new")).toBe(false);
    expect(mayDo("viewer", "HEAD", "/api/tree")).toBe(true);
  });
});

describe("another service", () => {
  const go = async (who: Record<string, unknown>, cookie = "", connect = "") => {
    outsider = who;
    const s = await server.inject({ url: `/api/sso/start${connect}`, headers: { cookie } }), to = new URL(s.headers.location!), kept = String(s.headers["set-cookie"]).split(";")[0]!;
    nonce = to.searchParams.get("nonce")!;
    expect(to.searchParams.get("redirect_uri")).toBe("https://family.test/api/sso/callback");
    const r = await server.inject({ url: `/api/sso/callback?code=c&state=${to.searchParams.get("state")}`, headers: { cookie: [cookie, kept].filter(Boolean).join("; ") } });
    return { to: decodeURIComponent(r.headers.location!), cookie: r.headers["set-cookie"] ? cookieFrom(r) : "", state: to.searchParams.get("state") };
  };
  it("lets in who has an account or the right group, and follows the group", async () => {
    expect((await go({ sub: "1", name: "Stranger", preferred_username: "stranger", groups: ["others"] })).to).toContain("no account here");
    const kin = { sub: "2", name: "Kin", preferred_username: "ada", groups: ["family"] }, r = await go(kin);
    expect(r.to).toBe("/"); expect(asked!.get("code_verifier")).toBeTruthy();
    expect((await send("GET", "/api/me", r.cookie)).body.user).toMatchObject({ username: "ada2", password: false, owner: false });
    expect((await send("GET", `/t/${b}/api/tree`, r.cookie)).body.role).toBe("editor");
    expect((await send("GET", "/api/trees", (await go({ ...kin, groups: [] })).cookie)).body).toEqual([]);
    expect((await send("GET", "/api/me", (await go({ ...kin, groups: ["admins"] })).cookie)).body.user.owner).toBe(true);
  });
  it("connects an account someone has here", async () => {
    const back = await go({ sub: "3", name: "V", groups: [] }, vi, "?connect");
    expect(back.to).toBe("/#sso=connected");
    expect((await send("GET", "/api/me", (await go({ sub: "3", groups: [] })).cookie)).body.user.username).toBe("vi");
  });
  it("takes no answer it did not ask for", async () => {
    expect((await server.inject("/api/sso/callback?code=c&state=x")).headers.location).toContain("sso=That");
    outsider = { sub: "2" };
    const s = await server.inject("/api/sso/start"), state = new URL(s.headers.location!).searchParams.get("state");
    expect((await server.inject(`/api/sso/callback?code=c&state=${state}`)).headers.location).toContain("another%20window"); // without its cookie
    const t = await server.inject("/api/sso/start"), st = new URL(t.headers.location!).searchParams.get("state");
    nonce = "another";
    expect((await server.inject({ url: `/api/sso/callback?code=c&state=${st}`, headers: { cookie: String(t.headers["set-cookie"]).split(";")[0]! } })).headers.location).toContain("not%20for%20this");
  });
});

describe("backups of the accounts", () => {
  it("are made when something changed, without who is signed in, and can be gone back to", async () => {
    const file = join(root, "kept", "accounts.sqlite"), x = new Accounts(file);
    expect(x.backup()).toBeUndefined(); // nobody yet
    await x.setUp({ name: "Ada", username: "ada", password: PASSWORD });
    const ada = x.byUsername("ada")!, session = x.signIn(ada.id);
    x.invite("Bo", "Ada", false, { one: "editor" });
    const first = x.backup()!;
    expect(x.backup()).toBe(first); // nothing changed
    const inside = new DatabaseSync(first, { readOnly: true });
    expect(["sessions", "links", "users"].map((t) => (inside.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n)).toEqual([0, 0, 1]);
    inside.close();
    const { token } = x.invite("Cy", "Ada", false, { one: "viewer" });
    await x.accept(token, { name: "Cy", username: "cy", password: PASSWORD });
    expect(x.restore(first)).toEqual({ users: 1, owners: 1 });
    expect([x.users().map((u) => u.username), x.session(session), (await x.check("ada", PASSWORD))?.id]).toEqual([["ada"], undefined, ada.id]);
    expect(x.backups().length).toBe(2); // what was there before is kept
    x.restore(join(x.backupDir, x.backups()[0]!.file));
    expect(x.byUsername("cy")?.access).toEqual({ one: "viewer" });
    writeFileSync(join(root, "letter.txt"), "not accounts at all");
    expect(() => x.restore(join(root, "letter.txt"))).toThrow("Nothing was changed");
    expect(x.users().length).toBe(2);
    x.close();
  });
});

describe("a link to look", () => {
  const make = async (more = {}) => (await send("POST", "/api/users/guests", ada, { name: "The cousins", tree: a, ...more })).body;
  it("opens one tree without an account, and only for looking", async () => {
    const g = await make(), opened = await send("POST", "/api/link/open", "", { token: g.token }), c = opened.cookie;
    expect(opened.body).toEqual({ tree: a });
    expect((await send("GET", "/api/trees", c)).body.map((t: { id: string; role: string }) => [t.id, t.role])).toEqual([[a, "viewer"]]);
    expect((await send("GET", `/t/${a}/api/tree`, c)).body).toMatchObject({ role: "viewer", hidesLiving: true });
    expect(JSON.stringify((await send("GET", `/t/${a}/api/graph`, c)).body)).not.toContain("Castell");
    expect((await send("GET", `/t/${b}/api/tree`, c)).code).toBe(404);
    expect(JSON.stringify((await send("GET", "/api/me", c)).body)).not.toContain("cousins");
    for (const r of EDITOR) { const [m, url] = r.split(" ") as [string, string]; expect((await send(m, `/t/${a}${url.replace(/:\w+/g, "x")}`, c, m === "GET" ? undefined : {})).code, r).toBe(403); }
    for (const [m, url] of [["GET", `/t/${a}/api/suggestions`], ["POST", `/t/${a}/api/suggestions`], ["GET", "/api/users"], ["POST", "/api/users/guests"], ["GET", "/api/import"], ["POST", "/api/trees"],
      ["POST", "/api/me/password"], ["POST", "/api/me/name"], ["POST", "/api/me/mail"], ["POST", "/api/me/mail/test"], ["POST", "/api/me/sign-out-others"]] as const) expect((await send(m, url, c, m === "GET" ? undefined : { password: "x", name: "x" })).code, url).toBe(403);
    // what one of them likes to see is not kept for the others
    expect((await send("PUT", `/t/${a}/api/settings`, c, { view: { ancestorGens: 7 } })).code).toBe(200);
    expect((await send("GET", `/t/${a}/api/settings`, c)).body.view?.ancestorGens).not.toBe(7);
  });
  it("can't become an account, and leaves whoever is signed in as they are", async () => {
    const g = await make();
    expect((await send("PUT", `/api/users/${g.id}`, ada, { owner: true })).code).toBe(404);
    expect((await send("POST", `/api/users/${g.id}/reset`, ada, {})).code).toBe(404);
    await expect(accounts.setPassword(g.id, "x")).rejects.toThrow();
    const c = (await send("POST", "/api/link/open", "", { token: g.token })).cookie;
    await send("GET", "/api/sso/start?connect", c);
    expect((await send("GET", "/api/users", ada)).body.users.some((u: { id: string }) => u.id === g.id)).toBe(false);
    const own = await send("POST", "/api/link/open", ada, { token: g.token });
    expect([own.body, own.cookie]).toEqual([{ tree: a, as: "ada", sees: true }, ""]);
  });
  it("shows living people when that was chosen", async () => {
    const c = (await send("POST", "/api/link/open", "", { token: (await make({ living: true })).token })).cookie;
    expect(JSON.stringify((await send("GET", `/t/${a}/api/graph`, c)).body)).toContain("Castell");
  });
  it("stops at once when it is taken back, when its time is up and when the tree is gone", async () => {
    for (const p of [{ tree: "nowhere" }, { until: "2020-01-01" }, { until: "soon" }, { until: 30 }, { name: "" }]) expect((await send("POST", "/api/users/guests", ada, { name: "x", tree: a, ...p })).code).toBe(400);
    const g = await make(), c = (await send("POST", "/api/link/open", "", { token: g.token })).cookie;
    expect((await send("DELETE", `/api/users/${g.id}`, ada)).code).toBe(200);
    expect((await send("GET", `/t/${a}/api/tree`, c)).code).toBe(401);
    expect((await send("POST", "/api/link/open", "", { token: g.token })).code).toBe(404);
    const last = Date.now() + 30 * 86_400_000, s = await make({ until: new Date(last).toISOString() }), cookie = (await send("POST", "/api/link/open", "", { token: s.token })).cookie.split("=")[1], later = last + 1000;
    expect(accounts.session(cookie, later - 5000)?.user.guest).toBe(true);
    expect(accounts.session(cookie, later)).toBeUndefined();
    expect(() => accounts.guest(s.token, later)).toThrow("doesn't work any more");
    const file = accounts.backup()!; accounts.guests(later);
    expect(accounts.guests().some((x) => x.id === s.id)).toBe(false);
    const old = new Accounts(join(root, "back.sqlite")); old.restore(file);
    expect(old.guest(s.token).tree).toBe(a); // a backup has the links that still work
    old.forgetTree(a); expect(old.guests()).toEqual([]); old.close();
  });
});

describe("a calendar to follow", () => {
  const make = async (more = {}, cookie = ada) => send("POST", "/api/users/calendars", cookie, { name: "The cousins", tree: a, person: "p20", living: true, values: {}, ...more });
  const fetched = (token: string, headers = {}) => send("GET", `/api/calendar/${token}.ics`, "", undefined, headers);
  it("is fetched without signing in, and says so when nothing is new", async () => {
    const { token } = (await make()).body, r = await fetched(token);
    expect([r.code, r.headers["content-type"]]).toEqual([200, "text/calendar; charset=utf-8"]);
    expect(r.body).toMatch(/SUMMARY:Maya Castell turns \d+/);
    expect((await fetched(token, { "if-none-match": r.headers.etag })).code).toBe(304);
    expect((await send("GET", "/api/users", ada)).body.calendars[0]).toMatchObject({ name: "The cousins", tree: a, living: true, seenAt: expect.any(String) });
    expect(r.cookie).toBe(""); // and it lets no one in
    expect((await fetched((await make({ living: false, values: { everyone: 1 } })).body.token)).body).not.toMatch(/Castell/);
  });
  it("is in the language it was made in", async () => {
    const { token } = (await make({}, `${ada}; atavus-language=nb`)).body;
    expect((await fetched(token)).body).toMatch(/SUMMARY:Maya Castell fyller \d+/);
  });
  it("never has anyone private, and has what was added since", async () => {
    const { token } = (await make()).body, edit = (command: object) => send("POST", `/t/${a}/api/edit`, ada, { command });
    expect((await fetched(token)).body).toContain("Simon Castell");
    const { tree, done } = await trees.use(a);
    try {
      const r = await edit({ cmd: "person.update", personId: "p21", private: true });
      expect(r.code, JSON.stringify(r.body)).toBe(200);
      expect((await fetched(token)).body).not.toContain("Simon Castell");
      expect((await make({ person: "p21", values: { who: 2 } })).code).toBe(400);
      expect(tree.state.anyPrivate).toBe(true);
    } finally { done(); }
    await send("POST", `/t/${a}/api/undo`, ada, {});
    expect((await fetched(token)).body).toContain("Simon Castell");
  });
  it("is for owners to make, and stops when it is taken back or the tree is gone", async () => {
    const eva = await join_(ada, "eva", { [a]: "editor" }), vera = await join_(ada, "vera", { [a]: "viewer" });
    for (const c of [eva, vera]) expect((await make({}, c)).code).toBe(403);
    expect((await make({}, "")).code).toBe(401);
    for (const p of [{ tree: "nowhere" }, { name: "" }, { person: "nobody", values: { who: 2 } }, { values: { births: 0, weddings: 0 } }]) expect((await make(p)).code).toBe(400);
    const c = (await make()).body;
    expect((await send("DELETE", `/api/users/calendars/${c.id}`, vera)).code).toBe(403);
    expect((await send("DELETE", `/api/users/calendars/${c.id}`, ada)).code).toBe(200);
    for (const t of [c.token, "x", "%00"]) expect((await fetched(t)).code).toBe(404);
    const kept = (await make()).body, old = new Accounts(join(root, "back2.sqlite")); old.restore(accounts.backup()!);
    expect(old.calendar(kept.token)?.tree).toBe(a);
    old.forgetTree(a); expect(old.calendars()).toEqual([]); old.close();
  });
});

describe("without logins", () => {
  it("is the way on one's own computer", async () => {
    expect([{}, { HOST: "localhost" }, { HOST: "0.0.0.0" }, { HOST: "0.0.0.0", ATAVUS_LOGIN: "off" }, { ATAVUS_LOGIN: "on" }].map(loginWanted)).toEqual([false, false, true, false, true]);
    const open = await buildServer(trees);
    expect((await open.inject("/api/me")).json()).toEqual({ login: false });
    expect((await open.inject(`/t/${a}/api/tree`)).json().role).toBe("owner");
    expect((await open.inject({ method: "POST", url: `/t/${a}/api/undo`, headers: { origin: "https://evil.test" } })).statusCode).toBe(403);
    await open.close();
    // a website that gives its own name this computer's address is not let in
    const local = await buildServer(trees, { local: true }), from = async (host: string) => (await local.inject({ url: "/api/trees", headers: { host } })).statusCode;
    expect(await Promise.all(["localhost:5181", "127.0.0.1:47810", "[::1]:5181", "localhost", "evil.test", "evil.test:47810", "localhost.evil.test", "127.0.0.1.evil.test"].map(from))).toEqual([200, 200, 200, 200, 403, 403, 403, 403]);
    await local.close();
  });
});
