// Others who change the same tree: their changes come in by themselves, and
// saving over what someone else has just saved is asked about.

import { locale } from "./words";
import { ago, t } from "@atavus/model";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useBackCloses } from "./back-forward";
import { HoldFocus } from "./focus";
import { TREE } from "./tree-address";

/** This page, for the server: what it changed itself is no news to it. */
export const PAGE = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** The version of the tree this page shows. */
let shown = 0;
export const sawVersion = (v: number) => { if (v > shown) shown = v; };
export const versionShown = () => shown;

// ---------------------------------------------------------------- forms: filled in from the tree as it was when they were opened

const forms = new Set<{ base: number }>();
/** Call in a form that stays open while someone types: saving then tells the server how old it is. */
export function useForm() {
  useEffect(() => { const f = { base: shown }; forms.add(f); return () => void forms.delete(f); }, []);
}
/** The user has seen what others did up to here, and decided. */
export const decided = (version: number) => { for (const f of forms) f.base = Math.max(f.base, version); };
export const formBase = () => Math.min(shown, ...[...forms].map((f) => f.base));

// ---------------------------------------------------------------- news

export interface Last { version?: number; page?: string; by?: string; label?: string; kind?: "edit" | "undo" | "redo"; /** Waiting for an answer; only told to those who edit. */ suggestions?: number }
const EVERY = 4000;
/** Asks the server whether someone else has changed the tree, while this page is looked at. */
export function watchOthers(onNews: (l: Last & { version: number }) => void, onSuggestions: (n: number) => void): () => void {
  let waiting = 0, timer: ReturnType<typeof setTimeout>, over = false, asking = false;
  const look = async () => {
    clearTimeout(timer);
    if (over || asking || document.hidden) return;
    asking = true;
    try {
      const r = await fetch(`/api/trees/${encodeURIComponent(TREE!)}/last-change`);
      const l = r.ok ? (await r.json()) as Last : {};
      if (!over && l.suggestions !== undefined && l.suggestions !== waiting) onSuggestions((waiting = l.suggestions));
      if (!over && l.version && shown && l.version > shown) { const { version } = l; sawVersion(version); if (l.page !== PAGE) onNews({ ...l, version }); }
    } catch { /* the server is away: next time */ }
    asking = false;
    if (!over) timer = setTimeout(look, EVERY);
  };
  const seen = () => void look();
  document.addEventListener("visibilitychange", seen);
  timer = setTimeout(look, 300);
  return () => { over = true; clearTimeout(timer); document.removeEventListener("visibilitychange", seen); };
}

// ---------------------------------------------------------------- the same thing changed twice

export interface Conflict { by?: string; label: string; at: string; version: number; rows: { what: string; theirs: string; mine: string }[]; removing: boolean }
let ask: ((c: Conflict) => Promise<boolean>) | undefined;
/** Whose version is kept: true is the one of whoever is here. */
export const askWhose = (c: Conflict): Promise<boolean> => (ask ? ask(c) : Promise.resolve(false));

export function WhoseDialog() {
  const [asked, setAsked] = useState<{ c: Conflict; answer: (mine: boolean) => void }>();
  useEffect(() => { ask = (c) => new Promise((answer) => setAsked({ c, answer })); return () => { ask = undefined; }; }, []);
  useEffect(() => {
    if (!asked) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); asked.answer(false); setAsked(undefined); } };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [asked]);
  useBackCloses(() => { asked?.answer(false); setAsked(undefined); }, !!asked);
  if (!asked) return null;
  const { c } = asked, who = c.by ?? t("Someone"), time = new Date(c.at).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  const say = (mine: boolean) => { asked.answer(mine); setAsked(undefined); };
  return createPortal(
    <div className="dialog-back whose">
      <div className="dialog" role="alertdialog" aria-modal aria-label={t("{who} changed this too", { who })}>
        <HoldFocus />
        <h2>{t("{who} changed this too", { who })}</h2>
        <div className="dialog-body">
          <p>{c.by ? c.removing ? t("{by} saved “{label}” at {time}, while you had this open. You are about to remove it.", { by: c.by, label: ago(c.label), time }) : t("{by} saved “{label}” at {time}, while you had this open.", { by: c.by, label: ago(c.label), time }) : c.removing ? t("Someone saved “{label}” at {time}, while you had this open. You are about to remove it.", { label: ago(c.label), time }) : t("Someone saved “{label}” at {time}, while you had this open.", { label: ago(c.label), time })}</p>
          {c.rows.length > 0 && (
            <table className="whose-rows"><thead><tr><th /><th>{c.by ?? t("Theirs")}</th><th>{t("Yours")}</th></tr></thead>
              <tbody>{c.rows.map((r, i) => <tr key={i}><th>{r.what}</th><td>{r.theirs}</td><td>{r.mine}</td></tr>)}</tbody></table>
          )}
          <p className="muted small">{c.removing ? t("If you remove it, theirs stays in the history. If you keep theirs, what you typed is not saved, but the form stays open.") : t("If you save yours, theirs stays in the history. If you keep theirs, what you typed is not saved, but the form stays open.")}</p>
        </div>
        <div className="dialog-actions"><span className="grow" />
          <button type="button" autoFocus onClick={() => say(false)}>{c.by ? t("Keep {by}'s", { by: c.by }) : t("Keep theirs")}</button>
          <button type="button" className="primary" onClick={() => say(true)}>{c.removing ? t("Remove it anyway") : t("Save mine")}</button>
        </div>
      </div>
    </div>, document.body);
}
