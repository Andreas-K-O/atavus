// "S�ren": a letter was lost before the import. The same word is often written
// in full elsewhere in the tree: that tells which letter it was.

import { textFields } from "./fields";
import { COLLECTIONS, type Tree } from "./tree";

const LOST = "\ufffd";
const WORD = /[\p{L}\p{M}\ufffd]*\ufffd[\p{L}\p{M}\ufffd]*/gu;
const LETTER = /[\p{L}\p{M}]/u;
/** A word is only taken for the right one when it is this many times as common as the next. A lost ending can be
 * any form of the word (княжна, княжны), so there it has to be a common word, and much clearer. */
const CLEAR = 4, CLEAR_END = 20, LEAST_END = 20;

export interface LostWord { at: number; word: string }
/** The words with a lost letter in a text; a sign on its own stands for something else. */
export const lostWords = (s: string): LostWord[] => (s.includes(LOST) ? [...s.matchAll(WORD)].filter((m) => LETTER.test(m[0])).map((m) => ({ at: m.index, word: m[0] })) : []);

/** How often each word with a letter outside a–z is there, as written: only such letters get lost. */
function wordsWithSigns(t: Tree): Map<string, number> {
  const out = new Map<string, number>(), signs = /[^\x00-\x7f]/g;
  for (const c of COLLECTIONS) for (const rec of t[c].values()) for (const f of textFields(c, rec)) {
    const s = f.value;
    signs.lastIndex = 0;
    for (let m = signs.exec(s); m; m = signs.exec(s)) {
      let a = m.index, b = a + 1;
      if (!LETTER.test(s[a]!)) continue;
      while (a > 0 && LETTER.test(s[a - 1]!)) a--;
      while (b < s.length && LETTER.test(s[b]!)) b++;
      signs.lastIndex = b;
      if (s[a - 1] === LOST || s[b] === LOST) continue; // part of a broken one itself
      const w = s.slice(a, b);
      if (/\p{Ll}[\u00c2\u00c3]/u.test(w)) continue; // garbled: Ã for another letter
      out.set(w, (out.get(w) ?? 0) + 1);
    }
  }
  return out;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** For each broken word in the tree, how it is written elsewhere; only when that is clear. */
export function lostLetters(t: Tree): Map<string, string> {
  const broken = new Set<string>();
  for (const c of COLLECTIONS) for (const rec of t[c].values()) for (const f of textFields(c, rec)) for (const w of lostWords(f.value)) broken.add(w.word);
  const out = new Map<string, string>();
  if (!broken.size) return out;
  // by the word in small letters: how often, and how often with a capital first
  const known = new Map<string, { n: number; capital: number }>();
  for (const [w, n] of wordsWithSigns(t)) {
    const low = w.toLowerCase(), k = known.get(low) ?? { n: 0, capital: 0 };
    k.n += n;
    if (w[0] !== low[0]) k.capital += n;
    known.set(low, k);
  }
  for (const word of broken) {
    // one letter can have become two signs (it was stored as two bytes), never the other way round
    const parts = word.toLowerCase().split(/(\ufffd+)/), re = new RegExp(`^${parts.map((p) => (p[0] === LOST ? `([^\\x00-\\x7f\\u0300-\\u036f]${p.length > 1 ? `{1,${p.length}}` : ""})` : escape(p))).join("")}$`, "u");
    const found = [...known].flatMap(([w, k]) => { const m = re.exec(w); return m ? [{ letters: m.slice(1), ...k }] : []; }).sort((a, b) => b.n - a.n);
    const best = found[0], end = word.endsWith(LOST);
    if (!best || (end && best.n < LEAST_END) || (found[1] && best.n < found[1].n * (end ? CLEAR_END : CLEAR))) continue;
    // the rest stays as written, capitals too
    const caps = word === word.toUpperCase() && /\p{Lu}.*\p{Lu}/u.test(word);
    let i = 0;
    out.set(word, word.replace(/\ufffd+/g, (_, at: number) => { const l = best.letters[i++]!; return caps || (at === 0 && best.capital * 2 > best.n) ? l.toUpperCase() : l; }));
  }
  return out;
}
