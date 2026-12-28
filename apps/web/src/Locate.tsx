// Settings › Places not on the map: a checklist of countries whose lists of
// places can be downloaded and updated, and the spots found for the places of
// the tree, to approve in bulk or one by one. Each approval is one change
// with one undo; a "no" is kept with the tree.

import { countryName as nameOfCountry, locale, rich } from "./words";
import { count as num, decimal, say, tn, type Marked, t, msg } from "@atavus/model";
import { may } from "./me";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, errorText, onTreeChange, type MatchRow, type PlaceList, type PlaceLists, type PlaceMatches, type SpotRow } from "./api";
import { ToolPage } from "./Menus";
import { Kinds, More } from "./DataTools";
import { Dialog, Field } from "./editors";
import { PickSpot } from "./map/PickSpot";

const size = (kb: number) => (kb >= 1024 * 10 ? t("{size} MB", { size: Math.round(kb / 1024) }) : kb >= 1024 ? t("{n} MB", { n: decimal(kb / 1024) }) : t("{kb} KB", { kb }));
const day = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });
const PAGE = 100, TOWNS = "towns";
const countryName = (code: string) => { if (code === TOWNS) return t("Towns of the whole world"); return nameOfCountry(code); };

type Kind = "clear" | "check" | "several" | "around" | "none" | "no";
const TITLES: Record<Kind, Marked> = { clear: msg("Clear matches"), check: msg("To check"), several: msg("Several spots"), around: msg("Only roughly"), none: msg("Not found"), no: msg("You said no") };
const ABOUT: Partial<Record<Kind, Marked>> = {
  clear: msg("The name and everything around it fit, and there is only one such spot. About 1 in 100 may still be wrong."),
  check: msg("One spot was found, but something about it is less certain. Tick the ones that are right."),
  several: msg("More than one spot fits. Pick the right one, if you know it."),
  around: msg("The place itself is not in the list, but what it lies in is. Approving puts it there, marked as rough."),
  no: msg("Places you said are not at the spot suggested. They are not suggested again unless another spot turns up."),
};
const WHY: Record<string, Marked> = {
  spelling: msg("Spelled differently"), "shorter name": msg("Found without a part of the name"), nature: msg("Not somewhere people live, but it has the name"),
  "unknown area": msg("Something it lies in was not found"), "just outside": msg("Close by, but in another area now"), "country guessed": msg("Your tree doesn't say which country"), "no area": msg("Matched by its name alone"),
};
const kindWord = (s: SpotRow) => s.kind === "region" ? t("state or county") : s.kind === "area" ? t("area") : s.kind === "town" ? (s.people >= 5000 ? t("town, {people} people", { people: num(s.people) }) : t("town or village"))
  : s.kind === "farm" ? t("farm") : s.kind === "church" ? t("church") : s.kind !== "other" ? s.kind : s.cls === "T" ? t("hill or headland") : s.cls === "H" ? t("water") : s.cls === "S" ? t("building") : t("land");
const rowKind = (r: MatchRow): Kind => (r.no ? "no" : r.verdict);

