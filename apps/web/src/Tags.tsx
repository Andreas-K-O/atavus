// Who is where in a photo: a square or a dot for each person. Shown when the
// pointer is over someone, in the photo or in the list under it, and set by
// dragging a square, or by clicking on somebody. Who is clicked on has a frame
// that can be moved and resized. Lies over an <img>.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { t, faceOfPlace, likelyInPhoto, type FamilyGraph, type Region } from "@atavus/model";
import { api, type PhotoFaces } from "./api";
import { Frame, startSquare } from "./Frame";
import { PersonPicker } from "./Relatives";

export interface Tagged { id: string; label: string; /** A dot [x, y] or a square, in percent. */ at?: number[] }
/** What has just been pointed at: somebody new, or someone who is marked there already. */
export interface Draft { mark: number[]; /** The crop that goes with a face. */ region?: Region; who?: Tagged }

/** An outline as large as someone's whole portrait: it says who it is, but is no place to click on. */
const large = (at: number[]) => at.length === 4 && (at[2]! - at[0]!) * (at[3]! - at[1]!) > 2500;
const box = (at: number[]) => (at.length === 2 ? { left: `${at[0]}%`, top: `${at[1]}%` } : { left: `${at[0]}%`, top: `${at[1]}%`, width: `${at[2]! - at[0]!}%`, height: `${at[3]! - at[1]!}%` });
/** Which of the faces nobody has been put on. */
const freeFaces = (faces: PhotoFaces | undefined, tagged: Tagged[]) => {
  if (!faces || faces.turn) return [];
  const taken = new Set(tagged.flatMap((t) => (t.at ? [faceOfPlace(t.at, faces.faces.map((f) => [...f.box, 0]))] : [])));
  return faces.faces.filter((f, i) => f.sure && !taken.has(i));
};
const faceDraft = (f: PhotoFaces["faces"][number]): Draft => ({ mark: [f.box[0], f.box[1], Math.min(100, f.box[0] + f.box[2]), Math.min(100, f.box[1] + f.box[3])], region: f.region });

/** To change where somebody is; for who has no place yet, a square to drag onto them. */
export const placeOf = (t: Tagged, img: HTMLImageElement | null): Draft => ({ mark: t.at ?? startSquare(img), who: t });

