// Signing in through an outside service that speaks OpenID Connect: Authelia,
// Authentik, Keycloak and the like. An extra: the program has accounts of its
// own and works without any of this.

import { t as t_ } from "@atavus/model";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

export interface OidcConfig {
  issuer: string; clientId: string; clientSecret: string;
  /** On the button. */ name: string;
  /** The address people open this program at; the service sends them back there. */ url: string;
  /** Groups of the service whose people get an account here by themselves. */
  owners: string[]; editors: string[]; viewers: string[];
}
export interface Outsider { issuer: string; subject: string; name: string; username: string; groups: string[] }
export class OidcError extends Error {}

/** The settings, when there are any. Throws when half of them are missing. */
export function oidcFrom(env: Record<string, string | undefined>): OidcConfig | undefined {
  const issuer = env.ATAVUS_OIDC_ISSUER?.trim();
  if (!issuer) return undefined;
  const clientSecret = env.ATAVUS_OIDC_CLIENT_SECRET_FILE ? readFileSync(env.ATAVUS_OIDC_CLIENT_SECRET_FILE, "utf8").trim() : env.ATAVUS_OIDC_CLIENT_SECRET?.trim();
  const clientId = env.ATAVUS_OIDC_CLIENT_ID?.trim(), url = env.ATAVUS_URL?.trim().replace(/\/+$/, "");
  if (!clientId || !clientSecret || !url) throw new Error("Signing in through another service also needs ATAVUS_URL, ATAVUS_OIDC_CLIENT_ID and ATAVUS_OIDC_CLIENT_SECRET (or ATAVUS_OIDC_CLIENT_SECRET_FILE).");
  for (const u of [issuer, url]) new URL(u);
  // the answers are trusted because they come straight from the service, over a connection nobody can change
  if (!secure(issuer)) throw new Error("ATAVUS_OIDC_ISSUER must be an https address.");
  const list = (v?: string) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  return { issuer, clientId, clientSecret, url, name: env.ATAVUS_OIDC_NAME?.trim() || "single sign-on", owners: list(env.ATAVUS_OIDC_OWNERS), editors: list(env.ATAVUS_OIDC_EDITORS), viewers: list(env.ATAVUS_OIDC_VIEWERS) };
}
const secure = (u: string) => { const { protocol, hostname } = new URL(u); return protocol === "https:" || hostname === "localhost" || hostname === "127.0.0.1"; };

interface Service { issuer: string; authorization_endpoint: string; token_endpoint: string; userinfo_endpoint?: string; scopes_supported?: string[]; token_endpoint_auth_methods_supported?: string[] }
interface Pending { nonce: string; verifier: string; at: number; /** Someone signed in here who wants to connect their account. */ connect?: string }

const MINUTES = 10, MOST = 1000;
const secret = () => randomBytes(32).toString("base64url");
const groupsOf = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : typeof v === "string" ? [v] : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");

export class Oidc {
  constructor(readonly config: OidcConfig) {}
  private service?: Promise<Service>;
  private readonly pending = new Map<string, Pending>();
  private get back() { return `${this.config.url}/api/sso/callback`; }

  private find(): Promise<Service> {
    this.service ??= ask(`${this.config.issuer.replace(/\/$/, "")}/.well-known/openid-configuration`).then((s) => {
      const x = s as unknown as Service;
      if (x.issuer !== this.config.issuer) throw new OidcError(t_("The service calls itself {issuer}: ATAVUS_OIDC_ISSUER must be exactly that.", { issuer: x.issuer }));
      for (const u of [x.authorization_endpoint, x.token_endpoint, x.userinfo_endpoint]) if (u && !secure(u)) throw new OidcError(t_("The service has an address without https."));
      return x;
    });
    this.service.catch(() => (this.service = undefined));
    return this.service;
  }