/** only: just the lists of places, to download and update (Settings › Place lists). */
export function LocatePage({ only, onLists, onClose }: { only?: boolean; onLists?: () => void; onClose: () => void }) {
  const [lists, setLists] = useState<PlaceLists>();
  const [found, setFound] = useState<PlaceMatches>();
  const [kind, setKind] = useState<Kind>();
  const [error, setError] = useState<string>();
  const [version, setVersion] = useState(0);
  const again = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => onTreeChange(again), [again]);

  // the lists; looked at again and again while something is being downloaded
  const busy = !!lists?.job;
  useEffect(() => {
    let live = true, timer = 0;
    const look = async () => {
      try {
        const l = await api.placeLists();
        if (!live) return;
        setLists(l);
        if (l.job) timer = window.setTimeout(look, 600);
      } catch (e) { if (live) setError(errorText(e)); }
    };
    void look();
    return () => { live = false; clearTimeout(timer); };
  }, [version, busy]);

  // what they say: worked out by the server, which takes some seconds the first time
  const here = lists?.lists.filter((l) => l.date).map((l) => l.code + l.date).join();
  useEffect(() => {
    if (only || !here || busy) return;
    let live = true, timer = 0;
    const look = async () => {
      try {
        const m = await api.placeMatches();
        if (!live) return;
        setFound((old) => (m.ready || !old?.ready ? m : old));
        if (!m.ready) timer = window.setTimeout(look, 500);
      } catch (e) { if (live) setError(errorText(e)); }
    };
    void look();
    return () => { live = false; clearTimeout(timer); };
  }, [only, here, busy, version]);

  const rows = useMemo(() => (here && found?.ready ? found.rows : []), [found, here]);
  const by = useMemo(() => { const m = new Map<Kind, MatchRow[]>(); for (const r of rows) { const k = rowKind(r); (m.get(k) ?? m.set(k, []).get(k)!).push(r); } return m; }, [rows]);
  const shown = kind ?? (found?.ready ? (["clear", "check", "several", "around", "none", "no"] as const).find((k) => by.get(k)?.length) ?? "clear" : undefined);
  const setNo = async (r: MatchRow, no: boolean) => {
    setError(undefined);
    try {
      await api.mark("notThere", r.id, no ? r.key : null);
      setFound((f) => f?.ready ? { ...f, rows: f.rows.map((x) => { if (x.id !== r.id) return x; const { no: _, ...rest } = x; return no ? { ...rest, no: true } : rest; }) } : f);
    } catch (e) { setError(errorText(e)); }
  };
  const kinds = (ks: Kind[]) => ks.map((k) => ({ id: k, label: say(TITLES[k]), count: by.get(k)?.length ?? 0 }));
  if (only) return (
    <ToolPage name="dt-page lo-page" label={t("Place lists")} onClose={onClose}>
      {error && <p className="error" role="alert">{error}</p>}
      {lists ? <Checklist lists={lists} onChange={again} /> : <div className="spinner" />}
    </ToolPage>
  );
  return (
    <ToolPage name="dt-page lo-page" label={t("Places not on the map")} onClose={onClose}>
      <div className="ck-top">
        <p>{t("Finds where the places in your tree are, using lists of places that you download once. All of it happens on this computer: nothing about your family is sent anywhere.")}</p>
        {found?.ready && here && <span className="muted">{t("{placed} of {n} places are on the map", { placed: found.placed, n: found.placed + rows.length })}</span>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {lists && !here ? <Checklist lists={lists} onChange={again} /> : !lists || !shown ? <Looking m={found} /> : (
        <Kinds groups={[{ title: t("To approve"), kinds: kinds(["clear", "check", "several", "around"]) }, { title: t("The rest"), kinds: kinds(by.get("no")?.length ? ["none", "no"] : ["none"]) }]} value={shown} onChange={(k) => setKind(k as Kind)}>
          {!found?.ready ? <Looking m={found} />
            : <Approve key={shown} kind={shown} rows={by.get(shown) ?? []} onNo={setNo} onLists={() => onLists?.()} />}
        </Kinds>
      )}
    </ToolPage>
  );
}

const Looking = ({ m }: { m?: PlaceMatches }) => (
  <div className="lo-wait"><div className="spinner" />{m && !m.ready && <p className="muted" role="status">{t("Looking for your places in the lists… {done} of {total} done", { done: m.done, total: m.total })}</p>}</div>
);

// ---------------------------------------------------------------- the checklist

