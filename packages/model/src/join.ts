// Several things in one sentence, the way of the language: with "y" or "e" in
// Spanish, and other commas in Japanese. In a file of its own, as the texts of
// words.ts itself aren't collected for the translators.
import { packCode, t } from "./words";

const made = new Map<string, Intl.ListFormat | undefined>();
/** The language's own way; undefined for English, and for a language the computer doesn't know. */
function joiner(type: "conjunction" | "disjunction"): Intl.ListFormat | undefined {
  const code = packCode(), key = `${code} ${type}`;
  if (code === "en") return undefined;
  if (!made.has(key)) made.set(key, Intl.ListFormat.supportedLocalesOf(code).length ? new Intl.ListFormat(code, { type }) : undefined);
  return made.get(key);
}

/** "Ada, Bo and Cy". */
export const listOf = (names: string[]): string => (names.length < 2 ? names[0] ?? "" : joiner("conjunction")?.format(names) ?? t("{names} and {last}", { names: names.slice(0, -1).join(", "), last: names.at(-1)! }));
/** "1850, 1851 or 1852". */
export const eitherOf = (names: string[]): string => (names.length < 2 ? names[0] ?? "" : joiner("disjunction")?.format(names) ?? t("{names} or {last}", { names: names.slice(0, -1).join(", "), last: names.at(-1)! }));
