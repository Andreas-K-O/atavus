// What a suggestion brings besides the fact: the source it is from and a scan
// of it. Both are shown where it is approved, to be corrected or left out.

import { useState, type ReactNode } from "react";
import { t, suggestedCite, type CiteInput } from "@atavus/model";
import { api, type SuggestionRow } from "./api";
import { Field } from "./editors";
import { CiteFields, citeInput, type Cite } from "./Sources";

/** What they sent; opens in a tab of its own. */
export function SentPhoto({ s }: { s: SuggestionRow }) {
  const [none, setNone] = useState(!s.file?.mime.startsWith("image/"));
  return <a href={api.suggestedPhoto(s.id, true)} target="_blank" rel="noreferrer" title={t("Open it in a new tab")}>{none ? s.file?.name : <img className="sg-photo" src={api.suggestedPhoto(s.id)} alt={s.title || s.file?.name} loading="lazy" onError={() => setNone(true)} />}</a>;
}

/** The suggested source, as the one in the tree when there is one with its title. */
export async function findCite(s: SuggestionRow): Promise<Cite | undefined> {
  if (!s.source) return undefined;
  const { page, date = "", confidence, text = "" } = suggestedCite(s.source), { id, title = "", author = "" } = s.source;
  const there = id ? { id, title: s.sourceTitle ?? "" } : (await api.sources(title).catch(() => [])).find((x) => x.title === title && (!author || (x.author ?? "") === author));
  return { source: there ? { id: there.id, title: there.title } : { title, author }, page, date, text, ...(confidence != null && { confidence }), again: true };
}

export interface Scan { title?: string; cites?: CiteInput[] }
export interface Brought { s: SuggestionRow; cite?: Cite }

/** The fields for it, and what to save. `scanFor`: who gets the scan; without it there is none to choose. */
export function useBrought(b: Brought | undefined, what: string, had = 0): { cites: CiteInput[]; scan?: Scan; fields: (scanFor?: string) => ReactNode } {
  const [cites, setCites] = useState<Cite[]>(b?.cite ? [b.cite] : []), [keep, setKeep] = useState(true), s = b?.s;
  const [title, setTitle] = useState([b?.cite?.source.title, s?.source?.page].filter(Boolean).join(", ").slice(0, 300));
  const list = cites.map(citeInput);
  return {
    cites: list, ...(s?.file && keep && { scan: { title, cites: list } }),
    fields: (scanFor) => s && <>
      <CiteFields what={what} had={had} cites={cites} onChange={setCites} />
      {s.file && scanFor && <div className="sg-scan">
        <SentPhoto s={s} />
        <label className="check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> {t("Add this file to the photos and documents of {name}", { name: scanFor })}</label>
        {keep && !s.file.mediaId && <Field label={t("Title of the file")} hint={t("If the same file is in the tree already, that one is used, with its own title")}><input value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} /></Field>}
      </div>}
    </>,
  };
}
