// Language packs are .po files (gettext), which Poedit and the websites for
// translating open. Reading and writing them, and bringing one up to date with
// the texts of the program.

export interface Entry {
  context?: string; id: string; plural?: string;
  /** One, or one for each form of a number; "" is not translated yet. */ to: string[];
  /** For translators: where it is. */ where?: string[];
  /** Kept from before the English was changed: to be looked at, and not used. */ again?: boolean; /** What the English was. */ was?: string;
  /** Notes of the translator. */ notes?: string[];
}
export interface Po { head: Record<string, string>; entries: Entry[]; /** No longer in the program. */ old: Entry[] }

export const keyOf = (e: Pick<Entry, "context" | "id">) => (e.context ? `${e.context}\u0004${e.id}` : e.id);

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", '"': '"', "\\": "\\" };
const unquote = (s: string) => s.replace(/\\(.)/g, (_, c: string) => ESCAPES[c] ?? c);
const quote = (s: string) => `"${s.replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\n").replace(/\t/g, "\\t").replace(/\r/g, "\\r")}"`;

export function readPo(text: string): Po {
  const po: Po = { head: {}, entries: [], old: [] };
  for (const block of text.replace(/^\ufeff/, "").split(/\r?\n[ \t]*\r?\n/)) {
    const e: Entry = { id: "", to: [] };
    let gone = false, any = false, add: ((s: string) => void) | undefined;
    for (const raw of block.split(/\r?\n/)) {
      let line = raw.trim();
      if (line.startsWith("#~")) { gone = true; line = line.slice(2).trim(); }
      if (line.startsWith("#|")) { const m = /^#\|\s*msgid\s+"(.*)"$/.exec(line); if (m) e.was = unquote(m[1]!); continue; }
      if (line.startsWith("#,")) { if (/\bfuzzy\b/.test(line)) e.again = true; continue; }
      if (line.startsWith("#:")) { (e.where ??= []).push(...line.slice(2).trim().split(/\s+/)); continue; }
      if (line.startsWith("#")) { if (!line.startsWith("#.")) (e.notes ??= []).push(line.slice(1).trim()); continue; }
      const m = /^(msgctxt|msgid_plural|msgid|msgstr)(?:\[(\d+)\])?\s+"(.*)"$/.exec(line);
      if (m) {
        const [, what, at] = m, i = Number(at ?? 0);
        any = true;
        if (i > 9) throw new Error(`Not a language file: “${line.slice(0, 60)}”`);
        add = (s) => { if (what === "msgctxt") e.context = (e.context ?? "") + s; else if (what === "msgid") e.id += s; else if (what === "msgid_plural") e.plural = (e.plural ?? "") + s; else e.to[i] = (e.to[i] ?? "") + s; };
        add(unquote(m[3]!));
      } else if (line.startsWith('"') && line.endsWith('"') && add) add(unquote(line.slice(1, -1)));
      else if (line) throw new Error(`Not a language file: “${line.slice(0, 60)}”`);
    }
    if (!any) continue;
    e.to = Array.from(e.to, (x) => x ?? "");
    if (!e.id && !e.context) for (const l of (e.to[0] ?? "").split("\n")) { const i = l.indexOf(":"); if (i > 0) po.head[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
    else (gone ? po.old : po.entries).push(e);
  }
  return po;
}

export function writePo(po: Po): string {
  const block = (e: Entry, gone = "") => [
    ...(e.notes ?? []).map((n) => `# ${n}`.trimEnd()),
    ...(gone ? [] : [...new Set(e.where ?? [])].map((w) => `#: ${w}`)),
    ...(e.again ? ["#, fuzzy"] : []), ...(e.was !== undefined && !gone ? [`#| msgid ${quote(e.was)}`] : []),
    ...(e.context ? [`${gone}msgctxt ${quote(e.context)}`] : []), `${gone}msgid ${quote(e.id)}`,
    ...(e.plural !== undefined ? [`${gone}msgid_plural ${quote(e.plural)}`, ...e.to.map((s, i) => `${gone}msgstr[${i}] ${quote(s)}`)] : [`${gone}msgstr ${quote(e.to[0] ?? "")}`]),
  ].join("\n");
  const head = ['msgid ""', 'msgstr ""', ...Object.entries(po.head).map(([k, v]) => quote(`${k}: ${v}\n`))].join("\n");
  return `${[head, ...po.entries.map((e) => block(e)), ...po.old.map((e) => block(e, "#~ "))].join("\n\n")}\n`;
}

const wordsOf = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\d]+/gu) ?? []);
/** How much two texts have in common, 0 to 1. */
function alike(a: string, b: string): number {
  const x = wordsOf(a), y = wordsOf(b), both = [...x].filter((w) => y.has(w)).length;
  return both / Math.max(1, x.size + y.size - both);
}

/** A language brought up to date: new texts are empty, changed ones keep what they had, to be looked at. */
export function mergePo(po: Po, texts: Entry[], forms: number): Po {
  const had = new Map([...po.old, ...po.entries].map((e) => [keyOf(e), e])), left = new Set(po.entries.filter((e) => e.to.some(Boolean)).map(keyOf));
  for (const e of texts) left.delete(keyOf(e));
  const empty = (e: Entry) => Array.from({ length: e.plural === undefined ? 1 : forms }, () => "");
  const entries = texts.map((e): Entry => {
    const same = had.get(keyOf(e));
    if (same && (same.plural === undefined) === (e.plural === undefined)) return { ...e, to: same.to.length === empty(e).length ? same.to : empty(e), ...(same.notes && { notes: same.notes }), ...(same.again && { again: true, was: same.was }) };
    let best: Entry | undefined, most = 0.6;
    for (const k of left) { const o = had.get(k)!, n = (o.plural === undefined) === (e.plural === undefined) ? alike(o.id, e.id) : 0; if (n >= most) { best = o; most = n; } }
    return best ? { ...e, to: best.to, again: true, was: best.id } : { ...e, to: empty(e) };
  });
  const now = new Set(entries.map(keyOf));
  return { head: po.head, entries, old: [...had.values()].filter((e) => !now.has(keyOf(e)) && e.to.some(Boolean)).map(({ context, id, plural, to }) => ({ id, to, ...(context && { context }), ...(plural !== undefined && { plural }) })) };
}
