import { useLayoutEffect, useRef, useState } from "react";
import { t, type ProfileNote } from "@atavus/model";

/**
 * A note. Its HTML was made safe on the server (model/richtext.ts: a short
 * list of tags, checked links, nothing that runs). Long notes start folded.
 */
export function RichNote({ note, label }: { note: ProfileNote; label?: string }) {
  const body = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = body.current;
    if (el) setLong(el.scrollHeight > el.clientHeight + 8);
  }, [note.html]);
  return (
    <div className={`note${open ? " open" : ""}${long && !open ? " folded" : ""}`}>
      {label && <div className="note-label">{label}</div>}
      <div className="note-body" ref={body} dangerouslySetInnerHTML={{ __html: note.html }} />
      {(long || open) && (
        <button className="link" onClick={() => setOpen(!open)}>{open ? t("Show less") : t("Show all ({n}k characters)", { n: Math.max(1, Math.round(note.length / 1000)) })}</button>
      )}
    </div>
  );
}
