// Lists › People, Families, Events and Notes: every record as a row of the
// shared table, filtered as you type. Rows come whole from the server (notes
// only with their first lines: their text is searched there).

import { locale, rich } from "./words";
import { PageBar } from "./Menus";
import { may } from "./me";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { count as num, keptWord, listOf, t, tn, displayName, nameMatcher, ruleSays, type PeopleFilter, type SavedFilter, type EventRow, type FamilyGraph, type FamilyRow, type NoteDetail, type NoteRow, type PersonRow, type ProfileEvent } from "@atavus/model";
import { api, errorText, onTreeChange, type ListData } from "./api";
import { RemoveMany } from "./Cleanup";
import { Dialog, EventEditor, NoteEditor } from "./editors";
import { FilterBuilder, SaveFilter, useFiltered, useFilterInfo } from "./Filters";
import { TagMany, TagsDialog } from "./Labels";
import { saveCsv, sortRows, Table, type Column, type Sort } from "./Table";

export interface ListProps { graph: FamilyGraph; homeId?: string; onClose: () => void; onPerson: (id: string) => void }

const day = (iso?: string) => { const t = iso ? Date.parse(iso) : NaN; return Number.isNaN(t) ? "" : new Date(t).toLocaleDateString(locale()); };
const time = (iso?: string) => { const t = iso ? Date.parse(iso) : NaN; return Number.isNaN(t) ? undefined : t; };
const orNone = (n: number) => (n ? String(n) : "");

/** A list's rows, fetched again after each change to the tree. */
function useList<K extends keyof ListData>(name: K) {
  const [data, setData] = useState<ListData[K]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    const load = () => void api.list(name).then((d) => { if (live) { setData(d); setError(undefined); } }).catch((e) => live && setError(errorText(e)));
    load();
    const off = onTreeChange(load);
    return () => { live = false; off(); };
  }, [name]);
  return { data, error };
}

/** Sort and columns, remembered in this browser. */
function useLayout(name: string, sort: Sort) {
  const key = `atavus.list.${name}`;
  const [layout, setLayout] = useState<{ sort: Sort; cols?: string[] }>(() => {
    try { return { sort, ...JSON.parse(localStorage.getItem(key) ?? "{}") }; } catch { return { sort }; }
  });
  return [layout, (l: typeof layout) => { setLayout(l); try { localStorage.setItem(key, JSON.stringify(l)); } catch { /* not remembered, then */ } }] as const;
}

type Show<R> = { id: string; label: string; test: (r: R) => boolean };

export function ListPage<R extends { id: string }>({ name, title, noun, all, rows, cols, first, show, onShow, shows, error, filters, onOpen, onClose, onReset, ticked, onTick, action, actions, similar, saved, more }: {
  name: string; title: string; /** What the rows are. */ noun: { none: string; count: (n: number) => string }; /** Undefined while loading. */ all?: R[]; rows: R[]; cols: Column<R>[]; first: Sort;
  shows: Show<R>[]; show: string; onShow: (id: string) => void; error?: string; filters: ReactNode; onOpen: (r: R) => void; onClose: () => void; /** Set when a filter is on. */ onReset?: () => void;
  ticked?: Set<string>; onTick?: (s: Set<string>) => void; /** At the end of each row. */ action?: (r: R) => ReactNode; actions?: ReactNode; /** How many of the rows are there for a similar name only. */ similar?: number;
  /** More to choose under Show. */ saved?: { id: string; label: string }[]; /** Under the filters. */ more?: ReactNode;
}) {
  const [layout, setLayout] = useLayout(name, first);
  const [choosing, setChoosing] = useState(false);
  const menu = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".dialog")) { if (choosing) setChoosing(false); else onClose(); } };
    const down = (e: globalThis.MouseEvent) => { if (!menu.current?.contains(e.target as Node)) setChoosing(false); };
    addEventListener("keydown", key);
    if (choosing) addEventListener("mousedown", down);
    return () => { removeEventListener("keydown", key); removeEventListener("mousedown", down); };
  }, [onClose, choosing]);
  const isOn = (c: Column<R>) => (layout.cols ? layout.cols.includes(c.id) : !c.off);
  const chosen = useMemo(() => cols.filter(isOn), [cols, layout.cols]);
  const sorted = useMemo(() => sortRows(rows, cols, layout.sort), [rows, cols, layout.sort]);
  const counts = useMemo(() => new Map(shows.map((s) => [s.id, all?.filter(s.test).length ?? 0])), [shows, all]);
  return (
    <div className="page list-page" role="region" aria-label={title}>
      <PageBar title={title} onClose={onClose} />
      <div className="ls-tools">
        {filters}
        {(shows.length > 0 || !!saved?.length) && <label>{t("Show")}{" "}<select value={show} onChange={(e) => onShow(e.target.value)}>
          <option value="">{t("All")}</option>
          {shows.map((s) => <option key={s.id} value={s.id}>{s.label} ({num(counts.get(s.id)!)})</option>)}
          {!!saved?.length && <optgroup label={t("Saved filters")}>{saved.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</optgroup>}
        </select></label>}
        {onReset && <button className="link" onClick={onReset}>{t("Clear filters")}</button>}
        <span className="ls-cols" ref={menu}>
          <button aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>{t("Columns ▾")}</button>
          {choosing && (
            <div className="ls-menu">
              {cols.map((c, i) => (
                <label key={c.id}><input type="checkbox" checked={isOn(c)} disabled={i === 0}
                  onChange={(e) => setLayout({ ...layout, cols: cols.filter((x) => (x === c ? e.target.checked : isOn(x))).map((x) => x.id) })} /> {c.label}</label>
              ))}
              {layout.cols && <button className="link" onClick={() => setLayout({ sort: layout.sort })}>{t("Back to normal")}</button>}
            </div>
          )}
        </span>
        <button disabled={!sorted.length} title={t("The rows and columns shown, for Excel and other spreadsheets")} onClick={() => saveCsv(title.toLowerCase(), sorted, chosen)}>{t("Save as CSV")}</button>
      </div>
      {more}
      <div className="ls-count" role="status">
        {all && <span className="muted">{rows.length === all.length ? noun.count(all.length) : t("{n} of {people}", { n: rows.length, people: noun.count(all.length) })}{similar ? t(", {similar} with a similar name", { similar }) : ""}</span>}
        {actions}
      </div>
      {error ? <p className="error ls-msg">{error}</p> : !all ? <div className="page-msg"><div className="spinner" /></div>
        : !rows.length ? <p className="muted ls-msg">{all.length ? t("Nothing matches. Try fewer letters, or take away a filter.") : noun.none}</p>
          : <Table label={title} rows={sorted} cols={chosen} sort={layout.sort} onSort={(sort) => setLayout({ ...layout, sort })} onOpen={onOpen} ticked={ticked} onTick={onTick} action={action} />}
    </div>
  );
}

