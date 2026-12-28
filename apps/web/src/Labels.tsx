// Tags on people: one's own labels ("Emigrated", "Ask the cousins"). On the
// profile and in the panel, on many at once from the People list, and all of
// them in one window. (Tags.tsx is about people in photos.)

import { useEffect, useState } from "react";
import { count, t, tn, type TagCount } from "@atavus/model";
import { api, errorText, onTreeChange } from "./api";
import { Dialog, Field } from "./editors";
import { may } from "./me";

/** The tags there are; fetched again after each change. */
export function useTags(on = true): TagCount[] | undefined {
  const [tags, setTags] = useState<TagCount[]>();
  useEffect(() => {
    if (!on) return;
    let live = true;
    const load = () => void api.filters().then((x) => live && setTags(x.tags), () => {});
    load();
    const off = onTreeChange(load);
    return () => { live = false; off(); };
  }, [on]);
  return tags;
}
const people = (n: number) => tn(n, "{n} person", "{n} people");

/** Someone's tags, with a field to add one; for those who edit. */
export function PersonTags({ personId, tags = [], quiet }: { personId: string; tags?: string[]; /** Nothing at all without tags. */ quiet?: boolean }) {
  const [adding, setAdding] = useState(false), [text, setText] = useState(""), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  const known = useTags(adding);
  useEffect(() => { setAdding(false); setText(""); setError(undefined); }, [personId]);
  if (!may.edit || (quiet && !tags.length)) return null;
  const change = async (c: { add?: string[]; remove?: string[] }) => {
    setBusy(true); setError(undefined);
    try { await api.edit({ cmd: "tags.change", personIds: [personId], ...c }); setText(""); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="person-tags">
      {tags.map((x) => <span key={x} className="person-tag">{x}<button disabled={busy} onClick={() => void change({ remove: [x] })} title={t("Take “{tag}” off", { tag: x })} aria-label={t("Take the tag {tag} off", { tag: x })}>×</button></span>)}
      {adding ? (
        <form onSubmit={(e) => { e.preventDefault(); if (text.trim() && !busy) void change({ add: [text] }); }}>
          <input autoFocus list="tags-known" maxLength={60} value={text} placeholder={t("Tag, then Enter")} aria-label={t("New tag")} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setAdding(false); setText(""); } }} onBlur={() => { if (!text.trim()) setAdding(false); }} />
          <datalist id="tags-known">{known?.filter((k) => !tags.includes(k.name)).map((k) => <option key={k.name} value={k.name} />)}</datalist>
        </form>
      ) : <button className="chip-add" onClick={() => setAdding(true)} title={t("A label of your own, to find people by")}>{t("+ Tag")}</button>}
      {error && <span className="error small" role="alert">{error}</span>}
    </div>
  );
}

/** Put a tag on many people, or take one off. */
export function TagMany({ ids, onClose }: { ids: string[]; onClose: () => void }) {
  const known = useTags(), [off, setOff] = useState(false), [text, setText] = useState("");
  return (
    <Dialog title={tn(ids.length, "Tag {n} person", "Tag {n} people")} saveLabel={off ? t("Take it off") : t("Put it on")} onClose={onClose} onSave={async () => { await api.edit({ cmd: "tags.change", personIds: ids, ...(off ? { remove: [text] } : { add: [text] }) }); }}>
      <div className="seg" role="group" aria-label={t("What to do")}>
        <button type="button" className={off ? "" : "on"} aria-pressed={!off} onClick={() => setOff(false)}>{t("Put a tag on")}</button>
        <button type="button" className={off ? "on" : ""} aria-pressed={off} disabled={!known?.length} onClick={() => setOff(true)}>{t("Take a tag off")}</button>
      </div>
      <Field label={t("Tag")} wide><input value={text} maxLength={60} required data-autofocus placeholder={off ? t("Which one") : t("A new one, or one below")} onChange={(e) => setText(e.target.value)} /></Field>
      {!!known?.length && <div className="person-tags">{known.map((k) => <button type="button" key={k.name} className={`person-tag${text === k.name ? " on" : ""}`} aria-pressed={text === k.name} onClick={() => setText(k.name)}>{k.name} <span className="muted">{count(k.people)}</span></button>)}</div>}
    </Dialog>
  );
}

/** All tags: who has them, another name, or away with one. */
export function TagsDialog({ onShow, onClose }: { onShow: (tag: string) => void; onClose: () => void }) {
  const tags = useTags(), [at, setAt] = useState<{ tag: string; to: string | null }>(), [error, setError] = useState<string>();
  const save = async () => { if (!at) return; setError(undefined); try { await api.edit({ cmd: "tag.rename", tag: at.tag, to: at.to }); setAt(undefined); } catch (e) { setError(errorText(e)); } };
  return (
    <Dialog title={t("Tags")} readOnly onClose={onClose} onSave={() => {}}>
      {!tags ? <div className="spinner" /> : !tags.length ? <p className="muted">{t("No tags yet. Put one on someone with “+ Tag” on their profile, or tick people in this list and choose “Tag…”.")}</p> : (
        <ul className="ck-list">{tags.map((k) => (
          <li key={k.name}>
            {at?.tag === k.name && at.to !== null ? <>
              <input className="grow" autoFocus value={at.to} maxLength={60} aria-label={t("New name for {name}", { name: k.name })} onChange={(e) => setAt({ tag: k.name, to: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }} />
              <button type="button" className="primary" disabled={!at.to.trim()} onClick={() => void save()}>{t("Rename")}</button><button type="button" onClick={() => setAt(undefined)}>{t("Cancel")}</button>
            </> : at?.tag === k.name ? <>
              <span className="grow">{tn(k.people, "Take “{tag}” off {n} person?", "Take “{tag}” off {n} people?", { tag: k.name })}</span>
              <button type="button" className="danger" onClick={() => void save()}>{t("Take it off")}</button><button type="button" onClick={() => setAt(undefined)}>{t("No")}</button>
            </> : <>
              <button type="button" className="link grow" onClick={() => onShow(k.name)}><strong>{k.name}</strong> <span className="muted">{people(k.people)}</span></button>
              <button type="button" onClick={() => setAt({ tag: k.name, to: k.name })}>{t("Rename")}</button><button type="button" onClick={() => setAt({ tag: k.name, to: null })}>{t("Remove")}</button>
            </>}
          </li>
        ))}</ul>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Dialog>
  );
}
