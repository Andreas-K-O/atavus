// Reads the code for the texts of the program: those that can be translated
// (words.ts in the model), those that can't yet, and ways of writing them that
// would not work in another language. The tests stop on the last two.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { HISTORY_WORDS } from "@atavus/layout/history";
import { HISTORY, holes, isOptional, pluralForms } from "@atavus/model";
import { parseAst } from "vitest/node";
import { ownName } from "./packs";
import { formsLine, saidForms } from "./plurals";
import { keyOf, mergePo, readPo, writePo, type Entry, type Po } from "./po";

export const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
export const LANGUAGES = join(ROOT, "languages");
/** Where texts are for people to read. Not the guide for AI apps, which is in English, nor tools and made-up trees. */
const PARTS = ["apps/web/src", "apps/api/src", "packages/model/src", "packages/layout/src", "packages/treeview/src", "packages/store/src", "packages/gedcom/src", "packages/gramps/src", "packages/geo/src", "apps/desktop/src"];
const LEAVE = /\.test\.tsx?$|\.d\.ts$|\/(assistants|languages|speed|history)\/(?!.*Assistants)|\/(cli|synthetic|example|drawn-face|words|date-words)\.tsx?$/;

export interface Spot { line: number; text: string }
/** Where one is in the file; `top`: outside every function; `alone`: no other words or values beside it. */
export interface Raw extends Spot { start: number; end: number; type: string; top: boolean; alone: boolean }
export interface Found { texts: Entry[]; /** Not possible to translate yet. */ raw: Raw[]; /** Would not work in another language. */ wrong: Spot[] }