export const Text = ({ label, value, onChange, wide }: { label: string; value: string; onChange: (v: string) => void; wide?: boolean }) =>
  <input type="search" className={wide ? "wide" : ""} value={value} placeholder={label} aria-label={label} spellCheck={false} onChange={(e) => onChange(e.target.value)} />;

function Years({ label, value, onChange }: { label: string; value: [string, string]; onChange: (v: [string, string]) => void }) {
  const set = (i: 0 | 1, v: string) => { const n: [string, string] = [...value]; n[i] = v.replace(/\D/g, "").slice(0, 4); onChange(n); };
  return (
    <span className="ls-years">{label} <input inputMode="numeric" value={value[0]} placeholder={t("from")} aria-label={t("{label}, from year", { label })} onChange={(e) => set(0, e.target.value)} />–<input
      inputMode="numeric" value={value[1]} placeholder={t("to")} aria-label={t("{label}, to year", { label })} onChange={(e) => set(1, e.target.value)} /></span>
  );
}
/** A test for "from–to" years on a yyyymmdd number; undefined when both are empty. */
function yearTest([a, b]: [string, string]) {
  const lo = a ? Number(a) : -Infinity, hi = b ? Number(b) : Infinity;
  return a || b ? (sort?: number) => sort !== undefined && Math.floor(sort / 10000) >= lo && Math.floor(sort / 10000) <= hi : undefined;
}
/** The numbers of the places with every word typed; undefined when nothing is typed. */
function placeTest(q: string, places: string[] = []) {
  const words = q.toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (!words.length) return undefined;
  const hits = new Set(places.flatMap((p, i) => { const s = p.toLowerCase(); return words.every((w) => s.includes(w)) ? [i] : []; }));
  return (place?: number) => place !== undefined && hits.has(place);
}
export const includesAll = (q: string) => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? (s: string) => { const l = s.toLowerCase(); return words.every((w) => l.includes(w)); } : undefined;
};

const Ticked = ({ n, onRemove, onClear }: { n: number; onRemove: () => void; onClear: () => void }) => (
  <span className="ls-acts">
    <strong>{t("{n} ticked", { n })}</strong>
    <button className="danger" onClick={onRemove}>{t("Remove…")}</button>
    <button className="link" onClick={onClear}>{t("Clear")}</button>
  </span>
);

// ---------------------------------------------------------------- people

