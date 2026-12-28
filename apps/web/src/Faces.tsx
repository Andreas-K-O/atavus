// Settings › Faces in photos: looking for faces, by hand or by itself, and what
// it leads to: portraits cut out around the face (many at once, one change),
// photos with several people to say who is who in, and photos on their side.
// Also what MyHeritage wrote down: who is where, and the photos portraits were cut from.

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { count as num, tn, say, type Marked, t, msg, displayName, type FaceRow, type FaceRows, type FamilyGraph, type LargerRow, type PortraitRow, type Room, type TagRow } from "@atavus/model";
import { api, errorText, onTreeChange, type FaceStatus } from "./api";
import { Kinds, More } from "./DataTools";
import { MediaEditor } from "./Media";
import { ToolPage } from "./Menus";
import { mediaThumbUrl } from "./PhotoViewer";

const PAGE = 60;
const photos = (n: number) => tn(n, "{n} photo", "{n} photos");
const ROOM: [Room, Marked][] = [["close", msg("Close")], ["normal", msg("Normal")], ["wide", msg("Wide")]];
type Kind = "tags" | "doubtful" | "larger" | "shown" | "others" | "several" | "turned";
type Rows = Awaited<ReturnType<typeof api.faceRows>>;

export function FacesPage({ graph, onClose, onPerson }: { graph: FamilyGraph; onClose: () => void; onPerson: (id: string) => void }) {
  const [s, setS] = useState<FaceStatus>();
  const [rows, setRows] = useState<Rows>();
  const [kind, setKind] = useState<Kind>();
  const [error, setError] = useState<string>();
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState<string>();
  const again = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => onTreeChange(again), [again]);
  // how it goes, again and again while it goes
  const running = !!s?.run;
  useEffect(() => {
    let live = true, timer = 0;
    const look = async () => {
      try {
        const now = await api.faces();
        if (!live) return;
        setS(now);
        if (now.run) timer = window.setTimeout(look, 700);
      } catch (e) { if (live) setError(errorText(e)); }
    };
    void look();
    return () => { live = false; clearTimeout(timer); };
  }, [version, running]);
  // what there is already can be used meanwhile; the lists are read again now and then
  const { counts } = s ?? {}, room = s?.options.room, step = s && Math.floor(s.looked / 250);
  useEffect(() => {
    if (!counts) return;
    let live = true;
    void api.faceRows().then((r) => live && setRows(r)).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [version, running, room, step]);
  const act = async (fn: () => Promise<unknown>) => { setError(undefined); try { await fn(); } catch (e) { setError(errorText(e)); } again(); };

  const left = s ? s.pictures - s.looked : 0, c = counts;
  // from MyHeritage: only there when there is something
  const theirs: [Kind, string, number][] = c ? ([["tags", t("Tagged in MyHeritage"), c.tags], ["larger", t("Larger photo for the box"), c.larger], ["doubtful", t("Tags to look at"), c.doubtful]] as [Kind, string, number][]).filter((k) => k[2] || k[0] === kind) : [];
  const kinds: [Kind, string, number][] = !c || !s?.looked ? [] : [["shown", t("Shown in the tree"), c.shown], ["others", t("Their other photos"), c.portraits - c.shown], ["several", t("Who is who"), c.several], ["turned", t("On their side"), c.turned]];
  const at = kind ?? [...theirs, ...kinds].find((k) => k[2])?.[0] ?? "shown";
  const group = (title: string, l: [Kind, string, number][]) => ({ title, kinds: l.map(([id, label, count]) => ({ id, label, count })) });
  return (
    <ToolPage name="faces-page dt-page" label={t("Faces in photos")} onClose={onClose}>
      <p className="muted">{t("Finds the faces in your photos, so that the boxes in the tree show the face in the middle, and you can say who is who. It happens on the computer Atavus runs on: no photo is sent anywhere.")}</p>
      {!s ? !error && <div className="spinner" /> : <>
        <div className="cl-bar">
          <span role="status">{s.run ? <><progress value={s.run.done} max={s.run.total} aria-label={t("Photos looked at")} /> {t("{done} of {photos}", { done: s.run.done, photos: photos(s.run.total) })}</>
            : !s.pictures ? t("There are no pictures in this tree yet.") : left ? (s.looked ? t("{looked} photos looked at. {left} not looked at yet.", { looked: s.looked, left: photos(left) }) : t("{left} not looked at yet.", { left: photos(left) })) : t("All {photos} looked at: {faces} faces.", { photos: photos(s.pictures), faces: s.faces })}
            {!s.run && s.unread > 0 && <span className="muted"> {t("{photos} could not be read.", { photos: photos(s.unread) })}</span>}</span>
          <span className="dt-acts">{s.run ? <button onClick={() => void act(api.stopFaces)}>{t("Stop")}</button> : left > 0 && <button className="primary" onClick={() => void act(api.findFaces)}>{t("Look for faces")}</button>}</span>
        </div>
        <div className="fc-opts">
          <label className="rm-check"><input type="checkbox" checked={s.options.auto} onChange={(e) => void act(() => api.faceOptions({ auto: e.target.checked }))} /> <span>{t("Look by itself when photos are added")}<span className="muted small">{t("Also at the ones not looked at yet.")}</span></span></label>
          <label className="rm-check"><input type="checkbox" checked={s.options.auto && s.options.use} disabled={!s.options.auto} onChange={(e) => void act(() => api.faceOptions({ use: e.target.checked }))} /> <span>{t("And use the sure portraits without asking")}<span className="muted small">{t("For photos of one person with one face. It is in the history, and can be undone.")}</span></span></label>
          <div className="fc-room"><span id="fc-room">{t("Room around the face")}</span>
            <div className="seg" role="radiogroup" aria-labelledby="fc-room">{ROOM.map(([r, l]) => <button key={r} role="radio" aria-checked={room === r} className={room === r ? "on" : ""} onClick={() => void act(() => api.faceOptions({ room: r }))}>{say(l)}</button>)}</div>
          </div>
        </div>
      </>}
      {error && <p className="error" role="alert">{error}</p>}
      {s && theirs.length + kinds.length > 0 && (!rows ? <div className="spinner" /> : (
        <Kinds value={at} onChange={(k) => setKind(k as Kind)} groups={[group(t("From MyHeritage"), theirs), group(t("Portraits"), kinds.slice(0, 2)), group(t("Photos"), kinds.slice(2))]}>
          {at === "shown" || at === "others" ? <Portraits key={at} shown={at === "shown"} rows={rows.portraits.filter((p) => !!p.shown === (at === "shown"))} graph={graph} act={act} onOpen={setOpen} />
            : at === "larger" ? <Larger rows={rows.larger} graph={graph} act={act} onOpen={setOpen} />
            : at === "tags" || at === "doubtful" ? <Tags key={at} sure={at === "tags"} rows={rows.tags.filter((r) => !r.doubt === (at === "tags"))} graph={graph} act={act} onOpen={setOpen} />
            : at === "several" ? <Several rows={rows.several} graph={graph} act={act} onOpen={setOpen} /> : <OnTheirSide rows={rows.turned} act={act} onOpen={setOpen} />}
        </Kinds>
      ))}
      {open && <MediaEditor mediaId={open} graph={graph} onClose={() => setOpen(undefined)} onPerson={onPerson} />}
    </ToolPage>
  );
}

