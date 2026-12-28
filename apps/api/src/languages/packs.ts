// The languages there are: those that come with the program (languages/ in the
// project) and those someone has put in the "languages" folder beside the
// trees. A file there for a language that comes with the program goes over it,
// text by text. A pack is only text, and a line that would leave something out
// is not used.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HISTORY, isOptional, soundPack, type Pack } from "@atavus/model";
import { inOrder } from "./plurals";
import { keyOf, readPo } from "./po";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
/** In the project, and beside the program where that is put together into a few files (portable/pack.mjs). */
export const COME_WITH = existsSync(at("./languages/atavus.pot")) ? at("./languages/") : at("../../../../languages/");
const LARGEST = 8 * 1024 * 1024;

export interface LanguageRow { code: string; /** In its own language. */ name: string; /** How much of what can be translated is, 0 to 1. */ done: number; /** Not read yet by someone who speaks it: X-Draft at the top of the file. */ draft?: true; /** From the folder beside the trees. */ own?: true }
export interface Languages { list: LanguageRow[]; /** Files that can't be used, and why. */ problems: { file: string; why: string }[] }

/** What a language calls itself. */
export const ownName = (code: string) => { const n = new Intl.DisplayNames(code, { type: "language" }).of(code) ?? code; return n.charAt(0).toLocaleUpperCase(code) + n.slice(1); };

/** The pack in a language file; throws when it isn't one. */
export function packFrom(text: string, file: string): Pack {
  const po = readPo(text), said = (po.head.Language || file.replace(/\.po$/i, "")).replaceAll("_", "-");
  let code: string;
  try { code = Intl.getCanonicalLocales(said)[0]!; } catch { throw new Error(`“${said}” is not the code of a language, such as nb or pt-BR.`); }
  const forms = inOrder(code, po.head["Plural-Forms"]);
  const texts: Record<string, string | string[]> = Object.create(null) as Record<string, string | string[]>;
  for (const e of po.entries) if (!e.again && e.to.length && e.to.every(Boolean)) texts[keyOf(e)] = e.plural === undefined ? e.to[0]! : forms(e.to);
  const many = Object.fromEntries(po.entries.flatMap((e) => (e.plural !== undefined && e.context === HISTORY ? [[keyOf(e), e.plural]] : [])));
  const draft = po.head["X-Draft"];
  return soundPack({ code, name: po.head["Language-Name"] || ownName(code), ...(draft && { draft: /^yes$/i.test(draft) }), texts, many }, Object.fromEntries(po.entries.flatMap((e) => (e.plural === undefined ? [] : [[keyOf(e), e.plural]]))));
}

export class Packs {
  private packs = new Map<string, Pack>();
  private own = new Set<string>();
  private problems: Languages["problems"] = [];
  private seen = "";
  private total = 0;
  private readonly folders: string[];
  constructor(/** Beside the trees. */ folder?: string) {
    this.folders = [...new Set([COME_WITH, ...(folder ? [folder] : [])].map((f) => resolve(f)))];
    this.read();
  }

  /** Read again when a file has changed or a new one has come. */
  private read() {
    const files = this.folders.flatMap((dir, i) => {
      let names: string[] = [];
      try { names = readdirSync(dir).filter((f) => /\.pot?$/i.test(f)).sort(); } catch { /* there is none */ }
      return names.flatMap((name) => { try { const s = statSync(join(dir, name)); return s.isFile() ? [{ path: join(dir, name), name, own: i > 0, size: s.size, at: s.mtimeMs }] : []; } catch { return []; } });
    });
    const seen = files.map((f) => `${f.path} ${f.size} ${f.at}`).join("\n");
    if (seen === this.seen) return;
    this.seen = seen;
    this.packs = new Map(); this.own = new Set(); this.problems = [];
    for (const f of files) try {
      if (f.size > LARGEST) throw new Error("The file is too large.");
      const text = readFileSync(f.path, "utf8");
      if (/\.pot$/i.test(f.name)) { if (!f.own) this.total = readPo(text).entries.filter((e) => !isOptional(keyOf(e))).length; continue; }
      const p = packFrom(text, f.name), had = this.packs.get(p.code);
      this.packs.set(p.code, had ? { ...p, texts: { ...had.texts, ...p.texts }, many: { ...had.many, ...p.many } } : p);
      if (f.own) this.own.add(p.code);
    } catch (e) { this.problems.push({ file: f.name, why: e instanceof Error ? e.message : String(e) }); }
  }

  all(): Languages {
    this.read();
    return { list: [...this.packs.values()].map((p) => ({ code: p.code, name: p.name, done: Math.min(1, Object.keys(p.texts).filter((k) => !isOptional(k)).length / Math.max(1, this.total)), ...(p.draft && { draft: true as const }), ...(this.own.has(p.code) && { own: true as const }) })).sort((a, b) => a.name.localeCompare(b.name)), problems: this.problems };
  }
  get(code: string | undefined): Pack | undefined { return code ? this.packs.get(code) : undefined; }
}

/** The language of whoever asks: the page keeps it in a cookie, so that it goes along with everything it asks for. */
export const askedLanguage = (cookie: string | undefined) => /(?:^|;\s*)atavus-language=([A-Za-z0-9-]{2,35})(?:;|$)/.exec(cookie ?? "")?.[1];