export function PeopleList({ graph, homeId, only, onClose, onPerson, onPick, onExport, onReport }: ListProps & { /** Brought in from a file: the only ones shown at first. */ only?: string[]; onPick: (ids: string[]) => void; onExport: (ids: string[]) => void; /** A list on paper of those who fit. */ onReport: (f: PeopleFilter) => void }) {
  const { data, error } = useList("people");
  const [q, setQ] = useState(""), [similar, setSimilar] = useState(true), [place, setPlace] = useState(""), [years, setYears] = useState<[string, string]>(["", ""]), [brought] = useState(() => (only?.length ? new Set(only) : undefined)), [show, setShow] = useState(brought ? "brought" : "");
  const [ticked, setTicked] = useState(new Set<string>());
  const [removing, setRemoving] = useState(false), [tagging, setTagging] = useState(false), [allTags, setAllTags] = useState(false);
  const { info, again } = useFilterInfo();
  const [filter, setFilter] = useState<PeopleFilter>({ rules: [] }), [building, setBuilding] = useState(false), [saving, setSaving] = useState<"new" | "name">(), [dropping, setDropping] = useState(false), [filterError, setFilterError] = useState<string>();
  const found = useFiltered(filter), kept = info?.saved.find((f) => `f:${f.id}` === show);
  const said = JSON.stringify([!!filter.any, filter.rules.filter(ruleSays)]), differs = !!kept && said !== JSON.stringify([!!kept.any, kept.rules]);
  const choose = (id: string, list: SavedFilter[] = info?.saved ?? []) => {
    const f = list.find((x) => `f:${x.id}` === id);
    setDropping(false); setFilterError(undefined);
    if (f) { setFilter({ rules: f.rules, ...(f.any && { any: true }) }); setBuilding(true); } else if (show.startsWith("f:")) setFilter({ rules: [] });
    setShow(id);
  };
  const act = async (fn: () => Promise<unknown>) => { setFilterError(undefined); try { await fn(); await again(); } catch (e) { setFilterError(errorText(e)); } };
  const places = data?.places;
  const all = useMemo(() => data?.rows.filter((r) => graph.persons.has(r.id)), [data, graph]);
  const picked = useMemo(() => [...ticked].filter((id) => graph.persons.has(id)), [ticked, graph]);

  const cols = useMemo((): Column<PersonRow>[] => {
    const p = (r: PersonRow) => graph.persons.get(r.id)!;
    const names = (ids: (string | undefined)[]) => ids.flatMap((id) => { const x = id ? graph.persons.get(id) : undefined; return x ? [displayName(x)] : []; });
    const at = (n?: number) => (n === undefined ? "" : places?.[n] ?? "");
    return [
      { id: "surname", label: t("Surname"), width: 120, grow: 1.2, text: (r) => p(r).surname, cell: (r) => <strong>{p(r).surname}</strong> },
      { id: "given", label: t("Given names"), width: 130, grow: 1.3, text: (r) => p(r).given, cell: (r) => <strong>{p(r).given}</strong> },
      { id: "sex", label: t("Sex"), width: 50, grow: 0.2, off: true, text: (r) => ({ M: t("Man"), F: t("Woman"), U: "" })[p(r).sex] },
      { id: "born", label: t("Born"), width: 105, text: (r) => r.born?.date ?? "", sort: (r) => r.born?.sort },
      { id: "bornAt", label: t("Birthplace"), width: 140, grow: 1.6, text: (r) => at(r.born?.place) },
      { id: "died", label: t("Died"), width: 105, text: (r) => r.died?.date ?? "", sort: (r) => r.died?.sort },
      { id: "diedAt", label: t("Place of death"), width: 140, grow: 1.6, off: true, text: (r) => at(r.died?.place) },
      { id: "parents", label: t("Parents"), width: 150, grow: 1.6, text: (r) => listOf(names(graph.families.get(p(r).childOf[0] ?? "")?.partners ?? [])) },
      { id: "partners", label: t("Partners"), width: 140, grow: 1.4, text: (r) => names(p(r).partnerIn.flatMap((f) => graph.families.get(f)?.partners.filter((x) => x !== r.id) ?? [])).join(", ") },
      { id: "children", label: t("Children"), width: 78, grow: 0.3, right: true, text: (r) => orNone(kids(graph, r.id)), sort: (r) => kids(graph, r.id) },
      { id: "facts", label: t("Facts"), width: 60, grow: 0.3, right: true, off: true, text: (r) => orNone(r.facts), sort: (r) => r.facts },
      { id: "sources", label: t("Sources"), width: 78, grow: 0.3, right: true, text: (r) => orNone(r.sources), sort: (r) => r.sources },
      { id: "photos", label: t("Photos"), width: 72, grow: 0.3, right: true, off: true, text: (r) => orNone(r.photos), sort: (r) => r.photos },
      { id: "notes", label: t("Notes"), width: 60, grow: 0.3, right: true, off: true, text: (r) => orNone(r.notes), sort: (r) => r.notes },
      ...(may.edit ? [{ id: "tags", label: t("Tags"), width: 130, off: true, text: (r: PersonRow) => r.tags?.join(", ") ?? "" }] : []),
      { id: "other", label: t("Other names"), width: 140, off: true, text: (r) => r.other ?? "" },
      { id: "ref", label: t("Gramps ID"), width: 80, grow: 0.4, off: true, text: (r) => r.ref ?? "" },
    ];
  }, [graph, places]);
  const shows = useMemo((): Show<PersonRow>[] => {
    const p = (r: PersonRow) => graph.persons.get(r.id)!;
    return [
      ...(brought ? [{ id: "brought", label: t("Brought in from the file"), test: (r: PersonRow) => brought.has(r.id) }] : []),
      { id: "living", label: t("Living"), test: (r) => r.living },
      { id: "men", label: t("Men"), test: (r) => p(r).sex === "M" },
      { id: "women", label: t("Women"), test: (r) => p(r).sex === "F" },
      { id: "nosex", label: t("Sex not known"), test: (r) => p(r).sex === "U" },
      { id: "noborn", label: t("No birth or baptism date"), test: (r) => !r.born?.date },
      { id: "nobornat", label: t("No birthplace"), test: (r) => r.born?.place === undefined },
      { id: "nodied", label: t("Dead, no date of death"), test: (r) => p(r).deceased && !r.died?.date },
      { id: "noparents", label: t("No parents"), test: (r) => !p(r).childOf.length },
      { id: "nofamily", label: t("No partner or children"), test: (r) => !p(r).partnerIn.length },
      { id: "nosources", label: t("No sources"), test: (r) => !r.sources },
      { id: "photo", label: t("With a photo"), test: (r) => r.photos > 0 },
    ];
  }, [graph, brought]);

  const dq = useDeferredValue(q), dplace = useDeferredValue(place);
  const rows = useMemo(() => {
    const name = dq.trim() ? nameMatcher(dq, similar) : undefined, at = placeTest(dplace, places), year = yearTest(years), s = shows.find((x) => x.id === show);
    return (all ?? []).filter((r) => (!s || s.test(r)) && (!found.ids || found.ids.has(r.id)) && (!year || year(r.born?.sort)) && (!at || at(r.born?.place) || at(r.died?.place))
      && (!name || name(displayName(graph.persons.get(r.id)!)) !== undefined || (!!r.other && name(r.other) !== undefined)));
  }, [all, graph, places, dq, similar, dplace, years, show, shows, found.ids]);
  const likeOnly = useMemo(() => {
    if (!dq.trim() || !similar) return 0;
    const same = nameMatcher(dq, false);
    return rows.filter((r) => same(displayName(graph.persons.get(r.id)!)) === undefined && !(r.other && same(r.other) !== undefined)).length;
  }, [rows, dq, similar, graph]);
  const reset = q || place || years[0] || years[1] || show || filter.rules.length ? () => { setQ(""); setPlace(""); setYears(["", ""]); setShow(""); setFilter({ rules: [] }); } : undefined;

  return (
    <>
      <ListPage name="people" title={t("People")} noun={{ none: t("No people yet."), count: (n) => tn(n, "{n} person", "{n} people") }} all={all} rows={rows} cols={cols} first={{ col: "surname" }} shows={shows} show={show} onShow={choose} error={error} saved={info?.saved.map((f) => ({ id: `f:${f.id}`, label: f.name }))}
        onOpen={(r) => onPerson(r.id)} onClose={onClose} onReset={reset} ticked={ticked} onTick={setTicked} similar={likeOnly}
        filters={<>
          <Text label={t("Name")} value={q} onChange={setQ} wide />
          <label title={t("Kristian finds Christian, Mueller finds Müller, Ivanov finds Иванов, Olsen finds Olsdatter, Kowalski finds Kowalska")}><input type="checkbox" checked={similar} onChange={(e) => setSimilar(e.target.checked)} />{" "}{t("Similar names too")}</label>
          <Text label={t("Born or died at")} value={place} onChange={setPlace} />
          <Years label={t("Born")} value={years} onChange={setYears} />
          <button aria-expanded={building} className={building ? "on" : ""} onClick={() => setBuilding(!building)}>{filter.rules.length ? t("More filters ({n}) ▾", { n: filter.rules.length }) : t("More filters ▾")}</button>
          {may.edit && !!info?.tags.length && <button onClick={() => setAllTags(true)}>{t("Tags…")}</button>}
        </>}
        more={building && (
          <div className="flt-box">
            <FilterBuilder graph={graph} filter={filter} info={info} savedId={kept?.id} onChange={setFilter} />
            {(filter.rules.some(ruleSays) || kept) && (
              <div className="flt-keep">
                {filter.rules.some(ruleSays) && <button onClick={() => onReport({ rules: filter.rules.filter(ruleSays), ...(filter.any && { any: true as const }) })} title={t("Everyone who fits this filter, as a report to print or save")}>{t("Print as a list…")}</button>}
                {may.edit && <>
                {kept && <strong>{kept.name}</strong>}
                {kept && differs && filter.rules.some(ruleSays) && <button className="primary" onClick={() => void act(() => api.saveFilter({ id: kept.id, name: kept.name, ...(filter.any && { any: true }), rules: filter.rules.filter(ruleSays) }))}>{t("Save changes")}</button>}
                {filter.rules.some(ruleSays) && (!kept || differs) && <button onClick={() => setSaving("new")}>{kept ? t("Save as a new filter…") : t("Save this filter…")}</button>}
                {kept && !differs && <button onClick={() => setSaving("name")}>{t("Rename…")}</button>}
                {kept && (dropping ? <span>{rich("Delete this filter? <a>Delete</a> <b>No</b>", { a: (s) => <button className="danger" onClick={() => { choose(""); void act(() => api.deleteFilter(kept.id)); }}>{s}</button>, b: (s) => <button onClick={() => setDropping(false)}>{s}</button> })}</span>
                  : <button className="danger-quiet" onClick={() => setDropping(true)}>{t("Delete filter")}</button>)}
                </>}
              </div>
            )}
            {(found.error ?? filterError) && <p className="error" role="alert">{found.error ?? filterError}</p>}
          </div>
        )}
        actions={picked.length > 0 && (
          <span className="ls-acts">
            <strong>{t("{n} ticked", { n: picked.length })}</strong>
            <button onClick={() => onPick(picked)}>{t("Pick in the tree")}</button>
            {may.edit && <><button onClick={() => setTagging(true)}>{t("Tag…")}</button>
            <button onClick={() => onExport(picked)}>{t("Export…")}</button>
            <button className="danger" onClick={() => setRemoving(true)}>{t("Remove…")}</button></>}
            <button className="link" onClick={() => setTicked(new Set())}>{t("Clear")}</button>
          </span>
        )} />
      {removing && <RemoveMany graph={graph} homeId={homeId} ids={picked} what={t("ticked in the People list")} title={tn(picked.length, "Remove this person?", "Remove these {n} people?")} onClose={() => setRemoving(false)} />}
      {tagging && <TagMany ids={picked} onClose={() => setTagging(false)} />}
      {allTags && <TagsDialog onClose={() => setAllTags(false)} onShow={(value) => { setAllTags(false); choose(""); setFilter({ rules: [{ field: "tag", value }] }); setBuilding(true); }} />}
      {saving && <SaveFilter filter={filter} was={saving === "name" ? kept : undefined} onClose={() => setSaving(undefined)} onSaved={async (f) => { await again(); choose(`f:${f.id}`, [f]); }} />}
    </>
  );
}
const kids = (g: FamilyGraph, id: string) => { let n = 0; for (const f of g.persons.get(id)?.partnerIn ?? []) n += g.families.get(f)?.children.length ?? 0; return n; };

