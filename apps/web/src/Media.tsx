// Photos and documents: add files to a person, edit one photo (title, date,
// who is in it, the crop that shows each person, the profile photo), and the
// Photos and documents page (Lists) with every file in the tree.

import { richN } from "./words";
import { PrivateCheck } from "./Private";
import { PageBar } from "./Menus";
import { may } from "./me";
import { createPortal } from "react-dom";
import { useBackCloses } from "./back-forward";
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { decimal, tn, t, compareText, type FamilyGraph, type MediaDetail, type MediaSummary, type MediaUse, type Region, type Turn, faceOfPlace, likelyInPhoto } from "@atavus/model";
import { api, errorText, onTreeChange, type PhotoFaces } from "./api";
import { HoldFocus } from "./focus";
import { useUnsaved } from "./forms";
import { useForm } from "./together";
import { DateField, Field } from "./editors";
import { mediaFileUrl, mediaThumbUrl, viewUrl } from "./PhotoViewer";
import { PersonPicker } from "./Relatives";
import { RichNote } from "./RichNote";
import { RecordSources } from "./Sources";
import { Frame, startSquare } from "./Frame";
import { placeOf, TagLayer, WhoIsThis, type Draft, type Tagged } from "./Tags";

const ACCEPT = "image/*,.pdf,.txt,.rtf,.doc,.docx,.odt,.xls,.xlsx,.mp3,.m4a,.wav,.mp4,.mov,.heic,.tif,.tiff";
const extOf = (name: string) => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toUpperCase() ?? "FILE";

/** A tile for a file that isn't a picture (PDF, letter, recording). */
export function DocTile({ name }: { name: string }) {
  return <span className="doc-tile"><span className="doc-ext">{extOf(name)}</span><span className="doc-name">{name}</span></span>;
}