interface Node { type: string; start: number; end: number; [k: string]: unknown }
const isNode = (x: unknown): x is Node => !!x && typeof (x as Node).type === "string";
/** What a call to each looks like: which arguments are texts, where the values are, and the context. */
const CALLS: Record<string, { texts: number[]; values?: number; context?: number; always?: string; shows: boolean }> = {
  t: { texts: [0], values: 1, context: 2, shows: true }, tn: { texts: [1, 2], values: 3, shows: true }, rich: { texts: [0], values: 1, context: 2, shows: true }, richN: { texts: [1, 2], values: 3, shows: true },
  did: { texts: [0], values: 1, always: HISTORY, shows: false }, didN: { texts: [1, 2], values: 3, always: HISTORY, shows: false },
  msg: { texts: [0], context: 1, shows: false }, fill: { texts: [0], values: 1, shows: false }, say: { texts: [], values: 1, shows: true },
};
/** Attributes and fields that are read by people. */
const READ = new Set(["title", "label", "hint", "placeholder", "alt", "summary", "aria-label", "aria-description", "aria-roledescription", "aria-valuetext"]);
const letters = (s: string) => /\p{L}{2}/u.test(s.replace(/(?<![\p{L}])px\b/gu, ""));
/** A sentence, or something that begins like one; not a name in code. */
const prose = (raw: string) => {
  const s = raw.trim();
  return letters(s) && !/[{};<>]|=>|--|^(SELECT|CREATE|INSERT|UPDATE|DELETE|PRAGMA|ALTER|BEGIN|DROP)\b|var\(|^[a-z-]+$|^\w+:\/\//.test(s) && (/^[A-Z“][a-z’']*([ ,.…:?!)]|$)/.test(s) || /[a-z’']+ [a-z’']+ [a-z’']+/.test(s));
};
const literal = (n: unknown): string | undefined => {
  if (!isNode(n)) return undefined;
  if (n.type === "Literal" && typeof n.value === "string") return n.value;
  if (n.type === "TemplateLiteral" && !(n.expressions as Node[]).length) return ((n.quasis as { value: { cooked: string } }[])[0]!).value.cooked;
  if (n.type === "BinaryExpression" && n.operator === "+") { const a = literal(n.left), b = literal(n.right); return a !== undefined && b !== undefined ? a + b : undefined; } // a long one over two lines
  return undefined;
};

export function readTexts(code: string, file: string): Found {
  const ast = parseAst(code, { lang: file.endsWith("x") ? "tsx" : "ts" }, file) as unknown as Node;
  const out: Found = { texts: [], raw: [], wrong: [] }, starts = [0], lines = code.split("\n");
  for (const l of lines) starts.push(starts.at(-1)! + l.length + 1);
  const lineOf = (at: number) => { let a = 0, b = starts.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (starts[m]! <= at) a = m; else b = m - 1; } return a + 1; };
  const raw = (n: Node, text: string, top: boolean, alone = true) => { const line = lineOf(n.start); if (!/\/\/.*\bnot shown\b|\/\* not shown \*\//.test(lines[line - 1] ?? "")) out.raw.push({ line, text: text.trim().replace(/\s+/g, " "), start: n.start, end: n.end, type: n.type, top, alone }); };
  const wrong = (n: Node, why: string) => out.wrong.push({ line: lineOf(n.start), text: why });
  // only what comes from words.ts: "t" is also a tree, or a timer
  const known = new Map<string, string>();
  for (const n of ast.body as Node[]) if (n.type === "ImportDeclaration") for (const s of n.specifiers as Node[]) { const from = (s.imported as Node | undefined)?.name as string | undefined; if (from && Object.hasOwn(CALLS, from)) known.set((s.local as Node).name as string, from); }

  const callOf = (n: unknown) => (isNode(n) && n.type === "CallExpression" && isNode(n.callee) && n.callee.type === "Identifier" ? known.get(n.callee.name as string) : undefined);
  /** A text that is shown when this is: also when it is one of two. */
  const holdsCall = (n: unknown): boolean => isNode(n) && (!!callOf(n) || (n.type === "ConditionalExpression" && (holdsCall(n.consequent) || holdsCall(n.alternate))));

  const visit = (n: unknown, inside: { fn: boolean; read: boolean; child: boolean; alone?: boolean }): void => {
    if (Array.isArray(n)) { for (const x of n) visit(x, inside); return; }
    if (!isNode(n)) return;
    if (n.type === "ImportDeclaration" || n.type === "ExportAllDeclaration" || (n.type.startsWith("TS") && !/^TS(As|NonNull|Satisfies)/.test(n.type))) return;
    if (/Function/.test(n.type) || n.type === "MethodDefinition") inside = { fn: true, read: false, child: false };
    const call = callOf(n);
    if (call) {
      const args = n.arguments as Node[], how = CALLS[call]!, texts = how.texts.map((i) => literal(args[i]));
      if (texts.some((x) => x === undefined)) wrong(n, `${call}(…) needs its text written out, or the translators never see it. For one that is marked with msg() use say().`);
      if (how.shows && !inside.fn) wrong(n, `${call}(…) runs once when the program starts, before the language is known. Mark it with msg() here, and show it with say().`);
      const given = how.values !== undefined ? args[how.values] : undefined, names = given?.type === "ObjectExpression" && (given.properties as Node[]).every((p) => p.type === "Property") ? new Set((given.properties as Node[]).map((p) => (p.key as Node).name ?? (p.key as Node).value)) : undefined;
      for (const x of texts) {
        if (x === undefined) continue;
        if (x !== x.trim()) wrong(n, `“${x}” begins or ends with a space: a piece of a sentence. Write the whole sentence, with {name} or <a>…</a> in it.`);
        if (how.values !== undefined && (!given || names)) for (const h of holes(x)) { const k = h.replace(/[{}<>/]/g, ""); if (!(names?.has(k) || (how.texts.length === 2 && k === "n"))) wrong(n, `“${x}” has ${h}, and nothing is given for it.`); }
      }
      if (texts.length && texts.every((x) => x !== undefined)) {
        const context = how.always ?? (how.context !== undefined && args[how.context] ? literal(args[how.context]) : undefined);
        if (how.context !== undefined && args[how.context] && context === undefined) wrong(n, "The context has to be written out.");
        out.texts.push({ id: texts[0]!, to: [], ...(texts.length === 2 && { plural: texts[1]! }), ...(context && { context }) });
      }
      for (const [i, a] of args.entries()) if (!how.texts.includes(i) && i !== how.context) visit(a, { ...inside, read: false, child: false });
      return;
    }
    if (n.type === "ConditionalExpression" && isNode(n.test) && /^[=!]==?$/.test(String(n.test.operator)) && (n.test.right as Node)?.value === 1 && holdsCall(n.consequent) && holdsCall(n.alternate)) wrong(n, "One or many: use tn(), as other languages have more forms than two.");
    if (n.type === "TemplateLiteral" && (n.expressions as Node[]).some(holdsCall) && (n.quasis as { value: { cooked: string } }[]).some((q) => letters(q.value.cooked.replace(/&\w+;/g, "")))) wrong(n, "A translated text with words glued to it: write the whole sentence in one text.");
    if (n.type === "TemplateLiteral" && (n.quasis as { value: { cooked: string } }[]).some((q, i) => i && /^['’]s(?!\p{L})/u.test(q.value.cooked)) && !/English only/.test(lines[lineOf(n.start) - 1] ?? "")) wrong(n, "An English 's glued to a name: write the whole sentence, with {name} in it.");
    switch (n.type) {
      case "JSXText": if (letters(String(n.value).replace(/&\w+;/g, ""))) raw(n, String(n.value), !inside.fn, inside.alone); return;
      case "JSXAttribute": {
        const name = String((n.name as Node).name);
        if (["className", "id", "key", "style", "type", "href", "src", "rel", "target", "role", "lang"].includes(name)) return;
        visit(n.value, { ...inside, read: READ.has(name), child: false });
        return;
      }
      case "JSXElement": case "JSXFragment": visit(n.openingElement, { ...inside, read: false, child: false }); visit(n.children, { ...inside, read: false, child: true, alone: (n.children as Node[]).filter((c) => (c.type === "JSXText" ? !!String(c.value).trim() : c.type !== "JSXElement" || (c.children as Node[]).length > 0)).length < 2 }); return;
      case "Property": visit(n.value, { ...inside, read: READ.has(String((n.key as Node).name ?? (n.key as Node).value)), child: false }); return;
      case "Literal": case "TemplateLiteral": {
        const text = n.type === "Literal" ? n.value : (n.quasis as { value: { cooked: string } }[]).map((q) => q.value.cooked).join("…");
        if (typeof text !== "string") return;
        const bare = n.type === "TemplateLiteral" ? text.replace(/…/g, " ") : text;
        if ((inside.read || inside.child ? letters(bare) && !/^\w+:\/\/|^[#./]/.test(bare) : prose(text.replace(/…/g, "Xx "))) && letters(bare)) raw(n, text, !inside.fn);
        if (n.type === "TemplateLiteral") visit(n.expressions, { ...inside, read: false, child: false });
        return;
      }
      case "BinaryExpression": if (n.operator !== "+") { visit(n.left, { ...inside, read: false, child: false }); if (literal(n.right) === undefined) visit(n.right, { ...inside, read: false, child: false }); return; } break; // what something is compared with isn't shown
      case "ConditionalExpression": visit(n.test, { ...inside, read: false, child: false }); visit(n.consequent, inside); visit(n.alternate, inside); return;
      case "LogicalExpression": if (n.operator === "&&") { visit(n.left, { ...inside, read: false, child: false }); visit(n.right, inside); return; } break;
      case "JSXExpressionContainer": visit(n.expression, inside); return;
      case "CallExpression": case "NewExpression": case "MemberExpression": case "ArrayExpression": case "ObjectExpression":
        inside = { ...inside, read: false, child: false };
    }
    for (const [k, x] of Object.entries(n)) if (x && typeof x === "object" && k !== "typeAnnotation" && k !== "typeArguments" && k !== "returnType") visit(x, inside);
  };
  visit(ast.body, { fn: false, read: false, child: false });
  return out;
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "node_modules" || e.name === "dist" ? [] : files(join(dir, e.name))) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])).sort();
}
/** Every file with texts, by its place in the project. */
export function readProject(): Map<string, Found> {
  const out = new Map<string, Found>();
  for (const part of PARTS) for (const f of files(join(ROOT, part))) { const name = relative(ROOT, f).replaceAll("\\", "/"); if (!LEAVE.test(name)) out.set(name, readTexts(readFileSync(f, "utf8"), name)); }
  // the history on the timeline is in files of its own
  const told = join(ROOT, "packages/layout/src/history");
  for (const f of readdirSync(told).filter((x) => x.endsWith(".json"))) {
    const s = JSON.parse(readFileSync(join(told, f), "utf8")) as { label: string; events: { text: string }[] };
    out.set(`packages/layout/src/history/${f}`, { texts: [s.label, ...s.events.map((e) => e.text)].map((id) => ({ id, to: [], context: HISTORY_WORDS })), raw: [], wrong: [] });
  }
  out.set("packages/layout/src/history/index.ts", { texts: [{ id: "Our own", to: [], context: HISTORY_WORDS }], raw: [], wrong: [] });
  return out;
}

/** All texts once, in the order they come in the project, with where they are. */
export function allTexts(project: Map<string, Found>): { texts: Entry[]; wrong: string[] } {
  const by = new Map<string, Entry>(), wrong: string[] = [];
  for (const [file, { texts }] of project) for (const e of texts) {
    const had = by.get(keyOf(e));
    if (!had) by.set(keyOf(e), { ...e, where: [file] });
    else {
      if (e.plural !== undefined && had.plural !== undefined && e.plural !== had.plural) wrong.push(`${file}: “${e.id}” is counted in two ways: “${had.plural}” and “${e.plural}”`);
      if ((e.plural === undefined) !== (had.plural === undefined)) wrong.push(`${file}: “${e.id}” is used both with a number and without: give one of them a context`);
      had.plural ??= e.plural;
      if (!had.where!.includes(file)) had.where!.push(file);
    }
  }
  return { texts: [...by.values()], wrong };
}

export const TEMPLATE = join(LANGUAGES, "atavus.pot"), NOT_YET = join(LANGUAGES, "not-yet.json");
export const template = (texts: Entry[]) => writePo({ head: { "Project-Id-Version": "Atavus", "Content-Type": "text/plain; charset=UTF-8", "Content-Transfer-Encoding": "8bit" }, entries: texts.map((e) => ({ ...e, to: e.plural === undefined ? [""] : ["", ""] })), old: [] });
/** How many texts each file still has that can't be translated. It may only go down. */
export const readNotYet = (): Record<string, number> => (existsSync(NOT_YET) ? JSON.parse(readFileSync(NOT_YET, "utf8")) as Record<string, number> : {});
export const packFiles = () => readdirSync(LANGUAGES).filter((f) => f.endsWith(".po")).sort();
export const upToDate = (po: Po, texts: Entry[]) => mergePo(po, texts, saidForms(po.head["Plural-Forms"])?.count ?? pluralForms(po.head.Language || "en").length);

/** An empty file for a new language, ready to be filled in. */
export function newLanguage(said: string, texts: Entry[]): { code: string; text: string } {
  let code: string;
  try { code = Intl.getCanonicalLocales(said.replaceAll("_", "-"))[0]!; } catch { throw new Error(`“${said}” is not the code of a language, such as de or pt-BR.`); }
  if (code === "en") throw new Error("English is in the code itself.");
  const line = formsLine(code);
  return { code, text: writePo(upToDate({ head: { "Project-Id-Version": "Atavus", Language: code, "Language-Name": ownName(code), "X-Draft": "yes", ...(line && { "Plural-Forms": line }), "Content-Type": "text/plain; charset=UTF-8", "Content-Transfer-Encoding": "8bit" }, entries: [], old: [] }, texts)) };
}
/** How far a language is: what is still in English, and what must be looked at because the English was changed. */
export function progress(po: Po): { done: number; left: number; again: number } {
  const all = po.entries.filter((e) => !isOptional(keyOf(e))), again = all.filter((e) => e.again).length, done = all.filter((e) => !e.again && e.to.length && e.to.every(Boolean)).length;
  return { done, again, left: all.length - done - again };
}

/** `pnpm texts`: writes the list, and brings the languages and the counts up to date. */
export function update(start = false): string[] {
  const project = readProject(), { texts, wrong } = allTexts(project), had = readNotYet(), said: string[] = [...wrong];
  for (const [file, f] of project) {
    for (const w of f.wrong) said.push(`${file}:${w.line}  ${w.text}`);
    if (!start && f.raw.length > (had[file] ?? 0)) said.push(`${file} has ${f.raw.length - (had[file] ?? 0)} new texts that can't be translated. Use t(), tn() or msg() (docs/LANGUAGES.md). Among:\n${f.raw.map((r) => `    ${r.line}: ${r.text.slice(0, 100)}`).join("\n")}`);
  }
  writeFileSync(TEMPLATE, template(texts));
  for (const f of packFiles()) { const at = join(LANGUAGES, f); writeFileSync(at, writePo(upToDate(readPo(readFileSync(at, "utf8")), texts))); }
  writeFileSync(NOT_YET, `${JSON.stringify(Object.fromEntries([...project].flatMap(([file, f]) => { const n = start ? f.raw.length : Math.min(f.raw.length, had[file] ?? 0); return n ? [[file, n]] : []; })), null, 1)}\n`);
  return said;
}