// ---------------------------------------------------------------- families

export function FamiliesList({ graph, homeId, onClose, onPerson }: ListProps) {
  const { data, error } = useList("families");
  const [ticked, setTicked] = useState(new Set<string>()), [removing, setRemoving] = useState(false);
  const [q, setQ] = useState(""), [place, setPlace] = useState(""), [years, setYears] = useState<[string, string]>(["", ""]), [show, setShow] = useState("");
  const places = data?.places;
  const all = useMemo(() => data?.rows.filter((r) => graph.families.has(r.id)), [data, graph]);
  const f = (r: FamilyRow) => graph.families.get(r.id)!;
  const cols = useMemo((): Column<FamilyRow>[] => {
    const who = (r: FamilyRow, i: number) => { const p = graph.persons.get(f(r).partners[i] ?? ""); return p ? displayName(p) : ""; };
    // sorted by surname first, shown the usual way round
    const cell = (r: FamilyRow, i: number) => { const id = f(r).partners[i]; return id ? <button className="link" onClick={(e) => { e.stopPropagation(); onPerson(id); }}>{who(r, i)}</button> : <span className="muted">{t("not known")}</span>; };
    return [
      { id: "one", label: t("Partner 1"), width: 160, grow: 1.6, text: (r) => who(r, 0), cell: (r) => cell(r, 0) },
      { id: "two", label: t("Partner 2"), width: 160, grow: 1.6, text: (r) => who(r, 1), cell: (r) => cell(r, 1) },
      { id: "type", label: t("Kind"), width: 90, grow: 0.6, text: (r) => r.type },
      { id: "married", label: t("Married"), width: 105, text: (r) => r.married?.date ?? "", sort: (r) => r.married?.sort },
      { id: "at", label: t("Place"), width: 150, grow: 1.6, text: (r) => (r.married?.place === undefined ? "" : places?.[r.married.place] ?? "") },
      { id: "ended", label: t("Ended"), width: 100, text: (r) => r.ended ?? "" },
      { id: "children", label: t("Children"), width: 78, grow: 0.3, right: true, text: (r) => orNone(f(r).children.length), sort: (r) => f(r).children.length },
      { id: "sources", label: t("Sources"), width: 78, grow: 0.3, right: true, text: (r) => orNone(r.sources), sort: (r) => r.sources },
      { id: "ref", label: t("Gramps ID"), width: 80, grow: 0.4, off: true, text: (r) => r.ref ?? "" },
    ];
  }, [graph, places, onPerson]);
  const shows = useMemo((): Show<FamilyRow>[] => [
    { id: "one", label: t("Only one partner"), test: (r) => f(r).partners.length === 1 },
    { id: "nokids", label: t("No children"), test: (r) => !f(r).children.length },
    { id: "nodate", label: t("Married, no date"), test: (r) => r.type === t("Married") && !r.married?.date },
    { id: "ended", label: t("Divorced or annulled"), test: (r) => !!r.ended },
    { id: "nosources", label: t("No sources"), test: (r) => !r.sources },
  ], [graph]);
  const dq = useDeferredValue(q), dplace = useDeferredValue(place);
  const rows = useMemo(() => {
    const name = dq.trim() ? nameMatcher(dq) : undefined, at = placeTest(dplace, places), year = yearTest(years), s = shows.find((x) => x.id === show);
    // the words may be spread over the couple: "olsen lien" finds Olsen and Lien
    return (all ?? []).filter((r) => (!s || s.test(r)) && (!year || year(r.married?.sort)) && (!at || at(r.married?.place))
      && (!name || name(f(r).partners.map((id) => displayName(graph.persons.get(id)!)).join(" ")) !== undefined));
  }, [all, graph, places, dq, dplace, years, show, shows]);
  const reset = q || place || years[0] || years[1] || show ? () => { setQ(""); setPlace(""); setYears(["", ""]); setShow(""); } : undefined;
  const picked = useMemo(() => (all ?? []).filter((r) => ticked.has(r.id)), [all, ticked]);
  const couple = (r: FamilyRow) => listOf(f(r).partners.map((id) => displayName(graph.persons.get(id)!))) || t("A family");
  return (<>
    <ListPage name="families" title={t("Families")} noun={{ none: t("No families yet."), count: (n) => tn(n, "{n} family", "{n} families") }} all={all} rows={rows} cols={cols} first={{ col: "one" }} shows={shows} show={show} onShow={setShow} error={error}
      onOpen={(r) => { const id = f(r).partners[0] ?? f(r).children[0]; if (id) onPerson(id); }} onClose={onClose} onReset={reset}
      ticked={ticked} onTick={may.edit ? setTicked : undefined} actions={picked.length > 0 && <Ticked n={picked.length} onRemove={() => setRemoving(true)} onClear={() => setTicked(new Set())} />}
      filters={<><Text label={t("Names")} value={q} onChange={setQ} wide /><Text label={t("Married at")} value={place} onChange={setPlace} /><Years label={t("Married")} value={years} onChange={setYears} /></>} />
    {removing && <RemoveMany graph={graph} homeId={homeId} families={picked.map((r) => ({ id: r.id, name: couple(r), about: tn(f(r).children.length, "{n} child", "{n} children") }))} title={tn(picked.length, "Remove this family?", "Remove these {n} families?")} onClose={() => setRemoving(false)} onDone={() => setTicked(new Set())} />}
  </>);
}

