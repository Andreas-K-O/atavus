// Calendars of birthdays that a phone or a calendar app fetches by itself. The
// address has a secret in it and is all there is to it: such apps can't sign
// in. What it shows is worked out anew each time, and never what is private.

import { createHash } from "node:crypto";
import { readReportValues, reportKind, t } from "@atavus/model";
import type { FastifyInstance } from "fastify";
import { askedLanguage } from "../languages/packs";
import { NoTree, type Trees } from "../trees";
import { AccountError, type Accounts, type CalendarLink } from "./accounts";

/** What of the report's choices counts: a calendar has every month of every year. */
const COUNTS = ["who", "births", "weddings", "everyone", "deaths"];

export function addCalendars(server: FastifyInstance, accounts: Accounts, trees: Trees) {
  const made = async (c: Pick<CalendarLink, "tree" | "person" | "living" | "values" | "language">) => {
    const { tree, done } = await trees.use(c.tree);
    try {
      // the tree without what is private, also when the living are shown
      const app = await tree.forViewer(true), query = new URLSearchParams({ person: c.person, living: c.living ? "all" : "none", ...Object.fromEntries(Object.entries(c.values).map(([k, v]) => [k, String(v)])) });
      return await app.inject({ url: `/api/calendar-to-follow?${query}`, headers: c.language ? { cookie: `atavus-language=${c.language}` } : {} });
    } finally { done(); }
  };

  server.post<{ Body: { name?: unknown; tree?: unknown; person?: unknown; living?: unknown; values?: unknown } | null }>("/api/users/calendars", async (req, reply) => {
    const b = req.body ?? {};
    try {
      if (typeof b.tree !== "string" || !trees.list().some((x) => x.id === b.tree)) throw new AccountError(t("Choose a tree."));
      const read = readReportValues(reportKind("calendar")!, (b.values && typeof b.values === "object" ? b.values : {}) as Record<string, unknown>);
      const c = { tree: b.tree, person: typeof b.person === "string" ? b.person : "", living: b.living === true, values: Object.fromEntries(COUNTS.map((k) => [k, read[k]!])), language: askedLanguage(req.headers.cookie) };
      if (!c.living) c.values.everyone = 1; // or there would be nobody in it
      if (!c.values.births && !c.values.weddings && !c.values.deaths) throw new AccountError(t("Choose what is to be in the calendar first."));
      // someone private is not there for those who follow it
      if ((await made(c)).statusCode !== 200) throw new AccountError(t("The calendar can't be about someone who is marked private. Choose someone else."));
      return reply.header("cache-control", "no-store").send(accounts.addCalendar({ ...c, name: b.name }, req.user!.name));
    } catch (e) { if (e instanceof AccountError) return reply.code(e.code).send({ error: e.message }); throw e; }
  });
  server.delete<{ Params: { id: string } }>("/api/users/calendars/:id", async (req) => { accounts.removeCalendar(req.params.id); return { ok: true }; });

  // logLevel: the address is the key, and must not be in the log
  server.get<{ Params: { file: string } }>("/api/calendar/:file", { config: { who: "anyone" as const }, logLevel: "silent" }, async (req, reply) => {
    const c = accounts.calendar(req.params.file.replace(/\.ics$/, "")), gone = () => reply.code(404).header("cache-control", "no-store").send({ error: t("This calendar is no longer there.") });
    if (!c) return gone();
    let r: Awaited<ReturnType<typeof made>>;
    // busy or damaged: an app keeps what it has, and comes back
    try { r = await made(c); } catch (e) { if (e instanceof NoTree) return gone(); server.log.error({ err: e }, "calendar"); return reply.code(503).send({ error: t("The calendar can't be made just now.") }); }
    if (r.statusCode !== 200) return gone();
    const tag = `"${createHash("sha256").update(r.body).digest("base64url").slice(0, 27)}"`;
    reply.headers({ etag: tag, "cache-control": "private, no-cache" });
    if (String(req.headers["if-none-match"] ?? "").includes(tag)) return reply.code(304).send();
    return reply.type("text/calendar; charset=utf-8").header("content-disposition", 'inline; filename="birthdays.ics"').send(r.body);
  });
}