function Checklist({ lists: s, onChange }: { lists: PlaceLists; onChange: () => void }) {
  const [on, setOn] = useState<Set<string>>();
  const [q, setQ] = useState("");
  const [error, setError] = useState<string>();
  const [removing, setRemoving] = useState<PlaceList>();
  const [source, setSource] = useState<string>();
  const [loading, setLoading] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const [mine, others] = useMemo(() => {
    const sorted = [...s.lists].sort((a, b) => Number(b.code === TOWNS) - Number(a.code === TOWNS) || b.places - a.places || b.maybe - a.maybe || countryName(a.code).localeCompare(countryName(b.code)));
    const inTree = (l: PlaceList) => l.code === TOWNS || l.places > 0 || l.maybe > 0 || !!l.date;
    return [sorted.filter(inTree), sorted.filter((l) => !inTree(l))];
  }, [s.lists]);
  // the countries of the tree are ticked to begin with
  const ticked = on ?? new Set(s.lists.filter((l) => l.code === TOWNS || l.places > 0).map((l) => l.code));
  const get = s.lists.filter((l) => ticked.has(l.code) && !l.date);
  const words = q.trim().toLowerCase(), hits = words ? others.filter((l) => countryName(l.code).toLowerCase().includes(words) || l.code.toLowerCase() === words) : [];
  const act = async (fn: () => Promise<unknown>) => { setError(undefined); try { await fn(); } catch (e) { setError(errorText(e)); } onChange(); };
  const tick = (code: string, yes: boolean) => { const n = new Set(ticked); if (yes) n.add(code); else n.delete(code); setOn(n); };
  const { job, last } = s, failed = new Map(last?.failed.map((f) => [f.code, f.error]));
  const line = (l: PlaceList) => (
    <li key={l.code}>
      <input type="checkbox" id={`lo-${l.code}`} checked={!!l.date || (may.own && ticked.has(l.code))} disabled={!!l.date || !may.own} onChange={(e) => tick(l.code, e.target.checked)} />
      <label className="ck-main" htmlFor={`lo-${l.code}`}>
        <span>{countryName(l.code)}</span>
        <span className="small muted">{l.code === TOWNS ? t("Used for countries whose own list you don't have. Finds towns, not farms or parishes.")
          : [l.places > 0 && tn(l.places, "{n} place in your tree", "{n} places in your tree"), l.maybe > 0 && t("{maybe} more may be here, in a country that is no more", { maybe: l.maybe })].filter(Boolean).join(" · ") || t("Not in your tree")}</span>
        {failed.has(l.code) && job?.code !== l.code && <span className="small warn">{failed.get(l.code)}</span>}
      </label>
      <span className="lo-state">{job?.code === l.code ? <Progress job={job} /> : l.date ? <>{t("From {date}", { date: day(l.date) })}</> : <span className="muted">{size(l.kb)}</span>}</span>
      {l.date && may.own ? <button className="link" disabled={job?.code === l.code} aria-label={t("Remove the list for {name}", { name: countryName(l.code) })} onClick={() => setRemoving(l)}>{t("Remove")}</button> : <span className="lo-gap" />}
    </li>
  );
  const anyHere = s.lists.some((l) => l.date);
  return (
    <>
      <h2>{t("Countries")}</h2>
      <p className="muted">{t("Tick the countries you want. The lists are only used to find places: you can remove them afterwards, and the places keep their positions.")}</p>
      <div className="cl-bar">
        <span role="status">{job ? (job.step === "unpack" ? job.left ? t("Unpacking {name}, {left} more to go", { name: countryName(job.code), left: job.left }) : t("Unpacking {name}", { name: countryName(job.code) }) : job.left ? t("Downloading {name}, {left} more to go", { name: countryName(job.code), left: job.left }) : t("Downloading {name}", { name: countryName(job.code) })) : last ? outcome(last) : ""}</span>
        <span className="dt-acts">
          {!may.own ? <span className="muted">{t("Only an owner can download, update and remove lists.")}</span> : job ? <button onClick={() => void act(api.cancelLists)}>{t("Stop")}</button> : <>
            <button disabled={!anyHere} onClick={() => void act(api.updateLists)}>{t("Update the lists")}</button>
            <button className="primary" disabled={!get.length} onClick={() => void act(() => api.downloadLists(get.map((l) => l.code)))}>{get.length ? tn(get.length, "Download {n} list ({size})", "Download {n} lists ({size})", { size: size(get.reduce((n, l) => n + l.kb, 0)) }) : t("Download")}</button>
          </>}
        </span>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="ck-list dt-rows lo-lists">{mine.map(line)}</ul>
      <div className="dt-tools"><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Find another country")} aria-label={t("Find another country")} /></div>
      {words && (hits.length ? <ul className="ck-list dt-rows lo-lists">{hits.map(line)}</ul> : <p className="muted">{t("No other country with that name.")}</p>)}
      {others.some((l) => ticked.has(l.code)) && !words && <p className="muted">{t("Also ticked: {list}", { list: others.filter((l) => ticked.has(l.code)).map((l) => countryName(l.code)).join(", ") })}</p>}
      <p className="small muted">
        {rich("The lists come from <a>GeoNames</a>, free to use under <b>CC BY 4.0</b>.", { a: (s) => <a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">{s}</a>, b: (s) => <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">{s}</a> })}
        {" "}{s.ownSource ? <>{t("They are downloaded from {source}.", { source: s.source })}</> : null} {may.own && <><button className="link" onClick={() => setSource(s.ownSource ? s.source : "")}>{t("Another address…")}</button> · <button className="link" disabled={loading} onClick={() => file.current?.click()}>{loading ? t("Loading…") : t("Load a file you already have…")}</button></>}
      </p>
      <input ref={file} type="file" accept=".zip,.txt" hidden aria-label={t("A list from GeoNames")} onChange={(e) => {
        const f = e.target.files?.[0]; e.target.value = "";
        if (f) { setLoading(true); void act(() => api.loadList(f)).finally(() => setLoading(false)); }
      }} />
      {removing && (
        <Dialog title={t("Remove the list for {name}?", { name: countryName(removing.code) })} saveLabel={t("Remove")} onClose={() => setRemoving(undefined)} onSave={async () => { await api.removeList(removing.code); setRemoving(undefined); onChange(); }}>
          <p>{t("Places you have put on the map stay there. You can download the list again ({size}).", { size: size(removing.kb) })}</p>
        </Dialog>
      )}
      {source !== undefined && (
        <Dialog title={t("Where the lists are downloaded from")} onClose={() => setSource(undefined)} onSave={async () => { await api.listSource(source.trim() || null); setSource(undefined); onChange(); }}>
          <Field label={t("Web address")} hint={t("A folder with files named as at GeoNames: NO.zip, US.zip, cities500.zip. Leave it empty to use GeoNames itself.")}><input type="url" value={source} placeholder="https://" onChange={(e) => setSource(e.target.value)} spellCheck={false} /></Field>
        </Dialog>
      )}
    </>
  );
}
const outcome = (l: NonNullable<PlaceLists["last"]>) => [
  l.added.length && tn(l.added.length, "{n} list downloaded", "{n} lists downloaded"), l.same.length && t("{n} already up to date", { n: l.same.length }), l.failed.length && t("{n} failed", { n: l.failed.length }), l.cancelled && "stopped",
].filter(Boolean).join(", ").replace(/^s/, "S");
const Progress = ({ job }: { job: NonNullable<PlaceLists["job"]> }) => job.step === "unpack" ? <>{t("Unpacking…")}</> : <><progress value={job.got} max={job.total || 1} /> {Math.min(100, Math.round((100 * job.got) / (job.total || 1)))}%</>;

