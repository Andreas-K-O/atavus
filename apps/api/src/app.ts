// The API of one tree (Fastify). Reads, and edits as commands (POST /api/edit)
// with undo, redo and history. The server (server.ts) has one for each open
// tree and hands it the requests for that tree.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { dirname, join, resolve } from "node:path";
import type { Readable } from "node:stream";
import sharp from "sharp";
import Fastify, { type FastifyBaseLogger, type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import compress from "@fastify/compress";
import fastifyStatic from "@fastify/static";
import { did, t, tn, type ReportAsk, type ReportLiving, type CiteInput, type Suggestion, fileVersion, type Region, LINES, type AncestorLine, WORTH_GROUPS, WORTH_KINDS, WORTH_VIEWS, type WorthGroup, type WorthKind, type WorthView, countryCodes, monthLanguages, readReportValues, calendarToFollow, reportKind, DATE_FORMATS, DEFAULT_LIMITS, EditError, compareText, filterField, filterPeople, readFilter, readSavedFilter, tagList, type SavedFilter, familySide, findSamePlaces, findText, kinship, type DateFormat, type TextArea, MEDIA_TYPES, mediaDetail, mediaPath, mediaSummaries, newId, noteDetail, placeDetail, placeSummaries, repositorySummaries, searchNotes, sourceDetail, treeCounts, type EditCommand, type MediaOwner } from "@atavus/model";
import { BackupError, type CopyEvery, type ExportOptions, type KeepLevel } from "@atavus/store";
import { Backups } from "./backups";
import { guard, whoOf } from "./accounts/access";
import { mcp } from "./assistants/mcp";
import { ONLY_LOOKS } from "./assistants/tools";
import type { ChartData } from "@atavus/layout/chart";
import { chartKind, readValues, SHOWN } from "@atavus/layout/charts";
import { readOpened } from "@atavus/layout/shown";
import { MOST_SHEETS, PAPER_SIZES, PAPERS, sheetsFor } from "@atavus/layout/paper";
import { Charts } from "./charts/charts";
import { bookFile, books, makeBook, removeBook, saveBook } from "./books";
import { MOST_BOOKS, MOST_PEOPLE, MOST_TEXT, readBook } from "@atavus/layout/book";
import { readHistory } from "@atavus/layout/history";
import { attachment, chosenPeople, DOCX, reportFile, reportPage } from "./reports";
import { saveSiteChoice, siteChoice } from "./sites";
import { Faces, type FaceOptions } from "./faces/faces";
import { makeTurned } from "./faces/turn";
import { thumbnail } from "./thumbs";
import { working } from "./working";
import { forReader, sayErrors, writeAs } from "./writing";
import { ListError, ListFolder } from "./places/list-folder";
import { PlaceLists } from "./places/lists";
import { Aside } from "./imports/aside";
import { ConflictError, LISTS, type From, type SentFile, type TreeState } from "./tree-state";

export interface AppOptions {
  /** One is made when not given (tests). */
  backups?: Backups;
  /** The place lists, shared by all trees; "geonames" beside the tree folder when not given (tests). */
  lists?: ListFolder;
  /** The server's log. */
  log?: FastifyBaseLogger;
}

/** Largest edit command: a bulk removal lists every person in it. */
/** People one can star. */
const MOST_STARS = 500;
const MAX_COMMAND = 10 * 1024 * 1024;
const SIZES = [64, 128, 256];
/** Largest file that can be added (a scanned document or a short video). */
/** Suggestions answered together. */
const MOST_AT_ONCE = 500;
const MAX_SUGGESTED = 30 * 1024 * 1024, MAX_UPLOAD = 200 * 1024 * 1024, MAX_BACKUP = 4 * 1024 ** 3;

export async function buildApp(state: TreeState, opts: AppOptions = {}): Promise<FastifyInstance> {
  const app: FastifyInstance = opts.log ? Fastify({ loggerInstance: opts.log, disableRequestLogging: true }) : Fastify();
  guard(app);
  app.addHook("onRequest", async () => state.follow());
  // dates and sorting the way of this tree, and the words of the reader, for all that a request does
  app.addHook("preHandler", (req, _reply, done) => writeAs(forReader(state.writing, req.raw), done));
  app.addHook("preSerialization", sayErrors);
  await app.register(compress, { threshold: 2048 });
  // a file is sent as it is: one that is gzip already, like a .gpkg, was said to be packed once more, and came out empty
  const asItIs = { compress: false } as const;
  const MOST_FILTERS = 200;

  app.get("/api/tree", async (req) => ({
    role: whoOf(req.raw)?.role ?? "owner",
    hidesLiving: state.hidesLiving,
    version: state.version,
    name: state.tree.meta.name,
    sourceProgram: state.tree.meta.sourceProgram,
    importedFrom: state.tree.meta.importedFrom,
    importedAt: state.tree.meta.importedAt,
    homePersonId: state.homePersonId(),
    options: state.options(),
    mainCountry: state.useOptions(),
    counts: treeCounts(state.tree),
    loadMs: state.loadMs,
  }));

  // everyone; or with ?since=<x-graph of the last answer> only what changed after it, when that is known
  app.get<{ Querystring: { since?: string } }>("/api/graph", async (req, reply) => {
    reply.type("application/json").header("cache-control", "no-cache").header("x-tree-version", String(state.version)).header("x-graph", state.graphTag);
    const patch = typeof req.query.since === "string" ? state.graphSince(req.query.since) : undefined;
    if (patch) return JSON.stringify({ patch });
    return state.graphJson();
  });

  // ---- edits: one command per request; every change can be undone
  /** The file of a suggestion, put among the photos of the tree unless it is there already; `drop` when nothing came of it. */
  const fileOf = (s: Suggestion, title?: string, date?: string) => {
    const f = state.suggestedPhoto(s.id);
    if (!f) throw new EditError(t("The file is no longer there."));
    if (s.file!.mediaId) return { media: { mediaId: s.file!.mediaId }, drop: () => {} };
    const body = readFileSync(f.path), checksum = createHash("md5").update(body).digest("hex");
    const there = [...state.tree.media.values()].find((m) => m.checksum === checksum && m.path);
    if (there) return { media: { mediaId: there.id }, drop: () => {} };
    const mediaId = newId(), path = mediaPath(mediaId, s.file!.ext), dest = join(state.store.mediaDir, path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, body);
    return { media: { mediaId, title, date, file: { path, name: f.name, mime: f.mime, checksum } }, drop: () => rmSync(dest, { force: true }) };
  };
  /** Which page asks: what it changed itself is no news to it. */
  const pageOf = (req: { headers: Record<string, unknown> }): string | undefined => { const p = req.headers["x-atavus-page"]; return typeof p === "string" && p.length <= 60 ? p : undefined; };
  app.post<{ Body: { command?: EditCommand; base?: number; force?: boolean; /** The one this answers. */ suggestion?: string; /** Its file goes along. */ scan?: { title?: string; cites?: CiteInput[] } } }>("/api/edit", { bodyLimit: MAX_COMMAND }, async (req, reply) => {
    const cmd = req.body?.command, suggestion = req.body?.suggestion, scan = req.body?.scan;
    let kept: ReturnType<typeof fileOf> | undefined;
    if (!cmd || typeof cmd !== "object" || typeof cmd.cmd !== "string") return reply.code(400).send({ error: "No command" });
    if (suggestion !== undefined && typeof suggestion !== "string") return reply.code(400).send({ error: "No such suggestion" });
    try {
      const { base, force } = req.body, from: From = { page: pageOf(req), suggestion, force: force === true, ...(typeof base === "number" && base > 0 && base < 1e14 && { base }) };
      if (scan && suggestion) kept = fileOf(state.openSuggestion(suggestion), scan.title);
      const s = kept && state.openSuggestion(suggestion!);
      const r = state.edit(kept ? { cmd: "with.scan", command: cmd, personId: s!.personId, media: kept.media, cites: scan!.cites } : cmd.cmd === "media.turn" ? await makeTurned(state, cmd) : cmd, from);
      if (!r.entry) kept?.drop();
      return { ok: true, label: r.entry?.label, changed: !!r.entry, version: r.version };
    } catch (e) {
      kept?.drop();
      if (e instanceof ConflictError) return reply.code(409).send({ error: e.message, conflict: e.conflict });
      if (e instanceof EditError) return reply.code(400).send({ error: e.message });
      if (e instanceof TypeError) return reply.code(400).send({ error: "Malformed command" });
      throw e;
    }
  });
  // what an edit would remove, for the "are you sure" of bulk clean-up; changes nothing
  app.post<{ Body: { command?: EditCommand } }>("/api/edit/preview", { bodyLimit: MAX_COMMAND }, async (req, reply) => {
    try { return state.preview(req.body?.command as EditCommand); } catch (e) {
      if (e instanceof EditError || e instanceof TypeError) return reply.code(400).send({ error: e instanceof EditError ? e.message : "Malformed command" });
      throw e;
    }
  });
  // your own last change, or the one with this number
  for (const what of ["undo", "redo"] as const) app.post<{ Body: { seq?: number } | null }>(`/api/${what}`, async (req, reply) => {
    const seq = req.body?.seq;
    if (seq !== undefined && !Number.isInteger(seq)) return reply.code(400).send({ error: "No such change" });
    try { return state[what]({ page: pageOf(req), seq }) ?? reply.code(409).send({ error: what === "undo" ? t("Nothing to undo") : t("Nothing to redo") }); } catch (e) {
      if (e instanceof EditError) return reply.code(409).send({ error: e.message });
      throw e;
    }
  });
  // ---- suggestions: from whoever signed in, answered by those who edit; one who only looks gets their own
  app.get("/api/suggestions", async (req) => { const w = whoOf(req.raw); return state.suggestions(w?.role === "viewer" ? w.id : undefined); });
  const orNo = async (reply: FastifyReply, fn: () => unknown) => { try { return (await fn()) ?? { ok: true }; } catch (e) { if (e instanceof EditError) return reply.code(400).send({ error: e.message }); throw e; } };
  app.post("/api/suggestions", { bodyLimit: 64 * 1024 }, async (req, reply) => {
    const w = whoOf(req.raw);
    return w ? orNo(reply, () => ({ id: state.suggest(req.body, w).id })) : reply.code(400).send({ error: t("Suggestions are for those who sign in.") });
  });
  // a photo: the file as the body, the rest in the address. It is not in the tree until someone approves it
  const forFile = {
    bodyLimit: MAX_SUGGESTED,
    onRequest: async (req: FastifyRequest, reply: FastifyReply) => { if (Number(req.headers["content-length"]) > MAX_SUGGESTED) return reply.code(413).send({ error: t("This file is too big: at most 30 MB.") }); },
  };
  /** A picture or a PDF, and really one. */
  const readFile = async (given: unknown, body: unknown): Promise<SentFile> => {
    const name = String(given ?? "").slice(0, 300).replace(/[\\/]/g, "_"), ext = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toLowerCase() ?? "", mime = Object.hasOwn(MEDIA_TYPES, ext) ? MEDIA_TYPES[ext]! : "";
    if (!Buffer.isBuffer(body) || !body.length) throw new EditError(t("Choose a photo."));
    if (mime !== "application/pdf" && (!mime.startsWith("image/") || mime.includes("svg"))) throw new EditError(t("Only pictures and PDFs can be suggested."));
    if (mime === "application/pdf" ? !body.subarray(0, 1024).includes("%PDF-") : mime !== "image/heic" && !(await sharp(body).metadata().then(() => true, () => false))) throw new EditError(t("This file can't be read."));
    return { body, name, ext, mime };
  };
  app.post<{ Querystring: { personId?: string; name?: string; title?: string; date?: string; text?: string } }>("/api/suggestions/photo", forFile, async (req, reply) => {
    const w = whoOf(req.raw), { personId, title, date, text } = req.query;
    if (!w) return reply.code(400).send({ error: t("Suggestions are for those who sign in.") });
    return orNo(reply, async () => ({ id: state.suggest({ personId, kind: "photo", title, date, text }, w, await readFile(req.query.name, req.body)).id }));
  });
  /** Small, to look at; with ?file, the file itself. */
  app.get<{ Params: { id: string } }>("/api/suggestions/:id/photo", async (req, reply) => {
    const w = whoOf(req.raw), f = state.suggestedPhoto(req.params.id, w?.role === "viewer" ? w.id : undefined);
    if (!f) return reply.code(404).send({ error: t("The file is no longer there.") });
    reply.header("cache-control", "private, max-age=3600").header("x-content-type-options", "nosniff").header("content-security-policy", "script-src 'none'");
    if ("file" in (req.query as object)) return reply.type(f.mime).send(readFileSync(f.path));
    if (!f.mime.startsWith("image/")) return reply.code(404).send({ error: "No image" });
    try { return reply.type("image/webp").send(await sharp(f.path, { failOn: "none" }).rotate().resize(900, 900, { fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer()); } catch { return reply.code(422).send({ error: t("Can't read this image") }); }
  });
  /** Yes to a photo: it becomes one of the tree's, for the person it was suggested for. */
  app.post<{ Params: { id: string }; Body: { title?: string; date?: string; cites?: CiteInput[] } | null }>("/api/suggestions/:id/photo", async (req, reply) => orNo(reply, () => {
    const s = state.openSuggestion(req.params.id), kept = fileOf(s, req.body?.title, req.body?.date);
    try {
      const r = state.edit({ cmd: "with.scan", personId: s.personId, media: kept.media, picture: true, cites: req.body?.cites }, { page: pageOf(req), suggestion: s.id });
      return { ok: true, mediaId: kept.media.mediaId, label: r.entry?.label, changed: !!r.entry, version: r.version };
    } catch (e) { kept.drop(); throw e; }
  }));
  // many at once: first what it would do, then just that as one change
  const idsOf = (x: unknown): string[] => {
    if (!Array.isArray(x) || x.length > MOST_AT_ONCE || !x.every((i) => typeof i === "string")) throw new EditError(tn(MOST_AT_ONCE, "Choose up to {n} at a time.", "Choose up to {n} at a time."));
    return x as string[];
  };
  app.post<{ Body: { ids?: unknown } | null }>("/api/suggestions/plan", async (req, reply) => orNo(reply, () => {
    const { ready, look } = state.planMany(idsOf(req.body?.ids), (s) => {
      const f = state.suggestedPhoto(s.id);
      if (!f) throw new EditError(t("The file is no longer there."));
      return s.file!.mediaId ? { mediaId: s.file!.mediaId } : { mediaId: s.file!.id ?? s.id, file: { path: `x/${s.id}`, name: f.name, mime: f.mime } };
    });
    return { version: state.version, ready, look };
  }));
  app.post<{ Body: { ids?: unknown; version?: number } | null }>("/api/suggestions/approve", async (req, reply) => orNo(reply, () => {
    const kept = new Map<string, ReturnType<typeof fileOf>>(), sums = new Map<string, ReturnType<typeof fileOf>>();
    const drop = () => { for (const k of kept.values()) k.drop(); };
    try {
      const r = state.approveMany(idsOf(req.body?.ids), Number(req.body?.version), (s) => {
        const key = s.file!.id ?? s.id;
        let k = kept.get(key);
        if (!k) {
          k = fileOf(s);
          // the same picture sent twice is one photo
          const sum = "file" in k.media ? k.media.file!.checksum : undefined, twin = sum ? sums.get(sum) : undefined;
          if (twin) { k.drop(); k = twin; } else if (sum) sums.set(sum, k);
          kept.set(key, k);
        }
        return k.media;
      }, pageOf(req));
      if (!r.entry) drop();
      return { ok: true, label: r.entry?.label, changed: !!r.entry, version: r.version };
    } catch (e) { drop(); throw e; }
  }));
  app.post<{ Body: { ids?: unknown; text?: string } | null }>("/api/suggestions/no", async (req, reply) => orNo(reply, () => {
    const text = req.body?.text;
    if (text !== undefined && (typeof text !== "string" || text.length > 2000)) throw new EditError(t("Bad answer"));
    return state.answerSuggestions(idsOf(req.body?.ids), "no", text?.trim());
  }));
  app.delete<{ Params: { id: string } }>("/api/suggestions/:id", async (req, reply) => orNo(reply, () => state.unsuggest(req.params.id, whoOf(req.raw)?.id ?? "")));
  app.put<{ Params: { id: string }; Body: { state?: string; text?: string } | null }>("/api/suggestions/:id", async (req, reply) => {
    const { state: to, text } = req.body ?? {};
    if ((to !== "yes" && to !== "no" && to !== "open") || (text !== undefined && (typeof text !== "string" || text.length > 2000))) return reply.code(400).send({ error: "Bad answer" });
    return orNo(reply, () => state.answerSuggestion(req.params.id, to, text?.trim()));
  });
  // ---- an AI app with a key (assistants/mcp.ts)
  app.post<{ Body: unknown }>("/api/mcp", { bodyLimit: 256 * 1024 }, async (req, reply) => {
    const w = whoOf(req.raw);
    reply.header("cache-control", "no-store");
    if (!w?.assistant) return reply.code(403).send({ error: t("This is for AI apps with a key. Connect one in Atavus, under Settings > AI assistants.") });
    const { code, body } = await mcp(state, w, req.headers, req.body);
    return body ? reply.code(code).send(body) : reply.code(code).send();
  });
  // nothing is told by itself, and nothing is kept that could be ended
  for (const method of ["GET", "DELETE"] as const) app.route({ method, url: "/api/mcp", handler: async (_req, reply) => reply.code(405).header("allow", "POST").send({ error: t("This address is for an AI app: put it in there.") }) });
  /** A scan or photo it found, to use in suggestions. */
  app.post<{ Querystring: { name?: string } }>("/api/mcp/file", forFile, async (req, reply) => {
    const w = whoOf(req.raw);
    reply.type("text/plain; charset=utf-8").header("cache-control", "no-store");
    if (!w?.assistant) return reply.code(403).send("This is for assistants with a key.");
    if (w.guest) return reply.code(400).send(`${ONLY_LOOKS}\n`);
    try {
      const f = await readFile(req.query.name, req.body), id = state.stageFile(f, w.id);
      return `Sent ${f.name}. Its id, to give as file with suggest: ${id}\n`;
    } catch (e) { if (e instanceof EditError) return reply.code(400).send(`${e.message}\n`); throw e; }
  });
  app.get("/api/history", async () => ({ ...state.history(), version: state.version }));
  app.get<{ Querystring: { q?: string } }>("/api/places", async (req) => state.searchPlaces(String(req.query.q ?? "").slice(0, 200)));

  // ---- lists: every person, family, event or note as a row; notes are searched here (too much text to send)
  app.get<{ Params: { name: string } }>("/api/lists/:name", async (req, reply) => {
    const name = LISTS.find((l) => l === req.params.name);
    if (!name) return reply.code(404).send({ error: "No such list" });
    return reply.type("application/json").header("cache-control", "no-cache").send(state.list(name));
  });
  // ---- filters: who fits, and those kept with the tree by whoever edits it (model/filters.ts); a viewer can only ask
  const saved = () => (state.of ? [] : state.getSetting<SavedFilter[]>("filters") ?? []), looks = (req: FastifyRequest) => whoOf(req.raw)?.role === "viewer";
  app.get("/api/filters", async (req) => ({ saved: looks(req) ? [] : saved(), tags: looks(req) ? [] : tagList(state.tree), kinds: state.factKinds() }));
  app.post<{ Body: unknown }>("/api/filter", { bodyLimit: 64 * 1024 }, async (req, reply) => {
    const f = readFilter(req.body);
    if (!f || (looks(req) && f.rules.some((r) => filterField(r.field)!.edits))) return reply.code(400).send({ error: t("This filter can't be read.") });
    return { ids: filterPeople(state.tree, state.index, f, { home: state.homePersonId(), alive: state.alive, saved: saved() }).filter((id) => !state.hidden.has(id)) };
  });
  app.put<{ Params: { id: string }; Body: unknown }>("/api/filters/:id", { bodyLimit: 64 * 1024 }, async (req, reply) => {
    const f = readSavedFilter(req.body), all = saved(), i = all.findIndex((x) => x.id === f?.id);
    if (!f || f.id !== req.params.id) return reply.code(400).send({ error: t("Give the filter a name, up to 80 letters.") });
    if (all.some((x) => x.id !== f.id && x.name.toLowerCase() === f.name.toLowerCase())) return reply.code(400).send({ error: t("There is a filter called “{name}” already.", { name: f.name }) });
    if (i < 0 && all.length >= MOST_FILTERS) return reply.code(400).send({ error: t("There are too many filters. Delete one first.") });
    if (i < 0) all.push(f); else all[i] = f;
    state.setSetting("filters", all.sort((a, b) => compareText(a.name, b.name)));
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>("/api/filters/:id", async (req) => { state.setSetting("filters", saved().filter((x) => x.id !== req.params.id)); return { ok: true }; });
  // where people lived, for the search box
  app.get("/api/person-places", async (_req, reply) => reply.type("application/json").header("cache-control", "no-cache").send(state.placesJson()));
  app.get<{ Querystring: { q?: string } }>("/api/notes", async (req) => searchNotes(state.tree, String(req.query.q ?? "").slice(0, 200)));
  app.get<{ Params: { id: string } }>("/api/notes/:id", async (req, reply) => noteDetail(state.tree, state.index, req.params.id) ?? reply.code(404).send({ error: "No such note" }));

  // how two people are related: what b is to a
  app.get<{ Querystring: { a?: string; b?: string } }>("/api/kinship", async (req, reply) => {
    const { a, b } = req.query;
    if (!a || !b || !state.tree.persons.has(a) || !state.tree.persons.has(b)) return reply.code(404).send({ error: "No such person" });
    return kinship(state.tree, state.index, a, b);
  });

  // ---- data tools: what is wrong in the records, dates and places to fill in, and finding text (replacing is an edit)
  app.get("/api/data-check", async () => state.problems());
  app.get("/api/gaps", async () => state.gaps());
  // people with something missing that a record could tell
  app.get<{ Querystring: { kind?: string; view?: string; group?: string; old?: string; count?: string; line?: string; gen?: string } }>("/api/worth", async (req, reply) => {
    const { kind = "parents", view = "fresh", group, old, count = "50", line, gen } = req.query, n = Number(count), g = gen === undefined ? undefined : Number(gen);
    if (!Object.hasOwn(WORTH_KINDS, kind) || !Object.hasOwn(WORTH_VIEWS, view) || (group && !Object.hasOwn(WORTH_GROUPS, group)) || !Number.isInteger(n) || n < 1 || n > 1000 || (line !== undefined && !(LINES as readonly string[]).includes(line)) || (g !== undefined && (!Number.isInteger(g) || g < 1))) return reply.code(400).send({ error: "Bad question" });
    return state.worth({ kind: kind as WorthKind, view: view as WorthView, ...(group && { group: group as WorthGroup }), old: old === "1", count: n, ...(line !== undefined && { line: line as AncestorLine, ...(g !== undefined && { gen: g }) }) });
  });
  // how many ancestors are known, line by line, and what is missing about them
  app.get("/api/worth/lines", async () => state.linesKnown());
  app.get("/api/todos", async () => state.todos());
  app.get("/api/private", async () => state.marked());
  app.post<{ Body: { find?: string; matchCase?: boolean; whole?: boolean; in?: TextArea[] } }>("/api/find", async (req, reply) => {
    const { find, matchCase, whole, in: areas } = req.body ?? {};
    try { return findText(state.tree, state.index, { find: find as string, matchCase: !!matchCase, whole: !!whole, in: areas as TextArea[] }); } catch (e) {
      if (e instanceof EditError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  });

  // ---- tree settings: the name, who counts as living, how dates are written
  const goodAge = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 60 && n <= 150;
  app.get<{ Querystring: { age?: string } }>("/api/tree-settings/living", async (req, reply) => {
    const age = Number(req.query.age);
    return goodAge(age) ? { living: state.living(age) } : reply.code(400).send({ error: t("The age is from 60 to 150 years.") });
  });
  app.put<{ Body: { name?: string; livingAge?: number; dateFormat?: DateFormat; country?: string; months?: string } }>("/api/tree-settings", async (req, reply) => {
    const { name, livingAge, dateFormat, country = "", months = "" } = req.body ?? {};
    if (typeof name !== "string" || !name.trim() || name.length > 200) return reply.code(400).send({ error: t("Give the tree a name, up to 200 letters.") });
    if (!goodAge(livingAge)) return reply.code(400).send({ error: t("The age is from 60 to 150 years.") });
    if (typeof dateFormat !== "string" || !Object.hasOwn(DATE_FORMATS, dateFormat)) return reply.code(400).send({ error: "Unknown way of writing dates." });
    if (typeof country !== "string" || (country && !countryCodes().includes(country))) return reply.code(400).send({ error: "Unknown country." });
    if (typeof months !== "string" || (months && !monthLanguages().includes(months))) return reply.code(400).send({ error: t("Months can't be written in this language.") });
    state.setOptions(name.trim(), { livingAge, dateFormat, country, months });
    return { ok: true };
  });

  // ---- places: every place (for the Places page), one place with its facts
  app.get("/api/place-list", async () => placeSummaries(state.tree, state.index));
  app.get<{ Params: { id: string } }>("/api/places/:id", async (req, reply) => {
    const p = placeDetail(state.tree, state.index, req.params.id);
    if (!p) return reply.code(404).send({ error: "No such place" });
    return p;
  });

  // ---- sources: the list (or a search), one source with its citations, the repositories
  app.get<{ Querystring: { q?: string } }>("/api/sources", async (req) => state.sources(String(req.query.q ?? "").slice(0, 200)));
  app.get<{ Params: { id: string } }>("/api/sources/:id", async (req, reply) => {
    const s = sourceDetail(state.tree, state.index, req.params.id);
    if (!s) return reply.code(404).send({ error: "No such source" });
    return s;
  });
  app.get("/api/repositories", async () => repositorySummaries(state.tree, state.index));

  app.get<{ Params: { id: string } }>("/api/persons/:id", async (req, reply) => {
    const p = state.person(req.params.id);
    if (!p) return reply.code(404).send({ error: "No such person" });
    return p;
  });

  app.get<{ Params: { id: string }; Querystring: { size?: string } }>("/api/persons/:id/photo", async (req, reply) => {
    const photo = state.cardPhoto(req.params.id);
    if (!photo) return reply.code(404).send({ error: "No photo" });
    const want = Number(req.query.size ?? 128);
    const size = SIZES.find((s) => s >= want) ?? SIZES.at(-1)!;
    try {
      const buf = await thumbnail({ mediaDir: state.store.mediaDir, file: photo.file, mediaId: photo.mediaId, region: photo.region, size });
      // the URL carries the photo's key (?m=…), so it can be cached for long
      return reply.type("image/webp").header("cache-control", "private, max-age=604800").send(buf);
    } catch (e) {
      req.log.warn({ err: e, person: req.params.id }, "thumbnail failed");
      return reply.code(422).send({ error: t("Can't read this image") });
    }
  });

  // ---- charts: /api/charts/pedigree?person=…&up=5, and the same with .pdf, .html or .svg; the kinds and their choices are in layout/charts.ts
  const charts = new Charts(state);
  app.addHook("onClose", () => charts.close());
  app.get<{ Params: { file: string }; Querystring: Record<string, string> }>("/api/charts/:file", async (req, reply) => {
    const { file } = req.params, q = req.query, type = /\.(pdf|html|svg)$/.exec(file)?.[1], kind = chartKind(type ? file.slice(0, -type.length - 1) : file);
    if (!kind) return reply.code(404).send({ error: "No such chart" });
    if (!state.graph.persons.size) return reply.code(404).send({ error: t("There is no one in the tree yet") });
    if (kind.person && q.person && !state.graph.persons.has(q.person)) return reply.code(404).send({ error: t("That person is no longer in the tree") });
    const ask = { kind, person: q.person, values: readValues(kind, q), people: q.people?.split(",").filter((id) => state.graph.persons.has(id)).slice(0, MOST_PEOPLE), ...(kind === SHOWN && { open: readOpened(q.open) }) };
    if (!type) return reply.type("application/json").header("cache-control", "no-cache").send(await charts.chart(ask));
    // in a copy without the living there is nothing left to leave out
    const living = state.hidesLiving ? "all" : q.living === "0" ? "none" : q.living === "names" ? "names" : "all", o = { photos: q.photos !== "0", living, title: q.title?.slice(0, 120), paper: PAPERS.find((p) => p.id === q.paper)?.id, size: PAPER_SIZES.find((s) => s.id === q.size)?.id, plain: q.background === "0" } as const;
    if (type === "pdf" && o.paper && sheetsFor(JSON.parse(await charts.chart(ask)) as ChartData, o.paper, o.size ?? "medium").count > MOST_SHEETS) return reply.code(400).send({ error: t("That would take too many sheets. Choose larger paper or a smaller size.") });
    reply.header("cache-control", "no-store").header("content-disposition", `attachment; filename="${kind.id}.${type}"`);
    if (type === "svg") return reply.type("image/svg+xml; charset=utf-8").send(await charts.svg(ask, o));
    return type === "pdf" ? reply.type("application/pdf").send(await charts.pdf(ask, o)) : reply.type("text/html; charset=utf-8").send(await charts.page(ask, o));
  });

  // ---- what happened in the world, for the timeline: which sets are shown, and the user's own
  app.get("/api/timeline-history", async () => readHistory(state.getSetting("history")));
  app.put<{ Body: unknown }>("/api/timeline-history", async (req) => { const h = readHistory(req.body); state.setSetting("history", h); return h; });

  // ---- reports: /api/reports/person-report?person=…; the kinds and their choices are in model/reports/list.ts
  // .../word: the same report as a Word file
  for (const word of [false, true]) app.get<{ Params: { id: string }; Querystring: Record<string, string> }>(`/api/reports/:id${word ? "/word" : ""}`, async (req, reply) => {
    const q = req.query, kind = reportKind(req.params.id), person = q.person || state.homePersonId();
    if (!kind || (kind.edits && looks(req))) return reply.code(404).send({ error: "No such report" });
    if (!person || !state.tree.persons.has(person)) return reply.code(404).send({ error: person ? t("That person is no longer in the tree") : t("There is no one in the tree yet") });
    if (kind.about === "place" && !(q.place && state.tree.places.has(q.place))) return reply.code(404).send({ error: q.place ? t("That place is no longer in the tree") : t("Choose a place first.") });
    if (kind.about === "two" && !(q.other && q.other !== person && state.tree.persons.has(q.other))) return reply.code(404).send({ error: !q.other ? t("Choose the second person first.") : q.other === person ? t("That is the same person twice.") : t("That person is no longer in the tree") });
    if (kind.about === "source" && q.source && !state.tree.sources.has(q.source)) return reply.code(404).send({ error: t("That source is no longer in the tree") });
    if (kind.about === "surname" && !q.surname?.trim()) return reply.code(404).send({ error: t("Type a surname first.") });
    const living: ReportLiving = state.hidesLiving ? ("whole" in kind ? "none" : "all") : q.living === "all" || q.living === "none" ? q.living : "names";
    const people = kind.about === "people" ? chosenPeople(state, q.filter, living, looks(req) ? undefined : saved()) : undefined;
    if (people === null) return reply.code(400).send({ error: t("This filter can't be read.") });
    const ask: ReportAsk = { person, family: q.family, place: q.place, people, title: q.title?.slice(0, 200), other: q.other, source: q.source, surname: q.surname?.slice(0, 200), ...(kind.edits && { aside: state.marks("notWorth") }), values: readReportValues(kind, q) };
    reply.header("cache-control", "no-store");
    if (word) {
      const f = await reportFile(state, kind, ask, living, q.paper === "letter");
      if (f) return reply.type(DOCX).header("content-disposition", attachment(`${f.title}.docx`)).send(f.file);
    }
    const r = word ? undefined : await reportPage(state, kind, ask, living);
    return r ? reply.send(r) : reply.code(404).send({ error: t("This person has no family in the tree. Choose someone else.") });
  });

  // the days as a calendar an app fetches by itself. Not for a browser: the server asks for it here, for a calendar link (accounts/calendars.ts)
  app.get<{ Querystring: Record<string, string> }>("/api/calendar-to-follow", async (req, reply) => {
    const q = req.query, { tree, index } = state, kind = reportKind("calendar")!, values = readReportValues(kind, q), person = q.person ?? "";
    if (values.who && !tree.persons.has(person)) return reply.code(404).send({ error: t("That person is no longer in the tree") });
    const all = q.living === "all" && !state.hidesLiving;
    return reply.type("text/calendar; charset=utf-8").send(calendarToFollow(tree, index, { person, values, living: state.alive, all, names: all, year: new Date().getFullYear() }, t("Birthdays: {name}", { name: tree.meta.name })));
  });

  // ---- family books: kept with the tree; /page is the text of one, for the browser to cut into pages
  app.get("/api/books", async () => books(state));
  app.put<{ Params: { id: string }; Body: unknown }>("/api/books/:id", { bodyLimit: MAX_COMMAND }, async (req, reply) => {
    const b = readBook(req.body);
    if (!b && (req.body as { chapters?: { html?: string }[] } | null)?.chapters?.some?.((c) => (c?.html?.length ?? 0) > MOST_TEXT)) return reply.code(400).send({ error: t("This text is too long for one chapter. Put part of it in a new chapter.") });
    if (!b || b.id !== req.params.id) return reply.code(400).send({ error: "Not a book" });
    const all = books(state);
    if (all.length >= MOST_BOOKS && !all.some((x) => x.id === b.id)) return reply.code(400).send({ error: t("There are too many books. Delete one first.") });
    saveBook(state, b);
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>("/api/books/:id", async (req, reply) => (removeBook(state, req.params.id) ? { ok: true } : reply.code(404).send({ error: "No such book" })));
  app.get<{ Params: { id: string } }>("/api/books/:id/page", async (req, reply) => {
    const b = books(state).find((x) => x.id === req.params.id);
    return b ? reply.header("cache-control", "no-store").send(await working({ kind: "book", label: did("Putting together “{title}”", { title: b.title }), tree: state.tree.meta.name }, () => makeBook(state, charts, b))) : reply.code(404).send({ error: t("This book is no longer there") });
  });

  app.get<{ Params: { id: string } }>("/api/books/:id/word", async (req, reply) => {
    const b = books(state).find((x) => x.id === req.params.id);
    if (!b) return reply.code(404).send({ error: t("This book is no longer there") });
    const file = await working({ kind: "book", label: did("Making the Word file of “{title}”", { title: b.title }), tree: state.tree.meta.name }, () => bookFile(state, charts, b));
    return reply.header("cache-control", "no-store").type(DOCX).header("content-disposition", attachment(`${b.title || t("Family book")}.docx`)).send(file);
  });

  // ---- photos and documents: the list, one with who is in it, and adding a file
  // people who may be the same person (worked out again after each change, on demand)
  app.get<{ Params: { id: string } }>("/api/families/:id/compare", async (req, reply) => familySide(state.tree, state.index, req.params.id) ?? reply.code(404).send({ error: t("This family is no longer there.") }));
  app.get("/api/duplicates", async () => ({ pairs: await state.duplicates(), notSame: Object.keys(state.marks("notSame")) }));
  // the consistency checker, its limits, and what the user marked as looked at
  app.get("/api/same-places", async () => findSamePlaces(state.tree, state.index));
  app.get("/api/consistency", async () => state.consistency());
  app.put<{ Body: Record<string, unknown> }>("/api/consistency/limits", async (req, reply) => {
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(req.body ?? {})) {
      if (!(k in DEFAULT_LIMITS) || typeof v !== "number" || !(v >= 0 && v <= 200)) return reply.code(400).send({ error: "Limits are years, from 0 to 200." });
      clean[k] = v;
    }
    state.setSetting("checkLimits", clean);
    return { ok: true };
  });
  app.put<{ Body: { list?: string; key?: string; value?: string | null } }>("/api/marks", async (req, reply) => {
    const { list, key, value } = req.body ?? {};
    if ((list !== "right" && list !== "notSame" && list !== "notThere" && list !== "notWorth" && list !== "noFace") || typeof key !== "string" || !key || key.length > 300 || !(value === null || (typeof value === "string" && value.length <= 1000))) {
      return reply.code(400).send({ error: "Bad mark" });
    }
    state.setMark(list, key, value);
    return { ok: true };
  });
  app.get("/api/media-list", async () => mediaSummaries(state.tree, state.index));
  app.get<{ Params: { id: string } }>("/api/media/:id", async (req, reply) => {
    const m = mediaDetail(state.tree, state.index, req.params.id);
    if (!m) return reply.code(404).send({ error: "No such photo" });
    return m;
  });
  // the file is the raw request body; ?name= its file name, ?owner=person:<id> (or family:, event:, place:)
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: MAX_UPLOAD }, (_req, body, done) => done(null, body));
  app.post<{ Querystring: { name?: string; owner?: string; title?: string; date?: string } }>("/api/media/upload", { bodyLimit: MAX_UPLOAD }, async (req, reply) => {
    const body = req.body as Buffer | undefined;
    const name = String(req.query.name ?? "").slice(0, 300).replace(/[\\/]/g, "_");
    const ext = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toLowerCase() ?? "";
    const mime = MEDIA_TYPES[ext];
    const [kind, id] = String(req.query.owner ?? "").split(":");
    if (!Buffer.isBuffer(body) || !body.length) return reply.code(400).send({ error: "No file" });
    if (!mime) return reply.code(400).send({ error: t("Files of this kind (.{ext}) can't be added. Pictures, PDFs, documents, sound and video can.", { ext: ext || "?" }) });
    if (!id || !["person", "family", "event", "place"].includes(kind!)) return reply.code(400).send({ error: "Say who the file is for" });
    if (mime.startsWith("image/") && mime !== "image/heic") {
      try { await sharp(body).metadata(); } catch { return reply.code(400).send({ error: t("This file is not a picture that can be read.") }); }
    }
    const mediaId = newId();
    const rel = `${mediaId.slice(0, 2)}/${mediaId}.${ext}`;
    const dest = join(state.store.mediaDir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, body);
    try {
      const r = state.edit({
        cmd: "media.add", mediaId, owner: { kind, id } as MediaOwner,
        file: { path: rel, name, mime, checksum: createHash("md5").update(body).digest("hex") },
        title: req.query.title, date: req.query.date,
      }, { page: pageOf(req) });
      return { ok: true, mediaId, label: r.entry?.label, changed: !!r.entry, version: r.version };
    } catch (e) {
      rmSync(dest, { force: true });
      if (e instanceof EditError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  });

  // files for photos that have none: each is sent by itself, then all are taken into the tree as one change
  app.post<{ Params: { id: string }; Querystring: { name?: string } }>("/api/media/:id/file", { bodyLimit: MAX_UPLOAD }, async (req, reply) => {
    const m = state.tree.media.get(req.params.id), body = req.body as Buffer | undefined, ext = /\.([a-z0-9]{1,5})$/i.exec(String(req.query.name ?? ""))?.[1]?.toLowerCase() ?? "", mime = MEDIA_TYPES[ext];
    if (!m) return reply.code(404).send({ error: "No such photo" });
    if (m.path) return reply.code(400).send({ error: t("This photo has a file already.") });
    if (!Buffer.isBuffer(body) || !body.length || !mime) return reply.code(400).send({ error: t("Files of this kind can't be added.") });
    if (mime.startsWith("image/") && mime !== "image/heic") { try { await sharp(body).metadata(); } catch { return reply.code(400).send({ error: t("This file is not a picture that can be read.") }); } }
    const dest = join(state.store.mediaDir, mediaPath(m.id, ext));
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, body);
    return { ext, checksum: createHash("md5").update(body).digest("hex") };
  });
  app.post<{ Body: { files?: { mediaId: string; ext: string; checksum?: string }[] } }>("/api/media/files", { bodyLimit: MAX_COMMAND }, async (req, reply) => {
    const files = (Array.isArray(req.body?.files) ? req.body.files : []).filter((f) => typeof f?.ext === "string" && Object.hasOwn(MEDIA_TYPES, f.ext) && state.tree.media.has(f.mediaId) && existsSync(join(state.store.mediaDir, mediaPath(f.mediaId, f.ext))));
    try { const r = state.edit({ cmd: "media.files", files }, { page: pageOf(req) }); await faces?.bringTags(); return { ok: true, label: r.entry?.label, changed: !!r.entry, version: r.version }; } catch (e) {
      if (e instanceof EditError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  });
  app.get("/api/media-missing", async () => [...state.tree.media.values()].filter((m) => !m.path).map((m) => ({ id: m.id, path: m.originalPath })));
  /** How the import of this tree went, when it was imported in the app. */
  app.get("/api/import-report", async (_req, reply) => reply.type("application/json").send(JSON.stringify(state.getSetting("importReport") ?? null)));

  // a file read for this tree, waiting to be looked at (imports/aside.ts). For owners, as importing is
  const aside = new Aside(state);
  app.get("/api/aside", async (_req, reply) => reply.type("application/json").send(JSON.stringify(aside.view())));
  app.get("/api/aside/file", async (_req, reply) => reply.type("application/json").send(JSON.stringify(aside.file())));
  app.get<{ Querystring: { a?: string; b?: string } }>("/api/aside/compare", async (req, reply) => aside.compare(String(req.query.a ?? ""), req.query.b ? String(req.query.b) : undefined) ?? reply.code(404).send({ error: t("One of them is no longer there.") }));
  app.post<{ Body: { at?: unknown; answer?: unknown } | null }>("/api/aside/answer", { bodyLimit: MAX_COMMAND }, async (req, reply) => {
    try { return aside.answer(req.body?.at, req.body?.answer); } catch (e) { if (e instanceof EditError) return reply.code(400).send({ error: e.message }); throw e; }
  });
  // what would be brought in, and doing it
  const bring = (go: boolean) => async (req: FastifyRequest<{ Body: { at?: unknown; source?: unknown } | null }>, reply: FastifyReply) => {
    try { return go ? await aside.bring(req.body?.at, req.body?.source, pageOf(req)) : aside.preview(req.body?.at); } catch (e) { if (e instanceof EditError) return reply.code(400).send({ error: e.message }); throw e; }
  };
  app.post("/api/aside/preview", bring(false));
  app.post("/api/aside/bring", bring(true));
  // mistakes and duplicates among what came in
  app.get("/api/aside/checks", async () => aside.checks());
  const said = async (reply: FastifyReply, fn: () => unknown) => { try { return (await fn()) ?? { ok: true }; } catch (e) { if (e instanceof EditError) return reply.code(400).send({ error: e.message }); throw e; } };
  app.delete<{ Querystring: { remember?: string } }>("/api/aside", async (req, reply) => said(reply, () => aside.drop(req.query.remember === "1")));
  // what was said about earlier files, for a newer one from the same relative
  app.get("/api/aside/remembered", async () => aside.remembered());
  app.post<{ Body: { at?: unknown; id?: unknown } | null }>("/api/aside/remembered", async (req, reply) => said(reply, () => aside.use(req.body?.at, req.body?.id)));
  app.delete<{ Params: { id: string } }>("/api/aside/remembered/:id", async (req, reply) => said(reply, () => aside.forgetMemory(req.params.id)));

  // a picture can be turned, and then it is another file: the address says which one it is about (&v=), or the browser asks each time
  const fresh = (req: FastifyRequest<{ Querystring: { v?: string } }>, reply: FastifyReply, path: string): boolean => {
    const tag = `"${fileVersion({ path }) ?? 0}"`;
    reply.header("etag", tag).header("cache-control", req.query.v !== undefined ? "private, max-age=604800" : "private, no-cache");
    return req.headers["if-none-match"] === tag;
  };
  // gallery thumbnails: the whole picture (no person's crop), square
  app.get<{ Params: { id: string }; Querystring: { size?: string; crop?: string; v?: string } }>("/api/media/:id/thumb", async (req, reply) => {
    const m = state.tree.media.get(req.params.id);
    if (!m?.path || !(m.mime ?? "image/").startsWith("image/")) return reply.code(404).send({ error: "No image" });
    // ?size=… : square thumbnail; ?view : the whole picture, up to 1600 px, for the photo viewer
    const view = "view" in (req.query as object);
    // &crop=l,t,r,b : a part of it, to see how a crop would look before it is made; only for those who can make it
    const crop = whoOf(req.raw)?.role === "viewer" || !req.query.crop ? undefined : req.query.crop.split(",").map(Number);
    if (crop && (crop.length !== 4 || !crop.every((x) => x >= 0 && x <= 100) || crop[2]! <= crop[0]! || crop[3]! <= crop[1]!)) return reply.code(400).send({ error: "Bad crop" });
    const size = view ? 1600 : SIZES.find((s) => s >= Number(req.query.size ?? 256)) ?? SIZES.at(-1)!;
    try {
      const buf = await thumbnail({ mediaDir: state.store.mediaDir, file: m.path, mediaId: m.id, size, fit: view ? "inside" : "cover", ...(crop && { region: crop as Region }) });
      if (fresh(req, reply, m.path)) return reply.code(304).send();
      return reply.type("image/webp").send(buf);
    } catch (e) {
      req.log.warn({ err: e, media: m.id }, "thumbnail failed");
      return reply.code(422).send({ error: t("Can't read this image") });
    }
  });

  app.get<{ Params: { id: string }; Querystring: { v?: string } }>("/api/media/:id/file", asItIs, async (req, reply) => {
    const m = state.tree.media.get(req.params.id);
    if (!m?.path) return reply.code(404).send({ error: "No file" });
    return reply.header("cache-control", req.query.v !== undefined ? "private, max-age=86400" : "private, no-cache").header("x-content-type-options", "nosniff").header("content-security-policy", "script-src 'none'").sendFile(m.path, state.store.mediaDir);
  });

  // ---- exports: write a file on the server, check it, then download it
  app.post<{ Body: Record<string, unknown> }>("/api/export", { bodyLimit: MAX_COMMAND }, async (req, reply) => {
    const b = req.body ?? {};
    const pick = <T extends string>(v: unknown, ok: readonly T[], def: T): T | undefined => (v === undefined ? def : ok.includes(v as T) ? (v as T) : undefined);
    const format = pick(b.format, ["gedcom551", "gedcom7", "gramps", "atavus"] as const, "gedcom551");
    const photos = pick(b.photos, ["none", "links", "files"] as const, "links");
    const living = pick(b.living, ["full", "name", "exclude"] as const, "full");
    const bool = (v: unknown) => (v === undefined ? true : typeof v === "boolean" ? v : undefined);
    const [privateRecords, notes, sources] = [bool(b.privateRecords), bool(b.notes), bool(b.sources)];
    const sc = b.scope as { kind?: string; personId?: string; gens?: number; ids?: unknown } | undefined;
    const scope = !sc || sc.kind === "all" ? { kind: "all" as const }
      : sc.kind === "people" ? (Array.isArray(sc.ids) && sc.ids.length && sc.ids.every((x) => typeof x === "string" && state.tree.persons.has(x)) ? { kind: "people" as const, ids: sc.ids as string[] } : undefined)
      : (sc.kind === "ancestors" || sc.kind === "descendants" || sc.kind === "both") && typeof sc.personId === "string" && state.tree.persons.has(sc.personId)
        && (sc.gens === undefined || (Number.isInteger(sc.gens) && sc.gens >= 1 && sc.gens <= 100))
        ? { kind: sc.kind, personId: sc.personId, ...(sc.gens ? { gens: sc.gens } : {}) } : undefined;
    if (!format || !photos || !living || privateRecords === undefined || notes === undefined || sources === undefined || !scope) {
      return reply.code(400).send({ error: "Bad export options" });
    }
    const opts: ExportOptions = { format, photos, living, privateRecords, notes, sources, scope };
    try {
      const r = await state.export(opts);
      req.log.info({ format, photos, ok: r.verify.ok, bytes: r.bytes, ms: r.ms }, "export");
      const { file: _file, missingFiles, ...rest } = r;
      return { ...rest, missingFiles: missingFiles.length, url: `/api/exports/${encodeURIComponent(r.name)}` };
    } catch (e) {
      if (e instanceof Error && /already running/.test(e.message)) return reply.code(409).send({ error: e.message });
      throw e;
    }
  });
  app.get("/api/exports", async () => state.exports());
  app.get<{ Params: { name: string } }>("/api/exports/:name", asItIs, async (req, reply) => {
    const e = state.exports().find((x) => x.name === req.params.name);
    if (!e) return reply.code(404).send({ error: "No such export" });
    return reply.header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(e.name)}`).sendFile(e.name, state.exportDir);
  });

  // ---- backups: here (<tree>/backups) and second copies in another folder
  const backups = opts.backups ?? new Backups(state);
  const orRefuse = async <T>(reply: { code(n: number): { send(b: unknown): unknown } }, fn: () => T | Promise<T>) => {
    try { return await fn(); } catch (e) {
      if (e instanceof BackupError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  };
  app.get("/api/backups", async () => backups.status());
  app.get("/api/backups/worry", async () => ({ worry: backups.worry() }));
  app.get("/api/backups/folder", async (_req, reply) => orRefuse(reply, () => backups.inFolder()));
  app.get<{ Querystring: { path?: string } }>("/api/backups/look", async (req, reply) => {
    const { path } = req.query;
    if (path !== undefined && (typeof path !== "string" || path.length > 1000)) return reply.code(400).send({ error: "Bad path" });
    return backups.look(path);
  });
  app.post<{ Body: { note?: string } }>("/api/backups", async (req, reply) => {
    const note = req.body?.note;
    if (note !== undefined && (typeof note !== "string" || note.length > 200)) return reply.code(400).send({ error: t("The note is too long") });
    return orRefuse(reply, () => backups.make(note?.trim()));
  });
  app.put<{ Body: { keep?: KeepLevel; every?: CopyEvery; folder?: string | null; elsewhere?: boolean } }>("/api/backups/settings", async (req, reply) => {
    const { keep, every, folder, elsewhere } = req.body ?? {};
    if ((elsewhere !== undefined && typeof elsewhere !== "boolean") || (keep !== undefined && !["few", "normal", "many"].includes(keep)) || (every !== undefined && !["hour", "day", "week"].includes(every))
      || (folder !== undefined && folder !== null && (typeof folder !== "string" || !folder.trim() || folder.length > 1000))) return reply.code(400).send({ error: "Bad backup settings" });
    return orRefuse(reply, async () => { await backups.configure({ keep, every, elsewhere, folder: typeof folder === "string" ? folder.trim() : folder }); return { ok: true }; });
  });
  // a backup file from somewhere else: read to a file as it comes in, looked at, and only used when "restore" says so
  // ---- faces in the photos: finding them, and what can be suggested then. Using it is an edit
  const faces = state.of ? undefined : new Faces(state);
  if (faces) {
    app.addHook("onClose", () => faces.close());
    app.get("/api/faces", async () => faces.status());
    app.get("/api/faces/rows", async () => faces.rows());
    app.post("/api/faces/look", async () => { faces.start(); return faces.status(); });
    app.delete("/api/faces/look", async () => { await faces.stop(); return faces.status(); });
    app.put<{ Body: Partial<FaceOptions> | null }>("/api/faces/settings", async (req, reply) => orNo(reply, () => { faces.setOptions(req.body ?? {}); }));
    const inPhoto = (look: boolean) => async (req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => (await faces.of(req.params.id, look)) ?? reply.code(404).send({ error: "No such picture" });
    app.get("/api/media/:id/faces", inPhoto(false));
    app.post("/api/media/:id/faces", inPhoto(true));
  }

  app.addContentTypeParser("application/vnd.sqlite3", (_req, body, done) => done(null, body));
  app.post("/api/backups/upload", { bodyLimit: MAX_BACKUP }, async (req, reply) => {
    if (!req.body || typeof (req.body as Readable).pipe !== "function") return reply.code(400).send({ error: t("Choose a file.") });
    if (Number(req.headers["content-length"]) > MAX_BACKUP) return reply.code(413).send({ error: t("This file is too large to be a backup of a tree.") });
    return orRefuse(reply, () => backups.receive(req.body as Readable));
  });
  app.post("/api/backups/test", async (_req, reply) => orRefuse(reply, () => backups.test()));
  app.post("/api/backups/copy", async (_req, reply) => orRefuse(reply, () => { void backups.startCopy(); return { ok: true }; }));
  app.post<{ Body: { file?: string; from?: "here" | "folder" | "upload" } }>("/api/backups/restore", async (req, reply) => {
    const { file, from } = req.body ?? {};
    if (typeof file !== "string" || (from !== "here" && from !== "folder" && from !== "upload")) return reply.code(400).send({ error: "Say which backup" });
    return orRefuse(reply, () => backups.restore(file, from));
  });
  app.delete<{ Params: { file: string } }>("/api/backups/:file", async (req, reply) => orRefuse(reply, () => { backups.remove(req.params.file); return { ok: true }; }));
  app.get<{ Params: { file: string } }>("/api/backups/:file/download", asItIs, async (req, reply) => {
    try {
      const b = backups.download(req.params.file);
      return reply.header("content-disposition", `attachment; filename="${b.file}"`).sendFile(b.file, b.dir);
    } catch (e) {
      if (e instanceof BackupError) return reply.code(404).send({ error: e.message });
      throw e;
    }
  });

  // everyone their own, when people sign in: kept with their account then, and else with the tree. The stars are beside the view
  const mine = (req: { raw: IncomingMessage }) => {
    const who = whoOf(req.raw), own = who?.view() as (Record<string, unknown> & { stars?: string[] }) | null | undefined;
    if (!own) return { view: state.getSetting<object>("view") ?? null, stars: who ? [] : state.getSetting<string[]>("stars") ?? [] };
    const { stars = [], ...view } = own;
    return { view: Object.keys(view).length ? view : state.getSetting<object>("view") ?? null, stars };
  };
  app.get("/api/settings", async (req) => mine(req));
  app.put<{ Body: { view?: Record<string, number>; stars?: unknown } }>("/api/settings", async (req, reply) => {
    const v = req.body?.view, stars = req.body?.stars, who = whoOf(req.raw);
    if (stars !== undefined) {
      if (!Array.isArray(stars) || stars.length > MOST_STARS || !stars.every((id) => typeof id === "string" && state.tree.persons.has(id))) return reply.code(400).send({ error: "Bad stars" });
      if (who) who.setView({ ...(who.view() as object | null), stars }); else state.setSetting("stars", stars);
    }
    if (v) {
      const allowed = ["ancestorGens", "descendantGens", "siblingDescendantGens", "halfSiblingGens", "autoCollapse", "compactFromGen"];
      const clean = Object.fromEntries(Object.entries(v).filter(([k, x]) => allowed.includes(k) && Number.isInteger(x) && x >= 0 && x <= 50));
      if (Object.keys(clean).length !== Object.keys(v).length) return reply.code(400).send({ error: "Bad view settings" });
      if (who) { const { stars } = mine(req); who.setView({ ...clean, ...(stars.length && { stars }) }); } else state.setSetting("view", clean);
    }
    return { ok: true };
  });

  // ---- place lists: which countries' lists are here, downloading them, and what they say about the tree's places
  const files = opts.lists ?? new ListFolder(join(dirname(resolve(state.dir)), "geonames")), lists = new PlaceLists(files, state);
  app.addHook("onClose", async () => { await lists.close(); if (!opts.lists) await files.close(); });
  const orSay = async <T>(reply: { code(n: number): { send(b: unknown): unknown } }, fn: () => T | Promise<T>) => {
    try { return await fn(); } catch (e) { if (e instanceof ListError) return reply.code(400).send({ error: e.message }); throw e; }
  };
  app.get("/api/place-lists", async () => lists.status());
  app.post<{ Body: { codes?: string[] } }>("/api/place-lists/download", async (req, reply) => orSay(reply, () => { files.download(req.body?.codes); return { ok: true }; }));
  app.post("/api/place-lists/update", async (_req, reply) => orSay(reply, () => { files.update(); return { ok: true }; }));
  app.post("/api/place-lists/cancel", async () => { files.cancel(); return { ok: true }; });
  app.put<{ Body: { source?: string | null } }>("/api/place-lists/source", async (req, reply) => orSay(reply, () => { files.setSource(req.body?.source ?? null); return { ok: true }; }));
  app.post<{ Querystring: { name?: string; date?: string } }>("/api/place-lists/file", { bodyLimit: MAX_UPLOAD }, async (req, reply) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) return reply.code(400).send({ error: "No file" });
    return orSay(reply, async () => ({ code: await files.load(String(req.query.name ?? ""), req.body as Buffer, Number(req.query.date)) }));
  });
  app.delete<{ Params: { code: string } }>("/api/place-lists/:code", async (req, reply) => orSay(reply, async () => { await files.remove(req.params.code); return { ok: true }; }));
  // ---- searching for someone on other sites: what to search for, and the list of sites, which is the same for all trees
  app.get<{ Params: { id: string } }>("/api/persons/:id/search", async (req, reply) => state.personSearch(req.params.id) ?? reply.code(404).send({ error: "No such person" }));
  app.get("/api/search-sites", async () => siteChoice(files.dir));
  app.put<{ Body: unknown }>("/api/search-sites", async (req, reply) => { const r = saveSiteChoice(files.dir, req.body); return typeof r === "string" ? reply.code(400).send({ error: r }) : r; });
  app.get("/api/map", async (_req, reply) => reply.type("application/json").header("cache-control", "no-cache").send(state.mapJson()));
  app.get("/api/place-matches", async (_req, reply) => orSay(reply, () => lists.matches()));

  app.put<{ Body: { personId?: string } }>("/api/home", async (req, reply) => {
    const id = req.body?.personId;
    if (!id || !state.tree.persons.has(id)) return reply.code(400).send({ error: "No such person" });
    state.setHome(id);
    return { ok: true, homePersonId: id };
  });

  // for sendFile only: the web app itself is served by server.ts
  await app.register(fastifyStatic, { root: resolve(state.store.mediaDir), serve: false });
  return app;
}
