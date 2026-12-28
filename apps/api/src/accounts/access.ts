// What each role may ask of a tree. The list is by the address as it is
// defined in app.ts; anything that is not in it is for owners only, so
// something new is closed until someone thinks about who it is for.

import { t } from "@atavus/model";
import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage } from "node:http";
import type { FastifyInstance } from "fastify";
import type { Role } from "./accounts";

/** Who a request is from. None: the program runs without logins, and everything is allowed. */
export interface Who { id: string; name: string; role: Role; /** Living people are only "Living" for them; only ever for a viewer. */ hidesLiving: boolean; /** Came with a link, and has no account; or a key that may not suggest. */ guest?: boolean; /** An assistant with a key (assistants/keys.ts), or with a ticket that is only for files. */ assistant?: "ask" | "files"; /** Where it gets and sends files, and a ticket for that. */ files?(): { address: string; ticket: string }; view(): unknown; setView(v: unknown): void }

const requests = new WeakMap<IncomingMessage, Who>(), current = new AsyncLocalStorage<Who | undefined>();
export const setWho = (raw: IncomingMessage, who: Who) => void requests.set(raw, who);
export const whoOf = (raw: IncomingMessage) => requests.get(raw);
/** Who is behind what is being done now, also after waiting for something in between. */
export const whoNow = () => current.getStore();

export const VIEWER = [
  "GET /api/tree", "GET /api/graph", "GET /api/settings", "PUT /api/settings",
  "GET /api/persons/:id", "GET /api/persons/:id/photo", "GET /api/kinship",
  "GET /api/persons/:id/search", "GET /api/search-sites",
  "POST /api/filter", "GET /api/filters",
  "GET /api/lists/:name", "GET /api/person-places", "GET /api/notes", "GET /api/notes/:id",
  "GET /api/places", "GET /api/place-list", "GET /api/places/:id", "GET /api/map",
  "GET /api/sources", "GET /api/sources/:id", "GET /api/repositories",
  "GET /api/media-list", "GET /api/media/:id", "GET /api/media/:id/thumb", "GET /api/media/:id/file",
  "GET /api/charts/:file", "GET /api/timeline-history", "GET /api/reports/:id", "GET /api/reports/:id/word",
  // their own suggestions, and only those
  "GET /api/suggestions", "POST /api/suggestions", "DELETE /api/suggestions/:id",
  "POST /api/suggestions/photo", "GET /api/suggestions/:id/photo",
];
export const EDITOR = [
  "POST /api/edit", "POST /api/edit/preview", "POST /api/undo", "POST /api/redo", "GET /api/history",
  "GET /api/data-check", "GET /api/gaps", "GET /api/worth", "GET /api/worth/lines", "GET /api/todos", "GET /api/private", "PUT /api/filters/:id", "DELETE /api/filters/:id", "POST /api/find", "GET /api/tree-settings/living", "PUT /api/home",
  "GET /api/duplicates", "GET /api/families/:id/compare", "GET /api/same-places", "GET /api/consistency", "PUT /api/consistency/limits", "PUT /api/marks",
  "POST /api/media/upload", "POST /api/media/:id/file", "POST /api/media/files", "GET /api/media-missing", "GET /api/import-report",
  "PUT /api/timeline-history", "GET /api/books", "PUT /api/books/:id", "DELETE /api/books/:id", "GET /api/books/:id/page", "GET /api/books/:id/word",
  "GET /api/faces", "GET /api/faces/rows", "POST /api/faces/look", "DELETE /api/faces/look", "PUT /api/faces/settings", "GET /api/media/:id/faces", "POST /api/media/:id/faces",
  "POST /api/export", "GET /api/exports", "GET /api/exports/:name",
  "GET /api/place-lists", "GET /api/place-matches", "PUT /api/suggestions/:id", "POST /api/suggestions/:id/photo",
  "POST /api/suggestions/plan", "POST /api/suggestions/approve", "POST /api/suggestions/no",
];
/** An assistant has these and nothing else. */
const FILES = ["POST /api/mcp/file", "GET /api/media/:id/file"];
export const ASSISTANT = { ask: ["POST /api/mcp", "GET /api/mcp", "DELETE /api/mcp", ...FILES], files: FILES };
const viewer = new Set(VIEWER), editor = new Set([...VIEWER, ...EDITOR]);

export function mayDo(role: Role, method: string, route: string | undefined, guest = false, assistant?: "ask" | "files"): boolean {
  const what = `${method === "HEAD" ? "GET" : method} ${route}`;
  if (assistant) return ASSISTANT[assistant].includes(what);
  if (route?.startsWith("/api/mcp")) return false;
  if (guest && (role !== "viewer" || route?.startsWith("/api/suggestions"))) return false; // nobody would know who suggested it
  return role === "owner" || (role === "editor" ? editor : viewer).has(what);
}

/** Every request to a tree is checked here, by the route it reached and not by how its address was written. */
export function guard(app: FastifyInstance) {
  app.addHook("onRequest", async (req, reply) => {
    const who = whoOf(req.raw);
    if (who && !mayDo(who.role, req.method, req.routeOptions.url, who.guest, who.assistant)) return reply.code(403).send({ error: who.role === "viewer" ? t("You can look at this tree, but not change it.") : t("Only an owner can do this.") });
  });
  // after the body has been read: reading it loses track of who is asking
  app.addHook("preHandler", (req, _reply, done) => current.run(whoOf(req.raw), done));
}