type Act = (fn: () => Promise<unknown>) => Promise<void>;
const key = (r: FaceRow & { personId?: string }) => (r.personId ? `${r.mediaId}:${r.personId}` : r.mediaId);
/** Ticked from the start, unless they are doubtful: what is kept is what was unticked by hand. */
function useTicks<T extends FaceRow>(rows: T[], ticked = true) {
  const [off, setOff] = useState(() => new Set<string>(ticked ? [] : rows.map(key))), [shown, setShown] = useState(PAGE), [busy, setBusy] = useState(false);
  const seen = rows.slice(0, shown);
  return {
    seen, busy, chosen: seen.filter((r) => !off.has(key(r))), all: rows.filter((r) => !off.has(key(r))), on: (r: T) => !off.has(key(r)),
    flip: (r: T) => setOff((o) => { const n = new Set(o); if (!n.delete(key(r))) n.add(key(r)); return n; }),
    every: (yes: boolean) => setOff((o) => { const n = new Set(o); for (const r of seen) if (yes) n.delete(key(r)); else n.add(key(r)); return n; }),
    more: <More total={rows.length} shown={shown} onMore={() => setShown(shown + PAGE * 2)} />,
    during: async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } finally { setBusy(false); } },
  };
}
const No = ({ what, act, row }: { what: "crop" | "who" | "turn" | "tag" | "box"; act: Act; row: FaceRow }) =>
  <button className="link small" title={t("Don't suggest this again")} onClick={() => void act(() => api.mark("noFace", `${what}:${what === "tag" || what === "box" ? key(row) : row.mediaId}`, ""))}>{t("No")}</button>;

