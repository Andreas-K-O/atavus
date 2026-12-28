// Tools: the data checker, unreadable dates and missing places, find and
// replace, and tree settings. Each fix is one change with one undo, and a
// person opened from here comes back to the same spot.

import { countryName, languageName, lower, rich } from "./words";
import { useCallback, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react";
import { count as num, type Marked, say, t, tn, msg,
  countryCodes, packCode, monthLanguages, DATA_KINDS, DATE_FORMATS, dateText, displayName, parseDateInput, PLACE_HINTS, TEXT_AREAS, years,
  type DataKind, type DataProblem, type DateFormat, type EditCommand, type FamilyGraph, type PlaceHint, type PlacelessFact, type RecordLabel, type TextArea, type TextHits, type UnreadDate,
} from "@atavus/model";
import { api, errorText, onTreeChange, type Gaps, type TreeInfo } from "./api";
import { leaveMessage } from "./Backups";
import { ToolPage } from "./Menus";
import { Dialog, Field, PlaceField, placeInput, type PlaceValue } from "./editors";
import { PersonPicker } from "./Relatives";

interface Props { onClose: () => void; onPerson: (id: string) => void }
const PAGE = 100;

/** Something the server works out, fetched again after each change to the tree. */
function useWorkedOut<T>(get: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    const load = () => void get().then((d) => live && setData(d)).catch((e) => live && setError(errorText(e)));
    load();
    const off = onTreeChange(load);
    return () => { live = false; off(); };
  }, [get]);
  /** Run an edit; its error shows on the page. */
  const run = async (cmd: EditCommand) => { setError(undefined); try { await api.edit(cmd); return true; } catch (e) { setError(errorText(e)); return false; } };
  return { data, error, run };
}

const On = ({ on, onPerson }: { on: RecordLabel; onPerson: (id: string) => void }) =>
  on.personId ? <button className="link" onClick={() => onPerson(on.personId!)}>{on.label}</button> : <span>{on.label}</span>;

