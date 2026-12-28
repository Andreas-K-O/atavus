// Settings › Find and replace: one search over all the text in the tree, every
// hit shown before anything changes, and the replacing as one change.

import { t as t_, didN } from "./words";
import { EditError, type EditCommand, type Tx } from "./edit";
import { asWritten, finder, spliceField, TEXT_AREAS, textFields, type FindOptions, type TextArea } from "./fields";
import type { TreeIndex } from "./index-tree";
import { recordLabel, type RecordLabel } from "./lists";
import { notePlain } from "./richtext";
import { COLLECTIONS, type Collection, type Id, type Tree } from "./tree";

export type ReplaceCommand = { cmd: "text.replace"; replace: string; in: TextArea[]; /** Hits to leave alone, by key. */ skip?: string[] } & FindOptions;

/** One field that holds the text, once or more. */
export interface TextHit {
  key: string; area: TextArea; field: string; on: RecordLabel;
  /** How many times in this field. */
  times: number;
  before: string; found: string; after: string;
}
export interface TextHits { hits: TextHit[]; /** Fields and times in all, also the ones not listed. */ fields: number; times: number; byArea: Partial<Record<TextArea, number>> }

const AREA_OF: Record<Collection, TextArea[]> = {
  persons: ["names", "facts"], families: ["facts"], events: ["facts"], places: ["places"], sources: ["sources"], citations: ["sources"],
  repositories: ["sources"], notes: ["notes"], media: ["media"],
};
const AROUND = 60;

function check(o: FindOptions & { in: TextArea[] }) {
  if (typeof o.find !== "string" || !o.find.trim()) throw new EditError(t_("Type the text to find."));
  if (o.find.length > 500) throw new EditError(t_("The text to find is too long."));
  if (!Array.isArray(o.in) || !o.in.length || !o.in.every((a) => Object.hasOwn(TEXT_AREAS, a))) throw new EditError(t_("Choose where to look."));
}

export function findText(t: Tree, ix: TreeIndex, o: FindOptions & { in: TextArea[] }, max = 1000): TextHits {
  check(o);
  const find = finder(o), want = new Set(o.in);
  const out: TextHits = { hits: [], fields: 0, times: 0, byArea: {} };
  for (const c of COLLECTIONS) {
    if (!AREA_OF[c].some((a) => want.has(a))) continue;
    for (const [id, rec] of t[c]) for (const f of textFields(c, rec)) {
      if (!want.has(f.area)) continue;
      const found = find(f);
      if (!found.length) continue;
      out.fields++; out.times += found.length;
      out.byArea[f.area] = (out.byArea[f.area] ?? 0) + 1;
      if (out.hits.length >= max) continue;
      const { at, length } = found[0]!, end = at + length;
      // around the hit in a note: a little more, since tags go
      const tidy = (s: string) => (f.note ? notePlain(s.replace(/^[^<]*>/, "").replace(/<[^>]*$/, "")) : s.replace(/\s+/g, " "));
      const wide = f.note ? AROUND * 4 : AROUND;
      const lead = /\s$/.test(f.value.slice(0, at)), trail = /^\s/.test(f.value.slice(end));
      const b = tidy(f.value.slice(Math.max(0, at - wide), at)).trimStart(), a = tidy(f.value.slice(end, end + wide)).trimEnd();
      out.hits.push({
        key: `${c}:${id}:${f.path}`, area: f.area, field: f.label, on: recordLabel(t, ix, c, id), times: found.length,
        before: `${b.length > AROUND || at > wide ? "…" : ""}${b.slice(-AROUND)}${f.note && lead ? " " : ""}`,
        found: f.note ? notePlain(f.value.slice(at, end)) || f.value.slice(at, end) : f.value.slice(at, end),
        after: `${f.note && trail ? " " : ""}${a.slice(0, AROUND)}${a.length > AROUND || end + wide < f.value.length ? "…" : ""}`,
      });
    }
  }
  // a note is best opened from what it is on
  for (const h of out.hits) if (h.key.startsWith("notes:")) {
    const u = ix.usedBy.get(h.key.split(":")[1]!)?.[0];
    if (u) h.on = recordLabel(t, ix, u.collection, u.id);
  }
  return out;
}

export function textReplace(tx: Tx, c: Extract<EditCommand, { cmd: "text.replace" }>): string {
  check(c);
  if (typeof c.replace !== "string" || c.replace.length > 2000) throw new EditError(t_("The new text is too long."));
  const find = finder(c), want = new Set(c.in), skip = new Set(c.skip ?? []);
  let fields = 0;
  for (const col of COLLECTIONS) {
    if (!AREA_OF[col].some((a) => want.has(a))) continue;
    for (const [id, rec] of tx.t[col]) {
      const todo = textFields(col, rec).filter((f) => want.has(f.area) && !skip.has(`${col}:${id}:${f.path}`) && find(f).length).map((f) => f.path);
      if (!todo.length) continue;
      const mine = textFields(col, tx.get<{ id: Id }>(col, id));
      for (const path of todo) {
        const f = mine.find((x) => x.path === path)!;
        const text = asWritten(f, c.replace), parts = find(f).map((h) => ({ ...h, text }));
        if (f.required && !parts.reduceRight((s, p) => s.slice(0, p.at) + p.text + s.slice(p.at + p.length), f.value).trim()) {
          throw new EditError(t_("That would leave “{value}” ({label}) empty. Untick it, or give a new text.", { value: f.value, label: f.label.toLowerCase() }));
        }
        spliceField(f, parts);
        fields++;
      }
    }
  }
  if (!fields) throw new EditError(t_("Nothing to replace."));
  const short = (s: string) => (s.length > 40 ? `${s.slice(0, 40)}…` : s);
  return didN(fields, "Replaced “{from}” with “{to}” in {n} text", "Replaced “{from}” with “{to}” in {n} texts", { from: short(c.find), to: short(c.replace) });
}
