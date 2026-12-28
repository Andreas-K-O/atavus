// The text a person can read in each record, field by field: what Find and
// replace searches, and what the data checker tidies. Changing text in a note
// keeps its formatting (Gramps stores that as positions in the text).

import { t, msg } from "./words";
import { isHtmlNote, LATIN_ENTITIES } from "./richtext";
import type { Attribute, Citation, Collection, Event, Media, Note, Person, Place, Repository, Source } from "./tree";

export const TEXT_AREAS = { names: msg("Names"), places: msg("Places"), facts: msg("Facts"), sources: msg("Sources"), notes: msg("Notes"), media: msg("Photos and documents") } as const;
export type TextArea = keyof typeof TEXT_AREAS;

export interface TextField {
  area: TextArea;
  /** Stays the same while the record does: "names.0.given". */
  path: string;
  label: string;
  value: string;
  set(v: string): void;
  /** Can't be emptied. */
  required?: true;
  /** Can hold several lines: its spacing is left alone. */
  long?: true;
  note?: Note;
}

/** Details other programs keep for themselves, not text to edit. */
const TECHNICAL = /^(_|RIN$|REFN$|AFN$)|:/;
export const isTechnical = (kind: string) => TECHNICAL.test(kind);

export function textFields(c: Collection, record: unknown): TextField[] {
  const out: TextField[] = [];
  const add = <T extends object>(area: TextArea, o: T, key: keyof T & string, label: string, path: string = key, extra: Partial<TextField> = {}) => {
    const v = o[key];
    if (typeof v !== "string" || !v) return;
    out.push({ area, path, label, value: v, ...extra, set: (x) => { if (x || extra.required || key === "given" || key === "value") (o as Record<string, unknown>)[key] = x; else delete o[key]; } });
  };
  const attributes = (list: Attribute[] | undefined) => list?.forEach((a, i) => { if (!isTechnical(a.type)) add("facts", a, "value", a.type, `attributes.${i}.value`, { long: true }); });
  switch (c) {
    case "persons": {
      const p = record as Person;
      p.names.forEach((n, i) => {
        const at = `names.${i}`;
        add("names", n, "given", t("Given names"), `${at}.given`); // not shown: where it is
        n.surnames.forEach((s, j) => add("names", s, "name", t("Surname"), `${at}.surnames.${j}`, { required: true })); // not shown: where it is
        add("names", n, "nickname", t("Nickname"), `${at}.nickname`); // not shown: where it is
        add("names", n, "call", t("Name used"), `${at}.call`); // not shown: where it is
        add("names", n, "title", t("Title"), `${at}.title`); // not shown: where it is
        add("names", n, "suffix", t("Suffix"), `${at}.suffix`); // not shown: where it is
      });
      attributes(p.attributes);
      break;
    }
    case "families": attributes((record as { attributes?: Attribute[] }).attributes); break;
    case "events": {
      const e = record as Event;
      if (e.type === "custom" && !isTechnical(e.customType ?? "")) add("facts", e, "customType", t("Kind of fact"), undefined, { required: true });
      if (!isTechnical(e.customType ?? "")) add("facts", e, "description", t("Description"), undefined, { long: true });
      add("facts", e, "cause", t("Cause"));
      add("facts", e, "agency", t("Agency"));
      attributes(e.attributes);
      break;
    }
    case "places": {
      const p = record as Place;
      add("places", p, "name", t("Place"), undefined, { required: true });
      p.altNames?.forEach((n, i) => add("places", n, "name", t("Other name"), `altNames.${i}`, { required: true }));
      break;
    }
    case "sources": {
      const s = record as Source;
      add("sources", s, "title", t("Title"), undefined, { required: true });
      add("sources", s, "author", t("Author"));
      add("sources", s, "pubInfo", t("Published"));
      add("sources", s, "abbrev", t("Short title"));
      add("sources", s, "text", t("Text"), undefined, { long: true });
      break;
    }
    case "citations": {
      const x = record as Citation;
      add("sources", x, "page", t("Page or place in the source"), undefined, { long: true });
      add("sources", x, "text", t("Text from the source"), undefined, { long: true });
      break;
    }
    case "repositories": {
      const r = record as Repository;
      add("sources", r, "name", t("Repository"), undefined, { required: true });
      add("sources", r, "address", t("Address"), undefined, { long: true });
      break;
    }
    case "media": add("media", record as Media, "title", t("Title")); break;
    case "notes": {
      const n = record as Note;
      if (n.text) out.push({ area: "notes", path: "text", label: n.type || t("Note"), value: n.text, set: (x) => { n.text = x; }, long: true, note: n });
      break;
    }
  }
  return out;
}

