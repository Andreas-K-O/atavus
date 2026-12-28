// Who may use the program: accounts, invitations, who is signed in, and what
// each may do with which tree. In a small database of its own beside the
// trees, so a tree that is copied or sent to someone takes no accounts along.

import { msg, say, t, type Marked } from "@atavus/model";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Role = "viewer" | "editor" | "owner";
export type TreeRole = Exclude<Role, "owner">;
/** What someone may do, by tree; EVERY is every tree, also the ones made later. */
export type Access = Record<string, TreeRole>;
export const EVERY = "*";

export interface User {
  id: string; name: string; username: string;
  /** May do everything, with every tree. */ owner: boolean;
  access: Access;
  /** Sees living people in the trees they can only look at. Whoever may change a tree sees everyone in it. */ living: boolean;
  /** Can sign in with a password. */ password: boolean;
  /** Can sign in through the outside service. */ outside: boolean;
  /** Where to tell them about suggestions, if they want to be told. */ email?: string; notices: boolean;
  /** Not someone with an account, but whoever has a link to look at one tree. */ guest?: true;
  createdAt: string; seenAt?: string;
}
/** A link to look at one tree, for anyone who has it, until it is taken back. */
export interface GuestLink { id: string; name: string; tree: string; living: boolean; by: string; token: string; createdAt: string; seenAt?: string; expiresAt?: string }
/** A calendar of birthdays that apps fetch by themselves, for anyone who has its address, until it is taken back. */
export interface CalendarLink { id: string; name: string; tree: string; person: string; living: boolean; /** The choices of the report. */ values: Record<string, number>; language?: string; by: string; token: string; createdAt: string; seenAt?: string }
export interface Invite { id: string; kind: "invite" | "reset"; name: string; owner: boolean; access: Access; living: boolean; userId?: string; by: string; expiresAt: string }

/** Something the person can do something about. */
export class AccountError extends Error { constructor(message: string, readonly code = 400) { super(message); } }

const DAY = 86_400_000;
export const SESSION_DAYS = 30;
const LINK_DAYS = { invite: 7, reset: 2 };
const SCHEMA = 5;

/** Begins the user name of a link to look: no one can choose such a name, or sign in with it. */
const GUEST = "link:";
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");

