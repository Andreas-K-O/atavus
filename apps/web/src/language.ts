// The language of the page. The choice is kept in a cookie, for this browser: so
// everything the page asks the server for is in that language too. The words are
// there before anything is shown, and another choice loads the page again. Someone
// who is here for the first time gets the language of their browser, if it is there.

import { bestLanguage, setPack, type Pack } from "@atavus/model";

export interface Languages { list: { code: string; name: string; done: number; draft?: true; own?: true }[]; problems: { file: string; why: string }[] }

const COOKIE = "atavus-language";
export const chosenLanguage = (): string => /(?:^|;\s*)atavus-language=([A-Za-z0-9-]+)/.exec(document.cookie)?.[1] ?? "en";
/** The longest a browser keeps one. */
const YEAR = 400 * 24 * 3600;
const keep = (code: string, seconds: number) => { document.cookie = `${COOKIE}=${code}; path=/; max-age=${seconds}; samesite=lax`; };

const chosen = () => document.cookie.includes(`${COOKIE}=`);
/** A language is offered by itself when most of it is there. */
const ENOUGH = 0.8;
/** What the browser asks for, for someone who hasn't been here before; those who have keep what they are used to. */
async function first(): Promise<string> {
  let been = true;
  try { been = localStorage.length > 0; } catch { /* private mode: nothing is kept, so it is asked each time */ been = false; }
  // nothing to ask for when the browser is in English: then no language is better
  if (been || chosen() || !bestLanguage(navigator.languages, navigator.languages)) return chosenLanguage();
  try {
    const code = bestLanguage(navigator.languages, (await languages()).list.filter((l) => l.done >= ENOUGH).map((l) => l.code));
    if (code) keep(code, YEAR);
  } catch { /* English until the server answers */ }
  return chosenLanguage();
}

export async function loadLanguage() {
  const code = await first();
  if (code === "en") return;
  try {
    const r = await fetch(`/api/languages/${code}`);
    if (r.ok) {
      setPack(await r.json() as Pack);
      document.documentElement.lang = code;
      keep(code, YEAR); // again from now
    } else if (r.status === 404) keep("", 0); // it was taken away: what the server says must be the same language
  } catch { /* English until the server answers */ }
}
export const languages = async (): Promise<Languages> => { const r = await fetch("/api/languages"); if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<Languages>; };
export function chooseLanguage(code: string) { keep(code, YEAR); location.reload(); }
