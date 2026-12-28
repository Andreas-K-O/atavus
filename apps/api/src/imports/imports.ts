// Importing a file as a new tree. The file is written to disk as it comes in,
// read in a thread of its own, and the tree only appears among the others when
// all of it is there. One at a time. A file for a tree that is there already is
// read the same way into a folder inside that tree, "aside", where it waits to be
// looked at (aside.ts). Another tree of this server can take the place of the file.

import { createWriteStream } from "node:fs";
import { statfs } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Worker } from "node:worker_threads";
import { did, type ImportCheck } from "@atavus/model";
import { BackupError, nameFrom, type ImportStep } from "@atavus/store";
import { NoTree, TreeError, type Trees } from "../trees";
import { asideOfTree, putAside } from "./aside";
import { working } from "../working";

export interface ImportJob { file: string; fileName: string; dir: string; name?: string }
/** How it went; kept with the tree. */
export interface ImportSummary {
  file: string; at: string; /** Another tree of this server, and not a file; `file` is then its name. */ from?: string; format: "gedcom" | "gramps" | "atavus"; program: string; name: string; people: number;
  checks: ImportCheck[]; unmapped: Record<string, number>; warnings: string[]; problems: Record<string, number>;
  files: { copied: number; bytes: number; /** Paths as in the file. */ missing: string[]; /** Photos that are links to a website. */ web: number; /** Not the same as when they were linked. */ changed: string[]; /** In the package, but used by nobody. */ unlinked: string[] };
  ms: number;
}
export type WorkMessage = { step: ImportStep; done?: number; total?: number } | { summary: ImportSummary } | { error: string; detail?: string };
export interface ImportStatus {
  id: number; file: string; /** The other tree that is read. */ from?: string; step: "upload" | ImportStep; done?: number; total?: number;
  /** The new tree, when it is there; or the tree it is for. */ tree?: string; /** For a tree that was there already. */ into?: true; summary?: ImportSummary;
  error?: string; cancelled?: true;
}

export class Imports {
  private now?: ImportStatus;
  private stop?: () => void;
  private running?: Promise<void>;
  private count = 0;
  private tell?: (done: number, total: number) => void;

  constructor(private readonly trees: Trees) {}

  /** The import under way, or how the last one went. */
  status(): ImportStatus | null { return this.now ? { ...this.now } : null; }
  private get busy() { return !!this.running; }

  /** Put another tree of this server beside this one, as it is now; what follows is told by status(). */
  startTree(from: string, into: string): { id: number } {
    if (this.busy) throw new TreeError(did("Another file is being imported. Wait until it is done, or cancel it."));
    if (from === into) throw new TreeError(did("That is this tree itself."));
    const l = this.trees.list(), other = l.find((t) => t.id === from);
    if (!other || !l.some((t) => t.id === into)) throw new NoTree();
    const me: ImportStatus = (this.now = { id: ++this.count, file: other.name, from, step: "read", into: true }), abort = new AbortController();
    this.stop = () => { me.cancelled = true; abort.abort(); };
    this.running = working({ kind: "import", label: did("Reading “{name}”", { name: other.name }) }, async (tell) => {
      const a = await this.trees.use(from, "server"); // both open, so that neither can be removed meanwhile
      try {
        const b = await this.trees.use(into, "server");
        try {
          let summary: ImportSummary | undefined;
          await putAside(b.tree.dir, async (dir) => { summary = await asideOfTree(a.tree, b.tree.dir, dir, abort.signal, (step, done, total) => { Object.assign(me, { step, done, total }); tell(done ?? 0, total ?? 0); }); });
          return summary;
        } finally { b.done(); }
      } finally { a.done(); }
    }).then((summary) => { Object.assign(me, { tree: into, summary }); }).catch((e: unknown) => {
      if (me.cancelled) return;
      me.error = e instanceof TreeError || e instanceof NoTree || e instanceof BackupError ? e.message : (e as NodeJS.ErrnoException)?.code === "ENOSPC" ? did("The disk is full.") : did("The tree could not be read.");
      if (!(e instanceof TreeError)) this.trees.log?.error({ err: e }, "import");
    }).finally(() => { this.running = undefined; this.stop = undefined; });
    return { id: me.id };
  }

