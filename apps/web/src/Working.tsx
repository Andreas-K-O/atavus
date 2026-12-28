// The sign in the corner that something is going on: imports, backups, exports,
// charts, downloads, in this tree or another. Click for all of it.

import { ago, tn, t } from "@atavus/model";
import { useEffect, useRef, useState } from "react";
import { imports, type WorkNow } from "./api";
import { addressOf, isHere } from "./tree-address";
import { doingNow, onDoing } from "./doing";

/** Shown when it takes longer than this, so that it doesn't blink at every click. */
const A_MOMENT = 700;
/** How often the server is asked, with something going on and without. */
const OFTEN = 700, SELDOM = 4000;
/** Pages with more about it, by kind of work. */
const PAGE: Record<string, string> = { import: "import", copy: "backups", restore: "backups", lists: "place-lists" };
/** Asked for by the sign: open this page of the menu. */
export const GO = "atavus-go";

interface Item { key: string; kind: string; label: string; tree?: string; part?: number }
const partOf = (w: { done?: number; total?: number }) => (w.total ? Math.min(1, (w.done ?? 0) / w.total) : undefined);

export function Working() {
  const [server, setServer] = useState<WorkNow>({ now: [], ended: null }), [, again] = useState(0), [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>, soon: ReturnType<typeof setTimeout>, over = false, asking = false;
    const look = async () => {
      clearTimeout(timer);
      if (asking || document.hidden) return; // a tab in the background asks nothing
      asking = true;
      let busy = false;
      try { const r = await fetch("/api/work"); if (r.ok && !over) { const w = await r.json() as WorkNow; busy = !!w.now.length; setServer(w); } } catch { if (!over) setServer((s) => ({ ...s, now: [] })); }
      asking = false;
      if (!over) { again((n) => n + 1); timer = setTimeout(look, busy || doingNow().length ? OFTEN : SELDOM); }
    };
    // something began or ended here: look when it has gone on for a moment
    const off = onDoing(() => { clearTimeout(soon); soon = setTimeout(look, doingNow().length ? A_MOMENT : 200); });
    const seen = () => { if (!document.hidden) void look(); };
    document.addEventListener("visibilitychange", seen);
    void look();
    return () => { over = true; clearTimeout(timer); clearTimeout(soon); off(); document.removeEventListener("visibilitychange", seen); };
  }, []);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); setOpen(false); } };
    addEventListener("mousedown", down); addEventListener("keydown", key, true);
    return () => { removeEventListener("mousedown", down); removeEventListener("keydown", key, true); };
  }, [open]);

  const known = new Set(server.now.map((w) => w.kind)), here = new Map<string, Item>();
  // several requests of one kind are one line
  for (const d of doingNow()) if (!known.has(d.kind) && Date.now() - d.at >= A_MOMENT) here.set(d.kind, { key: `here-${d.kind}`, kind: d.kind, label: ago(d.label), part: partOf(d) });
  const items: Item[] = [...server.now.filter((w) => w.ms >= A_MOMENT).map((w) => ({ key: w.id, kind: w.kind, label: ago(w.label), tree: w.tree, part: partOf(w) })), ...here.values()];
  const { ended } = server, first = items[0];
  useEffect(() => { if (!first && !ended) setOpen(false); }, [first, ended]);
  if (!first && !ended) return null;

  const go = (page: string) => { setOpen(false); dispatchEvent(new CustomEvent(GO, { detail: page })); };
  const seen = () => { const { id } = ended!; setServer((s) => ({ ...s, ended: null })); void imports.clear(id).catch(() => {}); };
  const endedText = ended && (ended.error ? t("“{file}” could not be imported", { file: ended.file }) : ended.into ? t("“{file}” is read", { file: ended.file }) : t("“{file}” is imported", { file: ended.name ?? ended.file }));
  const percent = (p?: number) => (p === undefined ? "" : `${Math.floor(p * 100)}%`);
  return (
    <div className="work" ref={box}>
      {open && (
        <div className="work-list" role="dialog" aria-label={t("What is going on")}>
          {items.map((w) => (
            <div key={w.key} className="work-item">
              <div className="work-line"><span>{w.label}</span><span className="muted small">{percent(w.part)}</span></div>
              {w.tree && <span className="muted small">{w.tree}</span>}
              <progress aria-label={w.label} {...(w.part !== undefined ? { value: w.part } : {})} />
              {PAGE[w.kind] && document.querySelector(".app") && <button className="link small" onClick={() => go(PAGE[w.kind]!)}>{t("Show more")}</button>}
            </div>
          ))}
          {ended && (
            <div className="work-item">
              <span>{endedText}</span>
              {ended.error && <span className="muted small">{ago(ended.error)}</span>}
              <div className="work-line">
                {ended.tree && (ended.into && isHere(ended.tree) && document.querySelector(".app") ? <button className="link" onClick={() => { seen(); go("aside"); }}>{t("See who is in it")}</button> : <a href={`${addressOf(ended.tree)}${ended.into ? "#l=aside" : ""}`} onClick={seen}>{ended.into ? t("See who is in it") : t("Open the tree")}</a>)}
                {document.querySelector(".app") && !(ended.into && !ended.error) && <button className="link" onClick={() => go("import")}>{ended.error ? t("Try again") : t("How it went")}</button>}
                <button className="link" onClick={seen}>{t("Dismiss")}</button>
              </div>
            </div>
          )}
        </div>
      )}
      <button className="work-sign" aria-expanded={open} title={t("What is going on")} onClick={() => setOpen(!open)}>
        {first ? <span className="work-ring" aria-hidden /> : <span aria-hidden>{ended!.error ? "!" : "✓"}</span>}
        {/* read out when it changes, without every percent */}
        <span role="status">{first ? first.label : endedText}{items.length > 1 && ` ${tn(items.length - 1, "and {n} more", "and {n} more")}`}</span>
        {first && <span className="muted small work-part">{percent(first.part)}</span>}
      </button>
    </div>
  );
}