/** What the two buttons say. */
interface Verb { all: (n: number) => string; some: (n: number) => string }
const USE: Verb = { all: (n) => t("Use all {n}", { n }), some: (n) => t("Use {n} of these", { n }) }, BRING_IN: Verb = { all: (n) => t("Bring in all {n}", { n }), some: (n) => t("Bring in {n} of these", { n }) };

/** People with a picture each, to be ticked and used many at once. */
function Choose<T extends FaceRow & { personId: string }>({ rows, graph, act, onOpen, title, about, ticked, what, use, verb, pictures, under }: {
  rows: T[]; graph: FamilyGraph; act: Act; onOpen: (id: string) => void; title: string; about: string; ticked?: boolean; what: "crop" | "tag" | "box";
  use: (l: T[]) => Promise<unknown>; verb: Verb; pictures: (r: T) => ReactNode; under?: (r: T) => string;
}) {
  const ticks = useTicks(rows, ticked);
  const go = (l: T[]) => ticks.during(() => act(() => use(l)));
  const name = (id: string) => { const p = graph.persons.get(id); return p ? displayName(p) : ""; };
  return (
    <>
      <h2>{title}</h2>
      <p className="muted">{about}</p>
      {!rows.length ? <p>{t("None left.")}</p> : <>
        <div className="cl-bar">
          <label className="rm-check"><input type="checkbox" checked={ticks.chosen.length === ticks.seen.length} onChange={(e) => ticks.every(e.target.checked)} />{" "}{t("The {n} below", { n: ticks.seen.length })}</label>
          <span className="dt-acts">
            {rows.length > ticks.seen.length && <button disabled={ticks.busy || !ticks.all.length} onClick={() => void go(ticks.all)}>{verb.all(ticks.all.length)}</button>}
            <button className="primary" disabled={ticks.busy || !ticks.chosen.length} onClick={() => void go(ticks.chosen)}>{ticks.busy ? t("Saving…") : verb.some(ticks.chosen.length)}</button>
          </span>
        </div>
        <ul className="fc-grid">
          {ticks.seen.map((r) => (
            <li key={key(r)} className={ticks.on(r) ? "" : "off"}>
              <label>
                {pictures(r)}
                <span className="fc-name"><input type="checkbox" checked={ticks.on(r)} onChange={() => ticks.flip(r)} /> {name(r.personId)}</span>
              </label>
              {under && <span className="muted small fc-name">{under(r)}</span>}
              <span className="fc-acts"><button className="link small" onClick={() => onOpen(r.mediaId)}>{t("Open")}</button><No what={what} act={act} row={r} /></span>
            </li>
          ))}
        </ul>
        {ticks.more}
      </>}
    </>
  );
}
interface ListProps<T> { rows: T[]; graph: FamilyGraph; act: Act; onOpen: (id: string) => void }
const Pair = ({ was, now }: { was: string; now: string }) => <span className="fc-pair"><img className="was" src={was} alt={t("Now")} loading="lazy" /><span aria-hidden>→</span><img src={now} alt={t("Then")} loading="lazy" /></span>;

const Portraits = ({ shown, ...list }: ListProps<PortraitRow> & { shown: boolean }) => (
  <Choose {...list} what="crop" verb={USE} title={shown ? t("Portraits shown in the tree") : t("Their other photos")}
    about={shown ? t("How each box looks now, and how it would look. Untick those you don't want.") : t("Only seen if you make one of them the profile photo later. The photos themselves always stay whole.")}
    use={(l) => api.edit({ cmd: "media.crops", crops: l.map(({ mediaId, personId, region }) => ({ mediaId, personId, region })) })}
    pictures={(r) => <Pair was={mediaThumbUrl(r, 128)} now={mediaThumbUrl(r, 256, r.region)} />} />
);
const Larger = (list: ListProps<LargerRow>) => (
  <Choose {...list} what="box" verb={USE} title={t("Larger photo for the box")}
    about="Their box shows a portrait that MyHeritage cut out tightly. The photo it was cut from is in the tree too, and has more room around the face. It becomes the profile photo; the small one stays among their photos."
    use={(l) => api.edit({ cmd: "media.boxes", boxes: l.map(({ mediaId, personId, region }) => ({ mediaId, personId, region })) })}
    pictures={(r) => <Pair was={mediaThumbUrl({ id: r.now, v: r.nowV }, 128)} now={mediaThumbUrl(r, 256, r.region)} />} />
);
const DOUBT = { outside: msg("It reaches outside the photo."), side: msg("The photo has been turned, or lies on its side."), noFace: msg("There is a face in the photo, but not here.") };
const Tags = ({ sure, ...list }: ListProps<TagRow> & { sure: boolean }) => (
  <Choose {...list} what="tag" verb={BRING_IN} ticked={sure} title={sure ? t("Tagged in MyHeritage") : t("Tags to look at")}
    about={sure ? t("Who is where in your photos, as you marked it in MyHeritage. Once they are in, pointing at a face shows the name. No box in the tree changes.") : t("These may not be in the right place. Tick those that are, or open the photo and mark the person yourself.")}
    use={(l) => api.edit({ cmd: "media.tags", tags: l.map(({ mediaId, personId, mark, cut }) => ({ mediaId, personId, mark, ...(cut && { cut }) })) })}
    pictures={(r) => <img src={mediaThumbUrl(r, 256, r.mark)} alt={t("The marked part of the photo")} loading="lazy" />} under={(r) => (r.doubt ? say(DOUBT[r.doubt]) : r.title ?? "\u00a0")} />
);