interface Kind { id: string; label: string; count: number }
/** Kinds on the left with their counts, the chosen one on the right. */
export function Kinds({ groups, value, onChange, children }: { groups: { title?: string; kinds: Kind[] }[]; value?: string; onChange: (id: string) => void; children: ReactNode }) {
  return (
    <div className="ck-cols">
      <nav className="ck-kinds" aria-label={t("Kinds")}>
        {groups.filter((g) => g.kinds.length).map((g, i) => (
          <div key={i}>
            {g.title && <span className="field-label">{g.title}</span>}
            {g.kinds.map((k) => (
              <button key={k.id} className={k.id === value ? "on" : ""} aria-current={k.id === value} onClick={() => onChange(k.id)}>
                <span>{k.label}</span><span className="muted">{num(k.count)}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>
      <section className="dt-main">{children}</section>
    </div>
  );
}
export const More = ({ total, shown, onMore }: { total: number; shown: number; onMore: () => void }) =>
  total > shown ? <button className="more" onClick={onMore}>{tn(total - shown, "Show more ({n} left)", "Show more ({n} left)")}</button> : null;

// ---------------------------------------------------------------- data checker

const problems = () => api.dataCheck();
export function DataCheckPage({ onClose, onPerson, onLeftovers, onReplace }: Props & { onLeftovers: () => void; onReplace: (find: string) => void }) {
  const { data, error, run } = useWorkedOut(problems);
  const [kind, setKind] = useState<string>();
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const by = useMemo(() => {
    const m = new Map<string, DataProblem[]>();
    for (const p of data ?? []) m.set(p.kind, [...(m.get(p.kind) ?? []), p]);
    return m;
  }, [data]);
  const kinds = (Object.keys(DATA_KINDS) as DataKind[]).filter((k) => by.has(k));
  const now = kinds.find((k) => k === kind) ?? kinds[0];
  const rows = now ? by.get(now)! : [], canFix = rows.filter((r) => !r.byHand).length;
  const fix = async (ids?: string[]) => { setBusy(true); await run({ cmd: "data.fix", kind: now!, ids }); setBusy(false); };
  const list = (fixable: boolean): Kind[] => kinds.filter((k) => !!DATA_KINDS[k].fix === fixable).map((k) => ({ id: k, label: say(DATA_KINDS[k].label), count: by.get(k)!.length }));
  return (
    <ToolPage name="dt-page" label={t("Broken or messy data")} onClose={onClose}>
      <p className="muted">
        {rich("Checks the records themselves: links, loops, doubled facts and broken text. Dates and ages that can't be right, and records nothing uses, are in the <a>Dates and ages</a>.", { a: (s) => <button className="link" onClick={onLeftovers}>{s}</button> })}
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      {!data ? !error && <div className="spinner" /> : !now ? <p>{t("Nothing found. All the records are in order.")}</p> : (
        <Kinds groups={[{ title: t("Can be fixed here"), kinds: list(true) }, { title: t("To fix by hand"), kinds: list(false) }]} value={now} onChange={(k) => { setKind(k); setShown(PAGE); }}>
          <div className="cl-bar">
            <h2>{say(DATA_KINDS[now].label)}</h2>
            {DATA_KINDS[now].fix && <button className="primary" disabled={busy || !canFix} onClick={() => void fix()}>{t("Fix all {n}", { n: canFix })}</button>}
            {now === "lost-letters" && <button onClick={() => onReplace("\ufffd")}>{t("Find and replace…")}</button>}
          </div>
          <p className="muted">{say(DATA_KINDS[now].about)}{DATA_KINDS[now].fix && <> <b>{t("The fix:")}</b> {lower(say(DATA_KINDS[now].fix as Marked))}.</>}</p>
          <ul className="ck-list">
            {rows.slice(0, shown).map((p) => (
              <li key={p.id}>
                <div className="ck-main"><On on={p.on} onPerson={onPerson} />{p.detail && <div className="small muted">{p.detail}</div>}</div>
                {DATA_KINDS[now].fix && !p.byHand && <button disabled={busy} onClick={() => void fix([p.id])}>{t("Fix")}</button>}
              </li>
            ))}
          </ul>
          <More total={rows.length} shown={shown} onMore={() => setShown(shown + PAGE)} />
        </Kinds>
      )}
    </ToolPage>
  );
}

// ---------------------------------------------------------------- unreadable dates and missing places

const gaps = () => api.gaps();
const DATE_GROUPS = {
  empty: [msg("Empty dates"), msg("A date was recorded, but with nothing in it. Removing them loses nothing.")],
  sure: [msg("Can be read"), msg("The reader stumbled on how these are written, but what they mean is clear.")],
  unsure: [msg("Need a look"), msg("The nearest reading leaves something out, or there is none. Type what it should be.")],
} as const;
type DateGroup = keyof typeof DATE_GROUPS;
const groupOf = (d: UnreadDate): DateGroup => (!d.suggestion || d.suggestion.loses ? "unsure" : d.suggestion.date ? "sure" : "empty");

export function GapsPage({ onClose, onPerson }: Props) {
  const { data, error, run } = useWorkedOut<Gaps>(gaps);
  const [kind, setKind] = useState<string>();
  const { groups, dates, facts } = useMemo(() => {
    const dates = new Map<string, UnreadDate[]>(), facts = new Map<string, PlacelessFact[]>();
    const put = <T,>(m: Map<string, T[]>, k: string, v: T) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
    for (const d of data?.dates ?? []) put(dates, `date:${groupOf(d)}`, d);
    const perKind = new Map<string, number>();
    for (const r of data?.places.rows ?? []) if (!r.hint) perKind.set(r.kind, (perKind.get(r.kind) ?? 0) + 1);
    for (const r of data?.places.rows ?? []) put(facts, r.hint ? `hint:${r.hint.why}` : perKind.get(r.kind)! < 5 ? "kind:" : `kind:${r.kind}`, r);
    const entries = (pre: string, label: (id: string) => string) => [...facts].filter(([k]) => k.startsWith(pre)).map(([id, r]) => ({ id, label: label(id.slice(pre.length)), count: r.length })).sort((a, b) => Number(a.id === "kind:") - Number(b.id === "kind:") || b.count - a.count);
    return {
      dates, facts,
      groups: [
        { title: t("Unreadable dates"), kinds: (Object.keys(DATE_GROUPS) as DateGroup[]).filter((g) => dates.has(`date:${g}`)).map((g) => ({ id: `date:${g}`, label: say(DATE_GROUPS[g][0]), count: dates.get(`date:${g}`)!.length })) },
        { title: t("No place, but a likely one"), kinds: entries("hint:", (k) => say(PLACE_HINTS[k as PlaceHint])) },
        { title: t("No place"), kinds: entries("kind:", (k) => k || t("Other kinds")) },
      ],
    };
  }, [data]);
  const all = groups.flatMap((g) => g.kinds);
  const now = all.find((k) => k.id === kind) ?? all[0];
  return (
    <ToolPage name="dt-page" label={t("Dates and places missing")} onClose={onClose}>
      {data && (data.places.bare > 0 || data.places.technical > 0) && (
        <p className="muted">
          {t("Left out: {bare} facts with no date, place or text (they only say that it happened, like “deceased”)", { bare: data.places.bare })}
          {data.places.technical > 0 && <>{t("and {technical} that other programs keep for themselves", { technical: data.places.technical })}</>}.
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {!data ? !error && <div className="spinner" /> : !now ? <p>{t("Every date can be read, and every fact has a place.")}</p> : (
        <Kinds groups={groups} value={now.id} onChange={setKind}>
          {now.id.startsWith("date:")
            ? <Dates key={now.id} group={now.id.slice(5) as DateGroup} rows={dates.get(now.id)!} run={run} onPerson={onPerson} />
            : <Placeless key={now.id} title={now.label} rows={facts.get(now.id)!} places={data.places.places} run={run} onPerson={onPerson} />}
        </Kinds>
      )}
    </ToolPage>
  );
}

type Run = (cmd: EditCommand) => Promise<boolean>;
const fixOf = (d: UnreadDate, date: string) => ({ c: d.c, id: d.id, name: d.name, date });

function Dates({ group, rows, run, onPerson }: { group: DateGroup; rows: UnreadDate[]; run: Run; onPerson: (id: string) => void }) {
  const [shown, setShown] = useState(PAGE);
  const all = group !== "unsure" && (() => run({ cmd: "dates.fix", fixes: rows.map((d) => fixOf(d, d.suggestion!.date)) }));
  return (
    <>
      <div className="cl-bar"><h2>{say(DATE_GROUPS[group][0])}</h2>{all && <button className="primary" onClick={() => void all()}>{group === "empty" ? t("Remove all {n}", { n: rows.length }) : t("Accept all {n}", { n: rows.length })}</button>}</div>
      <p className="muted">{say(DATE_GROUPS[group][1])}</p>
      <ul className="ck-list">{rows.slice(0, shown).map((d) => <DateRow key={`${d.id}:${d.name ?? ""}`} d={d} run={run} onPerson={onPerson} />)}</ul>
      <More total={rows.length} shown={shown} onMore={() => setShown(shown + PAGE)} />
    </>
  );
}
function DateRow({ d, run, onPerson }: { d: UnreadDate; run: Run; onPerson: (id: string) => void }) {
  const [v, setV] = useState(d.suggestion?.date ?? "");
  const r = parseDateInput(v), blank = !d.text.trim();
  return (
    <li>
      <div className="ck-main">
        <On on={d.on} onPerson={onPerson} />
        <span className="small muted">{blank ? t("Empty") : <>{rich("As written: {text}", { text: <b>{d.text}</b> })}</>}{d.suggestion?.loses && ` · ${t("the suggestion leaves something out")}`}</span>
      </div>
      <label className="dt-date">
        <input value={v} onChange={(e) => setV(e.target.value)} placeholder={t("Date")} aria-label={t("What it should be")} />
        <span className={`small ${r.understood ? "muted" : "warn"}`}>{!v.trim() ? t("No date") : r.understood ? t("Reads as {date}", { date: dateText(r.value) }) : t("Can't be read")}</span>
      </label>
      <button disabled={!r.understood} onClick={() => void run({ cmd: "dates.fix", fixes: [fixOf(d, v)] })}>{v.trim() ? t("Use") : t("Remove")}</button>
    </li>
  );
}

function Placeless({ title, rows, places, run, onPerson }: { title: string; rows: PlacelessFact[]; places: Gaps["places"]["places"]; run: Run; onPerson: (id: string) => void }) {
  const [ticked, setTicked] = useState(new Set<string>());
  const [q, setQ] = useState("");
  const [text, setText] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [asking, setAsking] = useState(false);
  const hinted = !!rows[0]?.hint;
  // the texts that come back often: those facts can be done together
  const texts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) if (r.text) m.set(r.text, (m.get(r.text) ?? 0) + 1);
    return [...m].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 100);
  }, [rows]);
  const dq = useDeferredValue(q);
  const seen = useMemo(() => {
    const words = dq.toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => {
      if (text && r.text !== text) return false;
      const s = words.length ? [r.on.label, r.text, r.date, r.hint && places[r.hint.place]!.chain].join(" ").toLowerCase() : "";
      return words.every((w) => s.includes(w));
    }).sort((a, b) => (a.sort ?? 1e9) - (b.sort ?? 1e9));
  }, [rows, dq, text, places]);
  useEffect(() => { if (text && !rows.some((r) => r.text === text)) setText(""); }, [rows, text]);
  useEffect(() => setTicked((t) => new Set(rows.filter((r) => t.has(r.id)).map((r) => r.id))), [rows]);
  // only what is in sight can be acted on
  const chosen = seen.filter((r) => ticked.has(r.id));
  const useHints = () => {
    const sets = new Map<number, string[]>();
    for (const r of chosen) sets.set(r.hint!.place, [...(sets.get(r.hint!.place) ?? []), r.id]);
    return run({ cmd: "places.fill", sets: [...sets].map(([p, eventIds]) => ({ place: { id: places[p]!.id }, eventIds })) });
  };
  return (
    <>
      <h2>{title}</h2>
      {hinted && <p className="muted">{t("These are guesses from the rest of the tree. Tick the ones that are right.")}</p>}
      <div className="dt-tools">
        <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} placeholder={t("Name, text, year or place")} aria-label={t("Filter")} />
        {texts.length > 0 && (
          <select value={text} onChange={(e) => { setText(e.target.value); setShown(PAGE); }} aria-label={t("Facts with the same text")}>
            <option value="">{t("Any text")}</option>
            {texts.map(([t, n]) => <option key={t} value={t}>{t.length > 60 ? `${t.slice(0, 60)}…` : t} ({n})</option>)}
          </select>
        )}
      </div>
      <div className="cl-bar">
        <label className="rm-check"><input type="checkbox" checked={seen.length > 0 && chosen.length === seen.length} onChange={(e) => setTicked(new Set(e.target.checked ? seen.map((r) => r.id) : []))} />{" "}{t("All {n}", { n: seen.length })}</label>
        <span className="dt-acts">
          <button disabled={!chosen.length} onClick={() => setAsking(true)}>{hinted ? t("Another place…") : (chosen.length ? t("Give {n} a place…", { n: chosen.length }) : t("Give the ticked a place…"))}</button>
          {hinted && <button className="primary" disabled={!chosen.length} onClick={() => void useHints()}>{chosen.length ? t("Use the likely place for {n}", { n: chosen.length }) : t("Use the likely place")}</button>}
        </span>
      </div>
      <ul className="ck-list dt-rows">
        {seen.slice(0, shown).map((r) => (
          <li key={r.id}>
            <input type="checkbox" checked={ticked.has(r.id)} aria-label={t("Tick {label}", { label: r.on.label })} onChange={(e) => { const n = new Set(ticked); if (e.target.checked) n.add(r.id); else n.delete(r.id); setTicked(n); }} />
            <div className="ck-main">
              <span><On on={r.on} onPerson={onPerson} />{r.date && <span className="muted"> {r.date}</span>}</span>
              {r.text && <span className="small muted">{r.text}</span>}
            </div>
            {r.hint && <span className="dt-place">{places[r.hint.place]!.chain}</span>}
          </li>
        ))}
      </ul>
      <More total={seen.length} shown={shown} onMore={() => setShown(shown + PAGE * 2)} />
      {asking && <PlaceDialog count={chosen.length} onClose={() => setAsking(false)} onSave={async (place) => { await api.edit({ cmd: "places.fill", sets: [{ place: placeInput(place)!, eventIds: chosen.map((r) => r.id) }] }); setAsking(false); }} />}
    </>
  );
}
function PlaceDialog({ count, onClose, onSave }: { count: number; onClose: () => void; onSave: (p: PlaceValue) => Promise<void> }) {
  const [place, setPlace] = useState<PlaceValue>(null);
  return (
    <Dialog title={tn(count, "Give {n} fact a place", "Give {n} facts a place")} onClose={onClose} saveLabel={t("Give them this place")} onSave={() => { if (!place) throw new Error(t("Choose a place first.")); return onSave(place); }}>
      <PlaceField value={place} onChange={setPlace} />
      <p className="muted small">{t("One change: a single undo (Ctrl+Z) takes it back.")}</p>
    </Dialog>
  );
}

// ---------------------------------------------------------------- find and replace

const AREAS = Object.keys(TEXT_AREAS) as TextArea[];

export function ReplacePage({ onClose, onPerson, start = "" }: Props & { start?: string }) {
  const [find, setFind] = useState(start);
  const [to, setTo] = useState("");
  const [areas, setAreas] = useState<TextArea[]>(AREAS);
  const [matchCase, setMatchCase] = useState(false);
  const [whole, setWhole] = useState(false);
  const [skip, setSkip] = useState(new Set<string>());
  const [found, setFound] = useState<{ key: string; hits: TextHits }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [version, setVersion] = useState(0);
  const [shown, setShown] = useState(PAGE);
  useEffect(() => onTreeChange(() => setVersion((v) => v + 1)), []);
  const key = JSON.stringify([find, areas, matchCase, whole, version]);
  useEffect(() => { setSkip(new Set()); setShown(PAGE); }, [find, areas, matchCase, whole]);
  useEffect(() => {
    setError(undefined);
    if (!find.trim() || !areas.length) { setFound(undefined); return; }
    let live = true;
    const t = setTimeout(() => void api.findText({ find, in: areas, matchCase, whole }).then((hits) => live && setFound({ key, hits })).catch((e) => live && setError(errorText(e))), 250);
    return () => { live = false; clearTimeout(t); };
  }, [key, find, areas, matchCase, whole]);
  const hits = found?.hits, current = found?.key === key; // the hits shown belong to what is typed now
  const n = hits ? hits.fields - skip.size : 0;
  const replace = async () => {
    setBusy(true); setError(undefined);
    try { await api.edit({ cmd: "text.replace", find, replace: to, in: areas, matchCase, whole, skip: [...skip] }); setAsking(false); } finally { setBusy(false); }
  };
  const listed = hits?.hits ?? [];
  return (
    <ToolPage name="dt-page" label={t("Find and replace")} onClose={onClose}>
      <div className="dt-find">
        <Field label={t("Find")}><input data-autofocus autoFocus value={find} onChange={(e) => setFind(e.target.value)} spellCheck={false} /></Field>
        <Field label={t("Replace with")}><input value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} /></Field>
        <button className="primary" disabled={!current || n < 1 || to === find || busy} onClick={() => setAsking(true)}>{t("Replace…")}</button>
      </div>
      <div className="dt-tools">
        {AREAS.map((a) => (
          <label key={a} className="rm-check"><input type="checkbox" checked={areas.includes(a)} onChange={(e) => setAreas(AREAS.filter((x) => (x === a ? e.target.checked : areas.includes(x))))} />
            <span>{say(TEXT_AREAS[a])}{current && hits?.byArea[a] ? <span className="muted"> {num(hits.byArea[a])}</span> : null}</span></label>
        ))}
        <span className="dt-gap" />
        <label className="rm-check"><input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} />{" "}{t("Whole words only")}</label>
        <label className="rm-check"><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} />{" "}{t("Match big and small letters")}</label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!find.trim() ? <p className="muted">{t("Type what to look for. Every place it is found shows here, and nothing changes until you replace it.")}</p>
        : !areas.length ? <p className="muted">{t("Choose where to look.")}</p>
        : !hits ? !error && <div className="spinner" />
        : !hits.fields ? <p>{t("Not found.")}</p> : (
          <div className={current ? "" : "dt-old"}>
            <div className="cl-bar">
              <strong>{t("{times} in {texts}", { times: tn(hits.times, "{n} time", "{n} times"), texts: tn(hits.fields, "{n} text", "{n} texts") })}</strong>
              {skip.size > 0 && <span className="muted">{t("{size} unticked", { size: skip.size })}</span>}
            </div>
            {hits.fields > listed.length && <p className="muted">{t("Only the first {n} are listed. Replacing changes the others too.", { n: listed.length })}</p>}
            <ul className="ck-list dt-rows">
              {listed.slice(0, shown).map((h) => (
                <li key={h.key}>
                  <input type="checkbox" checked={!skip.has(h.key)} aria-label={t("Replace in {label}", { label: h.on.label })} onChange={(e) => { const s = new Set(skip); if (e.target.checked) s.delete(h.key); else s.add(h.key); setSkip(s); }} />
                  <div className="ck-main">
                    <span className="dt-hit">{h.before}{to ? <><del>{h.found}</del><ins>{to}</ins></> : <mark>{h.found}</mark>}{h.after}</span>
                    <span className="small muted">{h.field} · <On on={h.on} onPerson={onPerson} />{h.times > 1 && ` · ${tn(h.times, "{n} time", "{n} times")}`}</span>
                  </div>
                </li>
              ))}
            </ul>
            <More total={listed.length} shown={shown} onMore={() => setShown(shown + PAGE)} />
          </div>
        )}
      {asking && (
        <Dialog title={to ? tn(n, "Replace in {n} text?", "Replace in {n} texts?") : tn(n, "Take it out of {n} text?", "Take it out of {n} texts?")} saveLabel={to ? t("Replace") : t("Take out")} saveDanger={!to} onClose={() => setAsking(false)} onSave={replace}>
          <p>{to ? <>{t("“{find}” becomes “{to}”.", { find, to })}</> : <>{t("“{find}” is removed, with nothing in its place.", { find })}</>} {!matchCase && t("Big and small letters are treated as the same.")}</p>
          <p className="muted small">{t("One change: a single undo (Ctrl+Z) takes it back.")}</p>
        </Dialog>
      )}
    </ToolPage>
  );
}

