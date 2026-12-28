// What is picked for a chapter: photos with their captions, and people.

import { rich } from "../words";
import { useEffect, useMemo, useState } from "react";
import { t, tn, compareText, displayName, years, type Chapter, type FamilyGraph, type MediaSummary } from "@atavus/model";
import { MOST_PEOPLE, MOST_PHOTOS } from "@atavus/layout/book";
import { api, errorText } from "../api";
import { Dialog, Field } from "../editors";
import { isPicture } from "../parts";
import { mediaThumbUrl } from "../PhotoViewer";
import { PersonPicker } from "../Relatives";

type Photos = NonNullable<Chapter["photos"]>;
const swap = <T,>(list: T[], i: number, by: number) => { const l = [...list], [x] = l.splice(i, 1); l.splice(i + by, 0, x!); return l; };
/** Photos shown at a time. */
const PAGE = 120;

function Order({ i, of, what, onMove, onRemove }: { i: number; of: number; what: string; onMove: (by: number) => void; onRemove: () => void }) {
  return (
    <span className="book-order">
      <button onClick={() => onMove(-1)} disabled={!i} title={t("Earlier")} aria-label={t("Move {what} up", { what })}>↑</button>
      <button onClick={() => onMove(1)} disabled={i === of - 1} title={t("Later")} aria-label={t("Move {what} down", { what })}>↓</button>
      <button onClick={onRemove} title={t("Take out")} aria-label={t("Take out {what}", { what })}>×</button>
    </span>
  );
}

export function ChapterPhotos({ photos, captions, graph, start, onChange }: { photos: Photos; captions: boolean; graph: FamilyGraph; start?: string; onChange: (p: Photos, step: string) => void }) {
  const [picking, setPicking] = useState(false);
  return (
    <>
      {photos.length > 0 && <ul className="book-picks">{photos.map((p, i) => (
        <li key={`${p.id} ${i}`}>
          <img src={mediaThumbUrl(p.id, 128)} alt="" loading="lazy" />
          {captions ? <input value={p.caption ?? ""} maxLength={500} placeholder={t("Caption from the tree")} aria-label={t("Caption of photo {n}", { n: i + 1 })} onChange={(e) => onChange(photos.map((x, j) => (j === i ? { id: x.id, ...(e.target.value && { caption: e.target.value }) } : x)), `caption ${i}`)} /> : <span className="grow" />}
          <Order i={i} of={photos.length} what={t("photo {n}", { n: i + 1 })} onMove={(by) => onChange(swap(photos, i, by), "")} onRemove={() => onChange(photos.filter((_, j) => j !== i), "")} />
        </li>
      ))}</ul>}
      <button onClick={() => setPicking(true)} disabled={photos.length >= MOST_PHOTOS}>{photos.length ? t("Add photos…") : t("Pick photos…")}</button>
      {picking && <PhotoPicker title={t("Pick photos")} graph={graph} start={start} had={photos.map((p) => p.id)} most={MOST_PHOTOS - photos.length} onClose={() => setPicking(false)} onPick={(ids) => onChange([...photos, ...ids.map((id) => ({ id }))], "")} />}
    </>
  );
}

export function ChapterPeople({ people, graph, title = t("Whose portrait?"), sorted, onChange }: { people: string[]; graph: FamilyGraph; title?: string; /** They are put in order by the app. */ sorted?: boolean; onChange: (p: string[]) => void }) {
  const [picking, setPicking] = useState(false);
  const name = (id: string) => { const p = graph.persons.get(id); return p ? displayName(p) : t("No longer in the tree"); };
  return (
    <>
      {people.length > 0 && <ul className="book-picks">{people.map((id, i) => (
        <li key={id}><span className="grow">{name(id)} <span className="muted small">{graph.persons.has(id) ? years(graph.persons.get(id)!) : ""}</span></span>
          {sorted ? people.length > 1 && <span className="book-order"><button type="button" onClick={() => onChange(people.filter((x) => x !== id))} aria-label={t("Take out {name}", { name: name(id) })} title={t("Take out")}>×</button></span> : <Order i={i} of={people.length} what={name(id)} onMove={(by) => onChange(swap(people, i, by))} onRemove={() => onChange(people.filter((x) => x !== id))} />}</li>
      ))}</ul>}
      <button type="button" onClick={() => setPicking(true)} disabled={people.length >= MOST_PEOPLE}>{people.length ? t("Add someone…") : t("Pick people…")}</button>
      {picking && (
        <Dialog title={title} readOnly onClose={() => setPicking(false)} onSave={() => {}}>
          <PersonPicker graph={graph} onPick={(id) => { setPicking(false); if (!people.includes(id)) onChange([...people, id]); }} />
        </Dialog>
      )}
    </>
  );
}