export function TagLayer({ img, tagged, hot, onHot, faces, draft, onDraft, onPlace }: {
  img: HTMLImageElement | null; tagged: Tagged[]; hot?: string; onHot: (id: string | undefined) => void;
  faces?: PhotoFaces; draft?: Draft; /** With it people can be marked. */ onDraft?: (d: Draft | undefined) => void; /** Someone's square or dot was moved. */ onPlace?: (id: string, mark: number[]) => void;
}) {
  // exactly over the picture, whatever size the page gives it
  const [at, setAt] = useState<{ left: number; top: number; width: number; height: number }>();
  useEffect(() => {
    if (!img) return;
    const measure = () => setAt(img.offsetWidth ? { left: img.offsetLeft, top: img.offsetTop, width: img.offsetWidth, height: img.offsetHeight } : undefined);
    const o = new ResizeObserver(measure);
    o.observe(img);
    if (img.offsetParent) o.observe(img.offsetParent);
    img.addEventListener("load", measure);
    measure();
    return () => { o.disconnect(); img.removeEventListener("load", measure); };
  }, [img]);
  const [drag, setDrag] = useState<{ x: number; y: number; square?: number[] }>();
  const free = useMemo(() => (onDraft ? freeFaces(faces, tagged) : []), [faces, tagged, !!onDraft]);
  // changed somewhere else, or undone: the frame goes along
  const who = draft?.who?.id, now = who && tagged.find((t) => t.id === who)?.at, last = useRef<{ who?: string; at?: string }>({});
  useEffect(() => {
    const was = last.current;
    last.current = { who, at: now?.toString() };
    if (who && was.who === who && was.at !== now?.toString()) onDraft?.(now ? { mark: now, who: draft!.who! } : undefined);
  }, [who, now?.toString()]);
  if (!at) return null;

  const point = (e: RPointerEvent) => {
    const b = e.currentTarget.getBoundingClientRect();
    return { x: Math.min(Math.max(e.clientX - b.left, 0), b.width), y: Math.min(Math.max(e.clientY - b.top, 0), b.height) };
  };
  const pct = (x: number, y: number): [number, number] => [(x / at.width) * 100, (y / at.height) * 100];
  /** Whoever is there; of several, the one whose middle is nearest. */
  const under = (x: number, y: number, clicked = false): Tagged | undefined => {
    let best: Tagged | undefined, least = 1;
    for (const t of tagged) {
      if (!t.at || (clicked && large(t.at))) continue;
      const [l, u, r = l, b = u] = t.at as [number, number, number?, number?];
      const w = Math.max(((r - l) / 200) * at.width, 22), h = Math.max(((b - u) / 200) * at.height, 22);
      const d = Math.max(Math.abs(x - ((l + r) / 200) * at.width) / w, Math.abs(y - ((u + b) / 200) * at.height) / h);
      if (d <= least) { least = d; best = t; }
    }
    return best;
  };
  const move = (e: RPointerEvent) => {
    const p = point(e);
    if (!drag) { const id = under(p.x, p.y)?.id; if (id !== hot) onHot(id); return; }
    const sx = Math.sign(p.x - drag.x) || 1, sy = Math.sign(p.y - drag.y) || 1;
    const side = Math.min(Math.max(Math.abs(p.x - drag.x), Math.abs(p.y - drag.y)), sx > 0 ? at.width - drag.x : drag.x, sy > 0 ? at.height - drag.y : drag.y);
    const l = sx > 0 ? drag.x : drag.x - side, t = sy > 0 ? drag.y : drag.y - side;
    setDrag({ ...drag, square: side < 8 ? undefined : [...pct(l, t), ...pct(l + side, t + side)] });
  };
  const up = () => {
    if (!drag || !onDraft) return;
    setDrag(undefined);
    if (drag.square) return onDraft({ mark: drag.square });
    const [x, y] = pct(drag.x, drag.y), face = free.find(({ box: [l, t, w, h] }) => x >= l && x <= l + w && y >= t && y <= t + h), who = face ? undefined : under(drag.x, drag.y, true);
    onDraft(face ? faceDraft(face) : who ? { mark: who.at!, who } : { mark: [x, y] });
  };

  const lit = draft?.who?.id ?? hot;
  return (
    <div className={`tags${onDraft ? " can" : ""}`} style={at} onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        if (!onDraft) return move(e); // a tap on a phone
        e.currentTarget.setPointerCapture(e.pointerId);
        onHot(undefined);
        onDraft(undefined);
        setDrag(point(e));
      }}
      onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(undefined)} onPointerLeave={(e) => { if (e.pointerType === "mouse" && !drag) onHot(undefined); }}>
      {free.map((f) => <button key={f.box.join()} className="tag face" style={box(faceDraft(f).mark)} aria-label={t("A face: who is this?")} onClick={(e) => { if (!e.detail) onDraft!(faceDraft(f)); }} />)}
      {tagged.map((t) => t.at && t.id !== who && (
        <span key={t.id} className={`tag${t.at.length === 2 ? " dot" : ""}${large(t.at) ? " large" : ""}${lit === t.id && !drag ? " on" : ""}${t.at.length === 4 && t.at[3]! > 88 ? " in" : ""}`} style={box(t.at)}><span className="tag-name">{t.label}</span></span>
      ))}
      {drag?.square && <span className="tag new" style={box(drag.square)} />}
      {draft && !drag && <Frame key={who ?? "new"} className="tag new" at={draft.mark} label={draft.who ? t("Where {label} is", { label: draft.who.label }) : t("The new square")}
        onChange={(mark) => onDraft?.({ mark, ...(draft.who && { who: draft.who }) })} onDone={(mark) => { if (who) onPlace?.(who, mark); }} />}
    </div>
  );
}

/** Says who has been pointed at. Those in the photo whose place isn't known come first. */
export function WhoIsThis({ mediaId, draft, tagged, graph, about, date, onDone, act }: {
  mediaId: string; draft: Draft; tagged: Tagged[]; graph: FamilyGraph; /** People it is linked to in another way. */ about?: string[]; /** When it was taken. */ date?: string; onDone: () => void; /** Runs it, and shows what goes wrong. */ act: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const unplaced = tagged.filter((t) => !t.at), { who } = draft;
  const likely = useMemo(() => likelyInPhoto(graph, tagged.map((t) => t.id), { about, date }), [graph, tagged, about, date]);
  const link = (id: string, more: { mark: number[] | null; region?: Region | null }) => act(async () => { await api.edit({ cmd: "media.link", mediaId, owner: { kind: "person", id }, ...more }); onDone(); });
  const name = (id: string) => void link(id, { mark: draft.mark, ...(draft.region && { region: draft.region }) });
  return (
    <div className="face-who" onClick={(e) => e.stopPropagation()} onKeyDown={(e: RKeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onDone(); } }}>
      <strong>{who ? who.label : t("Who is this?")}</strong>
      {who ? <>
        <span className="small muted">{draft.mark.length === 2 ? t("Drag the dot to move it.") : who.at ? t("Drag the square to move it, or a corner to change its size.") : t("Drag the square onto them; a corner changes its size.")}</span>
        {(who.at || tagged.some((t) => t.id === who.id && t.at)) && <button onClick={() => void link(who.id, { mark: null, region: null })} title={t("They stay in the photo; only the place, and the crop with it, goes")}>{t("Take the mark away")}</button>}
      </> : <>
        {unplaced.length > 0 && <div className="dp-acts">{unplaced.map((t) => <button key={t.id} onClick={() => name(t.id)}>{t.label}</button>)}</div>}
        <PersonPicker graph={graph} label={unplaced.length ? t("Or someone else") : t("Name")} autoFocus={false} focusNow={!unplaced.length} likely={likely} onPick={name} />
      </>}
      <button className="link" onClick={onDone}>{who ? t("Close") : t("Cancel")}</button>
    </div>
  );
}
