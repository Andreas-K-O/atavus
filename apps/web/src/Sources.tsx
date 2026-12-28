// Sources and citations: cite a source on a fact, a name or the person; edit
// a citation (everywhere it is used) or a source; and the Sources page
// (Lists › Sources and citations) with every source, its citations and what
// each one is used for, plus the archives and websites that hold them.

import { PageBar } from "./Menus";
import { may } from "./me";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { EVENT_LABELS, REPOSITORY_KINDS, inEnglish, keptWord, msg, say, t, tn, toKeep, type EventType, type Marked,
  confidenceLabel, kindOfTitle, readWhere, RECORD_KINDS, recordKind, recordTitle, whereLine, type Confidence, type RecordKind, type RecordValues,
  type CiteInput, type CiteTarget, type EditCommand, type ProfileSource, type RepositorySummary, type SourceDetail, type SourceInput, type SourceSummary,
} from "@atavus/model";
import { api, errorText, onTreeChange } from "./api";
import { lower, rich } from "./words";
import { DateField, Dialog, Field } from "./editors";
import { TREE } from "./tree-address";
import { MergeSources } from "./MergeMore";
import { PrivateCheck, PrivateTag } from "./Private";
import { RichNote } from "./RichNote";
import { SourceList, Where } from "./parts";

/** The sources of a photo or a place, to add, edit and take off right there. */
export function RecordSources({ target, label, sources }: { target: CiteTarget; label: string; sources: ProfileSource[] }) {
  const [open, setOpen] = useState<{ citation?: ProfileSource } | { source: string }>();
  if (!may.edit && !sources.length) return null;
  return (
    <section className="rec-sources">
      <div className="rec-sources-head"><span className="field-label">{t("Sources")}</span>{may.edit && <button type="button" className="link" onClick={() => setOpen({})}>{t("+ Add a source")}</button>}</div>
      {sources.length > 0 && <SourceList sources={sources} onEdit={may.edit ? (citation) => setOpen({ citation }) : undefined} />}
      {open && ("source" in open ? <SourceEditor sourceId={open.source} onClose={() => setOpen(undefined)} />
        : <CitationEditor citation={open.citation} choices={[{ target, label }]} onClose={() => setOpen(undefined)} onSource={(source) => setTimeout(() => setOpen({ source }))} />)}
    </section>
  );
}

export interface CiteChoice { target: CiteTarget; label: string }

export type SourcePick = { id: string; title: string } | { title: string; author: string; /** What its title was made of, with a kind of record. */ made?: RecordValues } | null;
export const sourceInput = (p: NonNullable<SourcePick>): SourceInput => ("id" in p ? { id: p.id } : { title: p.title, author: p.author });

/** A new citation as filled in, to save now or together with what it is for. */
export interface Cite { source: NonNullable<SourcePick>; page: string; date: string; confidence?: number; text: string; /** The kind of record its fields were for. */ kind?: string; /** Taken from the last one. */ again?: boolean }
export const citeInput = (c: Cite): CiteInput => ({ source: sourceInput(c.source), page: c.page, date: c.date, text: c.text, confidence: (c.confidence ?? null) as Confidence | null, ...(c.again && { reuse: true }) });
export const citeText = (c: Cite) => [c.source.title, c.page].filter(Boolean).join(", ");
export const sameCite = (a: Cite, b: Cite) => JSON.stringify({ ...a, again: undefined }) === JSON.stringify({ ...b, again: undefined });

const LAST = `atavus-last-source:${TREE}`;
/** The source added last in this tree, in this tab: one record often proves several things. */
export function lastCite(): Cite | undefined {
  try { const c = JSON.parse(sessionStorage.getItem(LAST) ?? "null") as Cite | null; return c ? { ...c, again: true } : undefined; } catch { return undefined; }
}
export async function rememberCite(c: Cite) {
  const keep = (x: Cite) => { try { sessionStorage.setItem(LAST, JSON.stringify({ ...x, again: undefined })); } catch { /* full or turned off: nothing to use again */ } };
  keep(c);
  if ("id" in c.source) return;
  // it was new, and is in the tree now
  const { title } = c.source, s = (await api.sources(title).catch(() => [])).find((x) => x.title === title.trim());
  if (s) keep({ ...c, source: { id: s.id, title: s.title } });
}

