// The languages there are, each called what it calls itself: in Settings › Look, and before signing in.

import { useEffect, useState } from "react";
import { t } from "@atavus/model";
import { rich } from "./words";
import { chooseLanguage, chosenLanguage, languages, type Languages } from "./language";

type Row = Languages["list"][number];
const ENGLISH: Row = { code: "en", name: "English", done: 1 }; // not shown
/** Where to tell of a mistake: opened only when someone clicks it. */
const REPORT = "https://github.com/Andreas-K-O/atavus/issues/new"; // not shown
/** What to know before choosing it: a draft, or not all there. */
const marks = (l: Row) => { const all = [l.draft && t("draft", undefined, "a translation"), l.done < 0.995 && `${Math.floor(l.done * 100)} %`].filter(Boolean); return all.length ? ` (${all.join(", ")})` : ""; };

export function useLanguages(): Languages | undefined {
  const [there, setThere] = useState<Languages>();
  useEffect(() => { languages().then(setThere, () => {}); }, []);
  return there;
}
export function LanguageChoice({ there, named }: { there?: Languages; /** Nothing beside it says what it is. */ named?: boolean }) {
  const known = [ENGLISH, ...(there?.list ?? [])], chosen = chosenLanguage();
  return (
    <select value={known.some((l) => l.code === chosen) ? chosen : "en"} disabled={!there} aria-label={named ? t("Language") : undefined} onChange={(e) => chooseLanguage(e.target.value)}>
      {known.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.name}{marks(l)}</option>)}
    </select>
  );
}
/** Under the choice, when the language that is on is a draft. */
export function DraftNote({ there }: { there?: Languages }) {
  const on = there?.list.find((l) => l.code === chosenLanguage());
  if (!on?.draft) return null;
  const to = `${REPORT}?${new URLSearchParams({ title: `Translation (${on.code}): ` }).toString()}`; // not shown
  return <p className="muted small">{rich("This translation is a draft: made by a machine, and not read yet by someone who speaks the language. Is something wrong or odd? <a>Tell us on GitHub</a>, with the words as they are and as they should be.", { a: (s) => <a href={to} target="_blank" rel="noopener noreferrer">{s}</a> })}</p>;
}
/** Before signing in: only when there is something to choose. */
export function LanguageCorner() {
  const there = useLanguages();
  return there?.list.length ? <div className="li-lang"><LanguageChoice there={there} named /></div> : null;
}