/** Photos of someone, or any in the tree by title. one: the first one clicked is taken. */
export function PhotoPicker({ title, graph, start, had = [], most = 1, one, onPick, onClose }: {
  title: string; graph: FamilyGraph; start?: string; /** Already there: marked, and not offered twice. */ had?: string[]; most?: number; one?: true; onPick: (ids: string[]) => void; onClose: () => void;
}) {
  const [from, setFrom] = useState<"person" | "all">(start ? "person" : "all");
  const [who, setWho] = useState(start && graph.persons.has(start) ? start : undefined);
  const [ofPerson, setOfPerson] = useState<{ of: string; list: { id: string; title?: string; date?: string }[] }>();
  const [all, setAll] = useState<MediaSummary[]>();
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    if (from === "person" && who) api.person(who).then((p) => live && setOfPerson({ of: who, list: p.media.filter(isPicture) })).catch((e) => live && setError(errorText(e)));
    if (from === "all" && !all) api.mediaList().then((l) => live && setAll(l.filter((m) => m.hasFile && isPicture(m)).sort((a, b) => compareText(a.title ?? a.file, b.title ?? b.file)))).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [from, who, all]);
  useEffect(() => setShown(PAGE), [from, who, q]);
  const found = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return all?.filter((m) => words.every((w) => `${m.title ?? ""} ${m.file} ${m.date ?? ""}`.toLowerCase().includes(w)));
  }, [all, q]);
  const list = from === "all" ? found : who ? (ofPerson?.of === who ? ofPerson.list : undefined) : [];
  const taken = new Set(had);
  const click = (id: string) => {
    if (one) { onPick([id]); return; }
    setPicked((l) => (l.includes(id) ? l.filter((x) => x !== id) : l.length < most ? [...l, id] : l));
  };
  return (
    <Dialog title={title} wide readOnly={one} saveLabel={picked.length ? tn(picked.length, "Add {n} photo", "Add {n} photos") : t("Add")} onClose={onClose} onSave={() => onPick(picked)}>
      <div className="seg" role="tablist">
        <button type="button" role="tab" aria-selected={from === "person"} className={from === "person" ? "on" : ""} onClick={() => setFrom("person")}>{t("Photos of someone")}</button>
        <button type="button" role="tab" aria-selected={from === "all"} className={from === "all" ? "on" : ""} onClick={() => setFrom("all")}>{t("All photos")}</button>
      </div>
      {from === "person" ? <>
        <PersonPicker graph={graph} picked={who} onPick={setWho} label={who ? t("Someone else") : t("Whose photos")} autoFocus={false} />
        {who && <p>{rich("Photos of {name}", { name: <strong>{displayName(graph.persons.get(who)!)}</strong> })}</p>}
      </> : <Field label={t("Title, file name or date")}><input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></Field>}
      {error && <p className="error" role="alert">{error}</p>}
      {!list && !error && <div className="spinner" />}
      {list && !list.length && (who || from === "all") && <p className="muted">{t("No photos found.")}</p>}
      <div className="book-photos">{list?.slice(0, shown).map((m) => {
        const n = picked.indexOf(m.id);
        return (
          <button type="button" key={m.id} className={`${n >= 0 || (one && taken.has(m.id)) ? "on" : ""}${!one && taken.has(m.id) ? " had" : ""}`} disabled={!one && taken.has(m.id)} aria-pressed={n >= 0} onClick={() => click(m.id)} title={!one && taken.has(m.id) ? t("Already in this chapter") : [m.title, m.date].filter(Boolean).join(", ")}>
            <img src={mediaThumbUrl(m)} alt={m.title ?? t("Photo")} loading="lazy" />{n >= 0 && <span className="n">{n + 1}</span>}
          </button>
        );
      })}</div>
      {list && list.length > shown && <button type="button" onClick={() => setShown(shown + PAGE * 2)}>{tn(list.length - shown, "Show more ({n} left)", "Show more ({n} left)")}</button>}
      <p className="muted small">{t("New photos are added on a person's page, and can then be picked here.")}</p>
    </Dialog>
  );
}
