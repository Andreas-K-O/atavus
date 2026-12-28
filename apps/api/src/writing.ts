// Which tree's way of writing dates and sorting counts: that of the request
// being answered, also after waiting for something in between.

import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage } from "node:http";
import { ago, writing, writingFrom, type Pack, type Writing } from "@atavus/model";
import { askedLanguage, type Packs } from "./languages/packs";

const current = new AsyncLocalStorage<Writing>();
writingFrom(() => current.getStore());

/** Run something, and all it starts, the way of this tree. */
export const writeAs = <T>(w: Writing, fn: () => T): T => current.run(w, fn);

let packs: Packs | undefined;
/** The languages there are, for all trees. */
export const setPacks = (p: Packs) => { packs = p; };
// one for each language and way of writing, as sorting with it takes something to get ready
const made = new WeakMap<Writing, Map<Pack, Writing>>();
/** The same way of writing, with the words of whoever asks. */
export function forReader(w: Writing, req: IncomingMessage): Writing {
  const pack = packs?.get(askedLanguage(req.headers.cookie));
  if (!pack) return w;
  const by = made.get(w) ?? made.set(w, new Map()).get(w)!;
  return by.get(pack) ?? by.set(pack, { ...w, pack }).get(pack)!;
}
/** The language of someone who isn't asking now: for a letter to them. */
export const forLanguage = (w: Writing, code: string | undefined): Writing => { const pack = packs?.get(code); return pack ? { ...w, pack } : w; };
/** What went wrong while nobody was asking (a copy, an import) is kept in English, and shown in the words of the reader. */
export const sayErrors = async (_req: unknown, _reply: unknown, body: unknown): Promise<unknown> => {
  const e = (body as { error?: unknown } | null)?.error;
  return typeof e === "string" && writing().pack ? { ...(body as object), error: ago(e) } : body;
};