export const CONFIDENCES = [0, 1, 2, 3, 4];
const CONFIDENCE_HINTS = [
  msg("Unreliable, or only a guess"),
  msg("Uncertain: a later or second-hand record"),
  msg("Normal"),
  msg("A record made at the time, or close to it"),
  msg("Direct, first-hand evidence"),
];
export const confidenceHint = (c = 2) => say(CONFIDENCE_HINTS[c]!);
/** What a source is for, while the thing itself is still being made: also any kind of fact. */
const SOURCE_FOR: Record<string, Marked> = {
  birth: msg("Source for the birth"), death: msg("Source for the death"), fact: msg("Source for the fact"), link: msg("Source for the link"), relative: msg("Source for the relative"),
  name: msg("Source for the name"), photo: msg("Source for the photo"), source: msg("The source"),
};
const sourceFor = (what: string) => (SOURCE_FOR[what] ? say(SOURCE_FOR[what]) : t("Source for the {fact}", { fact: lower(say(EVENT_LABELS[what as EventType] ?? msg("Event"))) }));

// ---------------------------------------------------------------- picking a source

/** Search the tree's sources, or start a new one from what was typed. */
export function SourcePicker({ value, onChange, kind }: { value: SourcePick; onChange: (v: SourcePick) => void; /** A new one is made of the fields of this kind. */ kind?: RecordKind }) {
  const [q, setQ] = useState(value && "id" in value ? value.title : "");
  const [hits, setHits] = useState<SourceSummary[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const chosen = value && "id" in value ? value : undefined;
  useEffect(() => {
    if (!open || q === chosen?.title) { setHits([]); return; }
    let live = true;
    const t = setTimeout(() => void api.sources(q).then((h) => { if (live) { setHits(h.slice(0, 30)); setActive(0); } }), 120);
    return () => { live = false; clearTimeout(t); };
  }, [q, open, chosen?.title]);

  if (value && !("id" in value)) {
    return (
      <div className="field wide place-new">
        <span className="field-label">{kind ? t("New {kind}", { kind: lower(say(kind.label)) }, "kind of record") : t("New source")}</span>
        {kind && <div className="grid2">{kind.source.map((f, i) => (
          <Field key={f.id} label={say(f.label)} hint={f.hint && say(f.hint)}><input autoFocus={!i && !value.title} value={value.made?.[f.id] ?? ""} onChange={(e) => onChange(madeOf(kind, { ...value.made, [f.id]: e.target.value }, value.author))} /></Field>
        ))}</div>}
        <div className="grid2">
          <Field label={kind ? t("It is called") : t("Title")} hint={kind ? t("Written from what you fill in above; you can change it") : undefined}><input value={value.title} onChange={(e) => onChange({ ...value, title: e.target.value })} placeholder={kind ? undefined : t("e.g. Church book, Example parish 1820–1850")} /></Field>
          {!kind?.author && <Field label={t("Author or creator")}><input value={value.author} onChange={(e) => onChange({ ...value, author: e.target.value })} placeholder={t("Optional")} /></Field>}
        </div>
        <div><button type="button" className="link" onClick={() => onChange(null)}>{t("Pick an existing source instead")}</button></div>
      </div>
    );
  }
  const options: ({ kind: "src"; s: SourceSummary } | { kind: "new" })[] = [
    ...hits.map((s) => ({ kind: "src" as const, s })),
    ...(q.trim() && q !== chosen?.title ? [{ kind: "new" as const }] : []),
  ];
  const pick = (o: (typeof options)[number] | undefined) => {
    if (!o) return;
    setOpen(false);
    if (o.kind === "src") { setQ(o.s.title); onChange({ id: o.s.id, title: o.s.title }); }
    // what was typed is the name of the parish, the paper…, unless it says already what kind it is
    else onChange(kind && kindOfTitle(q)?.id !== kind.id ? madeOf(kind, { [kind.source.find((f) => f.id === "place")?.id ?? kind.source[0]!.id]: q.trim() }, "") : { title: q.trim(), author: "" });
  };
  return (
    <Field label={t("Source")} wide hint={chosen ? undefined : t("Search the tree's sources, or type the title of a new one")}>
      <div className="combo">
        <input value={q} role="combobox" aria-expanded={open && options.length > 0} aria-controls={listId} aria-activedescendant={open && options.length ? `${listId}-${active}` : undefined} placeholder={t("Search sources")}
          onChange={(e) => { setQ(e.target.value); setOpen(true); if (chosen) onChange(null); }}
          onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (!open || !options.length || e.ctrlKey || e.metaKey) return;
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, options.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); pick(options[active]); }
          }} />
        {open && options.length > 0 && (
          <ul className="results" id={listId} role="listbox">
            {options.map((o, i) => (
              <li key={o.kind === "src" ? o.s.id : "new"} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={i === active ? "active" : ""}
                onMouseDown={(e) => { e.preventDefault(); pick(o); }} onMouseEnter={() => setActive(i)}>
                {o.kind === "src"
                  ? <span className="nm">{o.s.title}<span className="muted"> {[o.s.author, tn(o.s.uses, "{n} use", "{n} uses")].filter(Boolean).join(" · ")}</span></span>
                  : <span className="nm">{rich("New source: <b>{name}</b>", { b: (s) => <b>{s}</b>, name: q.trim() })}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {kind && !chosen && <button type="button" className="link new-kind" onClick={() => onChange({ title: "", author: "" })}>+ {t("New {kind}", { kind: lower(say(kind.label)) }, "kind of record")}</button>}
    </Field>
  );
}
/** A new source of a kind, with its title made of what is filled in. */
const madeOf = (kind: RecordKind, made: RecordValues, author: string): NonNullable<SourcePick> => ({ title: recordTitle(kind, made), author: kind.author ? (made[kind.author] ?? "").trim() : author, made });

// ---------------------------------------------------------------- one citation

/**
 * Add a source to something on the profile (`choices`: what it can be for), or
 * edit one citation (`citation`). A citation used in several places changes in
 * all of them; removing takes it off what it is for on this profile.
 */
export function CitationEditor({ citation, choices, defaultTarget, start, keepFor, onKeep, onClose, onSource }: {
  /** With onKeep nothing is saved here: the form it was opened from does that. `start`: what was kept before. */
  start?: Cite; keepFor?: string; onKeep?: (c: Cite) => void;
  citation?: ProfileSource; choices?: CiteChoice[]; defaultTarget?: number; onClose: () => void;
  /** Open the source itself for editing. */
  onSource?: (sourceId: string) => void;
}) {
  const startSource: SourcePick = citation?.sourceId ? { id: citation.sourceId, title: citation.title } : start?.source ?? null;
  const [target, setTarget] = useState(defaultTarget ?? 0);
  const [source, setSource] = useState<SourcePick>(startSource);
  const [page, setPage] = useState(citation?.input.page ?? start?.page ?? "");
  const [date, setDate] = useState(citation?.input.date ?? start?.date ?? "");
  const [confidence, setConfidence] = useState<number | undefined>(citation ? citation.input.confidence : start?.confidence);
  const [text, setText] = useState(citation?.input.text ?? start?.text ?? "");
  const [kindId, setKindId] = useState(start?.kind ?? ""), kind = recordKind(kindId);
  const [where, setWhere] = useState(() => (kind ? readWhere(kind, page) : { values: {} as RecordValues, rest: "" }));
  /** The fields are another way to write the line: they are read from it, and write it. */
  const setLine = (line: string, k = kind) => { setPage(line); if (k) setWhere(readWhere(k, line)); };
  const setField = (id: string, v: string) => { const values = { ...where.values, [id]: v }; setWhere({ ...where, values }); setPage(whereLine(kind!, values, where.rest)); };
  const changeKind = (id: string) => {
    const k = recordKind(id);
    setKindId(id); setLine(page, k);
    // a new source: its title is made again, unless it was typed by hand
    if (k && source && !("id" in source) && source.made && kind && source.title === recordTitle(kind, source.made)) setSource(madeOf(k, source.made, kind.author ? "" : source.author));
  };
  const pickSource = (s: SourcePick) => {
    setSource(s);
    const k = s && "id" in s && !kindId && !citation ? kindOfTitle(s.title) : undefined;
    if (k) { setKindId(k.id); setLine(page, k); }
  };
  const [last] = useState(() => (citation ? undefined : lastCite()));
  const [again, setAgain] = useState(start?.again ? 1 : 0); // how often it was filled in from the last one
  const useLast = () => { if (last) { setSource(last.source); setKindId(last.kind ?? ""); setLine(last.page, recordKind(last.kind)); setDate(last.date); setConfidence(last.confidence); setText(last.text); setAgain(again + 1); } };
  const shared = citation ? citation.uses - citation.on.length : 0;

  const save = async () => {
    if (!source) throw new Error(t("Choose a source, or type the title of a new one."));
    if (!("id" in source) && !source.title.trim()) throw new Error(t("Give the new source a title."));
    const base = { page, text, confidence: (confidence ?? null) as Confidence | null };
    if (citation) {
      const changedSource = JSON.stringify(source) !== JSON.stringify(startSource);
      await api.edit({
        cmd: "citation.save", citationId: citation.citationId, ...base,
        ...(changedSource ? { source: sourceInput(source) } : {}),
        ...(date !== citation.input.date ? { date } : {}), // an unchanged date is left exactly as stored
      });
    } else {
      const c: Cite = { source, page, date, confidence, text, ...(kindId && { kind: kindId }), ...(again > 0 && { again: true }) };
      if (onKeep) { onKeep(c); return; }
      const choice = choices?.[target];
      if (!choice) throw new Error(t("Choose what the source is for."));
      await api.edit({ cmd: "citation.save", target: choice.target, ...citeInput(c) });
      void rememberCite(c);
    }
  };
  const remove = async () => {
    const commands: EditCommand[] = citation!.on.map((o) => ({ cmd: "citation.remove", target: o.target, citationId: citation!.citationId }));
    await api.edit(commands.length === 1 ? commands[0]! : { cmd: "batch", commands });
  };

  return (
    <Dialog title={citation ? t("Source {n}", { n: String(citation.n) }) : keepFor ? sourceFor(keepFor) : t("Add a source")} onClose={onClose} onSave={save} wide saveLabel={onKeep ? t("Use it") : undefined}
      danger={citation?.on.length ? {
        label: t("Remove"), run: remove,
        confirm: `${citation.on.length > 1 ? tn(citation.on.length, "Remove it from {n} facts?", "Remove it from {n} facts?") : t("Remove it from “{fact}”?", { fact: citation.on[0]!.label })}${shared > 0 ? ` ${t("It stays where else it is used.")}` : ""}`,
      } : undefined}>
      {!citation && choices && (
        <Field label={t("For")} wide>
          <select value={target} onChange={(e) => setTarget(Number(e.target.value))}>
            {choices.map((c, i) => <option key={i} value={i}>{c.label}</option>)}
          </select>
        </Field>
      )}
      {citation && citation.on.length > 0 && <p className="muted small">{t("For: {facts}", { facts: citation.on.map((o) => o.label).join(", ") })}</p>}
      {last && <div className="source-links"><button type="button" className="link os-long" title={t("Fill in everything as in the source you added last")} onClick={useLast}>{t("The same as last time: {source}", { source: citeText(last) })}</button></div>}
      <Field label={t("Kind of record")} hint={kind ? undefined : t("Choose one to get its own fields, or leave it and write freely")}>
        <select value={kindId} onChange={(e) => changeKind(e.target.value)}>
          <option value="">{t("Any, in my own words")}</option>
          {RECORD_KINDS.map((k) => <option key={k.id} value={k.id}>{say(k.label)}</option>)}
        </select>
      </Field>
      <SourcePicker key={again} value={source} onChange={pickSource} kind={kind} />
      {citation?.sourceId && source && "id" in source && source.id === citation.sourceId && onSource && (
        <div className="source-links"><button type="button" className="link" onClick={() => { onClose(); onSource(citation.sourceId!); }}>{t("Edit the source itself (title, author, archive)…")}</button></div>
      )}
      {kind && <div className="grid2">{kind.where.map((f) => <Field key={f.id} label={say(f.label)} hint={f.hint && say(f.hint)}><input value={where.values[f.id] ?? ""} onChange={(e) => setField(f.id, e.target.value)} /></Field>)}</div>}
      <div className="grid2">
        <Field label={t("Where in the source")} hint={kind ? t("Written from the fields above; you can add to it") : t("Page, record number, entry, or a web address")}>
          <input value={page} onChange={(e) => setLine(e.target.value)} placeholder={kind ? undefined : t("e.g. p. 112, no. 14")} />
        </Field>
        <DateField label={kind?.date ? say(kind.date) : t("Date of the record")} value={date} onChange={setDate} />
      </div>
      <Field label={t("Confidence")} hint={confidenceHint(confidence)}>
        <select value={confidence ?? ""} onChange={(e) => setConfidence(e.target.value === "" ? undefined : Number(e.target.value))}>
          <option value="">{t("Normal (not set)")}</option>
          {CONFIDENCES.map((c) => <option key={c} value={c}>{confidenceLabel(c)}</option>)}
        </select>
      </Field>
      <Field label={kind?.text ? say(kind.text) : t("What the source says")} hint={t("A transcription or summary of the entry")} wide>
        <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {shared > 0 && <p className="muted small">{tn(shared, "This citation is also used {n} time elsewhere: changes show there too.", "This citation is also used {n} times elsewhere: changes show there too.")}</p>}
    </Dialog>
  );
}

/** Sources to be saved with the fact in the form this is in: to add, change and leave out, and the last one to use again. */
export function CiteFields({ what, title, had, cites, onChange }: { /** "birth" */ what: string; /** As the head of its part of the form. */ title?: string; /** How many it has already. */ had: number; cites: Cite[]; onChange: (c: Cite[]) => void }) {
  const [open, setOpen] = useState<{ at?: number }>();
  const [last] = useState(lastCite);
  return (
    <div className="cite-fields">
      <div className={title ? "qe-head" : "cf-head"}>{title ? <h4>{title}</h4> : <span className="field-label">{t("Sources")}</span>}
        <button type="button" className="link" onClick={() => setOpen({})} title={had ? tn(had, "It has {n} source already", "It has {n} sources already") : t("It has no source yet")}>{t("+ Add a source")}{had > 0 && <span className="muted"> {t("(has {n})", { n: had })}</span>}</button>
      </div>
      {(cites.length > 0 || last) && (
        <ul>
          {cites.map((c, i) => (
            <li key={i} data-typed><button type="button" className="link" title={t("Change it")} onClick={() => setOpen({ at: i })}>{citeText(c)}</button>
              <button type="button" className="x" title={t("Leave it out")} aria-label={t("Leave out {source}", { source: citeText(c) })} onClick={() => onChange(cites.filter((_, j) => j !== i))}>×</button></li>
          ))}
          {last && !cites.some((c) => sameCite(c, last)) && <li><button type="button" className="link" title={t("Use this source again: {source}", { source: citeText(last) })} onClick={() => onChange([...cites, last])}>+ {t("The same as last time: {source}", { source: citeText(last) })}</button></li>}
        </ul>
      )}
      {open && <CitationEditor keepFor={what} start={open.at === undefined ? undefined : cites[open.at]} onClose={() => setOpen(undefined)}
        onKeep={(c) => onChange(open.at === undefined ? [...cites, c] : cites.map((x, i) => (i === open.at ? c : x)))} />}
    </div>
  );
}

// ---------------------------------------------------------------- the source itself

/** Add or edit a source: title, author, publication, the archive that holds it. */
export function SourceEditor({ sourceId, onClose, onSaved }: { sourceId?: string; onClose: () => void; onSaved?: () => void }) {
  const [detail, setDetail] = useState<SourceDetail>();
  const [repos, setRepos] = useState<RepositorySummary[]>();
  const [loadError, setLoadError] = useState<string>();
  const [f, setF] = useState({ title: "", author: "", pubInfo: "", abbrev: "", text: "", repo: "", newRepo: "", callNumber: "", priv: false });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  useEffect(() => {
    void api.repositories().then(setRepos).catch((e) => setLoadError(errorText(e)));
    if (!sourceId) return;
    void api.source(sourceId).then((d) => {
      setDetail(d);
      setF({
        title: d.title, author: d.author ?? "", pubInfo: d.pubInfo ?? "", abbrev: d.abbrev ?? "", text: d.text ?? "",
        repo: d.repository?.id ?? "", newRepo: "", callNumber: d.repository?.callNumber ?? "", priv: !!d.private,
      });
    }).catch((e) => setLoadError(errorText(e)));
  }, [sourceId]);

  const save = async () => {
    const repository = f.repo === "new" ? { name: f.newRepo } : f.repo ? { id: f.repo } : detail?.repository ? null : undefined;
    await api.edit({
      cmd: "source.save", ...(sourceId ? { sourceId } : {}), title: f.title, author: f.author, pubInfo: f.pubInfo, abbrev: f.abbrev, text: f.text,
      ...(repository !== undefined ? { repository } : {}), ...(f.repo ? { callNumber: f.callNumber } : {}), ...(f.priv !== !!detail?.private ? { private: f.priv } : {}),
    });
    onSaved?.();
  };
  const n = detail?.citations.length ?? 0;
  const uses = detail?.citations.reduce((a, c) => a + c.usedBy.length, 0) ?? 0;
  if (sourceId && !detail) {
    return <Dialog title={t("Source")} onClose={onClose} onSave={() => undefined}>{loadError ? <p className="error" role="alert">{loadError}</p> : <div className="spinner" />}</Dialog>;
  }
  return (
    <Dialog title={sourceId ? t("Edit source") : t("New source")} onClose={onClose} onSave={save} wide
      danger={sourceId ? {
        label: t("Remove source"), run: async () => { await api.edit({ cmd: "source.remove", sourceId }); onSaved?.(); },
        confirm: n ? t("Remove it and its {citations} from {places}?", { citations: tn(n, "{n} citation", "{n} citations"), places: tn(uses, "{n} place", "{n} places") }) : t("Remove this source?"),
      } : undefined}>
      <Field label={t("Title")} wide><input value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder={t("e.g. Church book, Example parish 1820–1850")} /></Field>
      <div className="grid2">
        <Field label={t("Author or creator")}><input value={f.author} onChange={(e) => set({ author: e.target.value })} /></Field>
        <Field label={t("Short title")} hint={t("For lists and footnotes")}><input value={f.abbrev} onChange={(e) => set({ abbrev: e.target.value })} /></Field>
      </div>
      <Field label={t("Publication")} hint={t("Publisher, place and year; or the archive series")} wide><input value={f.pubInfo} onChange={(e) => set({ pubInfo: e.target.value })} /></Field>
      <div className="grid2">
        <Field label={t("Held by")} hint={t("The archive, library or website")}>
          <select value={f.repo} onChange={(e) => set({ repo: e.target.value })}>
            <option value="">—</option>
            {repos?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            <option value="new">{t("New archive or website…")}</option>
          </select>
        </Field>
        {f.repo && f.repo !== "new" && <Field label={t("Call number")} hint={t("The archive's reference")}><input value={f.callNumber} onChange={(e) => set({ callNumber: e.target.value })} /></Field>}
        {f.repo === "new" && <Field label={t("Name of the archive or website")}><input value={f.newRepo} onChange={(e) => set({ newRepo: e.target.value })} /></Field>}
      </div>
      {detail && detail.otherRepositories.length > 0 && <p className="muted small">{t("Also held by: {names}", { names: detail.otherRepositories.join(", ") })}</p>}
      <details className="more-fields">
        <summary>{t("Text of the source")}</summary>
        <textarea rows={5} value={f.text} onChange={(e) => set({ text: e.target.value })} aria-label={t("Text of the source")} />
      </details>
      <PrivateCheck on={f.priv} onChange={(priv) => set({ priv })}>{t("Only shown to those who can edit the tree. Others see the facts, but not that this is their source.")}</PrivateCheck>
      {detail && <p className="muted small">{n ? t("{citations}, used {times}.", { citations: tn(n, "{n} citation", "{n} citations"), times: tn(uses, "{n} time", "{n} times") }) : t("Not cited anywhere yet.")}</p>}
      {loadError && <p className="error" role="alert">{loadError}</p>}
    </Dialog>
  );
}

/** Add or edit an archive, library or website. */
function RepositoryEditor({ repo, onClose }: { repo?: RepositorySummary; onClose: () => void }) {
  const [f, setF] = useState({ name: repo?.name ?? "", type: repo?.type ?? "", address: repo?.address ?? "", urls: (repo?.urls ?? []).join("\n"), priv: !!repo?.private });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  return (
    <Dialog title={repo ? t("Edit archive or website") : t("New archive or website")} onClose={onClose}
      onSave={async () => { await api.edit({ cmd: "repository.save", ...(repo ? { repositoryId: repo.id } : {}), name: f.name, type: f.type, address: f.address, urls: f.urls.split("\n"), ...(f.priv !== !!repo?.private ? { private: f.priv } : {}) }); }}
      danger={repo ? {
        label: t("Remove"), run: async () => { await api.edit({ cmd: "repository.remove", repositoryId: repo.id }); },
        confirm: repo.sources ? tn(repo.sources, "Remove it? Its {n} source stays, without it.", "Remove it? Its {n} sources stay, without it.") : t("Remove it?"),
      } : undefined}>
      <div className="grid2">
        <Field label={t("Name")}><input value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder={t("e.g. The regional archive")} /></Field>
        <Field label={t("Kind")}><input value={keptWord(f.type)} onChange={(e) => set({ type: toKeep(REPOSITORY_KINDS, e.target.value) })} placeholder={t("Archive, Library, Website…")} list="repo-kinds" /></Field>
      </div>
      <datalist id="repo-kinds">{REPOSITORY_KINDS.map((k) => <option key={inEnglish(k)} value={say(k)} />)}</datalist>
      <Field label={t("Address")} wide><textarea rows={2} value={f.address} onChange={(e) => set({ address: e.target.value })} /></Field>
      <Field label={t("Web addresses")} hint={t("One per line")} wide><textarea rows={2} value={f.urls} onChange={(e) => set({ urls: e.target.value })} /></Field>
    </Dialog>
  );
}

// ---------------------------------------------------------------- the Sources page

export function SourcesPage({ start, startRepo, onClose, onPerson, onReport }: { /** The source, or the archive, to open with. */ start?: string; startRepo?: string; onClose: () => void; onPerson: (id: string) => void; /** The report about one source. */ onReport: (id: string) => void }) {
  const [list, setList] = useState<SourceSummary[]>();
  const [repos, setRepos] = useState<RepositorySummary[]>([]);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | undefined>(start);
  const [detail, setDetail] = useState<SourceDetail>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [merging, setMerging] = useState<SourceDetail>();
  const [editing, setEditing] = useState<{ kind: "source"; id?: string } | { kind: "repo"; repo?: RepositorySummary }>();

  useEffect(() => onTreeChange(() => setAttempt((a) => a + 1)), []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".dialog")) onClose(); };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose]);
  useEffect(() => {
    void Promise.all([api.sources(), api.repositories()]).then(([s, r]) => { setList(s); setRepos(r); }).catch((e) => setError(errorText(e)));
  }, [attempt]);
  useEffect(() => {
    if (!sel) { setDetail(undefined); return; }
    let live = true;
    void api.source(sel).then((d) => live && setDetail(d)).catch(() => live && (setSel(undefined), setDetail(undefined)));
    return () => { live = false; };
  }, [sel, attempt]);

  const began = useRef(false);
  useEffect(() => { const repo = began.current ? undefined : repos.find((r) => r.id === startRepo); if (repo) { began.current = true; setEditing({ kind: "repo", repo }); } }, [repos, startRepo]);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (list ?? []).filter((s) => words.every((w) => [s.title, s.author, s.abbrev, s.repository].filter(Boolean).join(" ").toLowerCase().includes(w)));
  }, [list, q]);
  const unused = list?.filter((s) => !s.uses).length ?? 0;

  return (
    <div className="page sources-page" role="region" aria-label={t("Sources")}>
      <PageBar title={t("Sources")} onClose={onClose}>{may.edit && <button className="primary" onClick={() => setEditing({ kind: "source" })}>{t("+ New source")}</button>}</PageBar>
      <div className="sp-cols">
        <div className="sp-list">
          <div className="sp-search">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={list ? tn(list.length, "Filter {n} source", "Filter {n} sources") : t("Filter sources")} aria-label={t("Filter sources")} />
            <span className="muted small">{list ? `${t("{n} shown", { n: shown.length })}${unused ? ` · ${t("{n} not used", { n: unused })}` : ""}` : t("Loading…")}</span>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <ul>
            {shown.map((s) => (
              <li key={s.id}>
                <button className={`sp-row${sel === s.id ? " on" : ""}`} onClick={() => setSel(s.id)}>
                  <span className="sp-title">{s.title}<PrivateTag on={s.private} /></span>
                  <span className="muted small">{[s.author, s.repository].filter(Boolean).join(" · ") || "\u00a0"}</span>
                  <span className={`sp-count${s.uses ? "" : " none"}`} title={t("{citations}, used {times}", { citations: tn(s.citations, "{n} citation", "{n} citations"), times: tn(s.uses, "{n} time", "{n} times") })}>{s.uses || t("unused")}</span>
                </button>
              </li>
            ))}
          </ul>
          <details className="sp-repos">
            <summary>{t("Archives and websites ({n})", { n: repos.length })}</summary>
            <ul>
              {repos.map((r) => (
                <li key={r.id}><button className="sp-row" disabled={!may.edit} onClick={() => setEditing({ kind: "repo", repo: r })}>
                  <span className="sp-title">{r.name}<PrivateTag on={r.private} /></span>
                  <span className="muted small">{[r.type, r.urls?.[0]].filter(Boolean).join(" · ") || "\u00a0"}</span>
                  <span className="sp-count">{r.sources}</span>
                </button></li>
              ))}
            </ul>
            {may.edit && <button className="link" onClick={() => setEditing({ kind: "repo" })}>{t("+ New archive or website")}</button>}
          </details>
        </div>
        <div className="sp-detail">
          {!detail ? <p className="muted sp-empty">{list?.length ? t("Choose a source to see its citations and what they are used for.") : list ? t("No sources yet. A source says where a fact comes from, such as a church book or a census. Add one here, or while you add a fact.") : ""}</p> : (
            <>
              <div className="sp-head">
                <h1>{detail.title}<PrivateTag on={detail.private} /></h1>
                <span className="sp-acts">{!!detail.citations.length && <button onClick={() => onReport(detail.id)} title={t("What is known from this source, to print or save")}>{t("Report…")}</button>}{may.edit && <>{" "}<button onClick={() => setMerging(detail)} title={t("The same source was entered twice: make them one")}>{t("Merge with…")}</button> <button onClick={() => setEditing({ kind: "source", id: detail.id })}>{t("✎ Edit source")}</button></>}</span>
              </div>
              <dl className="facts">
                {detail.author && <><dt>{t("Author")}</dt><dd>{detail.author}</dd></>}
                {detail.pubInfo && <><dt>{t("Publication")}</dt><dd>{detail.pubInfo}</dd></>}
                {detail.abbrev && <><dt>{t("Short title")}</dt><dd>{detail.abbrev}</dd></>}
                {detail.repository && <><dt>{t("Held by")}</dt><dd>{detail.repository.name}{detail.repository.callNumber && <span className="muted"> · {detail.repository.callNumber}</span>}</dd></>}
                {detail.ref && <><dt>{t("Gramps ID")}</dt><dd><code>{detail.ref}</code></dd></>}
              </dl>
              {detail.text && <p className="sp-text">{detail.text}</p>}
              {detail.notes.map((n) => <RichNote key={n.id} note={n} label={n.type && keptWord(n.type)} />)}
              <h2>{t("Citations")} <span className="muted">({detail.citations.length})</span></h2>
              {!detail.citations.length && <p className="muted">{t("Not cited anywhere.")}{may.edit && ` ${t("Add it to a fact from a person's profile (Sources › + Add).")}`}</p>}
              <ol className="sp-cits">
                {detail.citations.map((c) => (
                  <li key={c.id}>
                    <div className="sp-cit-head">
                      <strong className="sp-page">{c.page ? <Where page={c.page} /> : <span className="muted">{t("No page or entry given")}</span>}</strong>
                      <span className="muted small">{[c.date, c.confidence !== undefined && t("Confidence: {level}", { level: lower(confidenceLabel(c.confidence)) })].filter(Boolean).join(" · ")}</span>
                    </div>
                    {c.text && <p className="sp-text">{c.text}</p>}
                    {c.notes.map((n) => <RichNote key={n.id} note={n} label={n.type && keptWord(n.type)} />)}
                    <div className="sp-uses">
                      {c.usedBy.length ? c.usedBy.map((u, i) => u.personId
                        ? <button key={i} className="chip-link" onClick={() => onPerson(u.personId!)}>{u.label}</button>
                        : <span key={i} className="chip-quiet">{u.label}</span>) : <span className="muted small">{t("Not used")}</span>}
                    </div>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      </div>
      {editing?.kind === "source" && <SourceEditor key={editing.id ?? "new"} sourceId={editing.id} onClose={() => setEditing(undefined)} />}
      {merging && <MergeSources source={merging} onClose={() => setMerging(undefined)} onDone={setSel} />}
      {editing?.kind === "repo" && <RepositoryEditor repo={editing.repo} onClose={() => setEditing(undefined)} />}
    </div>
  );
}