function Several({ rows, graph, act, onOpen }: { rows: FaceRows["several"]; graph: FamilyGraph; act: Act; onOpen: (id: string) => void }) {
  const [shown, setShown] = useState(PAGE);
  return (
    <>
      <h2>{t("Who is who")}</h2>
      <p className="muted">{t("Photos with several faces, or several people, where nobody has said which face is whose. Open one and click the faces.")}</p>
      {!rows.length ? <p>{t("None left.")}</p> : (
        <ul className="fc-grid">
          {rows.slice(0, shown).map((r) => (
            <li key={r.mediaId}>
              <button className="fc-open" onClick={() => onOpen(r.mediaId)}><img src={mediaThumbUrl(r)} alt="" loading="lazy" />
                <span className="fc-name">{r.people.slice(0, 3).map((id) => displayName(graph.persons.get(id)!)).join(", ")}{r.people.length > 3 && ` ${tn(r.people.length - 3, "and {n} more", "and {n} more")}`}</span></button>
              <span className="fc-acts"><span className="muted small">{tn(r.faces, "{n} face", "{n} faces")}</span><No what="who" act={act} row={r} /></span>
            </li>
          ))}
        </ul>
      )}
      <More total={rows.length} shown={shown} onMore={() => setShown(shown + PAGE * 2)} />
    </>
  );
}

function OnTheirSide({ rows, act, onOpen }: { rows: FaceRows["turned"]; act: Act; onOpen: (id: string) => void }) {
  const ticks = useTicks(rows);
  // looked at again once they are upright, so that the portraits come next
  const turn = () => ticks.during(() => act(async () => { await api.edit({ cmd: "media.turn", turns: ticks.chosen.map(({ mediaId, turn }) => ({ mediaId, turn })) }); await api.findFaces(); }));
  return (
    <>
      <h2>{t("Photos on their side")}</h2>
      <p className="muted">{t("Shown here the way they would be turned. The file you added is kept as it was.")}</p>
      {!rows.length ? <p>{t("None left.")}</p> : <>
        <div className="cl-bar">
          <label className="rm-check"><input type="checkbox" checked={ticks.chosen.length === ticks.seen.length} onChange={(e) => ticks.every(e.target.checked)} />{" "}{t("The {n} below", { n: ticks.seen.length })}</label>
          <span className="dt-acts"><button className="primary" disabled={ticks.busy || !ticks.chosen.length} onClick={() => void turn()}>{ticks.busy ? t("Turning…") : t("Turn {photos}", { photos: photos(ticks.chosen.length) })}</button></span>
        </div>
        <ul className="fc-grid">
          {ticks.seen.map((r) => (
            <li key={r.mediaId} className={ticks.on(r) ? "" : "off"}>
              <label><img src={mediaThumbUrl(r)} alt="" loading="lazy" style={{ rotate: `${r.turn}deg` }} /><span className="fc-name"><input type="checkbox" checked={ticks.on(r)} onChange={() => ticks.flip(r)} /> {r.title ?? t("Turn it")}</span></label>
              <span className="fc-acts"><button className="link small" onClick={() => onOpen(r.mediaId)}>{t("Open")}</button><No what="turn" act={act} row={r} /></span>
            </li>
          ))}
        </ul>
        {ticks.more}
      </>}
    </>
  );
}

