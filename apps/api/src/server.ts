// The whole program: the web app, the list of trees, and each tree at an
// address of its own (/t/<folder>/api/…). Every request says which tree it is
// for, so a page left open on one tree can never read or change another.

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Readable } from "node:stream";
import Fastify, { type FastifyInstance } from "fastify";
import compress from "@fastify/compress";
import fastifyStatic from "@fastify/static";
import { did, packCode, EditError, makeWriting, t, type NewPersonInput } from "@atavus/model";
import { BackupError } from "@atavus/store";
import type { Accounts, Role, User } from "./accounts/accounts";
import { setWho, whoOf } from "./accounts/access";
import { addCalendars } from "./accounts/calendars";
import { addLogin } from "./accounts/login";
import { extension, plainName } from "./assistants/extension";
import type { Assistants } from "./assistants/keys";
import { Notices, type Send } from "./accounts/mail";
import type { OidcConfig } from "./accounts/oidc";
import { Imports } from "./imports/imports";
import { TOWNS } from "./places/list-folder";
import { workNow, type Work } from "./working";
import { NoTree, TreeError, type Trees } from "./trees";
import { Packs } from "./languages/packs";
import { forLanguage, forReader, sayErrors, setPacks, writeAs } from "./writing";

export interface ServerOptions {
  /** Folder for languages people add themselves; those that come with the program are always there. */
  languages?: string;
  /** Folder of the built web app (apps/web/dist); served when it exists. */
  webDir?: string;
  logger?: boolean;
  /** People sign in when this is given; without, everything is open to whoever reaches it. */
  accounts?: Accounts;
  /** The keys of AI assistants. */
  assistants?: Assistants;
  /** Another service to sign in through. */
  oidc?: OidcConfig;
  /** Sends e-mail, when there is a mail server. */
  mail?: Send;
  /** The address people open the program at. */
  url?: string;
  /** Only this computer can reach it. */
  local?: boolean;
  /** Where everything of the user's is, when the .exe that started this can move it. `ask`: close, and ask for another place. */
  home?: { dir: string; ask: (language: string) => void };
  /** Proxies in front whose word about who is asking is taken. */
  trustProxy?: string;
}