  /** Take the file in; what follows is told by status(). Resolves when the file is here. */
  async start(fileName: string, name: string | undefined, body: Readable, bytes: number, into?: string): Promise<{ id: number }> {
    if (this.busy) throw new TreeError(did("Another file is being imported. Wait until it is done, or cancel it."));
    const me: ImportStatus = (this.now = { id: ++this.count, file: fileName, step: "upload", done: 0, total: bytes || undefined, ...(into !== undefined && { into: true as const }) }), abort = new AbortController();
    let arrived!: () => void, lost!: (e: unknown) => void;
    const here = new Promise<void>((ok, no) => { arrived = ok; lost = no; });
    this.stop = () => { me.cancelled = true; abort.abort(); };
    this.running = working({ kind: "import", label: did("Importing {file}", { file: fileName }) }, (tell) => this.trees.withFile(fileName, async (file) => {
      this.tell = tell;
      const free = await statfs(join(file, "..")).then((f) => f.bavail * f.bsize, () => 0);
      if (free && bytes && free < bytes * 2.2) throw new TreeError(did("Not enough room on the disk: about {needed} MB is needed.", { needed: Math.ceil((bytes * 2.2) / 1e6) }));
      body.on("data", (b: Buffer) => { me.done! += b.length; if (bytes) tell(me.done!, bytes); });
      await pipeline(body, createWriteStream(file), { signal: abort.signal });
      if (bytes && me.done !== bytes) throw new TreeError(did("The file did not come through whole. Try again."));
      arrived();
      let summary: ImportSummary | undefined;
      if (into !== undefined) {
        const { tree: t, done } = await this.trees.use(into, "server"); // open, so that it can't be removed meanwhile
        try { await putAside(t.dir, async (dir) => { summary = await this.work({ file, fileName, dir }, me, abort.signal); }); } finally { done(); }
        return { tree: into, summary };
      }
      const tree = await this.trees.add(name || nameFrom(fileName), async (dir) => { summary = await this.work({ file, fileName, dir, name }, me, abort.signal); }, () => summary?.name);
      return { tree, summary };
    })).then((made) => { Object.assign(me, made); }) // only now that the file is tidied away
    .catch((e: unknown) => {
      if (!me.cancelled) {
        me.error = e instanceof TreeError || e instanceof NoTree ? e.message : (e as NodeJS.ErrnoException)?.code === "ENOSPC" ? did("The disk is full.") : me.step === "upload" ? did("The file did not come through whole. Try again.") : did("The import failed.");
        if (!(e instanceof TreeError)) this.trees.log?.error({ err: e }, "import");
      }
      lost(new TreeError(me.error ?? did("Cancelled.")));
    }).finally(() => { this.running = undefined; this.stop = undefined; });
    await here;
    return { id: me.id };
  }

  private work(job: ImportJob, me: ImportStatus, signal: AbortSignal): Promise<ImportSummary> {
    return new Promise((ok, no) => {
      Object.assign(me, { step: "read", done: undefined, total: undefined });
      const w = new Worker(new URL("./worker.mjs", import.meta.url), { workerData: job });
      let end: () => void = () => no(new Error("The thread stopped"));
      const cancel = () => { end = () => no(new Error("cancelled")); void w.terminate(); };
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
      w.on("message", (m: WorkMessage) => {
        if ("step" in m) { Object.assign(me, { step: m.step, done: m.done, total: m.total }); this.tell?.(m.done ?? 0, m.total ?? 0); }
        else if ("summary" in m) end = () => ok(m.summary);
        else { if (m.detail) this.trees.log?.error({ detail: m.detail }, "import"); end = () => no(new TreeError(m.error)); }
      });
      w.once("error", (e) => { end = () => no((e as NodeJS.ErrnoException).code === "ERR_WORKER_OUT_OF_MEMORY" ? new TreeError(did("There is not enough memory for a file this large.")) : e); });
      w.once("exit", () => { signal.removeEventListener("abort", cancel); end(); }); // only now are its files closed
    });
  }

  /** Stop the import under way, or forget how the last one went. */
  async clear(id: number) {
    if (this.now?.id !== id) return;
    if (this.busy) { this.stop?.(); await this.running; }
    if (this.now?.id === id) this.now = undefined;
  }
  async close() { this.stop?.(); await this.running; }
}