// ---------------------------------------------------------------- tree settings

/** A date as it would be written, before that is saved. */
const makeMonth = (months: string, format: DateFormat) => dateText({ mod: "exact", start: { y: 1850, m: 10, d: 12 }, text: "", sort: 0 }, format, months || (packCode() === "en" ? "" : packCode()));

export function TreeSettingsPage({ info, graph, onClose }: { info: TreeInfo; graph: FamilyGraph; onClose: () => void }) {
  const [name, setName] = useState(info.name);
  const [home, setHome] = useState(info.homePersonId);
  const [picking, setPicking] = useState(false);
  const [age, setAge] = useState(String(info.options.livingAge));
  const [format, setFormat] = useState<DateFormat>(info.options.dateFormat);
  const [country, setCountry] = useState(info.options.country), [months, setMonths] = useState(info.options.months);
  const [living, setLiving] = useState<number>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const years_ = Number(age), okAge = Number.isInteger(years_) && years_ >= 60 && years_ <= 150;
  useEffect(() => {
    setLiving(undefined);
    if (!okAge) return;
    let live = true;
    const t = setTimeout(() => void api.living(years_).then((r) => live && setLiving(r.living)).catch(() => {}), 200);
    return () => { live = false; clearTimeout(t); };
  }, [years_, okAge]);
  const p = home ? graph.persons.get(home) : undefined;
  const pick = useCallback((id: string) => { setHome(id); setPicking(false); }, []);
  const changed = name.trim() !== info.name || home !== info.homePersonId || years_ !== info.options.livingAge || format !== info.options.dateFormat || country !== info.options.country || months !== info.options.months;
  const save = async () => {
    setBusy(true); setError(undefined);
    try {
      await api.saveTreeSettings({ name, livingAge: years_, dateFormat: format, country, months });
      if (home && home !== info.homePersonId) await api.setHome(home);
      leaveMessage(t("Tree settings saved."));
      location.reload(); // dates are written everywhere: start afresh with the new way
    } catch (e) { setError(errorText(e)); setBusy(false); }
  };
  return (
    <ToolPage name="dt-page" label={t("Name, home and dates")} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (changed && okAge) void save(); }}>
        <label className="set-row"><div><strong>{t("Name of the tree")}</strong><span className="muted small">{t("Shown at the top, and used in the names of exported files")}</span></div>
          <input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} /></label>
        <div className="set-row"><div><strong>{t("Home person")}</strong><span className="muted small">{t("Where the tree opens, and where ⌂ Home goes")}</span></div>
          <div className="set-has"><strong>{p ? displayName(p) : t("None")}</strong>{p && <span className="muted">{years(p)}</span>}<button type="button" onClick={() => setPicking(!picking)}>{picking ? t("Cancel") : t("Change…")}</button></div></div>
        {picking && <PersonPicker graph={graph} picked={home} onPick={pick} label={t("Find them by name")} />}
        <label className="set-row"><div><strong>{t("Oldest age for someone who may be living")}</strong><span className="muted small">
          {!okAge ? <span className="error">{t("From 60 to 150 years.")}</span> : living === undefined ? t("Counting…") : <>{rich("<a>{living} people</a> count as living.", { a: (s) => <b>{s}</b>, living })}</>}{" "}{t("Someone with no death recorded counts as living until this age. People with no dates are judged by their relatives, and count as living if that doesn't help")}</span></div>
          <input type="number" min={60} max={150} value={age} onChange={(e) => setAge(e.target.value)} /></label>
        <label className="set-row"><div><strong>{t("How dates are written")}</strong><span className="muted small">{t("Only how they are shown. You can type them in any of these ways")}</span></div>
          <select value={format} onChange={(e) => setFormat(e.target.value as DateFormat)}>{(Object.keys(DATE_FORMATS) as DateFormat[]).map((f) => <option key={f} value={f}>{makeMonth(months, f)}{f.endsWith("lashed") && (f === "slashed" ? ` (${t("day / month / year")})` : ` (${t("month / day / year")})`)}</option>)}</select></label>
        <label className="set-row"><div><strong>{t("Names of the months")}</strong><span className="muted small">{t("The words around them (“abt.”, “bef.”) follow the language of the program, and dates can be typed in any language")}</span></div>
          <select value={months} onChange={(e) => setMonths(e.target.value)}>
            <option value="">{t("The language of the program")}</option>
            {monthLanguages().map((l) => [l, languageName(l)] as const).sort((a, b) => a[1].localeCompare(b[1], packCode())).map(([l, n]) => <option key={l} value={l}>{n}</option>)}
          </select></label>
        <label className="set-row"><div><strong>{t("Country for sorting and reading dates")}</strong><span className="muted small">{t("Decides the order of the alphabet in lists, whether 3/4/1850 is in March or April (unless dates are written with slashes: then as they are written), and which month a word means where languages differ")}</span></div>
          <select value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="">{info.mainCountry ? t("Where most of the tree is from ({name})", { name: countryName(info.mainCountry) }) : t("Where most of the tree is from")}</option>
            {[...countryCodes()].map((c) => [c, countryName(c)] as const).sort((a, b) => a[1].localeCompare(b[1], packCode())).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
          </select></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="set-save"><button type="submit" className="primary" disabled={!changed || !okAge || !name.trim() || busy}>{busy ? t("Saving…") : t("Save")}</button>{changed && !busy && <span className="muted small">{t("Not saved yet")}</span>}</div>
      </form>
    </ToolPage>
  );
}