// ---------------------------------------------------------------- approving

const Spot = ({ s, children }: { s: SpotRow; children?: ReactNode }) => (
  <span className="lo-spot">
    <span>{children}{s.name} <span className="muted">{kindWord(s)}</span></span>
    <span className="small muted">{s.within && `${s.within} · `}<a href={`https://www.openstreetmap.org/?mlat=${s.lat}&mlon=${s.long}#map=12/${s.lat}/${s.long}`} target="_blank" rel="noopener noreferrer" title={t("Shows the spot at openstreetmap.org")}>{t("see it on a map")}</a></span>
  </span>
);

function Approve({ kind, rows, onNo, onLists }: { kind: Kind; rows: MatchRow[]; onNo: (r: MatchRow, no: boolean) => Promise<void>; onLists: () => void }) {
  const [q, setQ] = useState("");
  const [country, setCountry] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // clear ones are ticked from the start, so what is kept is what was changed by hand
  const start = kind === "clear";
  const [flipped, setFlipped] = useState(new Set<string>());
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [pointing, setPointing] = useState<MatchRow>();
  const several = kind === "several", choose = kind === "clear" || kind === "check" || kind === "around";
  const isOn = (r: MatchRow) => (several ? picked[r.id] !== undefined : flipped.has(r.id) !== start);
  const countries = useMemo(() => { const m = new Map<string, number>(); for (const r of rows) m.set(r.country ?? "", (m.get(r.country ?? "") ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); }, [rows]);
  useEffect(() => { if (country && !countries.some(([c]) => (c || "-") === country)) setCountry(""); }, [countries, country]);
  const dq = useDeferredValue(q);
  const seen = useMemo(() => {
    const words = dq.toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => (!country || (r.country ?? "-") === country) && (!words.length || words.every((w) => r.chain.toLowerCase().includes(w))));
  }, [rows, dq, country]);
  // only what is in sight can be acted on
  const chosen = seen.filter(isOn);
  const approve = async (list: MatchRow[]) => {
    setBusy(true); setError(undefined);
    try {
      await api.edit({ cmd: "places.locate", sets: list.map((r) => { const s = r.spots[picked[r.id] ?? 0]!; return { placeId: r.id, lat: s.lat, long: s.long, ...(r.verdict === "around" && { approx: true }) }; }) });
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const all = (yes: boolean) => { const n = new Set(flipped); for (const r of seen) if (yes === start) n.delete(r.id); else n.add(r.id); setFlipped(n); };
  const thin = kind === "none" && rows.some((r) => r.only);
  return (
    <>
      <h2>{say(TITLES[kind])}</h2>
      {ABOUT[kind] && <p className="muted">{say(ABOUT[kind])}</p>}
      {thin && <p className="muted">{rich("For some countries only a list of towns was looked through, or none. <a>Download their own lists</a> to find more.", { a: (s) => <button className="link" onClick={onLists}>{s}</button> })}</p>}
      {!rows.length ? <p>{kind === "clear" ? t("None left. Look at the other kinds on the left.") : t("None.")}</p> : <>
        <div className="dt-tools">
          <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} placeholder={t("Name of a place")} aria-label={t("Filter")} />
          {countries.length > 1 && (
            <select value={country} onChange={(e) => { setCountry(e.target.value); setShown(PAGE); }} aria-label={t("Country")}>
              <option value="">{t("All countries")}</option>
              {countries.map(([c, n]) => <option key={c} value={c || "-"}>{c ? countryName(c) : t("No country given")} ({num(n)})</option>)}
            </select>
          )}
        </div>
        {(choose || several) && (
          <div className="cl-bar">
            {choose ? <label className="rm-check"><input type="checkbox" checked={seen.length > 0 && chosen.length === seen.length} onChange={(e) => all(e.target.checked)} />{" "}{t("All {n}", { n: seen.length })}</label> : <span className="muted">{tn(seen.length, "{n} place", "{n} places")}</span>}
            <span className="dt-acts"><button className="primary" disabled={!chosen.length || busy} onClick={() => void approve(chosen)}>{busy ? t("Saving…") : chosen.length ? tn(chosen.length, "Put {n} place on the map", "Put {n} places on the map") : t("Put on the map")}</button></span>
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <ul className="ck-list dt-rows">
          {seen.slice(0, shown).map((r) => (
            <li key={r.id}>
              {choose && <input type="checkbox" checked={isOn(r)} aria-label={t("Tick {chain}", { chain: r.chain })} onChange={() => { const n = new Set(flipped); if (!n.delete(r.id)) n.add(r.id); setFlipped(n); }} />}
              <div className="ck-main">
                <span>{r.chain} <span className="muted lo-facts">{tn(r.events, "{n} fact", "{n} facts")}</span></span>
                {(r.why || r.part || r.only) && <span className="small muted">{[r.why && WHY[r.why], r.part && (r.verdict === "around" ? t("Named after the place shown") : t("A holding or house there")), r.only === "nothing" ? t("No list for this country yet") : r.only === "towns" && kind !== "clear" && t("Only the list of towns was looked through")].filter(Boolean).join(" · ")}</span>}
                {several && <div className="lo-pick" role="radiogroup" aria-label={r.chain}>{r.spots.map((s, i) => <label key={i} className="rm-check"><input type="radio" name={`spot-${r.id}`} checked={picked[r.id] === i} onChange={() => setPicked({ ...picked, [r.id]: i })} /><Spot s={s} /></label>)}</div>}
              </div>
              {(choose || kind === "no") && r.spots[0] && <div className="dt-place"><Spot s={r.spots[0]} /></div>}
              {kind === "no" ? <button className="link" onClick={() => void onNo(r, false)}>{t("Suggest again")}</button> : r.key && <button className="link" title={t("Don't suggest this again")} onClick={() => void onNo(r, true)}>{several ? t("None of these") : t("Not there")}</button>}
              {kind !== "clear" && <button className="link" title={t("Click on the map where it is")} onClick={() => setPointing(r)}>{t("Point it out…")}</button>}
            </li>
          ))}
        </ul>
        <More total={seen.length} shown={shown} onMore={() => setShown(shown + PAGE * 2)} />
      </>}
      {pointing && <PickSpot name={pointing.chain.split(", ")[0]!} chain={pointing.chain} at={pointing.no ? undefined : pointing.spots[0]} onClose={() => setPointing(undefined)}
        onPick={async (p, rough) => { await api.edit({ cmd: "places.locate", sets: [{ placeId: pointing.id, ...p, ...(rough && { approx: true }) }] }); }} />}
    </>
  );
}
