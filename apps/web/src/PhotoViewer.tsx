import { t } from "@atavus/model";
import { treeUrl } from "./tree-address";
import { useEffect, useMemo, useRef, useState } from "react";
import { still } from "@atavus/treeview";
import { useBackCloses } from "./back-forward";
import { createPortal } from "react-dom";
import type { FamilyGraph, PersonRef, ProfileMedia } from "@atavus/model";
import { api, errorText, type PhotoFaces } from "./api";
import { may } from "./me";
import { placeOf, TagLayer, WhoIsThis, type Draft, type Tagged } from "./Tags";
import { Avatar } from "./Avatar";
import { HoldFocus } from "./focus";

/** A photo, or only its id: then the browser asks each time whether it still has the right one. */
type Which = string | { id: string; v?: string } | { mediaId: string; v?: string };
const address = (m: Which, what: string) => treeUrl(`/api/media/${encodeURIComponent(typeof m === "string" ? m : "id" in m ? m.id : m.mediaId)}/${what}${typeof m === "string" ? "" : `${what.includes("?") ? "&" : "?"}v=${m.v ?? 0}`}`);
export const mediaThumbUrl = (m: Which, size = 256, crop?: number[]) => address(m, `thumb?size=${size}${crop ? `&crop=${crop.join()}` : ""}`);
export const viewUrl = (m: Which) => address(m, "thumb?view");
export const mediaFileUrl = (m: Which) => address(m, "file");

