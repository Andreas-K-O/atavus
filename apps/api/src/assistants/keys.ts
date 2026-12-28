// Keys for the AI apps people have themselves (Claude, LM Studio and the like).
// A key is for one tree. It can look, and suggest when that is allowed; it can
// never change anything. Kept in a small file in the folder with the trees, so
// that it works with accounts and without; of a key only a hash is kept.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TreeError } from "../trees";

export interface AssistantKey {
  id: string; name: string; tree: string;
  /** May suggest changes; someone who edits the tree approves them. */ suggest: boolean;
  /** Sees living people. */ living: boolean;
  createdAt: string; seenAt?: string;
}
interface Kept extends AssistantKey { hash: string }

/** The header a key comes in: one of our own, since proxies use Authorization for themselves. */
export const KEY_HEADER = "x-atavus-key";
/** For files only, and only for a while: what an assistant puts in a command (tools.ts, file_commands). */
const TICKET = "atavus_files_", TICKET_FOR = 15 * 60_000;
const MOST = 50, HOUR = 3_600_000;
const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");
const shown = ({ hash: _, ...k }: Kept): AssistantKey => k;

export class Assistants {
  private keys: Kept[];
  private tickets: { hash: string; id: string; until: number }[] = [];
  private readonly file: string;
  constructor(folder: string) {
    this.file = join(folder, "assistants.json");
    this.keys = existsSync(this.file) ? JSON.parse(readFileSync(this.file, "utf8")) as Kept[] : [];
  }
  private save(keys: Kept[]) {
    const part = `${this.file}.part`;
    writeFileSync(part, JSON.stringify(keys, null, 1), { mode: 0o600 });
    renameSync(part, this.file);
    this.keys = keys;
  }

  list(): AssistantKey[] { return this.keys.map(shown).reverse(); }
  /** The key itself is given only now. */
  add(p: { name?: unknown; tree: string; suggest?: unknown; living?: unknown }): { key: string; it: AssistantKey } {
    const name = typeof p.name === "string" ? p.name.normalize("NFC").replace(/\s+/g, " ").trim() : "";
    if (!name || name.length > 80) throw new TreeError("Give the assistant a name, up to 80 letters.");
    if (this.keys.length >= MOST) throw new TreeError("There are too many keys. Take one back first.");
    const key = `atavus_${randomBytes(32).toString("base64url")}`;
    const it: Kept = { id: randomUUID(), name, tree: p.tree, suggest: p.suggest === true, living: p.living === true, createdAt: new Date().toISOString(), hash: hashOf(key) };
    this.save([...this.keys, it]);
    return { key, it: shown(it) };
  }
  remove(id: string) { if (this.keys.some((k) => k.id === id)) this.save(this.keys.filter((k) => k.id !== id)); }
  /** A tree is gone, or a new one has its address. */
  forgetTree(tree: string) { if (this.keys.some((k) => k.tree === tree)) this.save(this.keys.filter((k) => k.tree !== tree)); }

  /** Good for the files of its tree, for a quarter of an hour. */
  ticket(id: string, now = Date.now()): string {
    const t = `${TICKET}${randomBytes(24).toString("base64url")}`;
    this.tickets = [...this.tickets.filter((x) => x.until > now), { hash: hashOf(t), id, until: now + TICKET_FOR }];
    return t;
  }
  /** Whose key this is, without counting it as used. */
  find(key: string): AssistantKey | undefined { const hash = hashOf(key), k = this.keys.find((x) => x.hash === hash); return k && shown(k); }
  /** Whose it is: a key, or a ticket for files. */
  let(key: string, now = Date.now()): { it: AssistantKey; may: "ask" | "files" } | undefined {
    if (!key.startsWith(TICKET)) { const it = this.who(key, now); return it && { it, may: "ask" }; }
    const hash = hashOf(key), t = this.tickets.find((x) => x.hash === hash && x.until > now), k = t && this.keys.find((x) => x.id === t.id);
    return k && { it: shown(k), may: "files" };
  }
  /** Whose key this is. */
  who(key: string, now = Date.now()): AssistantKey | undefined {
    const hash = hashOf(key), k = this.keys.find((x) => x.hash === hash);
    if (!k) return undefined;
    if (!k.seenAt || now - Date.parse(k.seenAt) > HOUR) { const at = new Date(now).toISOString(); this.save(this.keys.map((x) => (x === k ? { ...x, seenAt: at } : x))); }
    return shown(k);
  }
}
