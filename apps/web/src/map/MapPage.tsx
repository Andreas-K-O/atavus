// Lists & charts › Map: where everything in the tree happened. Dots by the
// number of facts, for everyone or one person's line, by kind and by years,
// with the ways people moved. Works without the internet: the outlines come
// with the app, and OpenStreetMap is only a link.

import { PageBar } from "../Menus";
import { may } from "../me";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { movesOf, type Move } from "@atavus/geo/world";
import { count as num, tn, say, t, msg, branchOf, displayName, MAP_KINDS, years as lifeYears, type FamilyGraph, type MapFact, type MapFacts, type MapKind } from "@atavus/model";
import { api, errorText, onTreeChange } from "../api";
import { Dialog } from "../editors";
import { PersonPicker } from "../Relatives";
import { lookOf, MapView, spotOf, type MapSpot } from "./MapView";
import { YearStrip, type Years } from "./YearStrip";

const WHO = { all: msg("Everyone"), one: msg("One person"), ancestors: msg("Ancestors of"), descendants: msg("Descendants of"), line: msg("Ancestors and descendants of") } as const;
type Who = keyof typeof WHO;
interface Left { who: Who; person?: string; kind: MapKind | ""; moves: boolean; years: Years; spot?: MapSpot }
/** How the map was left, for opening it again. */
let left: Left = { who: "all", kind: "", moves: false, years: null };
const inYears = (f: { y?: [number, number] }, y: Years) => !y || (!!f.y && f.y[0] <= y[1] && f.y[1] >= y[0]);
export const osmLink = (lat: number, long: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${long}#map=13/${lat}/${long}`;

export function MapPage({ graph, homeId, startPerson, viewRef, covered, tools, onClose, onPerson, onLocate }: {
  graph: FamilyGraph; homeId?: string; startPerson?: string; viewRef: RefObject<MapView | null>; /** Someone's page lies over the map. */ covered: boolean; /** Zoom, on the map. */ tools: ReactNode;
  onClose: () => void; onPerson: (id: string) => void; onLocate: () => void;
}) {
  const [s, setS] = useState<Left>(() => ({ ...left }));
  const [data, setData] = useState<MapFacts>();
  const [error, setError] = useState<string>();
  const [version, setVersion] = useState(0);
  const [picking, setPicking] = useState(false);
  const [open, setOpen] = useState<number[]>();
  const host = useRef<HTMLDivElement>(null);
  const change = (p: Partial<Left>) => { setS((o) => ({ ...o, ...p })); };
  const person = [s.person, startPerson, homeId].find((id) => id && graph.persons.has(id));
  const about = s.who === "all" ? undefined : person;

  useEffect(() => onTreeChange(() => setVersion((v) => v + 1)), []);
  useEffect(() => {
    let live = true;
    api.map().then((m) => live && setData(m)).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [version]);

  const has = !!data?.facts.length;
  useEffect(() => {
    if (!has) return;
    let look = lookOf(host.current!);
    const v = new MapView(host.current!, () => look);
    v.events.dot = setOpen;
    v.events.error = (e) => setError(errorText(e));
    viewRef.current = v;
    Object.assign(window, { __atavusMap: v }); // for checks from the console
    // another theme or font
    const watch = new MutationObserver(() => { look = lookOf(host.current!); v.redraw(); });
    watch.observe(document.documentElement, { attributes: true });
    return () => { left.spot = v.spot; watch.disconnect(); viewRef.current = null; v.destroy(); };
  }, [has, viewRef]);
  useEffect(() => { left = { ...s, spot: left.spot }; }, [s]);

  // whose facts, and of which kind
  const people = useMemo(() => {
    if (s.who === "all" || !person) return undefined;
    const set = new Set([person]);
    if (s.who === "ancestors" || s.who === "line") for (const id of branchOf(graph, person, "ancestors")) set.add(id);
    if (s.who === "descendants" || s.who === "line") for (const id of branchOf(graph, person, "descendants")) set.add(id);
    return set;
  }, [graph, person, s.who]);
  const facts = useMemo(() => {
    if (!data) return [];
    const mine = people && data.people.map((id) => people.has(id));
    return data.facts.filter((f) => (!s.kind || f.k === s.kind) && (!mine || f.who.some((w) => mine[w])));
  }, [data, people, s.kind]);
  const moves = useMemo(() => (data && s.moves ? movesOf(data, graph, (id) => !people || people.has(id)) : []), [data, graph, people, s.moves]);

  const points = useMemo(() => {
    const all = new Array<number>(data?.places.length ?? 0).fill(0);
    for (const f of facts) all[f.p]!++;
    // moves may start and end where no fact of the chosen kind is
    for (const m of moves) { all[m.from] ||= 0.01; all[m.to] ||= 0.01; }
    return (data?.places ?? []).map((p, i) => { const [x, y] = spotOf(p.lat, p.long); return { x, y, name: p.chain.split(", ")[0]!, all: all[i]!, n: 0, ...(p.rough && { rough: true }) }; });
  }, [data, facts, moves]);
  const now = useMemo(() => facts.filter((f) => inYears(f, s.years)), [facts, s.years]);
  const movesNow = useMemo((): Move[] => (s.years ? moves.filter((m) => m.y0 <= s.years![1] && m.y1 >= s.years![0]) : moves), [moves, s.years]);
  const counts = useMemo(() => { const n = new Array<number>(points.length).fill(0); for (const f of now) n[f.p]!++; return n; }, [now, points]);

  // another choice of people is another part of the world
  const key = `${s.who}.${about ?? ""}`, seen = useRef<string>(undefined);
  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    v.setPoints(points);
    setOpen(undefined); v.choose(undefined);
    if (seen.current === undefined && left.spot) v.spot = left.spot;
    else if (seen.current !== key) v.fit(seen.current !== undefined);
    seen.current = key;
  }, [points, key, has, viewRef]);
  useEffect(() => { viewRef.current?.setCounts(counts); }, [counts, viewRef]);
  useEffect(() => { viewRef.current?.setMoves(movesNow); }, [movesNow, points, viewRef]);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const shut = useCallback(() => { setOpen(undefined); viewRef.current?.choose(undefined); }, [viewRef]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (covered || document.querySelector(".dialog") || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const v = viewRef.current;
      if (e.key === "Escape") { if (open) shut(); else closeRef.current(); }
      else if (e.key === "+" || e.key === "=") v?.zoomBy(1.5);
      else if (e.key === "-") v?.zoomBy(1 / 1.5);
      else if (e.key === "0") v?.fit(true);
      else if (v?.steer(e.key)) e.preventDefault();
    };
    addEventListener("keydown", down);
    return () => removeEventListener("keydown", down);
  }, [covered, open, shut, viewRef]);

  const save = async () => {
    try {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await viewRef.current!.image());
      a.download = "map.png";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    } catch (e) { setError(errorText(e)); }
  };
  const p = about ? graph.persons.get(about) : undefined, undated = s.years ? facts.filter((f) => !f.y).length : 0;
  const total = (data?.facts.length ?? 0) + (data?.missing ?? 0);
  return (
    <div className="page chart-page map-page" role="region" aria-label={t("Map")}>
      <PageBar title={t("Map")} onClose={onClose}>
        {has && <>
          <select value={s.who} onChange={(e) => change({ who: e.target.value as Who, years: null })} aria-label={t("Whose facts")}>{Object.entries(WHO).map(([k, l]) => <option key={k} value={k}>{say(l)}{k === "all" || k === "one" ? "" : "…"}</option>)}</select>
          {p && <button className="chart-who" onClick={() => setPicking(true)} title={t("Choose another person")}>{displayName(p)} ▾</button>}
          <select value={s.kind} onChange={(e) => change({ kind: e.target.value as MapKind | "" })} aria-label={t("Kind of facts")}>
            <option value="">{t("All facts")}</option>
            {Object.entries(MAP_KINDS).map(([k, l]) => <option key={k} value={k}>{say(l)}</option>)}
          </select>
          <label className="check" title={t("From where to where people moved, by their dated facts and the births of their children")}><input type="checkbox" checked={s.moves} onChange={(e) => change({ moves: e.target.checked })} />{" "}{t("Moves")}</label>
          <button onClick={() => viewRef.current?.fit(true)} title={t("Show where nearly everything happened (0)")}>{t("Show all")}</button>
          <button onClick={() => void save()} title={t("Save what the map shows now as an image")}>{t("Save image")}</button>
        </>}
      </PageBar>
      {error && <p className="error map-error" role="alert">{error}</p>}
      {!data ? !error && <div className="chart-wrap"><div className="chart-msg" role="status"><div className="spinner" />{t("Reading the places…")}</div></div>
        : !has ? (
          <div className="map-none">
            <h2>{data.missing ? t("None of your places are on the map yet") : t("There are no facts with a place yet")}</h2>
            {data.missing > 0 && <><p>{may.edit ? tn(data.missing, "{n} fact has a place, but the app doesn't know where those places are. It can find most of them for you.", "{n} facts have a place, but the app doesn't know where those places are. It can find most of them for you.") : tn(data.missing, "{n} fact has a place, but the app doesn't know where those places are.", "{n} facts have a place, but the app doesn't know where those places are.")}</p>{may.edit && <button className="primary" onClick={onLocate}>{t("Put places on the map")}</button>}</>}
          </div>
        ) : <>
          <div className="chart-wrap">
            <div className="chart" ref={host} role="application" aria-label={t("Map: drag to move, scroll to zoom, click a dot to see what happened there")} />
            {tools}
            {open && <Spot data={data} places={open} facts={now} graph={graph} onPerson={onPerson} onClose={shut} onApart={() => viewRef.current?.apart(open)} />}
            {!now.length && <div className="chart-note" role="status">{facts.length ? t("Nothing in these years") : t("No facts with a place on the map")}</div>}
          </div>
          <YearStrip facts={facts} value={s.years} onChange={(y) => change({ years: y })} />
          <div className="map-foot small muted">
            <span role="status">{s.moves ? undated > 0 ? t("{facts} shown, {moves} · {undated} without a year left out", { facts: tn(now.length, "{n} fact", "{n} facts"), moves: tn(movesNow.length, "{n} move", "{n} moves"), undated }) : t("{facts} shown, {moves}", { facts: tn(now.length, "{n} fact", "{n} facts"), moves: tn(movesNow.length, "{n} move", "{n} moves") }) : undated > 0 ? tn(now.length, "{n} fact shown · {undated} without a year left out", "{n} facts shown · {undated} without a year left out", { undated }) : tn(now.length, "{n} fact shown", "{n} facts shown")}</span>
            <span>{data.missing > 0 && <>{may.edit ? <button className="link" onClick={onLocate}>{t("{missing} of {total} facts", { missing: data.missing, total })}</button> : <>{t("{missing} of {total} facts", { missing: data.missing, total })}</>}{" "}{t("have a place that is not on the map yet ·")}</>}{t("Borders are today's. Outlines: Natural Earth")}</span>
          </div>
        </>}
      {picking && (
        <Dialog title={t("Whose facts?")} readOnly onClose={() => setPicking(false)} onSave={() => {}}>
          <PersonPicker graph={graph} picked={about} onPick={(id) => { setPicking(false); change({ person: id, years: null }); }} />
        </Dialog>
      )}
    </div>
  );
}