/** The small picture last pressed: a photo grows out of it. */
let pressed: { img: HTMLImageElement; t: number } | undefined;
addEventListener("pointerdown", (e) => {
  const t = e.target as Element, img = t instanceof HTMLImageElement ? t : t.closest?.("button, .avatar, .thumb")?.querySelector("img");
  pressed = img ? { img, t: performance.now() } : undefined;
}, true);
function grow(photo: HTMLImageElement, from: DOMRect) {
  const to = photo.getBoundingClientRect();
  if (!to.width || !from.width || still()) return;
  // the small one shows a part of it: as large as that part, around its middle
  const k = Math.max(from.width / to.width, from.height / to.height);
  photo.animate([{ transform: `translate(${from.x + from.width / 2 - to.x - to.width / 2}px, ${from.y + from.height / 2 - to.y - to.height / 2}px) scale(${k})`, opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 200, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
}

/** Full-window photo viewer: arrows or ←/→ to page, Esc to close. */
export function PhotoViewer({ media, self, graph, start, onClose, onPerson }: {
  media: ProfileMedia[]; /** Whose photos they are. */ self: PersonRef; graph: FamilyGraph; start: number; onClose: () => void; onPerson: (id: string) => void;
}) {
  const [i, setI] = useState(start);
  const [loaded, setLoaded] = useState(false);
  const m = media[Math.min(i, media.length - 1)]!;
  // who is where in it
  const [img, setImg] = useState<HTMLImageElement | null>(null), [hot, setHot] = useState<string>(), [error, setError] = useState<string>();
  const [tagging, setTagging] = useState(false), [draft, setDraft] = useState<Draft>(), [faces, setFaces] = useState<{ id: string; in: PhotoFaces }>();
  const picture = (m.mime ?? "image/").startsWith("image/"), known = faces?.id === `${m.id} ${m.v}` ? faces.in : undefined;
  const people = useMemo(() => [{ ...self, at: m.at }, ...m.people], [m, self]);
  const tagged = useMemo<Tagged[]>(() => people.map((p) => ({ id: p.id, label: p.name, at: p.at })), [people]);
  useEffect(() => { setDraft(undefined); setHot(undefined); setError(undefined); }, [m.id]);
  // the faces, so that one click is enough
  useEffect(() => {
    if (!tagging || !picture) return;
    let live = true;
    void api.facesIn(m.id, true).then((f) => live && setFaces({ id: `${m.id} ${m.v}`, in: f })).catch(() => undefined); // it can be done without
    return () => { live = false; };
  }, [tagging, picture, m.id, m.v]);
  const act = async (fn: () => Promise<unknown>) => { setError(undefined); try { await fn(); } catch (e) { setError(errorText(e)); } };
  const from = useRef(pressed && performance.now() - pressed.t < 1500 && pressed.img.isConnected ? pressed.img.getBoundingClientRect() : undefined);
  useBackCloses(onClose);
  const go = (d: number) => { from.current = undefined; setLoaded(false); setI((x) => (x + d + media.length) % media.length); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); if (draft) setDraft(undefined); else if (tagging) setTagging(false); else onClose(); }
      else if (draft || e.target instanceof HTMLInputElement) return; // writing a name
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  });
  // load the neighbours ahead
  useEffect(() => {
    for (const d of [1, -1]) if (media.length > 1) new Image().src = viewUrl(media[(i + d + media.length) % media.length]!);
  }, [i, media]);

  // on the body: a page has its own stacking order, and the top bar would cover the button that closes the photo
  return createPortal(
    <div className="viewer" role="dialog" aria-modal aria-label={m.title ? t("Photo: {title}", { title: m.title }) : t("Photo")} onClick={() => (tagging ? setDraft(undefined) : onClose())}>
      <HoldFocus />
      <div className="viewer-top" onClick={(e) => e.stopPropagation()}>
        <span className="muted">{media.length > 1 ? `${i + 1} / ${media.length}` : ""}</span>
        {tagging && <span className="viewer-hint">{t("Click on someone, or drag a square over them, to say who it is or to change the square.")}</span>}
        {may.edit && picture && <button className={`close-photo${tagging ? " on" : ""}`} aria-pressed={tagging} onClick={() => { setTagging(!tagging); setDraft(undefined); }}>{tagging ? t("Done tagging") : t("Tag people")}</button>}
        <a href={mediaFileUrl(m)} target="_blank" rel="noopener">{t("Original")}</a>
        <button className="close-photo" onClick={onClose} title={t("Close photo (Esc)")}>{t("× Close photo")}</button>
      </div>
      <div className="viewer-stage">
        {!loaded && <div className="spinner" />}
        <img key={m.id} ref={setImg} draggable={false} src={viewUrl(m)} alt={m.title ?? ""} onLoad={(e) => { setLoaded(true); if (from.current) grow(e.currentTarget, from.current); from.current = undefined; }} style={{ opacity: loaded ? 1 : 0 }} onClick={(e) => e.stopPropagation()} />
        {loaded && picture && <TagLayer key={`${m.id} tags`} img={img} tagged={tagged} hot={hot} onHot={setHot} faces={tagging ? known : undefined} draft={draft} onDraft={tagging ? setDraft : undefined} onPlace={(id, mark) => void act(() => api.edit({ cmd: "media.link", mediaId: m.id, owner: { kind: "person", id }, mark }))} />}
        {draft && <WhoIsThis mediaId={m.id} draft={draft} tagged={tagged} graph={graph} date={m.date} onDone={() => setDraft(undefined)} act={act} />}
        {media.length > 1 && <>
          <button className="nav prev" onClick={(e) => { e.stopPropagation(); go(-1); }} aria-label={t("Previous")}>‹</button>
          <button className="nav next" onClick={(e) => { e.stopPropagation(); go(1); }} aria-label={t("Next")}>›</button>
        </>}
      </div>
      {error && <p className="viewer-error" role="alert" onClick={(e) => e.stopPropagation()}>{error}</p>}
      {(m.title || m.date || m.people.length > 0 || m.at) && (
        <div className="viewer-info" onClick={(e) => e.stopPropagation()}>
          {(m.title || m.date) && <div>{m.title}{m.title && m.date ? " · " : ""}<span className="muted">{m.date}</span></div>}
          {(m.people.length > 0 || m.at) && (
            <div className="in-photo">
              <span className="muted">{t("In this photo:")}</span>
              {people.map((p) => (
                <button key={p.id} className={`chip${hot === p.id ? " on" : ""}`} onPointerEnter={() => setHot(p.id)} onPointerLeave={() => setHot(undefined)} onFocus={() => setHot(p.id)} onBlur={() => setHot(undefined)}
                  title={tagging ? t("Change where they are") : undefined} onClick={() => { if (tagging) return setDraft(placeOf({ id: p.id, label: p.name, at: p.at }, img)); onPerson(p.id); onClose(); }}>
                  <Avatar person={p} size={20} /> {p.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>,
    document.body,
  );
}
