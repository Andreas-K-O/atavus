// The Places page (Lists › Places): the place hierarchy as a tree you can
// open, a filter, and one place at a time with its facts, the places inside it
// and places elsewhere with the same name (likely duplicates, to merge). Edit
// a place's name, kind, coordinates, other names and what it lies in; merge it
// into another place; remove it when no fact uses it.

import { rich } from "./words";
import { PageBar } from "./Menus";
import { may } from "./me";
import { PickSpot } from "./map/PickSpot";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { lower, placeKind, toKeep, inEnglish, say, t, tn, compareText, PLACE_TYPES, type PlaceDetail, type PlaceSummary } from "@atavus/model";
import { api, errorText, onTreeChange } from "./api";
import { DateField, Dialog, Field, PlaceSearch } from "./editors";
import { SamePlacesDialog } from "./Cleanup";
import { PrivateCheck, PrivateTag } from "./Private";
import { RichNote } from "./RichNote";
import { RecordSources } from "./Sources";

type Index = { byId: Map<string, PlaceSummary>; kids: Map<string, PlaceSummary[]>; roots: PlaceSummary[] };

function buildIndex(list: PlaceSummary[]): Index {
  const byId = new Map(list.map((p) => [p.id, p]));
  const kids = new Map<string, PlaceSummary[]>();
  const roots: PlaceSummary[] = [];
  for (const p of list) {
    if (p.parentId && byId.has(p.parentId)) {
      const k = kids.get(p.parentId);
      if (k) k.push(p); else kids.set(p.parentId, [p]);
    } else roots.push(p);
  }
  const byName = (a: PlaceSummary, b: PlaceSummary) => compareText(a.name, b.name);
  roots.sort(byName);
  for (const k of kids.values()) k.sort(byName);
  return { byId, kids, roots };
}

function chainOf(ix: Index, id: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let p = ix.byId.get(id); p && !seen.has(p.id); p = p.parentId ? ix.byId.get(p.parentId) : undefined) { seen.add(p.id); out.push(p.name); }
  return out;
}
const total = (ix: Index, p: PlaceSummary): number => p.events + (ix.kids.get(p.id) ?? []).reduce((n, k) => n + total(ix, k), 0);

// ---------------------------------------------------------------- the page

