// Telling people by e-mail: those who edit that suggestions wait, and whoever
// made one that it has been answered. What happens within a few minutes goes
// into one message. It says how many and in which tree, never about whom:
// e-mail is not a place for what the tree says about living people.

import { createTransport } from "nodemailer";
import { listOf, t, tn, type Suggestion, type Writing } from "@atavus/model";
import { writeAs } from "../writing";
import { AccountError, type Accounts, type User } from "./accounts";

export interface Letter { to: string; subject: string; text: string }
export type Send = (l: Letter) => Promise<unknown>;

/** ATAVUS_MAIL_HOST, _PORT (587), _USER, _PASSWORD and _FROM; undefined when there is no mail server. */
export function mailFrom(env: Record<string, string | undefined>): Send | undefined {
  const host = env.ATAVUS_MAIL_HOST?.trim();
  if (!host) return undefined;
  const user = env.ATAVUS_MAIL_USER?.trim(), from = env.ATAVUS_MAIL_FROM?.trim() || user, port = Number(env.ATAVUS_MAIL_PORT?.trim() || 587);
  if (!from?.includes("@")) throw new Error("ATAVUS_MAIL_FROM is the address messages come from.");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("ATAVUS_MAIL_PORT is a number, such as 587 or 465.");
  const transport = createTransport({
    host, port, secure: port === 465,
    // a password is only ever sent over a safe connection
    ...(user && { auth: { user, pass: env.ATAVUS_MAIL_PASSWORD ?? "" }, requireTLS: port !== 465 }),
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
  });
  return (l) => transport.sendMail({ ...l, from: { name: t("Family tree"), address: from }, headers: { "Auto-Submitted": "auto-generated" } });
}

export type Happened = "new" | "gone" | "yes" | "no" | "open";
const MINUTE = 60_000;
const listed = (names: string[]) => { const all = [...new Set(names)]; return all.length > 3 ? tn(all.length - 2, "{names} and {n} other", "{names} and {n} others", { names: all.slice(0, 2).join(", ") }) : listOf(all); };

export class Notices {
  /** By tree: the suggestions that are new, and those that were answered. */
  private readonly fresh = new Map<string, Map<string, Suggestion>>();
  private readonly answered = new Map<string, Map<string, { s: Suggestion; to: "yes" | "no" }>>();
  private timer?: NodeJS.Timeout;
  private readonly tested = new Map<string, number>();
  constructor(private readonly o: { accounts: Accounts; send: Send; /** The way of writing of a language. */ writing?: (code: string | undefined) => Writing; /** Name of a tree; undefined when it is gone. */ treeName: (id: string) => string | undefined; url?: string; wait?: number; log?: (e: unknown) => void }) {}

  suggestion(tree: string, what: Happened, s: Suggestion) {
    const at = <T>(m: Map<string, Map<string, T>>) => m.get(tree) ?? m.set(tree, new Map<string, T>()).get(tree)!;
    if (what === "new") at(this.fresh).set(s.id, s);
    else at(this.fresh).delete(s.id); // taken back or answered before anyone was told
    if (what === "yes" || what === "no") at(this.answered).set(s.id, { s, to: what }); else at(this.answered).delete(s.id);
    this.timer ??= setTimeout(() => void this.flush(), this.o.wait ?? 5 * MINUTE);
    this.timer.unref();
  }

  /** Send what there is to tell. */
  async flush() {
    clearTimeout(this.timer); this.timer = undefined;
    const { accounts } = this.o, letters: Letter[] = [], wanting = accounts.users().filter((u) => u.email && u.notices);
    for (const [tree, all] of this.fresh) {
      const name = all.size ? this.o.treeName(tree) : undefined;
      if (!name) continue;
      for (const u of wanting) {
        const role = accounts.roleOn(u, tree), news = [...all.values()].filter((s) => s.by.id !== u.id);
        if ((role !== "owner" && role !== "editor") || !news.length) continue;
        letters.push(this.inTheirs(u, () => this.letter(u, tn(news.length, "A suggestion for {name}", "{n} suggestions for {name}", { name }),
          tn(news.length, "{who} has suggested a change in the family tree “{name}”. Nothing changes until someone approves it.", "{who} made {n} suggestions in the family tree “{name}”. Nothing changes until someone approves it.", { who: listed(news.map((s) => s.by.name)), name }), tree)));
      }
    }
    for (const [tree, all] of this.answered) {
      const name = all.size ? this.o.treeName(tree) : undefined;
      if (!name) continue;
      for (const u of wanting) {
        const mine = [...all.values()].filter((a) => a.s.by.id === u.id), yes = mine.filter((a) => a.to === "yes").length, no = mine.length - yes;
        if (!mine.length || !accounts.roleOn(u, tree)) continue;
        letters.push(this.inTheirs(u, () => this.letter(u, tn(mine.length, "Your suggestion for {name}", "Your suggestions for {name}", { name }),
          t("In the family tree “{name}”: {news}. Thank you for helping.", { name, news: [yes ? tn(yes, "a suggestion of yours was approved", "{n} of your suggestions were approved") : "", no ? tn(no, "one was not used", "{n} were not used") : ""].filter(Boolean).join(", ") }), tree)));
      }
    }
    this.fresh.clear(); this.answered.clear();
    await Promise.all(letters.map((l) => this.o.send(l).catch((e: unknown) => this.o.log?.(e))));
  }

  /** To the person asking, at the address they gave. */
  async test(u: User) {
    if (!u.email) throw new AccountError(t("Give your e-mail address first."));
    if (Date.now() - (this.tested.get(u.id) ?? 0) < MINUTE) throw new AccountError(t("A test was sent less than a minute ago. Wait a little before the next one."), 429);
    this.tested.set(u.id, Date.now());
    try { await this.o.send(this.letter(u, t("A test from the family tree"), t("This is a test. E-mail from the family tree reaches you."))); } catch (e) {
      this.o.log?.(e);
      throw new AccountError(t("The message could not be sent. The server's log says why."), 502);
    }
  }

  /** In the language they read in themself. */
  private inTheirs<T>(u: User, fn: () => T): T { const w = this.o.writing?.(this.o.accounts.languageOf(u.id)); return w ? writeAs(w, fn) : fn(); }
  private letter(u: User, subject: string, text: string, tree?: string): Letter {
    const base = this.o.url?.replace(/\/+$/, "");
    return { to: u.email!, subject, text: [t("Hello {name},", { name: u.name }), text, base && tree && `${base}/t/${encodeURIComponent(tree)}/#l=suggestions`, t("You can turn these messages off under Settings › My account.")].filter(Boolean).join("\n\n") };
  }
  /** What is left is still sent, but a mail server that does not answer never holds up closing the trees. */
  close() { return this.timer ? Promise.race([this.flush(), new Promise<void>((r) => { setTimeout(r, 4000).unref(); })]) : Promise.resolve(); }
}