const PAGE = 100;
/** What happened at a dot. */
function Spot({ data, places, facts, graph, onPerson, onClose, onApart }: { data: MapFacts; places: number[]; facts: MapFact[]; graph: FamilyGraph; onPerson: (id: string) => void; onClose: () => void; onApart: () => void }) {
  const [only, setOnly] = useState<number>();
  const [shown, setShown] = useState(PAGE);
  useEffect(() => { setOnly(undefined); setShown(PAGE); }, [places]);
  const by = useMemo(() => { const m = new Map<number, MapFact[]>(places.map((p) => [p, []])); for (const f of facts) m.get(f.p)?.push(f); return [...m].filter(([, l]) => l.length).sort((a, b) => b[1].length - a[1].length); }, [places, facts]);
  const one = by.length === 1 ? by[0]![0] : only, place = one === undefined ? undefined : data.places[one]!;
  const rows = useMemo(() => by.filter(([p]) => one === undefined || p === one).flatMap(([, l]) => l).sort((a, b) => (a.s ?? 1e9) - (b.s ?? 1e9)), [by, one]);
  const first = by[0] && data.places[by[0][0]]!;
  // they can be told apart only when they are not all at one spot
  const spots = new Set(by.map(([p]) => `${data.places[p]!.lat},${data.places[p]!.long}`)).size;
  return (
    <aside className="map-spot" aria-label={t("What happened here")}>
      <div className="row">
        <h2>{place ? place.chain.split(", ")[0] : first ? t("{place} and nearby", { place: first.chain.split(", ")[0]! }) : t("Nothing in these years")}</h2>
        <button className="x" onClick={onClose} aria-label={t("Close")}>×</button>
      </div>
      {place && <p className="small muted">{place.chain.split(", ").slice(1).join(", ")}{place.rough && ` · ${t("only roughly here")}`} · <a href={osmLink(place.lat, place.long)} target="_blank" rel="noopener noreferrer">{t("openstreetmap.org")}</a></p>}
      {by.length > 1 && (
        <div className="map-places">
          <select value={only ?? ""} onChange={(e) => { setOnly(e.target.value === "" ? undefined : Number(e.target.value)); setShown(PAGE); }} aria-label={t("Place")}>
            <option value="">{t("All {n} places", { n: by.length })}</option>
            {by.map(([p, l]) => <option key={p} value={p}>{data.places[p]!.chain.split(", ").slice(0, 2).join(", ")} ({num(l.length)})</option>)}
          </select>
          {spots > 1 && <button onClick={onApart}>{t("Zoom in")}</button>}
        </div>
      )}
      <ul>
        {rows.slice(0, shown).map((f, i) => (
          <li key={i}>
            <span className="small muted">{f.date || t("No date")} · {data.labels[f.l]}{one === undefined && ` · ${data.places[f.p]!.chain.split(", ")[0]}`}</span>
            <span>{f.who.slice(0, 2).map((w, k) => { const q = graph.persons.get(data.people[w]!); return q && <span key={w}>{k > 0 && ` ${t("and", undefined, "between two names")} `}<button className="link" title={lifeYears(q)} onClick={() => onPerson(q.id)}>{displayName(q)}</button></span>; })}</span>
          </li>
        ))}
      </ul>
      {rows.length > shown && <button className="more" onClick={() => setShown(shown + PAGE * 2)}>{tn(rows.length - shown, "Show more ({n} left)", "Show more ({n} left)")}</button>}
    </aside>
  );
}