export async function buildServer(trees: Trees, opts: ServerOptions = {}): Promise<FastifyInstance> {
  const { accounts, assistants } = opts, server = Fastify({ logger: opts.logger ?? false, ...(opts.trustProxy && { trustProxy: opts.trustProxy }) });
  if (opts.logger) trees.log = server.log;
  const webDir = opts.webDir && existsSync(join(opts.webDir, "index.html")) ? resolve(opts.webDir) : undefined;
  server.addHook("preSerialization", sayErrors);
  await server.register(compress, { threshold: 2048 });
  const packs = new Packs(opts.languages), plain = makeWriting("short", "");
  setPacks(packs);
  server.addHook("preHandler", (req, _reply, done) => writeAs(forReader(plain, req.raw), done));

  const notices = accounts && opts.mail && new Notices({ accounts, send: opts.mail, writing: (code) => forLanguage(plain, code), treeName: (id) => trees.list().find((t) => t.id === id)?.name, url: opts.url, log: (err) => server.log.error({ err }, "E-mail could not be sent") });
  if (notices) {
    trees.onSuggestion = (tree, what, s) => notices.suggestion(tree, what, s);
    server.addHook("onClose", () => notices.close());
  }
  addLogin(server, { accounts, assistants, oidc: opts.oidc, notices, url: opts.url, local: opts.local }, () => new Map(trees.list().map((t) => [t.id, t.name])));
  if (accounts) addCalendars(server, accounts, trees);
  trees.onOther = (id) => { accounts?.forgetTree(id); assistants?.forgetTree(id); };
  const anyone = { config: { who: "anyone" as const } }, signedIn = { config: { who: "signed-in" as const } };
  /** What someone may do with a tree; undefined: it is not there for them. */
  const roleOn = (user: User | undefined, id: string): Role | undefined => (!accounts ? "owner" : user && accounts.roleOn(user, id));

  server.get("/api/health", { ...anyone, logLevel: "warn" }, async () => ({ ok: true }));
  server.get("/api/languages", anyone, async (_req, reply) => reply.header("cache-control", "no-cache").send(packs.all()));
  server.get<{ Params: { code: string } }>("/api/languages/:code", anyone, async (req, reply) => { const p = packs.get(req.params.code); return p ? reply.header("cache-control", "no-cache").send(p) : reply.code(404).send({ error: t("There is no such language here.") }); });
  server.get("/api/trees", signedIn, async (req, reply) => reply.header("cache-control", "no-store").send(trees.list().flatMap((t) => {
    const role = roleOn(req.user, t.id), { worry, ...rest } = t;
    return role ? [{ ...(role === "owner" ? t : rest), role }] : [];
  })));

  // what the user can do something about is said as it is
  type Reply = { code(n: number): { send(b: unknown): unknown } };
  const orSay = async <T>(reply: Reply, fn: () => T | Promise<T>) => {
    try { return await fn(); } catch (e) {
      if (e instanceof NoTree) return reply.code(404).send({ error: e.message });
      if (e instanceof TreeError || e instanceof EditError || e instanceof BackupError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  };
  const nameOf = (v: unknown): string => {
    if (typeof v !== "string" || !v.trim() || v.length > 200) throw new TreeError(did("Give the tree a name, up to 200 letters."));
    return v.trim();
  };
  server.post<{ Body: { name?: string; person?: NewPersonInput; example?: boolean } | null }>("/api/trees", async (req, reply) => orSay(reply, async () => {
    const { name, person, example } = req.body ?? {};
    if (example) return { id: await trees.createExample() };
    if (!person || typeof person !== "object") throw new TreeError(did("Say who the first person is."));
    return { id: await trees.create(nameOf(name), person) };
  }));
  server.get("/api/trees/removed", async () => trees.removed());
  server.get<{ Params: { file: string } }>("/api/trees/removed/:file/stakes", async (req, reply) => orSay(reply, () => trees.stakesOfRemoved(req.params.file)));
  server.get<{ Params: { tree: string } }>("/api/trees/:tree/stakes", async (req, reply) => orSay(reply, () => trees.stakes(req.params.tree)));
  server.post<{ Params: { file: string } }>("/api/trees/removed/:file", async (req, reply) => orSay(reply, async () => ({ id: await trees.putBack(req.params.file) })));
  server.delete<{ Params: { file: string } }>("/api/trees/removed/:file", async (req, reply) => orSay(reply, async () => { await trees.deleteForGood(req.params.file); return { ok: true }; }));
  server.get<{ Params: { tree: string } }>("/api/trees/:tree/details", async (req, reply) => orSay(reply, () => trees.details(req.params.tree)));
  server.put<{ Params: { tree: string }; Body: { name?: string } | null }>("/api/trees/:tree", async (req, reply) => orSay(reply, async () => { await trees.rename(req.params.tree, nameOf(req.body?.name)); return { ok: true }; }));
  server.post<{ Params: { tree: string }; Body: { name?: string } | null }>("/api/trees/:tree/copy", async (req, reply) => orSay(reply, async () => ({ id: await trees.copy(req.params.tree, nameOf(req.body?.name)) })));
  server.delete<{ Params: { tree: string } }>("/api/trees/:tree", async (req, reply) => orSay(reply, async () => { await trees.remove(req.params.tree); return { ok: true }; }));

  // ---- where all of them are, for the program on Windows: the .exe moves them while nothing is open
  server.get("/api/home", async () => ({ dir: opts.home?.dir ?? null }));
  server.post("/api/home/move", async (_req, reply) => {
    if (!opts.home) return reply.code(404).send({ error: t("The trees can't be moved from here.") });
    if (workNow().length) return reply.code(409).send({ error: t("Atavus is still working on something. Wait until it is done, and try again.") });
    const { ask } = opts.home, language = packCode() || "en"; // the .exe asks in the same
    reply.raw.once("finish", () => ask(language));
    return { ok: true };
  });

  // what pages with this tree open ask every few seconds: has someone changed it. Who and what is not for whoever only looks
  server.get<{ Params: { tree: string } }>("/api/trees/:tree/last-change", { ...signedIn, logLevel: "warn" }, async (req, reply) => {
    const role = roleOn(req.user, req.params.tree), l = role && trees.lastChange(req.params.tree);
    return reply.header("cache-control", "no-store").send(!l ? {} : role === "viewer" ? { version: l.version } : { ...l, suggestions: trees.suggestions(req.params.tree) });
  });

  // ---- importing a file as a new tree: the file as the body (?file= its name, ?name= the tree's, or ?into= a tree that is there), then asking how it goes
  const imports = new Imports(trees);
  server.addHook("onClose", () => imports.close());
  server.addContentTypeParser("application/octet-stream", (_req, body, done) => done(null, body)); // not read into memory
  server.get("/api/import", async (_req, reply) => reply.header("cache-control", "no-store").send(JSON.stringify(imports.status())));
  server.post<{ Querystring: { file?: string; name?: string; into?: string } }>("/api/import", async (req, reply) => orSay(reply, () => {
    const file = String(req.query.file ?? "").replace(/[\\/]/g, "_").slice(0, 300), name = String(req.query.name ?? "").trim();
    if (!req.body || !file) throw new TreeError(did("Choose a file."));
    const { into } = req.query;
    if (into !== undefined && !trees.list().some((t) => t.id === into)) throw new NoTree();
    return imports.start(file, name ? nameOf(name) : undefined, req.body as Readable, Number(req.headers["content-length"]) || 0, into);
  }));
  // another tree of this server to go through beside this one, in place of a file
  server.post<{ Body: { from?: unknown; into?: unknown } | null }>("/api/import/tree", async (req, reply) => orSay(reply, () => imports.startTree(String(req.body?.from ?? ""), String(req.body?.into ?? ""))));
  server.delete<{ Params: { id: string } }>("/api/import/:id", async (req) => { await imports.clear(Number(req.params.id)); return { ok: true }; });

  // ---- AI apps of people's own: a key to one tree, and where the app finds it. Owners only
  if (assistants) {
    const addressOf = (v: unknown, tree: string) => {
      let url: URL | undefined;
      try { url = new URL(String(v)); } catch { /* said below */ }
      if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new TreeError(did("The address begins with http:// or https://, like the one you open Atavus at."));
      return `${url.origin}/t/${encodeURIComponent(tree)}/api/mcp`;
    };
    server.get("/api/assistants", async (_req, reply) => reply.header("cache-control", "no-store").send(assistants.list()));
    server.post<{ Body: { name?: unknown; tree?: unknown; suggest?: unknown; living?: unknown; address?: unknown } | null }>("/api/assistants", async (req, reply) => orSay(reply, () => {
      const b = req.body ?? {}, tree = trees.list().find((t) => t.id === b.tree);
      if (!tree) throw new TreeError(did("Choose a tree."));
      const address = addressOf(b.address, tree.id);
      const { key, it } = assistants.add({ name: b.name, tree: tree.id, suggest: b.suggest, living: b.living });
      return reply.header("cache-control", "no-store").send({ ...it, key, address, called: plainName(tree.id) });
    }));
    // for Claude Desktop, while the key is still on the screen
    server.post<{ Body: { key?: unknown; address?: unknown } | null }>("/api/assistants/extension", async (req, reply) => orSay(reply, async () => {
      const it = assistants.find(String(req.body?.key)), tree = it && trees.list().find((t) => t.id === it.tree);
      if (!tree) throw new TreeError(did("This key doesn't work any more."));
      const body = await extension({ id: tree.id, tree: tree.name, suggest: it.suggest, address: addressOf(req.body?.address, tree.id), key: String(req.body?.key) }, webDir);
      return reply.type("application/octet-stream").header("cache-control", "no-store").header("content-disposition", 'attachment; filename="atavus.mcpb"').send(body);
    }));
    server.delete<{ Params: { id: string } }>("/api/assistants/:id", async (req) => { assistants.remove(req.params.id); return { ok: true }; });
  }

  // ---- what is going on, and an import that has ended until someone has seen how it went
  server.get("/api/work", signedIn, async (req, reply) => {
    if (accounts && !req.user!.owner) { // only what goes on in the trees they can see
      const mine = new Set(trees.list().filter((t) => roleOn(req.user, t.id)).map((t) => t.name));
      return reply.header("cache-control", "no-store").send({ now: workNow().filter((w) => w.tree && mine.has(w.tree)), ended: null });
    }
    const l = trees.lists.now, i = imports.status();
    const now: Work[] = [...workNow(), ...(l ? [{ id: "lists", kind: "lists" as const, label: l.code === TOWNS ? t("Downloading the towns of the world") : t("Downloading the places of {country}", { country: countryName(l.code) }), ...(l.total ? { done: l.got, total: l.total } : {}), ms: 60_000 }] : [])];
    return reply.header("cache-control", "no-store").send({ now, ended: i && (i.tree || i.error) ? { id: i.id, file: i.file, tree: i.tree, into: i.into, name: i.summary?.name, error: i.error } : null });
  });

  // handed over before the body is read: the tree's own app reads it, with its own limits
  server.all<{ Params: { tree: string } }>("/t/:tree/api/*", {
    ...signedIn,
    onRequest: async (req, reply) => {
      try {
        const id = req.params.tree, { user } = req;
        if (req.assistant) {
          const a = req.assistant;
          if (a.tree !== id) throw new NoTree();
          setWho(req.raw, { id: `assistant:${a.id}`, name: a.name, role: "viewer", hidesLiving: !a.living, guest: !a.suggest, assistant: a.may,
            files: () => ({ address: `${/^https?$/.test(String(req.headers["x-forwarded-proto"])) ? String(req.headers["x-forwarded-proto"]) : req.protocol}://${req.host}/t/${encodeURIComponent(id)}`, ticket: assistants!.ticket(a.id) }), view: () => undefined, setView: () => {} });
        } else if (accounts) {
          const role = roleOn(user, id);
          if (!user || !role) throw new NoTree(); // the same as for a tree that isn't there
          setWho(req.raw, { id: user.id, name: user.name, role, hidesLiving: role === "viewer" && !user.living, guest: user.guest,
            // many can have the same link: what one of them likes to see is not kept for the others
            view: () => (user.guest ? undefined : accounts.view(user.id, id)), setView: (v) => { if (!user.guest) accounts.setView(user.id, id, v); } });
        }
        const { tree, done } = await trees.use(req.params.tree);
        reply.raw.once("close", done);
        if (reply.raw.destroyed) done(); // gone while the tree was opened
        // this is before the hook that knows the language, and the copy for who looks depends on it
        const inTheirs = <T,>(fn: () => T): T => writeAs(forReader(plain, req.raw), fn);
        const who = whoOf(req.raw), app = who?.role === "viewer" ? await inTheirs(() => tree.forViewer(!who.hidesLiving)) : tree.app;
        reply.hijack();
        req.raw.url = req.raw.url!.replace(/^\/t\/[^/]+/, "");
        inTheirs(() => app.routing(req.raw, reply.raw));
      } catch (e) {
        if (e instanceof NoTree) return reply.code(404).send({ error: e.message, noTree: true });
        req.log.error({ err: e }, "tree can't be opened");
        return reply.code(500).send({ error: t("This tree can't be opened: {why}", { why: e instanceof Error ? e.message : String(e) }) });
      }
    },
  }, async () => undefined);

  // the web app (production): static files, and index.html for its own addresses
  if (webDir) await server.register(fastifyStatic, { root: webDir, prefix: "/", wildcard: false });
  server.setNotFoundHandler((req, reply) => {
    if (!webDir || !["GET", "HEAD"].includes(req.method) || /^\/((t\/[^/]+\/)?api|assets|\.well-known)\//.test(req.url)) return reply.code(404).send({ error: "Not found" });
    return reply.sendFile("index.html", webDir);
  });
  return server;
}

const countryName = (code: string) => { try { return new Intl.DisplayNames(packCode(), { type: "region" }).of(code) ?? code; } catch { return code; } };