// ---------------------------------------------------------------- events

export function useKinds(all: { kind: string }[] | undefined) {
  return useMemo(() => {
    const n = new Map<string, number>();
    for (const r of all ?? []) n.set(r.kind, (n.get(r.kind) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]);
  }, [all]);
}
export const Kinds = ({ kinds, value, onChange }: { kinds: [string, number][]; value: string; onChange: (v: string) => void }) => (
  <label>{t("Kind")}{" "}<select value={value} onChange={(e) => onChange(e.target.value)}>
    <option value="">{t("All")}</option>
    {kinds.map(([k, n]) => <option key={k} value={k}>{k} ({num(n)})</option>)}
  </select></label>
);

export function EventsList({ graph, onClose, onPerson }: ListProps) {
  const { data, error } = useList("events");
  const [q, setQ] = useState(""), [place, setPlace] = useState(""), [kind, setKind] = useState(""), [years, setYears] = useState<[string, string]>(["", ""]), [show, setShow] = useState("");
  const all = data?.rows, places = data?.places;
  const kinds = useKinds(all);
  const [editing, setEditing] = useState<EventRow>(), [ticked, setTicked] = useState(new Set<string>()), [removing, setRemoving] = useState(false);
  const picked = useMemo(() => (all ?? []).filter((r) => ticked.has(r.id)), [all, ticked]);
  const who = (r: EventRow) => listOf(r.who.flatMap((id) => { const p = graph.persons.get(id); return p ? [displayName(p)] : []; }));
  const cols = useMemo((): Column<EventRow>[] => [
    { id: "kind", label: t("Kind"), width: 110, text: (r) => r.kind, cell: (r) => <strong>{r.kind}</strong> },
    { id: "date", label: t("Date"), width: 120, text: (r) => r.date ?? "", sort: (r) => r.sort },
    { id: "at", label: t("Place"), width: 170, grow: 1.8, text: (r) => (r.place === undefined ? "" : places?.[r.place] ?? "") },
    { id: "who", label: t("Who"), width: 180, grow: 1.8, text: (r) => who(r) + (r.others ? ` ${tn(r.others, "and {n} more", "and {n} more")}` : "") },
    { id: "text", label: t("Description"), width: 160, grow: 1.6, text: (r) => r.text ?? "" },
    { id: "sources", label: t("Sources"), width: 78, grow: 0.3, right: true, text: (r) => orNone(r.sources), sort: (r) => r.sources },
    { id: "ref", label: t("Gramps ID"), width: 80, grow: 0.4, off: true, text: (r) => r.ref ?? "" },
  ], [graph, places]);
  const shows = useMemo((): Show<EventRow>[] => [
    { id: "nodate", label: t("No date"), test: (r) => !r.date },
    { id: "unread", label: t("Date can't be read"), test: (r) => !!r.unread },
    { id: "noplace", label: t("No place"), test: (r) => r.place === undefined },
    { id: "nosources", label: t("No sources"), test: (r) => !r.sources },
    { id: "shared", label: t("Shared by several people"), test: (r) => r.others > 0 },
    { id: "unused", label: t("Linked to no one"), test: (r) => !r.who.length },
  ], []);
  const dq = useDeferredValue(q), dplace = useDeferredValue(place);
  const rows = useMemo(() => {
    const name = dq.trim() ? nameMatcher(dq) : undefined, text = includesAll(dq), at = placeTest(dplace, places), year = yearTest(years), s = shows.find((x) => x.id === show);
    return (all ?? []).filter((r) => (!kind || r.kind === kind) && (!s || s.test(r)) && (!year || year(r.sort)) && (!at || at(r.place))
      && (!name || name(who(r)) !== undefined || (!!r.text && text!(r.text))));
  }, [all, graph, places, dq, dplace, kind, years, show, shows]);
  const reset = q || place || kind || years[0] || years[1] || show ? () => { setQ(""); setPlace(""); setKind(""); setYears(["", ""]); setShow(""); } : undefined;
  return (<>
    <ListPage name="events" title={t("Facts")} noun={{ none: t("No facts yet."), count: (n) => tn(n, "{n} fact", "{n} facts") }} all={all} rows={rows} cols={cols} first={{ col: "date" }} shows={shows} show={show} onShow={setShow} error={error}
      action={may.edit ? (r) => r.who[0] && <button className="edit-btn ls-edit" title={t("Edit this fact")} aria-label={t("Edit {kind} of {name}", { kind: r.kind, name: who(r) })} onClick={() => setEditing(r)}>✎</button> : undefined}
      onOpen={(r) => { if (r.who[0]) onPerson(r.who[0]); }} onClose={onClose} onReset={reset}
      ticked={ticked} onTick={may.edit ? setTicked : undefined} actions={picked.length > 0 && <Ticked n={picked.length} onRemove={() => setRemoving(true)} onClear={() => setTicked(new Set())} />}
      filters={<><Text label={t("Who or description")} value={q} onChange={setQ} wide /><Text label={t("Place")} value={place} onChange={setPlace} /><Kinds kinds={kinds} value={kind} onChange={setKind} /><Years label={t("Years")} value={years} onChange={setYears} /></>} />
    {editing && <EditEvent graph={graph} row={editing} label={t("{kind} of {editing}", { kind: editing.kind, editing: who(editing) })} onClose={() => setEditing(undefined)} />}
    {removing && <RemoveMany graph={graph} facts={picked.map((r) => ({ id: r.id, name: r.kind, about: [r.date, who(r)].filter(Boolean).join(" · "), shared: r.who.length + r.others > 1 }))} title={tn(picked.length, "Remove this fact from the tree?", "Remove these {n} facts from the tree?")} onClose={() => setRemoving(false)} onDone={() => setTicked(new Set())} />}
  </>);
}