  /** Where to send the browser, and what it must bring back. */
  async start(connect?: string): Promise<{ url: string; state: string }> {
    const s = await this.find(), state = secret(), p: Pending = { nonce: secret(), verifier: secret(), at: Date.now(), ...(connect && { connect }) };
    for (const [k, v] of this.pending) if (Date.now() - v.at > MINUTES * 60_000 || this.pending.size >= MOST) this.pending.delete(k);
    this.pending.set(state, p);
    const url = new URL(s.authorization_endpoint);
    // asked for groups only when they are used: some services refuse what they don't know
    for (const [k, v] of Object.entries({
      response_type: "code", client_id: this.config.clientId, redirect_uri: this.back, scope: this.groups && (!s.scopes_supported || s.scopes_supported.includes("groups")) ? "openid profile groups" : "openid profile", state, nonce: p.nonce,
      code_challenge: createHash("sha256").update(p.verifier).digest("base64url"), code_challenge_method: "S256",
    })) url.searchParams.set(k, v);
    return { url: url.href, state };
  }

  /** The browser is back. `kept`: the state it was given at the start, so that a link made by someone else doesn't work. */
  async finish(q: { state?: string; code?: string; error?: string }, kept: string | undefined): Promise<{ who: Outsider; connect?: string }> {
    const p = q.state && q.state === kept ? this.pending.get(q.state) : undefined;
    if (q.state) this.pending.delete(q.state);
    if (!p || Date.now() - p.at > MINUTES * 60_000) throw new OidcError(t_("That took too long, or was started in another window. Try again."));
    if (q.error || !q.code) throw new OidcError(t_("{name} did not let you in.", { name: this.config.name }));
    const s = await this.find(), { clientId, clientSecret } = this.config, methods = s.token_endpoint_auth_methods_supported;
    const body = new URLSearchParams({ grant_type: "authorization_code", code: q.code, redirect_uri: this.back, code_verifier: p.verifier }), headers: Record<string, string> = {};
    if (methods && !methods.includes("client_secret_basic")) { body.set("client_id", clientId); body.set("client_secret", clientSecret); }
    else headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString("base64")}`;
    const t = await ask(s.token_endpoint, { method: "POST", headers, body });
    const c = claims(str(t.id_token)), aud = groupsOf(c.aud);
    if (c.iss !== s.issuer || !aud.includes(clientId) || (aud.length > 1 && c.azp !== clientId) || typeof c.exp !== "number" || c.exp * 1000 < Date.now() - 60_000 || c.nonce !== p.nonce || !str(c.sub)) throw new OidcError(t_("The answer from {name} is not for this program.", { name: this.config.name }));
    // names and groups are often only here
    const info = s.userinfo_endpoint && t.access_token ? await ask(s.userinfo_endpoint, { headers: { authorization: `Bearer ${str(t.access_token)}` } }) : {};
    if (info.sub !== undefined && info.sub !== c.sub) throw new OidcError(t_("The answer from {name} is about someone else.", { name: this.config.name }));
    const all = { ...c, ...info }, username = str(all.preferred_username) || str(all.email);
    return { who: { issuer: s.issuer, subject: str(c.sub), name: str(all.name) || username, username, groups: groupsOf(all.groups) }, ...(p.connect && { connect: p.connect }) };
  }

  /** Whether groups say anything here. */
  get groups() { const c = this.config; return c.owners.length + c.editors.length + c.viewers.length > 0; }
  /** What the groups of someone give them here; undefined: nothing. */
  roleOf(groups: string[]): "owner" | "editor" | "viewer" | undefined {
    const inOne = (l: string[]) => l.some((g) => groups.includes(g)), c = this.config;
    return inOne(c.owners) ? "owner" : inOne(c.editors) ? "editor" : inOne(c.viewers) ? "viewer" : undefined;
  }
}

function claims(token: string): Record<string, unknown> {
  try { return JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8")) as Record<string, unknown>; } catch { throw new OidcError(t_("The service gave an answer that can't be read.")); }
}
async function ask(url: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  let r: Response;
  try { r = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(10_000) }); } catch { throw new OidcError(t_("The sign-in service doesn't answer.")); }
  if (!r.ok) throw new OidcError(t_("The sign-in service refused ({status}).", { status: r.status }));
  try { return await r.json() as Record<string, unknown>; } catch { throw new OidcError(t_("The service gave an answer that can't be read.")); }
}