export function PlacesPage({ start, onClose, onPerson, onReport }: { /** The place to open with. */ start?: string; onClose: () => void; onPerson: (id: string) => void; /** The place report. */ onReport: (id: string) => void }) {
  const [list, setList] = useState<PlaceSummary[]>();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string>();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<PlaceDetail>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState<"edit" | "merge" | "same" | { mergeFrom: string }>();

  useEffect(() => onTreeChange(() => setAttempt((a) => a + 1)), []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".dialog")) onClose(); };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose]);
  useEffect(() => { void api.placeList().then(setList).catch((e) => setError(errorText(e))); }, [attempt]);
  useEffect(() => {
    if (!sel) { setDetail(undefined); return; }
    let live = true;
    void api.place(sel).then((d) => live && setDetail(d)).catch(() => live && (setSel(undefined), setDetail(undefined)));
    return () => { live = false; };
  }, [sel, attempt]);

  const ix = useMemo(() => {
    const x = buildIndex(list ?? []);
    // the top level busiest first: the countries the family lived in before odd one-offs
    const sizes = new Map(x.roots.map((p) => [p.id, total(x, p)]));
    x.roots.sort((a, b) => sizes.get(b.id)! - sizes.get(a.id)! || compareText(a.name, b.name));
    return x;
  }, [list]);
  const choose = (id: string) => {
    setSel(id);
    // open the way down to it
    setOpen((o) => { const n = new Set(o); for (let p = ix.byId.get(id); p?.parentId; p = ix.byId.get(p.parentId)) n.add(p.parentId); return n; });
  };
  const began = useRef(false);
  useEffect(() => { if (start && list && !began.current) { began.current = true; choose(start); } }, [start, list]);
  const hits = useMemo(() => {
    const words = q.toLowerCase().split(/[\s,]+/).filter(Boolean);
    if (!words.length || !list) return undefined;
    const first = words[0]!;
    return list.map((p) => ({ p, chain: chainOf(ix, p.id).join(", ") }))
      .filter((x) => words.every((w) => x.chain.toLowerCase().includes(w)))
      .sort((a, b) => Number(!a.p.name.toLowerCase().startsWith(first)) - Number(!b.p.name.toLowerCase().startsWith(first)) || a.chain.length - b.chain.length)
      .slice(0, 300);
  }, [q, list, ix]);
  // places elsewhere with the same name and kind: likely the same place imported twice
  const sameName = useMemo(() => {
    if (!detail || !list) return [];
    const n = detail.name.trim().toLowerCase();
    return list.filter((p) => p.id !== detail.id && p.name.trim().toLowerCase() === n && (p.type ?? "") === (detail.type ?? ""))
      .map((p) => ({ p, chain: chainOf(ix, p.id).join(", ") }));
  }, [detail, list, ix]);
  const crumbs = useMemo(() => {
    const out: PlaceSummary[] = [];
    const seen = new Set<string>();
    for (let p = detail ? ix.byId.get(ix.byId.get(detail.id)?.parentId ?? "") : undefined; p && !seen.has(p.id); p = p.parentId ? ix.byId.get(p.parentId) : undefined) { seen.add(p.id); out.unshift(p); }
    return out;
  }, [detail, ix]);
  const unused = useMemo(() => list?.filter((p) => !p.events && !p.inside).length ?? 0, [list]);
  const noGeo = useMemo(() => list?.filter((p) => !p.geo).length ?? 0, [list]);

  const row = (p: PlaceSummary, depth: number): ReactNode => {
    const kids = ix.kids.get(p.id);
    const isOpen = open.has(p.id);
    return (
      <li key={p.id}>
        <div className={`pl-row${sel === p.id ? " on" : ""}`} style={{ paddingLeft: 6 + depth * 16 }}>
          <button className="pl-twist" aria-label={isOpen ? t("Close") : t("Open")} disabled={!kids}
            onClick={() => setOpen((o) => { const n = new Set(o); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; })}>
            {kids ? (isOpen ? "▾" : "▸") : ""}
          </button>
          <button className="pl-name" onClick={() => setSel(p.id)}>
            {p.name}{p.type && <span className="muted small"> {lower(placeKind(p.type))}</span>}<PrivateTag on={p.private} />
          </button>
          <span className="pl-count" title={t("Facts here and in places inside")}>{total(ix, p) || ""}</span>
        </div>
        {kids && isOpen && <ul>{kids.map((k) => row(k, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <div className="page places-page" role="region" aria-label={t("Places")}>
      <PageBar title={t("Places")} onClose={onClose} />
      <div className="sp-cols">
        <div className="sp-list">
          <div className="sp-search">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Filter {n} places", { n: list ? list.length : "" })} aria-label={t("Filter places")} />
            {may.edit && <button className="link pl-same" onClick={() => setDialog("same")}>{t("Merge doubled places…")}</button>}
            <span className="muted small">{!list ? t("Loading…") : hits ? (hits.length === 300 ? t("First 300 found") : t("{n} found", { n: hits.length })) : t("{n} at the top · {unused} unused · {missing} without coordinates", { n: ix.roots.length, unused, missing: noGeo })}</span>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          {hits ? (
            <ul className="pl-hits">
              {hits.map(({ p, chain }) => (
                <li key={p.id}><button className={`sp-row${sel === p.id ? " on" : ""}`} onClick={() => choose(p.id)}>
                  <span className="sp-title">{p.name}{p.type && <span className="muted small"> {lower(placeKind(p.type))}</span>}<PrivateTag on={p.private} /></span>
                  <span className="muted small">{chain.split(", ").slice(1).join(", ") || "\u00a0"}</span>
                  <span className="sp-count">{total(ix, p) || ""}</span>
                </button></li>
              ))}
            </ul>
          ) : <ul className="pl-tree">{ix.roots.map((p) => row(p, 0))}</ul>}
        </div>
        <div className="sp-detail">
          {!detail ? <p className="muted sp-empty">{list?.length ? t("Choose a place to see its facts and the places inside it.") : list ? t("No places yet. They come by themselves when you give a fact a place.") : ""}</p> : (
            <>
              <div className="pl-crumbs">
                {crumbs.map((p, i) => <span key={p.id}>{i > 0 && <span className="muted"> › </span>}<button className="link" onClick={() => choose(p.id)}>{p.name}</button></span>)}
              </div>
              <div className="sp-head">
                <h1>{detail.name}{detail.type && <span className="muted pl-type"> {placeKind(detail.type)}</span>}<PrivateTag on={detail.private} /></h1>
                <div className="pl-actions">
                  <button onClick={() => onReport(detail.id)} title={t("Everyone who was born, married, lived or died here, by year, to print or save")}>{t("Report…")}</button>
                  {may.edit && <>
                  <button onClick={() => setDialog("edit")}>{t("✎ Edit")}</button>
                  <button onClick={() => setDialog("merge")}>{t("Merge into…")}</button>
                  {detail.eventCount === 0 && <RemovePlace place={detail} onDone={() => setSel(detail.enclosedBy[0]?.placeId)} />}
                  </>}
                </div>
              </div>
              <dl className="facts">
                {detail.lat !== undefined && (
                  <><dt>{t("Coordinates")}</dt><dd>{detail.lat}, {detail.long}{detail.approx && ` (${t("roughly")})`} · <a href={`https://www.openstreetmap.org/?mlat=${detail.lat}&mlon=${detail.long}#map=13/${detail.lat}/${detail.long}`} target="_blank" rel="noopener noreferrer">{t("map")}</a></dd></>
                )}
                {detail.altNames.length > 0 && <><dt>{t("Other names")}</dt><dd>{detail.altNames.map((n) => [n.name, n.lang && `(${n.lang})`, n.date].filter(Boolean).join(" ")).join(" · ")}</dd></>}
                {detail.enclosedBy.length > 1 && <><dt>{t("Lies in")}</dt><dd>{detail.enclosedBy.map((l, i) => <div key={i}><button className="link" onClick={() => choose(l.placeId)}>{l.chain}</button>{l.date && <span className="muted"> · {l.date}</span>}</div>)}</dd></>}
                {detail.ref && <><dt>{t("Gramps ID")}</dt><dd><code>{detail.ref}</code></dd></>}
              </dl>
              {detail.notes.map((n) => <RichNote key={n.id} note={n} label={n.type} />)}
              <RecordSources key={detail.id} target={{ kind: "place", id: detail.id }} label={detail.name} sources={detail.sources} />

              {sameName.length > 0 && (
                <div className="pl-dupes">
                  <strong>{t("Same name elsewhere ({n})", { n: sameName.length })}</strong>
                  <span className="muted small">{t("Possibly the same place entered twice.")}</span>
                  <ul>{sameName.slice(0, 20).map(({ p, chain }) => (
                    <li key={p.id}>
                      <button className="link" onClick={() => choose(p.id)}>{chain}</button>
                      <span className="muted small"> · {tn(total(ix, p), "{n} fact", "{n} facts")}</span>
                      {may.edit && <button className="chip-link" onClick={() => setDialog({ mergeFrom: p.id })}>{t("Merge into this one")}</button>}
                    </li>
                  ))}</ul>
                </div>
              )}

              {detail.inside.length > 0 && (
                <>
                  <h2>{t("Places inside")}{" "}<span className="muted">({detail.inside.length})</span></h2>
                  <div className="pl-inside">
                    {detail.inside.map((k) => (
                      <button key={k.id} className="chip-quiet pl-chip" onClick={() => choose(k.id)}>{k.name}{k.events ? <span className="muted"> {k.events}</span> : null}</button>
                    ))}
                  </div>
                </>
              )}

              <h2>{t("Facts here")}{" "}<span className="muted">({detail.eventCount})</span></h2>
              {!detail.eventCount && <p className="muted">{t("No fact uses this place directly.")}</p>}
              <ul className="pl-events">
                {detail.events.map((e) => (
                  <li key={e.id}>
                    <span className="muted pl-date">{e.date || "—"}</span>
                    {e.personId ? <button className="link" onClick={() => onPerson(e.personId!)}>{e.label}</button> : <span>{e.label}</span>}
                  </li>
                ))}
              </ul>
              {detail.eventCount > detail.events.length && <p className="muted small">{t("And {n} more.", { n: detail.eventCount - detail.events.length })}</p>}
            </>
          )}
        </div>
      </div>
      {dialog === "same" && <SamePlacesDialog onClose={() => setDialog(undefined)} />}
      {dialog === "edit" && detail && <PlaceEditor place={detail} onClose={() => setDialog(undefined)} />}
      {dialog === "merge" && detail && <MergePlace from={detail} onClose={() => setDialog(undefined)} onMerged={(id) => choose(id)} />}
      {dialog && typeof dialog === "object" && detail && (
        <MergePlace from={{ id: dialog.mergeFrom, name: ix.byId.get(dialog.mergeFrom)?.name ?? "", chain: chainOf(ix, dialog.mergeFrom).join(", ") }}
          into={{ id: detail.id, chain: detail.chain }} onClose={() => setDialog(undefined)} onMerged={(id) => choose(id)} />
      )}
    </div>
  );
}

function RemovePlace({ place, onDone }: { place: PlaceDetail; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string>();
  if (!asking) return <button className="danger-quiet" onClick={() => setAsking(true)}>{t("Remove")}</button>;
  return (
    <span className="confirm">
      {place.inside.length ? tn(place.inside.length, "Remove it? The {n} place inside move up.", "Remove it? The {n} places inside move up.") : t("Remove it?")}{" "}
      <button className="danger" onClick={() => void api.edit({ cmd: "place.remove", placeId: place.id }).then(onDone, (e) => setError(errorText(e)))}>{t("Remove")}</button>
      <button onClick={() => setAsking(false)}>{t("No")}</button>
      {error && <span className="error" role="alert"> {error}</span>}
    </span>
  );
}

// ---------------------------------------------------------------- editing

interface LinkRow { place: { id: string; chain: string } | null; date: string }
interface NameRow { name: string; lang: string; date: string }

/** Name, kind, coordinates, other names and what the place lies in. */
export function PlaceEditor({ place, onClose }: { place: PlaceDetail; onClose: () => void }) {
  const [name, setName] = useState(place.name);
  const [type, setType] = useState(placeKind(place.type ?? ""));
  const [coords, setCoords] = useState(place.lat !== undefined ? `${place.lat}, ${place.long}` : "");
  const [names, setNames] = useState<NameRow[]>(place.altNames.map((n) => ({ name: n.name, lang: n.lang ?? "", date: n.date })));
  const [links, setLinks] = useState<LinkRow[]>(place.enclosedBy.map((l) => ({ place: { id: l.placeId, chain: l.chain }, date: l.date })));
  const [pointing, setPointing] = useState(false);
  const [priv, setPriv] = useState(!!place.private);
  const parsed = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(coords);

  const save = async () => {
    if (coords.trim() && !parsed) throw new Error(t("Coordinates: give latitude and longitude, like 60.39, 5.32"));
    await api.edit({
      cmd: "place.save", placeId: place.id, name, type: type === placeKind(place.type ?? "") ? place.type ?? "" : toKeep(PLACE_TYPES, type.trim()),
      lat: parsed ? Number(parsed[1]) : null, long: parsed ? Number(parsed[2]) : null,
      altNames: names.map((n) => ({ name: n.name, lang: n.lang, date: n.date })),
      enclosedBy: links.filter((l) => l.place).map((l) => ({ placeId: l.place!.id, date: l.date })),
      ...(priv !== !!place.private ? { private: priv } : {}),
    });
  };
  const setName_ = (i: number, p: Partial<NameRow>) => setNames((a) => a.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const setLink = (i: number, p: Partial<LinkRow>) => setLinks((a) => a.map((x, j) => (j === i ? { ...x, ...p } : x)));

  return (
    <Dialog title={t("Edit {name}", { name: place.name })} onClose={onClose} onSave={save} wide>
      <div className="grid2">
        <Field label={t("Name")}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t("Kind")}><input value={type} onChange={(e) => setType(e.target.value)} list="place-kinds" placeholder={t("Farm, parish, county…")} /></Field>
      </div>
      <datalist id="place-kinds">{PLACE_TYPES.map((k) => <option key={inEnglish(k)} value={say(k)} />)}</datalist>
      <Field label={t("Coordinates")} hint={coords.trim() && !parsed ? <span className="warn">{t("Write latitude, longitude: e.g. 60.39, 5.32")}</span> : t("Latitude, longitude in decimal degrees (copy them from a map)")}>
        <div className="row-inline"><input value={coords} onChange={(e) => setCoords(e.target.value)} placeholder="48.86, 2.35" /><button type="button" onClick={() => setPointing(true)}>{t("Point it out…")}</button></div>
      </Field>
      {pointing && <PickSpot name={name} chain={place.chain} roughly={false} at={parsed ? { lat: Number(parsed[1]), long: Number(parsed[2]) } : undefined} onClose={() => setPointing(false)} onPick={(p) => { setCoords(`${p.lat}, ${p.long}`); setPointing(false); }} />}

      <div className="field wide">
        <span className="field-label">{t("Lies in")}</span>
        {links.map((l, i) => (
          <div key={i} className="pl-link-row">
            <PlaceSearch label={i ? t("Or in") : t("Place")} chosen={l.place ?? undefined} onPick={(p) => setLink(i, { place: p })} wide />
            <DateField label={t("When")} value={l.date} onChange={(date) => setLink(i, { date })} />
            <button type="button" className="x" aria-label={t("Remove this link")} onClick={() => setLinks((a) => a.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <div><button type="button" className="link" onClick={() => setLinks((a) => [...a, { place: null, date: "" }])}>+ {links.length ? t("Another (e.g. after a border change)") : t("Add where it lies")}</button></div>
        {links.length > 1 && <span className="field-hint">{t("With dates, each one for its own years; the one without a date is shown in place names.")}</span>}
      </div>

      <div className="field wide">
        <span className="field-label">{t("Other names")}</span>
        {names.map((n, i) => (
          <div key={i} className="pl-name-row">
            <input value={n.name} onChange={(e) => setName_(i, { name: e.target.value })} placeholder={t("Name")} aria-label={t("Other name")} />
            <input value={n.lang} onChange={(e) => setName_(i, { lang: e.target.value })} placeholder={t("Language")} aria-label={t("Language")} className="short" />
            <input value={n.date} onChange={(e) => setName_(i, { date: e.target.value })} placeholder={t("When, e.g. bef 1918")} aria-label={t("When")} />
            <button type="button" className="x" aria-label={t("Remove this name")} onClick={() => setNames((a) => a.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
        <div><button type="button" className="link" onClick={() => setNames((a) => [...a, { name: "", lang: "", date: "" }])}>{t("+ Add an older or other-language name")}</button></div>
      </div>
      <PrivateCheck on={priv} onChange={setPriv}>{place.around ? t("Only shown to those who can edit the tree. Others see {place} instead.", { place: place.around }) : t("Only shown to those who can edit the tree. Others see the facts without a place.")}</PrivateCheck>
      {place.eventCount > 0 && <p className="muted small">{place.inside.length ? tn(place.eventCount, "Used by {n} fact and {inside} places inside: changes show for all of them.", "Used by {n} facts and {inside} places inside: changes show for all of them.", { inside: place.inside.length }) : tn(place.eventCount, "Used by {n} fact: changes show for all of them.", "Used by {n} facts: changes show for all of them.")}</p>}
    </Dialog>
  );
}

/** Merge one place into another: its facts and inner places move over. */
function MergePlace({ from, into: start, onClose, onMerged }: {
  from: { id: string; name: string; chain: string }; into?: { id: string; chain: string }; onClose: () => void; onMerged: (id: string) => void;
}) {
  const [into, setInto] = useState(start);
  const [deep, setDeep] = useState(true);
  return (
    <Dialog title={t("Merge {name}", { name: from.name })} saveLabel={t("Merge")} onClose={onClose} wide
      onSave={async () => {
        if (!into) throw new Error(t("Choose the place to merge it into."));
        await api.edit({ cmd: "place.merge", keepId: into.id, mergeId: from.id, deep });
        onMerged(into.id);
      }}>
      <p>{rich("Merge {chain} into:", { chain: <strong>{from.chain}</strong> })}</p>
      {start ? <p><strong>{start.chain}</strong></p> : <PlaceSearch label={t("Place to keep")} chosen={into} onPick={(p) => setInto(p ?? undefined)} wide />}
      <label className="check"><input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} />{" "}{t("Also merge places inside them that have the same name and kind")}</label>
      <p className="muted small">{t("Its facts and the places inside it move to the place you keep. Its name is kept as another name when it differs; coordinates and kind fill in where missing. One change: Undo brings it back.")}</p>
    </Dialog>
  );
}
