// Signing in and out, invitations and people: the addresses for them, and the
// check every request to the server goes through first.

import { t, tn } from "@atavus/model";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { askedLanguage } from "../languages/packs";
import { AccountError, accessFrom, EVERY, SESSION_DAYS, type Access, type Accounts, type User } from "./accounts";
import type { Notices } from "./mail";
import { Oidc, OidcError, type OidcConfig } from "./oidc";
import { HERE } from "./settings";
import { KEY_HEADER, type AssistantKey, type Assistants } from "../assistants/keys";

declare module "fastify" {
  interface FastifyContextConfig {
    /** Who may ask: anyone at all, or anyone signed in. Owners only when nothing is said. */
    who?: "anyone" | "signed-in";
  }
  interface FastifyRequest { user?: User; /** An assistant with a key, in place of someone. */ assistant?: AssistantKey & { /** Asks, or only gets and sends files. */ may: "ask" | "files" } }
}

export interface LoginOptions {
  accounts?: Accounts;
  assistants?: Assistants;
  oidc?: OidcConfig;
  /** When the server can send e-mail. */
  notices?: Notices;
  /** The address people open the program at, when it is known. */
  url?: string;
  /** Only this computer can reach the program: it answers to the names of this computer, and no other. */
  local?: boolean;
}

const COOKIE = "atavus_session", SSO = "atavus_sso", QUARTER = 15 * 60_000;
const cookieOf = (req: FastifyRequest, name: string) => req.headers.cookie?.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
const hostOf = (u: string | undefined) => { try { return u && new URL(u).host; } catch { return undefined; } };

const isHere = (host: string | undefined) => HERE.test(hostOf(`http://${host}`)?.replace(/:\d+$/, "").replace(/^\[|\]$/g, "") ?? "");

/** Another website may not make this browser change anything here. */
export function sameSite(req: FastifyRequest, url?: string): boolean {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return true;
  const site = req.headers["sec-fetch-site"], origin = req.headers.origin;
  if (site) return site === "same-origin" || site === "none";
  if (!origin) return true; // not a browser
  const from = hostOf(origin);
  return !!from && [req.headers.host, req.headers["x-forwarded-host"], hostOf(url)].includes(from);
}

/** Slows down guessing: after some wrong tries, wait. */
export class Tries {
  private readonly wrong = new Map<string, { n: number; until: number }>();
  constructor(private readonly now = Date.now) {}
  private at(key: string) { const w = this.wrong.get(key); if (w && w.until <= this.now()) { this.wrong.delete(key); return undefined; } return w; }
  /** Minutes to wait. */
  wait(keys: [string, number][]): number {
    return Math.max(0, ...keys.map(([k, most]) => { const w = this.at(k); return w && w.n >= most ? Math.ceil((w.until - this.now()) / 60_000) : 0; }));
  }
  /** Counted before the password is looked at, so that many at the same time count too. */
  add(keys: [string, number][]) {
    if (this.wrong.size > 10_000) for (const k of [...this.wrong.keys()]) this.at(k);
    for (const [k] of keys) { const w = this.at(k); if (w) w.n++; else this.wrong.set(k, { n: 1, until: this.now() + QUARTER }); }
  }
  forget(keys: [string, number][]) { for (const [k] of keys) this.wrong.delete(k); }
}