/** A modal shell that stays open while edits are made inside it. Esc, Back or the backdrop closes it, and asks first when something is `changed` and not saved. */
export function Panel({ title, onClose, children, wide, busy, changed = false }: { changed?: boolean; title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; busy?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const { leave, asking } = useUnsaved(box, onClose, { changed, off: busy });
  useBackCloses(() => { if (!busy) leave(); });
  useEffect(() => {
    // only the window in front: one for a source can be open on top
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy && [...document.querySelectorAll(".dialog")].at(-1) === box.current) { e.stopImmediatePropagation(); leave(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [leave, busy]);
  // on the body: a page has its own stacking order, under the top bar
  return createPortal(
    <div className="dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) leave(); }}>
      <div ref={box} className={`dialog${wide ? " wide" : ""}`} role="dialog" aria-modal aria-label={title}>
        <h2>{title}</h2>
        {children}
        <HoldFocus />
      </div>
      {asking}
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------- adding files

/** Choose or drop files; each one becomes a photo or document of `owner`. */
export function AddMedia({ owner, ownerName, onClose }: { owner: { kind: "person" | "family" | "event" | "place"; id: string }; ownerName: string; onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const add = (list: FileList | null) => { if (list) setFiles((f) => [...f, ...Array.from(list)]); };
  const upload = async () => {
    setBusy(true); setErrors([]); setDone(0);
    const failed: string[] = [];
    for (const f of files) {
      try { await api.upload(f, owner, files.length === 1 ? { title, date } : {}); } catch (e) { failed.push(`${f.name}: ${errorText(e)}`); }
      setDone((d) => d + 1);
    }
    setBusy(false);
    if (failed.length) { setErrors(failed); setFiles((fs) => fs.filter((f) => failed.some((x) => x.startsWith(`${f.name}:`)))); } else onClose();
  };
  return (
    <Panel title={t("Add photos or documents to {name}", { name: ownerName })} onClose={onClose} busy={busy} changed={files.length > 0}>
      <div className="dialog-body">
        <div className={`drop${over ? " over" : ""}`} onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}>
          <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
          <strong>{t("Drop files here, or click to choose")}</strong>
          <span className="muted small">{t("Pictures, PDFs and documents, sound and video, up to 200 MB each")}</span>
        </div>
        {files.length > 0 && (
          <ul className="up-list">
            {files.map((f, i) => (
              <li key={i}><span>{f.name}</span><span className="muted small">{t("{n} MB", { n: decimal(f.size / 1e6) })}</span>
                {!busy && <button className="x" aria-label={t("Leave out {name}", { name: f.name })} onClick={() => setFiles((a) => a.filter((_, j) => j !== i))}>×</button>}</li>
            ))}
          </ul>
        )}
        {files.length === 1 && (
          <div className="grid2">
            <Field label={t("Title")} hint={t("Optional")}><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("e.g. Confirmation day")} /></Field>
            <DateField label={t("When it was taken")} value={date} onChange={setDate} />
          </div>
        )}
        {errors.map((e) => <p key={e} className="error">{e}</p>)}
        <p className="muted small">{t("The files are copied into the tree's own media folder. You can tag other people in a photo afterwards.")}</p>
      </div>
      <div className="dialog-actions">
        <span className="grow" />
        <button onClick={onClose} disabled={busy}>{t("Cancel")}</button>
        <button className="primary" disabled={busy || !files.length} onClick={() => void upload()}>
          {busy ? t("Adding {n} of {all}…", { n: done + 1, all: files.length }) : files.length > 1 ? t("Add {n} files", { n: files.length }) : t("Add")}
        </button>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- one photo

/** The part that shows someone: move the square, pull its corners, or drag a new one. */
function CropBox({ photo, region, onChange }: { photo: { id: string; v?: string }; region?: Region; onChange: (r: Region) => void }) {
  const img = useRef<HTMLImageElement>(null);
  const start = useRef<{ x: number; y: number } | undefined>(undefined);
  const pct = (e: RPointerEvent) => {
    const b = img.current!.getBoundingClientRect();
    return { x: Math.min(Math.max(e.clientX - b.left, 0), b.width), y: Math.min(Math.max(e.clientY - b.top, 0), b.height), w: b.width, h: b.height };
  };
  const move = (e: RPointerEvent) => {
    if (!start.current) return;
    const p = pct(e);
    // a square in pixels: cards show square photos
    let side = Math.max(Math.abs(p.x - start.current.x), Math.abs(p.y - start.current.y));
    const sx = Math.sign(p.x - start.current.x) || 1, sy = Math.sign(p.y - start.current.y) || 1;
    side = Math.min(side, sx > 0 ? p.w - start.current.x : start.current.x, sy > 0 ? p.h - start.current.y : start.current.y);
    const x0 = sx > 0 ? start.current.x : start.current.x - side, y0 = sy > 0 ? start.current.y : start.current.y - side;
    onChange([(x0 / p.w) * 100, (y0 / p.h) * 100, ((x0 + side) / p.w) * 100, ((y0 + side) / p.h) * 100]);
  };
  return (
    <div className="crop-stage">
      <img ref={img} src={viewUrl(photo)} alt="" draggable={false}
        onPointerDown={(e) => { (e.target as Element).setPointerCapture(e.pointerId); const p = pct(e); start.current = { x: p.x, y: p.y }; }}
        onPointerMove={move} onPointerUp={() => { start.current = undefined; }} />
      {region && <Frame className="crop-rect" square at={region} label={t("The part that is shown")} onChange={(r) => onChange(r as Region)} />}
    </div>
  );
}

/** Everything about one photo or document; each change is saved at once and can be undone. */
export function MediaEditor({ mediaId, graph, onClose, onPerson }: { mediaId: string; graph: FamilyGraph; onClose: () => void; onPerson?: (id: string) => void }) {
  const [d, setD] = useState<MediaDetail>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string>();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [priv, setPriv] = useState(false);
  const [cropFor, setCropFor] = useState<{ use: MediaUse; region: Region; /** What it began with. */ start: Region }>();
  const [tagging, setTagging] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  useForm();
  useEffect(() => onTreeChange(() => setAttempt((a) => a + 1)), []);
  useEffect(() => {
    let live = true;
    void api.media(mediaId).then((x) => {
      if (!live) return;
      setD((old) => { if (!old) { setTitle(x.title ?? ""); setDate(x.date); setPriv(!!x.private); } return x; });
    }).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [mediaId, attempt]);
  const act = async (fn: () => Promise<unknown>) => { setError(undefined); try { await fn(); } catch (e) { setError(errorText(e)); } };
  const people = new Set(d?.uses.filter((u) => u.owner.kind === "person").map((u) => u.owner.id));

  // the faces in it: shown when they are known, looked for when asked
  const [faces, setFaces] = useState<PhotoFaces>(), [draft, setDraft] = useState<Draft>(), [hot, setHot] = useState<string>(), [img, setImg] = useState<HTMLImageElement | null>(null), [looking, setLooking] = useState(false);
  const picture = !!d && may.edit && d.isImage && d.hasFile, file = d?.v;
  useEffect(() => {
    if (!picture) return;
    let live = true;
    setDraft(undefined);
    api.facesIn(mediaId).then((f) => live && setFaces(f)).catch(() => live && setFaces(undefined));
    return () => { live = false; };
  }, [picture, mediaId, file]);
  const find = async () => { setLooking(true); await act(async () => setFaces(await api.facesIn(mediaId, true))); setLooking(false); };
  const turn = (by: Turn) => act(async () => { const known = faces?.looked; setFaces(undefined); await api.edit({ cmd: "media.turn", turns: [{ mediaId, turn: by }] }); if (known) setFaces(await api.facesIn(mediaId, true)); });
  const tagged = useMemo<Tagged[]>(() => (d?.uses ?? []).flatMap((u) => (u.owner.kind === "person" ? [{ id: u.owner.id, label: u.label, at: u.mark ?? u.region }] : [])), [d]);
  // it may be linked to a wedding or a couple, and not yet to them
  const about = useMemo(() => (d?.uses ?? []).flatMap((u) => (u.owner.kind === "family" ? graph.families.get(u.owner.id)?.partners ?? [] : u.owner.kind === "event" && u.personId ? [u.personId] : [])), [d, graph]);
  const likely = useMemo(() => (tagging ? likelyInPhoto(graph, tagged.map((t) => t.id), { about, date }) : undefined), [tagging, graph, tagged, about, date]);
  // whose face each one is
  const taken = new Set(faces ? tagged.flatMap((t) => (t.at ? [faceOfPlace(t.at, faces.faces.map((f) => [...f.box, 0]))] : [])) : []);

  if (!d) return <Panel title={t("Photo")} onClose={onClose}><div className="dialog-body">{error ? <p className="error" role="alert">{error}</p> : <div className="spinner" />}</div></Panel>;
  // the only face nobody has: most likely the one to crop to
  const left = faces?.turn ? [] : faces?.faces.filter((f, i) => f.sure && !taken.has(i)) ?? [], free = left.length === 1 ? left[0] : undefined;
  const dirty = title !== (d.title ?? "") || date !== d.date || priv !== !!d.private;
  const saveTitle = () => api.edit({ cmd: "media.save", mediaId: d.id, title, ...(date !== d.date ? { date } : {}), ...(priv !== !!d.private ? { private: priv } : {}) });
  return (
    <Panel title={d.title || d.file} onClose={onClose} wide changed={dirty || (!!cropFor && cropFor.region !== cropFor.start)}>
      <div className="dialog-body media-ed">
        <div className="media-ed-pic">
          {!d.hasFile ? <div className="doc-missing">{t("The file is missing from the media folder.")}<br /><span className="muted small">{d.originalPath}</span></div>
            : !d.isImage ? <a href={mediaFileUrl(d)} target="_blank" rel="noopener noreferrer"><DocTile name={d.file} /></a>
            : cropFor ? <CropBox photo={d} region={cropFor.region} onChange={(region) => setCropFor({ ...cropFor, region })} />
            : <div className="face-stage">
                <img ref={setImg} src={viewUrl(d)} alt={d.title ?? ""} draggable={false} />
                <TagLayer img={img} tagged={tagged} hot={hot} onHot={setHot} faces={faces} draft={draft} onDraft={picture ? setDraft : undefined}
                  onPlace={(id, mark) => void act(() => api.edit({ cmd: "media.link", mediaId, owner: { kind: "person", id }, mark }))} />
              </div>}
          {picture && !cropFor && (
            <div className="crop-bar">
              {faces?.turn ? <><span className="small">{t("This photo seems to lie on its side.")}</span><button className="primary" onClick={() => void turn(faces.turn!)}>{t("Turn it upright")}</button></>
                : <><span className="small muted">{t("Click on someone, or drag a square over them, to say who it is or to change the square.")}</span>{!faces?.looked && <button disabled={looking} onClick={() => void find()}>{looking ? t("Looking…") : t("Find faces")}</button>}</>}
              <span className="grow" />
              <button onClick={() => void turn(270)} title={t("Turn left")} aria-label={t("Turn left")}>↺</button>
              <button onClick={() => void turn(90)} title={t("Turn right")} aria-label={t("Turn right")}>↻</button>
            </div>
          )}
          {draft && picture && !cropFor && <WhoIsThis mediaId={mediaId} draft={draft} tagged={tagged} graph={graph} about={about} date={date} onDone={() => setDraft(undefined)} act={act} />}
          {cropFor && (
            <div className="crop-bar">
              <span className="small">{t("Move the square over {label}'s face; the corners change its size.", { label: cropFor.use.label })}</span>
              <span className="grow" />
              <button onClick={() => setCropFor(undefined)}>{t("Cancel")}</button>
              {cropFor.use.region && <button onClick={() => void act(async () => { await api.edit({ cmd: "media.link", mediaId: d.id, owner: cropFor.use.owner, region: null }); setCropFor(undefined); })}>{t("Whole photo")}</button>}
              <button className="primary" onClick={() => void act(async () => { await api.edit({ cmd: "media.link", mediaId: d.id, owner: cropFor.use.owner, region: cropFor.region }); setCropFor(undefined); })}>{t("Save crop")}</button>
            </div>
          )}
          <p className="muted small">{d.file}{d.mime ? ` · ${d.mime}` : ""}{d.ref ? ` · ${d.ref}` : ""}{d.isImage && d.hasFile && <> · <a href={mediaFileUrl(d)} target="_blank" rel="noopener noreferrer">{t("Open the original")}</a></>}</p>
        </div>
        <div className="media-ed-side">
          {!may.edit ? (d.title || d.date) && <p><strong>{d.title}</strong>{d.title && d.date && " · "}{d.date}</p> : <div className="grid2">
            <Field label={t("Title")}><input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
            <DateField label={t("When")} value={date} onChange={setDate} />
          </div>}
          {may.edit && <PrivateCheck on={priv} onChange={setPriv} />}
          {dirty && <div><button className="primary" onClick={() => void act(saveTitle)}>{t("Save changes")}</button></div>}

          <div className="media-uses">
            <span className="field-label">{d.isImage ? t("In this photo") : t("In this file")}</span>
            {!d.uses.length && <p className="muted small">{t("Not linked to anyone.")}</p>}
            <ul>
              {d.uses.map((u) => (
                <li key={`${u.owner.kind}:${u.owner.id}`} className={u.owner.kind === "person" && hot === u.owner.id ? "hot" : ""}
                  onPointerEnter={() => u.owner.kind === "person" && setHot(u.owner.id)} onPointerLeave={() => setHot(undefined)} onFocus={() => u.owner.kind === "person" && setHot(u.owner.id)} onBlur={() => setHot(undefined)}>
                  {u.region && d.isImage && <span className="use-crop" style={{ backgroundImage: `url(${viewUrl(d)})`, backgroundSize: `${10000 / (u.region[2] - u.region[0])}% ${10000 / (u.region[3] - u.region[1])}%`, backgroundPosition: `${(u.region[0] / (100 - (u.region[2] - u.region[0]) || 1)) * 100}% ${(u.region[1] / (100 - (u.region[3] - u.region[1]) || 1)) * 100}%` }} />}
                  <span className="use-name">
                    {u.personId && onPerson ? <button className="link" onClick={() => { onPerson(u.personId!); onClose(); }}>{u.label}</button> : u.label}
                    {u.primary && <span className="tag-quiet">{t("profile photo")}</span>}
                  </span>
                  {may.edit && d.isImage && d.hasFile && u.owner.kind === "person" && (
                    <>
                      <button className="link small" onClick={() => { const start = u.region ?? (u.mark ? undefined : free?.region) ?? startSquare(img, u.mark, 1.7); setDraft(undefined); setCropFor({ use: u, region: start, start }); }}>{u.region ? t("Crop") : t("Crop…")}</button>
                      <button className="link small" title={t("Change where they are in the photo")} onClick={() => { setCropFor(undefined); setDraft(placeOf({ id: u.owner.id, label: u.label, at: u.mark ?? u.region }, img)); }}>{t("Mark")}</button>
                      {!u.primary && <button className="link small" onClick={() => void act(() => api.edit({ cmd: "media.primary", personId: u.owner.id, mediaId: d.id }))}>{t("Profile photo")}</button>}
                    </>
                  )}
                  {may.edit && <button className="x" title={t("Take off {label}", { label: u.label })} aria-label={t("Take off {label}", { label: u.label })} onClick={() => void act(() => api.edit({ cmd: "media.unlink", mediaId: d.id, owner: u.owner }))}>×</button>}
                </li>
              ))}
            </ul>
            {tagging ? (
              <div className="tag-pick">
                {/* it stays open: in a group there are more of them */}
                <PersonPicker key={tagged.length} graph={graph} label={t("Who else is in it?")} focusNow likely={likely} onPick={(id) => void act(async () => {
                  if (!people.has(id)) await api.edit({ cmd: "media.link", mediaId: d.id, owner: { kind: "person", id } });
                })} />
                <button className="link" onClick={() => setTagging(false)}>{t("Done")}</button>
              </div>
            ) : may.edit && <button className="link" onClick={() => setTagging(true)}>{t("+ Tag someone")}</button>}
          </div>
          {d.notes.map((n) => <RichNote key={n.id} note={n} label={n.type} />)}
          <RecordSources target={{ kind: "media", id: d.id }} label={d.title || d.file} sources={d.sources} />
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="dialog-actions">
        {confirmRemove
          ? <span className="confirm">{d.uses.length ? richN(d.uses.length, "Remove it from the tree and from {n} person or fact? The file stays in the media folder. <a>Remove</a><b>No</b>", "Remove it from the tree and from {n} people and facts? The file stays in the media folder. <a>Remove</a><b>No</b>", { a: (s) => <button className="danger" onClick={() => void act(async () => { await api.edit({ cmd: "media.remove", mediaId: d.id }); onClose(); })}>{s}</button>, b: (s) => <button onClick={() => setConfirmRemove(false)}>{s}</button> }) : richN(d.uses.length, "Remove it from the tree? The file stays in the media folder. <a>Remove</a><b>No</b>", "Remove it from the tree? The file stays in the media folder. <a>Remove</a><b>No</b>", { a: (s) => <button className="danger" onClick={() => void act(async () => { await api.edit({ cmd: "media.remove", mediaId: d.id }); onClose(); })}>{s}</button>, b: (s) => <button onClick={() => setConfirmRemove(false)}>{s}</button> })}</span>
          : may.edit && <button className="danger-quiet" onClick={() => setConfirmRemove(true)}>{t("Remove from the tree")}</button>}
        <span className="grow" />
        <button className="primary" onClick={() => void act(async () => { if (dirty) await saveTitle(); onClose(); })}>{dirty ? t("Save and close") : t("Done")}</button>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- the page

type Filter = "all" | "nobody" | "missing" | "docs";
const PAGE = 120;

export function MediaPage({ graph, onFaces, onFolder, onClose, onPerson }: { graph: FamilyGraph; onFaces: () => void; /** Files for the photos without one. */ onFolder: () => void; onClose: () => void; onPerson: (id: string) => void }) {
  const [list, setList] = useState<MediaSummary[]>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<string>();
  useEffect(() => onTreeChange(() => setAttempt((a) => a + 1)), []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".dialog")) onClose(); };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose]);
  useEffect(() => { void api.mediaList().then(setList).catch((e) => setError(errorText(e))); }, [attempt]);
  useEffect(() => setShown(PAGE), [q, filter]);

  const isImage = (m: MediaSummary) => (m.mime ?? "image/").startsWith("image/");
  const counts = useMemo(() => ({
    all: list?.length ?? 0,
    nobody: list?.filter((m) => !m.uses).length ?? 0,
    missing: list?.filter((m) => !m.hasFile).length ?? 0,
    docs: list?.filter((m) => !isImage(m)).length ?? 0,
  }), [list]);
  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return (list ?? []).filter((m) =>
      (filter === "all" || (filter === "nobody" && !m.uses) || (filter === "missing" && !m.hasFile) || (filter === "docs" && !isImage(m))) &&
      words.every((w) => `${m.title ?? ""} ${m.file} ${m.date ?? ""}`.toLowerCase().includes(w)),
    ).sort((a, b) => compareText(a.title ?? a.file, b.title ?? b.file));
  }, [list, q, filter]);
  const tabs: [Filter, string][] = [["all", t("All")], ["nobody", t("Not linked to anyone")], ["missing", t("File missing")], ["docs", t("Documents")]];

  return (
    <div className="page media-page" role="region" aria-label={t("Photos and documents")}>
      <PageBar title={t("Photos and documents")} onClose={onClose}>{may.edit && !may.phone && counts.all > counts.docs && <button onClick={onFaces}>{t("Faces in photos…")}</button>}</PageBar>
      <div className="page-scroll">
        <div className="mp-body">
          <div className="mp-tools">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Filter by title or file name")} aria-label={t("Filter photos")} />
            <div className="seg" role="tablist">
              {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={filter === k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l} <span className="muted">{counts[k].toLocaleString()}</span></button>)}
            </div>
          </div>
          {may.edit && filter === "missing" && counts.missing > 0 && <div><button onClick={onFolder}>{t("Add them from a folder…")}</button></div>}
          {error && <p className="error" role="alert">{error}</p>}
          {!list ? <div className="spinner" /> : !rows.length ? <p className="muted">{list.length ? t("Nothing matches. Try fewer letters, or look under All.") : t("No photos or documents yet. Add them on someone's profile, under Photos and documents.")}</p> : (
            <div className="mp-grid">
              {rows.slice(0, shown).map((m) => (
                <button key={m.id} className="mp-item" onClick={() => setOpen(m.id)} title={m.title ?? m.file}>
                  {!m.hasFile ? <span className="doc-tile missing"><span className="doc-ext">?</span><span className="doc-name">{t("File missing")}</span></span>
                    : isImage(m) ? <img src={mediaThumbUrl(m)} alt="" loading="lazy" /> : <DocTile name={m.file} />}
                  <span className="mp-cap">{m.title ?? m.file}</span>
                  <span className="mp-sub muted">{[m.date, m.people ? tn(m.people, "{n} person", "{n} people") : m.uses ? "" : t("not linked")].filter(Boolean).join(" · ") || "\u00a0"}</span>
                </button>
              ))}
            </div>
          )}
          {rows.length > shown && <button className="more" onClick={() => setShown(shown + PAGE * 2)}>{tn(rows.length - shown, "Show more ({n} left)", "Show more ({n} left)")}</button>}
        </div>
      </div>
      {open && <MediaEditor mediaId={open} graph={graph} onClose={() => setOpen(undefined)} onPerson={onPerson} />}
    </div>
  );
}