/** One event from the list, in the same window as on the profile. */
function EditEvent({ graph, row, label, onClose }: { graph: FamilyGraph; row: EventRow; label: string; onClose: () => void }) {
  const [event, setEvent] = useState<ProfileEvent>(), [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    // as the first person who has it: the list opens that one too
    void api.person(row.who[0]!).then((p) => { if (!live) return; const e = p.events.find((x) => x.id === row.id && x.edit); if (e) setEvent(e); else setError(t("This one can't be edited here. Open the person instead.")); })
      .catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [row]);
  if (!event) return <Dialog title={label} readOnly onClose={onClose} onSave={() => {}}>{error ? <p className="error" role="alert">{error}</p> : <div className="spinner" />}</Dialog>;
  return <EventEditor graph={graph} event={event} owner={event.edit!.owner} familyOwners={[]} onClose={onClose} />;
}

// ---------------------------------------------------------------- notes

export function NotesList({ onClose, onPerson }: ListProps) {
  const { data, error } = useList("notes");
  const [q, setQ] = useState(""), [kind, setKind] = useState(""), [show, setShow] = useState(""), [open, setOpen] = useState<string>();
  const [hits, setHits] = useState<{ q: string; found?: Map<string, string>; error?: string }>();
  const query = q.trim();
  useEffect(() => {
    if (!query) { setHits(undefined); return; }
    let live = true;
    const t = setTimeout(() => void api.searchNotes(query).then((h) => live && setHits({ q: query, found: new Map(h.map((x) => [x.id, x.hit])) })).catch((e) => live && setHits({ q: query, error: errorText(e) })), 200);
    return () => { live = false; clearTimeout(t); };
  }, [query, data]);
  const all = useMemo(() => data?.map((r) => ({ ...r, kind: r.type ? keptWord(r.type) : t("No kind") })), [data]);
  type Row = NoteRow & { kind: string };
  const kinds = useKinds(all);
  const found = query ? hits?.found : undefined;
  const cols = useMemo((): Column<Row>[] => [
    { id: "text", label: t("Text"), width: 320, grow: 5, text: (r) => found?.get(r.id) ?? r.start },
    { id: "kind", label: t("Kind"), width: 110, text: (r) => (r.type ? keptWord(r.type) : "") },
    { id: "on", label: t("Attached to"), width: 200, grow: 2.4, text: (r) => r.on.map((o) => o.label).join(", ") + (r.uses > r.on.length ? ` ${tn(r.uses - r.on.length, "and {n} more", "and {n} more")}` : "") },
    { id: "length", label: t("Length"), width: 90, grow: 0.3, right: true, text: (r) => num(r.length), sort: (r) => r.length },
    { id: "changed", label: t("Changed in Gramps"), width: 100, grow: 0.4, off: true, text: (r) => day(r.changed), sort: (r) => time(r.changed) },
    { id: "ref", label: t("Gramps ID"), width: 80, grow: 0.4, off: true, text: (r) => r.ref ?? "" },
  ], [found]);
  const shows = useMemo((): Show<Row>[] => [
    { id: "unused", label: t("Attached to nothing"), test: (r) => !r.uses },
    { id: "shared", label: t("Used in several places"), test: (r) => r.uses > 1 },
    { id: "empty", label: t("Empty"), test: (r) => !r.length },
  ], []);
  const rows = useMemo(() => {
    const s = shows.find((x) => x.id === show);
    return (all ?? []).filter((r) => (!kind || r.kind === kind) && (!s || s.test(r)) && (!query || !found || found.has(r.id)));
  }, [all, kind, show, shows, query, found]);
  const reset = q || kind || show ? () => { setQ(""); setKind(""); setShow(""); } : undefined;
  return (
    <>
      <ListPage name="notes" title={t("Notes")} noun={{ none: t("No notes yet."), count: (n) => tn(n, "{n} note", "{n} notes") }} all={all} rows={rows} cols={cols} first={{ col: "text" }} shows={shows} show={show} onShow={setShow} error={error ?? hits?.error}
        onOpen={(r) => setOpen(r.id)} onClose={onClose} onReset={reset}
        filters={<><Text label={t("Search all the text")} value={q} onChange={setQ} wide /><Kinds kinds={kinds} value={kind} onChange={setKind} /></>}
        actions={query && hits?.q !== query && <span className="muted">{t("Searching…")}</span>} />
      {open && <NoteDialog id={open} onClose={() => setOpen(undefined)} onPerson={(id) => { setOpen(undefined); onPerson(id); }} />}
    </>
  );
}

