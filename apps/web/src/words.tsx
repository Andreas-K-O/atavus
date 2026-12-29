// Texts with something in them that is more than text: a link, a name in bold.
//   rich("Ask <a>the owner</a> of {tree}", { a: (s) => <button …>{s}</button>, tree: <strong>{name}</strong> })
//   richN(n, "{n} person in <a>the tree</a>", "{n} people in <a>the tree</a>", { a })
// Everything else is in words.ts of the model, which the server uses too.

import { Fragment, isValidElement, type ReactNode } from "react";
import { count, leadIn, packCode, t, tn } from "@atavus/model";

export { lower } from "@atavus/model";

export type Parts = Record<string, ReactNode | ((inside: ReactNode) => ReactNode)>;

/** What is read there, as far as it is known here: a name in bold is an element. */
const textOf = (x: Parts[string]): string => (typeof x === "string" ? x : typeof x === "number" ? count(x) : isValidElement<{ children?: ReactNode }>(x) ? textOf(x.props.children) : Array.isArray(x) ? textOf(x[0]) : "");

function fill(text: string, parts: Parts): ReactNode[] {
  const out: ReactNode[] = [], holes = /<(\w+)>(.*?)<\/\1>|\{(\w+)\}/g;
  let at = 0;
  for (let m = holes.exec(text); m; m = holes.exec(text)) {
    const first = m[1] ? /^\{(\w+)\}/.exec(m[2]!)?.[1] : m[3];
    if (m.index > at) out.push(leadIn(text.slice(at, m.index), first ? textOf(parts[first]) : ""));
    at = m.index + m[0].length;
    const p = parts[m[1] ?? m[3]!];
    out.push(<Fragment key={at}>{m[1] ? (typeof p === "function" ? p(fill(m[2]!, parts)) : m[2]) : typeof p === "function" ? null : typeof p === "number" ? count(p) : p}</Fragment>);
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
export const rich = (text: string, parts: Parts, context?: string): ReactNode => <>{fill(t(text, undefined, context), parts)}</>;
export const richN = (n: number, one: string, many: string, parts: Parts = {}): ReactNode => <>{fill(tn(n, one, many), parts)}</>;

const names = new Map<string, Intl.DisplayNames>();
const nameOf = (type: "region" | "language", code: string) => {
  const key = `${type} ${packCode()}`, had = names.get(key), all = had ?? new Intl.DisplayNames(packCode(), { type });
  if (!had) names.set(key, all);
  try { return all.of(code) ?? code; } catch { return code; }
};
/** What a country (by its two letters) and a language are called, in the reader's language. */
export const countryName = (code: string) => nameOf("region", code);
export const languageName = (code: string) => nameOf("language", code === "nb" ? "no" : code);

const browser = globalThis.navigator?.language, english = /^en-/i.test(browser) ? browser : "en-GB";
/** For dates and times: that of the language. For English the browser's own kind, and British when it is set to another language. */
export const locale = () => (packCode() === "en" ? english : packCode());