// passwords: scrypt, one at a time, so that many tries can't take all memory
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
let queue: Promise<unknown> = Promise.resolve();
const derive = (password: string, salt: Buffer): Promise<Buffer> => {
  const next = queue.then(() => new Promise<Buffer>((ok, no) => scrypt(password.normalize("NFKC"), salt, 32, COST, (e, k) => (e ? no(e) : ok(k)))));
  queue = next.catch(() => {});
  return next;
};
async function hashPassword(password: string) { const salt = randomBytes(16); return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString("base64")}$${(await derive(password, salt)).toString("base64")}`; }
async function matches(password: string, stored: string | null): Promise<boolean> {
  const [, , , , salt, key] = (stored ?? "").split("$");
  // also when there is no such person: the time it takes must not tell
  const got = await derive(password, Buffer.from(salt ?? "bm9ib2R5", "base64")), want = Buffer.from(key ?? "", "base64");
  return want.length === got.length && timingSafeEqual(got, want);
}

const text = (v: unknown, asked: Marked, most: number) => {
  const s = typeof v === "string" ? v.normalize("NFC").replace(/\s+/g, " ").trim() : "";
  if (!s || s.length > most) throw new AccountError(say(asked, { most }));
  return s;
};
const nameFrom = (v: unknown) => text(v, msg("Give a name, up to {most} letters."), 80);
const usernameFrom = (v: unknown) => {
  const s = text(v, msg("Give a user name, up to {most} letters."), 60).toLowerCase();
  if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M}._@+-]*$/u.test(s)) throw new AccountError(t("A user name has letters, digits and . _ - @ only, without spaces."));
  return s;
};
const passwordFrom = (v: unknown) => {
  if (typeof v !== "string" || !v) throw new AccountError(t("Choose a password.")); // how long is up to them
  if (v.length > 200) throw new AccountError(t("The password is too long."));
  return v;
};
export function accessFrom(v: unknown): Access {
  if (!v || typeof v !== "object") return {};
  return Object.fromEntries(Object.entries(v).filter(([tree, r]) => tree.length <= 200 && (r === "viewer" || r === "editor")).slice(0, 1000)) as Access;
}

interface UserRow { id: string; name: string; username: string; password: string | null; owner: number; subject: string | null; created_at: string; seen_at: string | null; living: number; email: string | null; notices: number }
interface GuestRow { user_id: string; token: string; tree: string; by_name: string; expires_at: string | null }
interface CalendarRow { id: string; name: string; token: string; tree: string; person: string; living: number; choices: string; language: string | null; by_name: string; created_at: string; seen_at: string | null }
interface LinkRow { id: string; kind: "invite" | "reset"; name: string; user_id: string | null; owner: number; access: string; by_name: string; expires_at: string; living: number }

// a link to look. The secret itself is kept: the owner can copy it again, and whoever can read this file can read the trees beside it
const GUESTS = "CREATE TABLE IF NOT EXISTS guests (user_id TEXT PRIMARY KEY REFERENCES users ON DELETE CASCADE, token TEXT NOT NULL UNIQUE, tree TEXT NOT NULL, by_name TEXT NOT NULL, expires_at TEXT);";
// the secret is kept for the same reason
const CALENDARS = "CREATE TABLE IF NOT EXISTS calendars (id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, tree TEXT NOT NULL, person TEXT NOT NULL, living INTEGER NOT NULL, choices TEXT NOT NULL, language TEXT, by_name TEXT NOT NULL, created_at TEXT NOT NULL, seen_at TEXT);";
const BACKUP = /^accounts-(\d{4}-\d\d-\d\d)_(\d\d)-(\d\d)-(\d\d)\.sqlite$/, KEEP_BACKUPS = 14;
/** What a backup says is in it. */
function contentOf(file: string): string | undefined {
  try {
    const db = new DatabaseSync(file, { readOnly: true });
    try { return (db.prepare("SELECT value FROM meta WHERE key = 'content'").get() as { value: string } | undefined)?.value; } finally { db.close(); }
  } catch { return undefined; }
}

export class Accounts {
  private readonly db: DatabaseSync;
  constructor(private readonly file: string) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    try { this.prepare(file); } catch (e) { this.db.close(); throw e; } // a file that is no use must not stay locked
  }
  private prepare(file: string) {
    if (file !== ":memory:") try { chmodSync(file, 0o600); } catch { /* not on every system */ }
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    const version = Number((this.db.prepare("SELECT value FROM meta WHERE key = 'schema'").get() as { value: string } | undefined)?.value ?? 0);
    if (version > SCHEMA) throw new Error("The accounts were written by a newer version of the program.");
    if (!version) this.db.exec(`BEGIN;
      CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE, password TEXT, owner INTEGER NOT NULL, issuer TEXT, subject TEXT, created_at TEXT NOT NULL, seen_at TEXT, living INTEGER NOT NULL DEFAULT 0, email TEXT, notices INTEGER NOT NULL DEFAULT 1, UNIQUE (issuer, subject));
      CREATE TABLE access (user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, tree TEXT NOT NULL, role TEXT NOT NULL, PRIMARY KEY (user_id, tree));
      CREATE TABLE sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, seen_at TEXT NOT NULL);
      CREATE TABLE links (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, name TEXT NOT NULL, user_id TEXT REFERENCES users ON DELETE CASCADE, owner INTEGER NOT NULL, access TEXT NOT NULL, by_name TEXT NOT NULL, expires_at TEXT NOT NULL, living INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE views (user_id TEXT NOT NULL REFERENCES users ON DELETE CASCADE, tree TEXT NOT NULL, view TEXT NOT NULL, PRIMARY KEY (user_id, tree));
      ${GUESTS} ${CALENDARS}
      INSERT INTO meta VALUES ('schema', '${SCHEMA}');
      COMMIT`);
    // 2: who sees the living. Those who were here before keep what they had: everyone saw them
    if (version === 1) this.db.exec(`BEGIN;
      ALTER TABLE users ADD COLUMN living INTEGER NOT NULL DEFAULT 0; UPDATE users SET living = 1;
      ALTER TABLE links ADD COLUMN living INTEGER NOT NULL DEFAULT 0; UPDATE links SET living = 1;
      UPDATE meta SET value = '2' WHERE key = 'schema';
      COMMIT`);
    // 3: e-mail
    if (version === 1 || version === 2) this.db.exec(`BEGIN;
      ALTER TABLE users ADD COLUMN email TEXT; ALTER TABLE users ADD COLUMN notices INTEGER NOT NULL DEFAULT 1;
      UPDATE meta SET value = '3' WHERE key = 'schema';
      COMMIT`);
    // 4: links to look
    if (version >= 1 && version <= 3) this.db.exec(`BEGIN; ${GUESTS} UPDATE meta SET value = '4' WHERE key = 'schema'; COMMIT`);
    // 5: calendars to follow
    if (version >= 1 && version <= 4) this.db.exec(`BEGIN; ${CALENDARS} UPDATE meta SET value = '5' WHERE key = 'schema'; COMMIT`);
  }
  close() { this.db.close(); }

  // ---------------------------------------------------------------- backups: who there is and what they may do, not who is signed in

  get backupDir() { return join(dirname(this.file), "accounts-backups"); }
  /** Backups, newest first. */
  backups(): { file: string; at: string }[] {
    if (this.file === ":memory:" || !existsSync(this.backupDir)) return [];
    return readdirSync(this.backupDir).filter((f) => BACKUP.test(f)).sort().reverse().map((file) => { const [, d, h, m, s] = BACKUP.exec(file)!; return { file, at: `${d}T${h}:${m}:${s}.000Z` }; });
  }
  private get content() {
    const h = createHash("sha256");
    for (const sql of ["SELECT id, name, username, password, owner, issuer, subject, living, email, notices FROM users ORDER BY id", "SELECT * FROM access ORDER BY user_id, tree", "SELECT * FROM views ORDER BY user_id, tree", "SELECT * FROM guests ORDER BY user_id", "SELECT id, name, token, tree, person, living, choices, language, by_name FROM calendars ORDER BY id"]) h.update(JSON.stringify(this.all(sql)));
    return h.digest("hex");
  }
  /** A checked copy, when something is different from the newest one. Gives the newest backup's file. */
  backup(): string | undefined {
    if (this.file === ":memory:" || this.empty) return undefined;
    const last = this.backups()[0], content = this.content;
    if (last && contentOf(join(this.backupDir, last.file)) === content) return join(this.backupDir, last.file);
    mkdirSync(this.backupDir, { recursive: true, mode: 0o700 });
    // never over an older one: a second later when this second is taken
    let path = "";
    for (let at = Date.now(); !path || existsSync(path); at += 1000) path = join(this.backupDir, `accounts-${new Date(at).toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19)}.sqlite`);
    const part = `${path}.part`;
    rmSync(part, { force: true });
    try {
      this.db.exec(`VACUUM INTO '${part.replace(/'/g, "''")}'`);
      try { chmodSync(part, 0o600); } catch { /* not on every system */ }
      const db = new DatabaseSync(part);
      try {
        db.exec("DELETE FROM sessions; DELETE FROM links");
        db.prepare("INSERT INTO meta VALUES ('content', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(content);
        db.exec("VACUUM"); // so that nothing of what was deleted is left in the file
        if ((db.prepare("PRAGMA quick_check").get() as { quick_check: string }).quick_check !== "ok") throw new Error("The backup of the accounts did not pass its check. The disk may be failing.");
      } finally { db.close(); }
      renameSync(part, path);
    } catch (e) { rmSync(part, { force: true }); throw e; }
    for (const old of this.backups().slice(KEEP_BACKUPS)) rmSync(join(this.backupDir, old.file), { force: true });
    return path;
  }
  /** Make the accounts what they were in a backup. Everyone signs in again. What is there now is backed up first. */
  restore(file: string): { users: number; owners: number } {
    if (!existsSync(file) || !statSync(file).isFile()) throw new AccountError(t("There is no such file."));
    const tmp = `${this.file}.restore`, clean = () => { for (const end of ["", "-wal", "-shm", "-journal"]) rmSync(tmp + end, { force: true }); };
    clean();
    try {
      copyFileSync(file, tmp);
      let users: User[];
      try { const from = new Accounts(tmp); try { users = from.users(); } finally { from.close(); } } catch { throw new AccountError(t("This is not a backup of the accounts, or it is damaged. Nothing was changed.")); }
      if (!users.some((u) => u.owner)) throw new AccountError(t("There is no owner in this backup. Nothing was changed."));
      this.backup(); // after the copy was taken: the oldest may go now
      this.db.exec(`ATTACH '${tmp.replace(/'/g, "''")}' AS old`);
      try {
        this.together(() => {
          for (const t of ["sessions", "links", "views", "access", "calendars", "users"]) this.db.exec(`DELETE FROM main.${t}`);
          for (const t of ["users", "access", "views", "guests", "calendars"]) {
            const cols = this.all<{ name: string }>(`PRAGMA main.table_info(${t})`).map((c) => c.name).join(", ");
            this.db.exec(`INSERT INTO main.${t} (${cols}) SELECT ${cols} FROM old.${t}`);
          }
        });
      } finally { this.db.exec("DETACH old"); }
      return { users: users.length, owners: users.filter((u) => u.owner).length };
    } finally { clean(); }
  }

  private all<T>(sql: string, ...p: (string | number | null)[]) { return this.db.prepare(sql).all(...p) as T[]; }
  private one<T>(sql: string, ...p: (string | number | null)[]) { return this.db.prepare(sql).get(...p) as T | undefined; }
  private run(sql: string, ...p: (string | number | null)[]) { return Number(this.db.prepare(sql).run(...p).changes); }
  private together<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const r = fn(); this.db.exec("COMMIT"); return r; } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  // ---------------------------------------------------------------- people

  private asUser(r: UserRow): User {
    const access = Object.fromEntries(this.all<{ tree: string; role: TreeRole }>("SELECT tree, role FROM access WHERE user_id = ?", r.id).map((a) => [a.tree, a.role]));
    const guest = r.username.startsWith(GUEST);
    return { ...(guest && { guest }), id: r.id, name: r.name, username: r.username, owner: !!r.owner, access, living: !!r.owner || !!r.living, password: !!r.password, outside: !!r.subject, ...(r.email && { email: r.email }), notices: !!r.notices, createdAt: r.created_at, ...(r.seen_at && { seenAt: r.seen_at }) };
  }
  /** Nobody has an account yet: the first person to open the program makes the owner. */
  get empty() { return !this.one("SELECT 1 FROM users LIMIT 1"); }
  /** Those with an account. */
  users(): User[] { return this.all<UserRow>("SELECT * FROM users ORDER BY owner DESC, name COLLATE NOCASE").map((r) => this.asUser(r)).filter((u) => !u.guest); }
  user(id: string): User | undefined { const r = this.one<UserRow>("SELECT * FROM users WHERE id = ?", id); return r && this.asUser(r); }
  byUsername(username: string): User | undefined { const r = this.one<UserRow>("SELECT * FROM users WHERE username = ?", username.toLowerCase()); return r && this.asUser(r); }
  /** Someone with an account: a link to look can never become one. */
  private need(id: string): User { const u = this.user(id); if (!u || u.guest) throw new AccountError(t("This person no longer has an account."), 404); return u; }

  private insert(u: { name: string; username: string; password?: string; owner: boolean; access: Access; living?: boolean; outside?: { issuer: string; subject: string } }): User {
    if (this.byUsername(u.username)) throw new AccountError(t("Someone has this user name already. Choose another."));
    const id = randomUUID();
    this.run("INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, 1)", id, u.name, u.username, u.password ?? null, u.owner ? 1 : 0, u.outside?.issuer ?? null, u.outside?.subject ?? null, new Date().toISOString(), u.living ? 1 : 0);
    this.giveAccess(id, u.access);
    return this.user(id)!;
  }
  private giveAccess(id: string, access: Access) {
    this.run("DELETE FROM access WHERE user_id = ?", id);
    for (const [tree, role] of Object.entries(access)) this.run("INSERT INTO access VALUES (?, ?, ?)", id, tree, role);
  }

  /** The very first account. */
  async setUp(p: { name?: unknown; username?: unknown; password?: unknown }): Promise<User> {
    const name = nameFrom(p.name), username = usernameFrom(p.username), password = await hashPassword(passwordFrom(p.password));
    return this.together(() => {
      if (!this.empty) throw new AccountError(t("There is an owner already. Sign in, or ask them for an invitation."), 409);
      return this.insert({ name, username, password, owner: true, access: {} });
    });
  }

  /** What someone may do. There is always an owner left. */
  setAccess(id: string, owner: boolean, access: Access, living: boolean): User {
    return this.together(() => {
      const u = this.need(id);
      if (u.owner && !owner) this.keepAnOwner();
      this.run("UPDATE users SET owner = ?, living = ? WHERE id = ?", owner ? 1 : 0, living ? 1 : 0, id);
      this.giveAccess(id, owner ? {} : access);
      return this.need(id);
    });
  }
  private keepAnOwner() { if (this.one<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE owner = 1")!.n < 2) throw new AccountError(t("There must be an owner. Make someone else an owner first.")); }
  /** Also takes back a link to look: whoever came in with it is out at once. */
  remove(id: string) { this.together(() => { if (!this.user(id)?.guest && this.need(id).owner) this.keepAnOwner(); this.run("DELETE FROM users WHERE id = ?", id); this.setLanguage(id, undefined); }); }
  /** Where to tell someone about suggestions; an empty address takes it away. */
  setMail(id: string, email: unknown, notices: boolean) {
    const s = typeof email === "string" ? email.trim() : "";
    if (s && (s.length > 200 || !/^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+\.[^\s@<>(),;:"\\[\]]+$/.test(s))) throw new AccountError(t("This is not an e-mail address."));
    this.run("UPDATE users SET email = ?, notices = ? WHERE id = ?", s || null, notices ? 1 : 0, id);
  }
  /** The language they read in, for letters; undefined: English. */
  languageOf(id: string): string | undefined { return this.one<{ value: string }>("SELECT value FROM meta WHERE key = ?", `language ${id}`)?.value; }
  setLanguage(id: string, code: string | undefined) {
    if (this.languageOf(id) === code) return;
    if (code) this.run("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", `language ${id}`, code); else this.run("DELETE FROM meta WHERE key = ?", `language ${id}`);
  }
  rename(id: string, name: unknown) { this.run("UPDATE users SET name = ? WHERE id = ?", nameFrom(name), id); }

  /** What someone may do with a tree; undefined: it is not there for them. */
  roleOn(u: User, tree: string): Role | undefined {
    if (u.owner) return "owner";
    const roles = [u.access[EVERY], Object.hasOwn(u.access, tree) ? u.access[tree] : undefined];
    return roles.includes("editor") ? "editor" : roles.includes("viewer") ? "viewer" : undefined;
  }
  /** A tree is gone, or a new one has this address: nobody keeps access from an earlier tree. */
  forgetTree(tree: string) {
    this.together(() => {
      this.run("DELETE FROM users WHERE id IN (SELECT user_id FROM guests WHERE tree = ?)", tree);
      this.run("DELETE FROM access WHERE tree = ?", tree);
      this.run("DELETE FROM calendars WHERE tree = ?", tree);
      this.run("DELETE FROM views WHERE tree = ?", tree);
      for (const l of this.all<LinkRow>("SELECT * FROM links")) { const a = JSON.parse(l.access) as Access; if (Object.hasOwn(a, tree)) { delete a[tree]; this.run("UPDATE links SET access = ? WHERE id = ?", JSON.stringify(a), l.id); } }
    });
  }

  /** How someone likes to see a tree: what “What's shown” sets. */
  view(user: string, tree: string): unknown { const r = this.one<{ view: string }>("SELECT view FROM views WHERE user_id = ? AND tree = ?", user, tree); return r && JSON.parse(r.view); }
  setView(user: string, tree: string, view: unknown) { this.run("INSERT INTO views VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET view = excluded.view", user, tree, JSON.stringify(view)); }

  // ---------------------------------------------------------------- signing in

  /** Who has this name and password. */
  async check(username: unknown, password: unknown): Promise<User | undefined> {
    const r = typeof username === "string" ? this.one<UserRow>("SELECT * FROM users WHERE username = ?", username.normalize("NFC").trim().toLowerCase()) : undefined;
    const right = await matches(typeof password === "string" ? password.slice(0, 1000) : "", r?.password ?? null);
    return right && r ? this.user(r.id) : undefined;
  }
  async setPassword(id: string, password: unknown) {
    const hash = await hashPassword(passwordFrom(password));
    this.need(id);
    this.run("UPDATE users SET password = ? WHERE id = ?", hash, id);
  }

  /** Signs someone in; gives the secret for their cookie, of which only a hash is kept. */
  signIn(userId: string): string {
    const token = newToken(), at = new Date().toISOString();
    this.run("DELETE FROM sessions WHERE seen_at < ?", new Date(Date.now() - SESSION_DAYS * DAY).toISOString());
    this.run("INSERT INTO sessions VALUES (?, ?, ?)", hashOf(token), userId, at);
    this.run("UPDATE users SET seen_at = ? WHERE id = ?", at, userId);
    return token;
  }
  /** Who a cookie belongs to. `renew`: it was used after a day without, so it may be kept longer. */
  session(token: string | undefined, at = Date.now()): { user: User; renew: boolean } | undefined {
    if (!token) return undefined;
    const hash = hashOf(token), s = this.one<{ user_id: string; seen_at: string }>("SELECT user_id, seen_at FROM sessions WHERE hash = ?", hash);
    if (!s || at - Date.parse(s.seen_at) > SESSION_DAYS * DAY) return undefined;
    if (this.guestOver(s.user_id, at)) return undefined;
    const user = this.user(s.user_id), renew = at - Date.parse(s.seen_at) > DAY;
    if (renew) { const now = new Date(at).toISOString(); this.run("UPDATE sessions SET seen_at = ? WHERE hash = ?", now, hash); this.run("UPDATE users SET seen_at = ? WHERE id = ?", now, s.user_id); }
    return user && { user, renew };
  }
  signOut(token: string | undefined) { if (token) this.run("DELETE FROM sessions WHERE hash = ?", hashOf(token)); }
  /** Everywhere, except where they are now. */
  signOutOthers(userId: string, token?: string) { this.run("DELETE FROM sessions WHERE user_id = ? AND hash <> ?", userId, token ? hashOf(token) : ""); }

  // ---------------------------------------------------------------- links to look: no account, for anyone who has it

  private guestOver(userId: string, at: number) { const until = this.one<GuestRow>("SELECT * FROM guests WHERE user_id = ?", userId)?.expires_at; return !!until && Date.parse(until) <= at; }
  guests(at = Date.now()): GuestLink[] {
    this.run("DELETE FROM users WHERE id IN (SELECT user_id FROM guests WHERE expires_at <= ?)", new Date(at).toISOString());
    return this.all<GuestRow>("SELECT * FROM guests").map((g) => {
      const u = this.user(g.user_id)!;
      return { id: u.id, name: u.name, tree: g.tree, living: u.living, by: g.by_name, token: g.token, createdAt: u.createdAt, ...(u.seenAt && { seenAt: u.seenAt }), ...(g.expires_at && { expiresAt: g.expires_at }) };
    }).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }
  /** `until`: the moment it stops working; without, when it is taken back. */
  addGuest(p: { name?: unknown; living?: unknown; until?: unknown }, tree: string, by: string, at = Date.now()): GuestLink {
    const name = nameFrom(p.name), ends = p.until === undefined || p.until === null ? undefined : typeof p.until === "string" ? Date.parse(p.until) : NaN;
    if (ends !== undefined && !(ends > at && ends <= at + 100 * 366 * DAY)) throw new AccountError(t("Choose a day that is not over yet."));
    return this.together(() => {
      const u = this.insert({ name, username: GUEST + randomUUID(), owner: false, access: { [tree]: "viewer" }, living: p.living === true });
      this.run("INSERT INTO guests VALUES (?, ?, ?, ?, ?)", u.id, newToken(), tree, by, ends ? new Date(ends).toISOString() : null);
      return this.guests(at).find((g) => g.id === u.id)!;
    });
  }
  /** Which link this is, when it still works. */
  guest(token: unknown, at = Date.now()): { user: User; tree: string } {
    const g = typeof token === "string" ? this.one<GuestRow>("SELECT * FROM guests WHERE token = ?", token) : undefined;
    if (!g || this.guestOver(g.user_id, at)) throw new AccountError(t("This link doesn't work any more. Ask whoever sent it for a new one."), 404);
    return { user: this.user(g.user_id)!, tree: g.tree };
  }

  // ---------------------------------------------------------------- calendars to follow

  private asCalendar(r: CalendarRow): CalendarLink { return { id: r.id, name: r.name, tree: r.tree, person: r.person, living: !!r.living, values: JSON.parse(r.choices) as Record<string, number>, ...(r.language && { language: r.language }), by: r.by_name, token: r.token, createdAt: r.created_at, ...(r.seen_at && { seenAt: r.seen_at }) }; }
  calendars(): CalendarLink[] { return this.all<CalendarRow>("SELECT * FROM calendars ORDER BY created_at DESC, id").map((r) => this.asCalendar(r)); }
  addCalendar(p: { name: unknown; tree: string; person: string; living: boolean; values: Record<string, number>; language?: string }, by: string): CalendarLink {
    const id = randomUUID();
    this.run("INSERT INTO calendars VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)", id, nameFrom(p.name), newToken(), p.tree, p.person, p.living ? 1 : 0, JSON.stringify(p.values), p.language ?? null, by, new Date().toISOString());
    return this.asCalendar(this.one<CalendarRow>("SELECT * FROM calendars WHERE id = ?", id)!);
  }
  removeCalendar(id: string) { this.run("DELETE FROM calendars WHERE id = ?", id); }
  /** Which one an app asks for; undefined when it was taken back. */
  calendar(token: string): CalendarLink | undefined {
    const r = this.one<CalendarRow>("SELECT * FROM calendars WHERE token = ?", token);
    if (r) this.run("UPDATE calendars SET seen_at = ? WHERE id = ?", new Date().toISOString(), r.id);
    return r && this.asCalendar(r);
  }

  // ---------------------------------------------------------------- links: invitations, and a new password

  private asLink(r: LinkRow): Invite { return { id: r.id, kind: r.kind, name: r.name, owner: !!r.owner, access: JSON.parse(r.access) as Access, living: !!r.owner || !!r.living, ...(r.user_id && { userId: r.user_id }), by: r.by_name, expiresAt: r.expires_at }; }
  private link(kind: "invite" | "reset", name: string, by: string, owner: boolean, access: Access, living: boolean, userId?: string): { token: string; link: Invite } {
    const token = newToken(), id = randomUUID();
    this.run("INSERT INTO links VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", id, hashOf(token), kind, name, userId ?? null, owner ? 1 : 0, JSON.stringify(access), by, new Date(Date.now() + LINK_DAYS[kind] * DAY).toISOString(), living ? 1 : 0);
    return { token, link: this.asLink(this.one<LinkRow>("SELECT * FROM links WHERE id = ?", id)!) };
  }
  invite(name: unknown, by: string, owner: boolean, access: Access, living = false) {
    if (!owner && !Object.keys(access).length) throw new AccountError(t("Choose what they may see."));
    return this.link("invite", nameFrom(name), by, owner, owner ? {} : access, living);
  }
  /** A link to choose a new password with; an earlier one stops working. */
  resetLink(userId: string, by: string) {
    const u = this.need(userId);
    this.run("DELETE FROM links WHERE kind = 'reset' AND user_id = ?", userId);
    return this.link("reset", u.name, by, false, {}, false, userId);
  }
  links(at = Date.now()): Invite[] {
    this.run("DELETE FROM links WHERE expires_at < ?", new Date(at).toISOString());
    return this.all<LinkRow>("SELECT * FROM links ORDER BY expires_at DESC").map((r) => this.asLink(r));
  }
  removeLink(id: string) { this.run("DELETE FROM links WHERE id = ?", id); }
  /** What a link is for, when it still works. */
  look(token: unknown, at = Date.now()): Invite {
    const r = typeof token === "string" ? this.one<LinkRow>("SELECT * FROM links WHERE hash = ?", hashOf(token)) : undefined;
    if (!r || Date.parse(r.expires_at) < at) throw new AccountError(t("This link has been used, or is too old. Ask for a new one."), 404);
    return this.asLink(r);
  }
  /** Use a link: it works once. */
  async accept(token: unknown, p: { name?: unknown; username?: unknown; password?: unknown }): Promise<User> {
    const l = this.look(token);
    if (l.kind === "reset") {
      const hash = await hashPassword(passwordFrom(p.password));
      return this.together(() => {
        this.look(token);
        this.run("UPDATE users SET password = ? WHERE id = ?", hash, l.userId!);
        this.run("DELETE FROM sessions WHERE user_id = ?", l.userId!);
        this.removeLink(l.id);
        return this.need(l.userId!);
      });
    }
    const name = nameFrom(p.name), username = usernameFrom(p.username), password = await hashPassword(passwordFrom(p.password));
    return this.together(() => {
      const now = this.look(token); // access may have changed, or someone else was first
      const u = this.insert({ name, username, password, owner: now.owner, access: now.access, living: now.living });
      this.removeLink(l.id);
      return u;
    });
  }

  // ---------------------------------------------------------------- the outside service (oidc.ts)

  byOutside(issuer: string, subject: string): User | undefined { const r = this.one<UserRow>("SELECT * FROM users WHERE issuer = ? AND subject = ?", issuer, subject); return r && this.asUser(r); }
  /** Let someone with an account here sign in through the service too. */
  connect(userId: string, issuer: string, subject: string) {
    const other = this.byOutside(issuer, subject);
    if (other && other.id !== userId) throw new AccountError(t("That account belongs to {name} here already.", { name: other.name }), 409);
    this.run("UPDATE users SET issuer = ?, subject = ? WHERE id = ?", issuer, subject, userId);
  }
  disconnect(userId: string) {
    if (!this.need(userId).password) throw new AccountError(t("Choose a password first, or you can't sign in any more."));
    this.run("UPDATE users SET issuer = NULL, subject = NULL WHERE id = ?", userId);
  }
  /** Someone new from the service. */
  fromOutside(issuer: string, subject: string, p: { name: string; username: string }, owner: boolean, access: Access): User {
    const name = nameFrom((p.name || p.username || "Someone").slice(0, 80)), base = p.username.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}\p{M}._@+-]+/gu, "").replace(/^[^\p{L}\p{N}]+/u, "").slice(0, 50) || "someone";
    return this.together(() => {
      let username = base;
      for (let i = 2; this.byUsername(username); i++) username = `${base}${i}`;
      return this.insert({ name, username, owner, access: owner ? {} : access, outside: { issuer, subject } });
    });
  }
}