/** One piece of text to put another in the place of. */
export interface Splice { at: number; length: number; text: string }

export function splice(s: string, parts: Splice[]): string {
  let out = "", last = 0;
  for (const p of parts) { out += s.slice(last, p.at) + p.text; last = p.at + p.length; }
  return out + s.slice(last);
}

/** Change a field's text; a note's formatting moves along with its words. */
export function spliceField(f: TextField, parts: Splice[]) {
  if (f.note?.styles) {
    const move = (pos: number, end: boolean) => {
      let shift = 0;
      for (const p of parts) {
        if (p.at + p.length <= pos) { shift += p.text.length - p.length; continue; }
        if (p.at < pos) return p.at + shift + (end ? p.text.length : 0); // inside what was replaced
        break;
      }
      return pos + shift;
    };
    f.note.styles = f.note.styles.map((s) => ({ ...s, ranges: s.ranges.map(([a, b]): [number, number] => [move(a, false), move(b, true)]).filter(([a, b]) => b > a) })).filter((s) => s.ranges.length);
    if (!f.note.styles.length) delete f.note.styles;
  }
  f.set(splice(f.value, parts));
}

// ---------------------------------------------------------------- finding

export interface FindOptions { find: string; matchCase?: boolean; whole?: boolean }

const esc = (s: string) => s.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
const NAMES = new Map<string, string[]>();
for (const [name, ch] of Object.entries(LATIN_ENTITIES)) NAMES.set(ch, [...(NAMES.get(ch) ?? []), name]);
const HTML = /[&<>]/;

/**
 * A finder for one search. Notes can write "ø" as "&oslash;" and hold tags:
 * both ways of writing are found, and tags are never touched.
 */
export function finder(o: FindOptions): (f: Pick<TextField, "value" | "note">) => { at: number; length: number }[] {
  const flags = o.matchCase ? "gu" : "giu";
  const wrap = (body: string, before: string) => (o.whole ? `(?<![\\p{L}\\p{N}]${before})${body}(?![\\p{L}\\p{N}]${before ? "|&(?:[a-z]+(?:slash|ring|lig|acute|grave|uml|circ|tilde|cedil)|eth|thorn);" : ""})` : body);
  const plain = new RegExp(wrap([...o.find].map((ch) => (ch === " " ? "[ \\u00a0]" : esc(ch))).join(""), ""), flags);
  const inNote = (html: boolean) => {
    const body = [...o.find].map((ch) => {
      const cp = ch.codePointAt(0)!, both = o.matchCase ? [ch] : [...new Set([ch, ch.toLowerCase(), ch.toUpperCase()])];
      const ways = both.flatMap((x) => [...(NAMES.get(x) ?? []), `#0*${x.codePointAt(0)}`, `#[xX]0*${x.codePointAt(0)!.toString(16)}`]);
      if (ch === " ") return "(?:[\\s\\u00a0]|&nbsp;|&#160;)";
      if (html && HTML.test(ch)) return ch === "&" ? "(?:&amp;|&(?!#?[a-zA-Z0-9]+;))" : `&${ch === "<" ? "lt" : "gt"};`;
      return cp > 127 || HTML.test(ch) || ch === '"' || ch === "'" ? `(?:${esc(ch)}|&(?:${ways.join("|")});)` : esc(ch);
    }).join("");
    const letterBefore = "|&(?:[a-z]+(?:slash|ring|lig|acute|grave|uml|circ|tilde|cedil)|eth|thorn);";
    const skip = `&(?:#\\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);${html ? "|<!--[\\s\\S]*?-->|<\\/?[a-z](?:[^>\"']|\"[^\"]*\"|'[^']*')*>" : ""}`;
    return new RegExp(`(${wrap(body, letterBefore)})|${skip}`, flags);
  };
  const res = { plain: undefined as RegExp | undefined, html: undefined as RegExp | undefined };
  return ({ value, note }) => {
    const out: { at: number; length: number }[] = [];
    if (!note) {
      for (const m of value.matchAll(plain)) out.push({ at: m.index, length: m[0].length });
      return out;
    }
    const html = isHtmlNote(value);
    const re = html ? (res.html ??= inNote(true)) : (res.plain ??= inNote(false));
    for (const m of value.matchAll(re)) if (m[1] !== undefined) out.push({ at: m.index, length: m[1].length });
    return out;
  };
}
/** Text as it is written inside this field (HTML notes need "&" and "<" written out). */
export const asWritten = (f: Pick<TextField, "value" | "note">, s: string) =>
  f.note && isHtmlNote(f.value) ? s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") : s;