export function NoteDialog({ id, onClose, onPerson }: { id: string; onClose: () => void; onPerson: (id: string) => void }) {
  const [note, setNote] = useState<NoteDetail>();
  const [error, setError] = useState<string>(), [editing, setEditing] = useState(false);
  useEffect(() => { void api.note(id).then(setNote).catch((e) => setError(errorText(e))); }, [id]);
  if (note && editing) return (
    <NoteEditor note={note} biography={note.type === "Biography"} onClose={onClose}>
      <p className="muted small">{note.uses > 1 ? (note.uses > 3 ? t("Attached to {uses} records ({list}…): changes show on all of them.", { uses: note.uses, list: note.on.slice(0, 3).map((o) => o.label).join(", ") }) : t("Attached to {uses} records ({list}): changes show on all of them.", { uses: note.uses, list: note.on.slice(0, 3).map((o) => o.label).join(", ") })) : note.on[0] ? t("Attached to {label}.", { label: note.on[0].label }) : t("Attached to nothing.")}</p>
    </NoteEditor>
  );
  return (
    <Dialog title={note?.type ?? t("Note")} wide readOnly onClose={onClose} onSave={() => {}}>
      {error && <p className="error" role="alert">{error}</p>}
      {!note ? !error && <div className="spinner" /> : (
        <>
          {/* cleaned by the server: only safe tags */}
          <div className="note-body ls-note" dangerouslySetInnerHTML={{ __html: note.html }} />
          <p className="ls-on"><span className="muted">{t("Attached to")}</span>
            {note.on.length ? note.on.map((o, i) => <span key={i}>{i > 0 && ", "}{o.personId ? <button type="button" className="link" onClick={() => onPerson(o.personId!)}>{o.label}</button> : o.label}</span>) : t("nothing")}
          </p>
          {may.edit && <div><button type="button" onClick={() => setEditing(true)}>{t("✎ Edit this note")}</button></div>}
        </>
      )}
    </Dialog>
  );
}