export function addLogin(server: FastifyInstance, o: LoginOptions, treeNames: () => Map<string, string>) {
  const { accounts, url } = o, oidc = accounts && o.oidc && new Oidc(o.oidc), tries = new Tries();
  const https = (req: FastifyRequest) => String(req.headers["x-forwarded-proto"] ?? req.protocol).split(",")[0]!.trim() === "https" || !!url?.startsWith("https:");
  const cookie = (req: FastifyRequest, reply: FastifyReply, name: string, value: string, seconds: number) =>
    void reply.header("set-cookie", `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${https(req) ? "; Secure" : ""}`);
  const letIn = (req: FastifyRequest, reply: FastifyReply, u: User) => { accounts!.signOut(cookieOf(req, COOKIE)); cookie(req, reply, COOKIE, accounts!.signIn(u.id), SESSION_DAYS * 86_400); };
  const me = (u: User) => (u.guest ? { id: u.id, name: "", username: "", owner: false, password: false, outside: false, notices: false, guest: true } : { id: u.id, name: u.name, username: u.username, owner: u.owner, password: u.password, outside: u.outside, email: u.email, notices: u.notices });
  /** All that whoever has a link to look may ask for; what they may ask of the tree is in access.ts. */
  const GUEST = ["/t/:tree/api/*", "/api/trees", "/api/trees/:tree/last-change", "/api/work"];

  server.decorateRequest("user", undefined);
  server.decorateRequest("assistant", undefined);
  server.addHook("onRequest", async (req, reply) => {
    reply.headers({ "x-content-type-options": "nosniff", "x-frame-options": "SAMEORIGIN", "referrer-policy": "same-origin", "x-robots-tag": "noindex, nofollow" });
    // a website can give its own name this computer's address, and would then be let in as if it were the program
    if (o.local && !isHere(req.headers.host)) return reply.code(403).send({ error: t("Open the program at localhost, or set ATAVUS_URL to the address you use.") });
    if (!sameSite(req, url)) return reply.code(403).send({ error: t("This came from another website, so it was not done.") });
    // a key is for one tree, and for nothing else here; whoever is signed in too doesn't matter then
    const bearer = /^Bearer (atavus_\S+)$/i.exec(req.headers.authorization ?? "")?.[1], key = req.headers[KEY_HEADER] ?? bearer; // some apps can only send the second
    if (key !== undefined) {
      const got = o.assistants?.let(String(key));
      if (!got) return reply.code(401).send({ error: t("This key doesn't work any more. Ask the user to connect again in Atavus, under Settings > AI assistants.") });
      if (req.routeOptions.url !== "/t/:tree/api/*") return reply.code(403).send({ error: "A key is only for the tree it was made for." });
      req.assistant = { ...got.it, may: got.may };
      return;
    }
    if (!accounts) return;
    const token = cookieOf(req, COOKIE), s = accounts.session(token);
    if (s) { req.user = s.user; if (s.renew) cookie(req, reply, COOKIE, token!, SESSION_DAYS * 86_400); }
    const who = req.routeOptions.config?.who;
    // the web app itself is for anyone: it has the sign-in page, and nothing of the family
    if (who === "anyone" || !/^\/(api|t\/:tree\/api)\//.test(req.routeOptions.url ?? "")) return;
    if (!s) return reply.code(401).send({ error: t("You are signed out. Reload the page to sign in."), signedOut: true });
    if (s.user.guest && !GUEST.includes(req.routeOptions.url!)) return reply.code(403).send({ error: t("This link is only for looking at the tree.") });
    if (who !== "signed-in" && !s.user.owner) return reply.code(403).send({ error: t("Only an owner can do this.") });
  });

  const anyone = { config: { who: "anyone" as const } }, signedIn = { config: { who: "signed-in" as const } };
  server.get("/api/me", anyone, async (req, reply) => {
    reply.header("cache-control", "no-store");
    if (!accounts) return { login: false };
    if (req.user && !req.user.guest) accounts.setLanguage(req.user.id, askedLanguage(req.headers.cookie));
    return { login: true, ...(accounts.empty && { setUp: true }), user: req.user ? me(req.user) : null, ...(oidc && { sso: oidc.config.name }), ...(o.notices && { mail: true }) };
  });
  if (!accounts) return;

  const orSay = async <T>(reply: FastifyReply, fn: () => T | Promise<T>) => {
    try { return await fn(); } catch (e) { if (e instanceof AccountError) return reply.code(e.code).send({ error: e.message }); throw e; }
  };
  type Form = { name?: unknown; username?: unknown; password?: unknown; current?: unknown; token?: unknown } | null;
  const post = <B = Form>(path: string, opts: typeof anyone | typeof signedIn | object, fn: (body: NonNullable<B>, req: FastifyRequest, reply: FastifyReply) => unknown) =>
    server.post<{ Body: B }>(path, opts, async (req, reply) => orSay(reply, () => fn((req.body ?? {}) as NonNullable<B>, req as FastifyRequest, reply)));

  post("/api/setup", anyone, async (b, req, reply) => { const u = await accounts.setUp(b); letIn(req, reply, u); return { ok: true }; });

  /** Right password, or a sentence about it. */
  const checked = async (req: FastifyRequest, username: string, password: unknown): Promise<User> => {
    const name = username.trim().toLowerCase().slice(0, 100), keys: [string, number][] = [[`${req.ip} ${name}`, 5], [`ip ${req.ip}`, 30], [`name ${name}`, 50]], wait = tries.wait(keys);
    if (wait) throw new AccountError(tn(wait, "Too many wrong tries. Wait {n} minute and try again.", "Too many wrong tries. Wait {n} minutes and try again."), 429);
    tries.add(keys);
    const u = await accounts.check(name, password);
    if (!u) throw new AccountError(t("The user name or password is not right."), 401);
    tries.forget([keys[0]!]);
    return u;
  };
  post("/api/login", anyone, async (b, req, reply) => { letIn(req, reply, await checked(req, String(b.username ?? ""), b.password)); return { ok: true }; });
  post("/api/logout", anyone, (_b, req, reply) => { accounts.signOut(cookieOf(req, COOKIE)); cookie(req, reply, COOKIE, "", 0); return { ok: true }; });

  // ---- one's own account
  post("/api/me/name", signedIn, (b, req) => { accounts.rename(req.user!.id, b.name); return { ok: true }; });
  post("/api/me/password", signedIn, async (b, req) => {
    if (req.user!.password) await checked(req, req.user!.username, b.current).catch((e: AccountError) => { throw e.code === 401 ? new AccountError(t("The password you have now is not right.")) : e; });
    await accounts.setPassword(req.user!.id, b.password);
    accounts.signOutOthers(req.user!.id, cookieOf(req, COOKIE));
    return { ok: true };
  });
  post("/api/me/sign-out-others", signedIn, (_b, req) => { accounts.signOutOthers(req.user!.id, cookieOf(req, COOKIE)); return { ok: true }; });

  post<{ email?: unknown; notices?: unknown } | null>("/api/me/mail", signedIn, (b, req) => { accounts.setMail(req.user!.id, b.email, b.notices !== false); return { ok: true }; });
  post("/api/me/mail/test", signedIn, async (_b, req) => {
    if (!o.notices) throw new AccountError(t("This server can't send e-mail."));
    await o.notices.test(req.user!);
    return { ok: true };
  });

  // ---- links: the secret is sent in the body, so that it is in no log
  post("/api/link/look", anyone, (b) => {
    const l = accounts.look(b.token), names = treeNames();
    return { kind: l.kind, name: l.name, by: l.by, owner: l.owner, trees: Object.keys(l.access).map((t) => names.get(t)).filter(Boolean), ...(l.userId && { username: accounts.user(l.userId)?.username }) };
  });
  post("/api/link/accept", anyone, async (b, req, reply) => { const u = await accounts.accept(b.token, b); letIn(req, reply, u); return { ok: true }; });

  // a link to look. Someone with an account stays who they are
  post("/api/link/open", anyone, (b, req, reply) => {
    const { user, tree } = accounts.guest(b.token);
    if (req.user && !req.user.guest) return { tree, as: req.user.name, sees: !!accounts.roleOn(req.user, tree) };
    letIn(req, reply, user);
    return { tree };
  });

  // ---- people: owners only
  type Asked = { name?: unknown; owner?: unknown; access?: unknown; living?: unknown } | null;
  server.get("/api/users", async (_req, reply) => reply.header("cache-control", "no-store").send({ users: accounts.users(), links: accounts.links(), guests: accounts.guests(), calendars: accounts.calendars(), url: url && new URL(url).origin, backupAt: accounts.backups()[0]?.at ?? null }));
  post<Asked>("/api/users/invite", {}, (b, req) => accounts.invite(b.name, req.user!.name, b.owner === true, accessFrom(b.access), b.living === true));
  post<{ name?: unknown; tree?: unknown; living?: unknown; until?: unknown } | null>("/api/users/guests", {}, (b, req) => {
    if (typeof b.tree !== "string" || !treeNames().has(b.tree)) throw new AccountError(t("Choose a tree."));
    return accounts.addGuest(b, b.tree, req.user!.name);
  });
  server.delete<{ Params: { id: string } }>("/api/users/links/:id", async (req) => { accounts.removeLink(req.params.id); return { ok: true }; });
  server.put<{ Params: { id: string }; Body: Asked }>("/api/users/:id", async (req, reply) => orSay(reply, () => accounts.setAccess(req.params.id, req.body?.owner === true, accessFrom(req.body?.access), req.body?.living === true)));
  server.delete<{ Params: { id: string } }>("/api/users/:id", async (req, reply) => orSay(reply, () => { accounts.remove(req.params.id); return { ok: true }; }));
  server.post<{ Params: { id: string } }>("/api/users/:id/reset", async (req, reply) => orSay(reply, () => accounts.resetLink(req.params.id, req.user!.name)));

  // ---- the outside service: the browser goes there and comes back
  if (!oidc) return;
  const say = (reply: FastifyReply, e: unknown) => {
    if (!(e instanceof OidcError || e instanceof AccountError)) throw e;
    return reply.redirect(`/#sso=${encodeURIComponent(e.message)}`);
  };
  server.get<{ Querystring: { connect?: string } }>("/api/sso/start", anyone, async (req, reply) => {
    try {
      const { url, state } = await oidc.start(req.query.connect !== undefined && !req.user?.guest ? req.user?.id : undefined);
      cookie(req, reply, SSO, state, 600);
      return reply.header("cache-control", "no-store").redirect(url);
    } catch (e) { return say(reply, e); }
  });
  server.get<{ Querystring: { state?: string; code?: string; error?: string } }>("/api/sso/callback", { ...anyone, logLevel: "warn" }, async (req, reply) => {
    try {
      const { who, connect } = await oidc.finish(req.query, cookieOf(req, SSO)), role = oidc.roleOf(who.groups);
      const access: Access = role === "editor" || role === "viewer" ? { [EVERY]: role } : {};
      let u = accounts.byOutside(who.issuer, who.subject);
      if (connect) {
        if (req.user?.id !== connect) throw new OidcError(t("You were signed out meanwhile. Sign in and try again."));
        accounts.connect(connect, who.issuer, who.subject);
        return reply.redirect("/#sso=connected");
      }
      if (!u) {
        if (!role || (accounts.empty && role !== "owner")) throw new OidcError(accounts.empty ? t("There is no owner here yet. Make the owner's account first.") : t("{name} knows you, but you have no account here. Ask the owner for an invitation.", { name: oidc.config.name }));
        u = accounts.fromOutside(who.issuer, who.subject, who, role === "owner", access);
      } else if (!u.password && oidc.groups && (u.owner !== (role === "owner") || u.access[EVERY] !== access[EVERY])) {
        // an account made by the service follows its groups, next to the trees it was given here;
        // one with a password is the owner's to decide
        const { [EVERY]: _, ...given } = u.access;
        u = accounts.setAccess(u.id, role === "owner", { ...given, ...access }, u.living);
      }
      letIn(req, reply, u);
      return reply.redirect("/");
    } catch (e) { return say(reply, e); }
  });
}
