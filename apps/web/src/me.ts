// Who is using the page, and what they may do. The server refuses what isn't
// allowed; here it decides what is shown at all.

import { t } from "@atavus/model";
import { errorText } from "./api";

export interface Me { id: string; name: string; username: string; owner: boolean; password: boolean; outside: boolean; /** Where, and whether, to tell them about suggestions. */ email?: string; notices: boolean; /** Came with a link to look, and has no account. */ guest?: true }
interface Answer { login: boolean; /** Nobody has an account yet. */ setUp?: boolean; user?: Me | null; /** The name of another service to sign in with. */ sso?: string; /** The server can send e-mail. */ mail?: true }
export type Role = "viewer" | "editor" | "owner";
export type Access = Record<string, "viewer" | "editor">;
export interface Person extends Me { access: Access; /** Sees the living in trees they can only look at. */ living: boolean; createdAt: string; seenAt?: string }
export interface Link { id: string; kind: "invite" | "reset"; name: string; owner: boolean; access: Access; living: boolean; userId?: string; by: string; expiresAt: string }
/** A link to look at one tree, for anyone who has it. */
export interface GuestLink { id: string; name: string; tree: string; living: boolean; by: string; token: string; createdAt: string; seenAt?: string; expiresAt?: string }
/** A calendar of birthdays that apps fetch by themselves. */
export interface CalendarLink { id: string; name: string; tree: string; person: string; living: boolean; values: Record<string, number>; by: string; token: string; createdAt: string; seenAt?: string }
export interface LinkInfo { kind: "invite" | "reset"; name: string; by: string; owner: boolean; trees: string[]; username?: string }

export const who: Answer = { login: false };
/** Without logins everyone may do everything. Set before anything is drawn, and the same until the page is loaded again. */
export const may = {
  edit: true, own: true,
  /** False: living people are only "Living" in the open tree. */
  living: true,
  /** On a phone, which is for looking only: the screen is too small to edit on. The server still knows better what they may do. */
  phone: matchMedia("(pointer: coarse) and (max-width: 720px), (pointer: coarse) and (max-height: 500px)").matches,
};

export async function askWho(): Promise<Answer> {
  const r = await fetch("/api/me");
  if (!r.ok) throw new Error(t("The server doesn't answer."));
  Object.assign(who, { setUp: undefined, user: undefined, sso: undefined, mail: undefined }, await r.json() as Answer);
  if (!role) may.own = may.edit = !who.login || !!who.user?.owner; // before a tree is open
  return who;
}
/** What they may do with the open tree, as the server said with it. */
let role: Role | undefined;
export function setRole(r: Role, hidesLiving: boolean) { role = r; may.living = !hidesLiving; may.own = r === "owner" && !may.phone; may.edit = r !== "viewer" && !may.phone; }
export const myRole = () => role;

async function send<T = { ok: true }>(method: string, url: string, body?: object): Promise<T> {
  const r = await fetch(url, { method, ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  if (!r.ok) throw new Error(errorText(new Error(`${method} ${url}: ${r.status} ${await r.text()}`)));
  return r.json() as Promise<T>;
}
export const account = {
  setUp: (p: { name: string; username: string; password: string }) => send("POST", "/api/setup", p),
  signIn: (username: string, password: string) => send("POST", "/api/login", { username, password }),
  signOut: () => send("POST", "/api/logout", {}),
  rename: (name: string) => send("POST", "/api/me/name", { name }),
  password: (current: string, password: string) => send("POST", "/api/me/password", { current, password }),
  mail: (email: string, notices: boolean) => send("POST", "/api/me/mail", { email, notices }),
  testMail: () => send("POST", "/api/me/mail/test", {}),
  signOutOthers: () => send("POST", "/api/me/sign-out-others", {}),
  look: (token: string) => send<LinkInfo>("POST", "/api/link/look", { token }),
  open: (token: string) => send<{ tree: string; /** Signed in already, as this one. */ as?: string; sees?: boolean }>("POST", "/api/link/open", { token }),
  accept: (token: string, p: { name?: string; username?: string; password: string }) => send("POST", "/api/link/accept", { token, ...p }),
};
export const users = {
  all: () => send<{ users: Person[]; links: Link[]; guests: GuestLink[]; calendars: CalendarLink[]; /** Where people open the program, when the server knows. */ url?: string; backupAt: string | null }>("GET", "/api/users"),
  invite: (name: string, owner: boolean, access: Access, living: boolean) => send<{ token: string }>("POST", "/api/users/invite", { name, owner, access, living }),
  addGuest: (p: { name: string; tree: string; living: boolean; /** The moment it stops working; null: when it is taken back. */ until: string | null }) => send<GuestLink>("POST", "/api/users/guests", p),
  addCalendar: (p: { name: string; tree: string; person?: string; living: boolean; values: Record<string, number> }) => send<CalendarLink>("POST", "/api/users/calendars", p),
  removeCalendar: (id: string) => send("DELETE", `/api/users/calendars/${id}`),
  setAccess: (id: string, owner: boolean, access: Access, living: boolean) => send<Person>("PUT", `/api/users/${id}`, { owner, access, living }),
  remove: (id: string) => send("DELETE", `/api/users/${id}`),
  reset: (id: string) => send<{ token: string }>("POST", `/api/users/${id}/reset`, {}),
  removeLink: (id: string) => send("DELETE", `/api/users/links/${id}`),
};
