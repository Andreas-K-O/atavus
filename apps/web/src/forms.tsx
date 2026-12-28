// What every form does: nothing typed is thrown away without asking, and
// Ctrl+Enter saves.

import { t } from "@atavus/model";
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

/** Everything filled in or chosen in a form, as one text. What was typed to search with is nothing to lose. */
function contents(box: HTMLElement): string {
  return [...box.querySelectorAll<HTMLElement>("input, select, textarea, [contenteditable], [aria-checked], [aria-pressed], .pick-list [aria-selected=true], [data-typed]")].map((el) => {
    if (el instanceof HTMLInputElement) return el.type === "search" ? "" : el.type === "checkbox" || el.type === "radio" ? String(el.checked) : `=${el.value}`;
    if (el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return `=${el.value}`;
    if (el.isContentEditable) return el.innerHTML;
    return el.getAttribute("aria-checked") ?? el.getAttribute("aria-pressed") ?? el.textContent ?? "";
  }).join("\n");
}

interface Open { changed: () => boolean; ask: (a: Asked) => void }
interface Asked { leave: () => void; stay?: () => void }
const open = new Set<Open>();
/** The form in the panel: choosing someone else in the tree would close it. */
let inPanel: Open | undefined;

/** Something is about to close the form in the panel. False: there is nothing to lose, so go on. */
export function askPanel(leave: () => void, stay?: () => void): boolean {
  if (!inPanel?.changed()) return false;
  inPanel.ask({ leave, stay });
  return true;
}

// closing or reloading the browser's page: the browser asks in its own words
addEventListener("beforeunload", (e) => { if ([...open].some((f) => f.changed())) e.preventDefault(); });

/**
 * Asks before a changed form is closed by Esc, by Back, or by a click elsewhere.
 * `leave` closes it when nothing was changed and asks otherwise; `asking` must
 * be drawn. What the form was is read at the first key or click in it, when
 * everything that is fetched for it is there.
 */
export function useUnsaved(box: RefObject<HTMLElement | null>, close: () => void, o: { /** Known by the form itself. */ changed?: boolean; /** Being saved, or nothing to save. */ off?: boolean; panel?: boolean } = {}): {
  leave: () => void; changed: () => boolean; /** It has been saved and stays open. */ fresh: () => void; asking: ReactNode;
} {
  const [asked, setAsked] = useState<Asked>();
  const was = useRef<string | null>(undefined); // null: changed before we could look
  const now = useRef({ close, asked, ...o });
  now.current = { close, asked, ...o };
  const back = useRef<HTMLElement>(null); // the field they were in, also when a click elsewhere has left it
  const changed = useCallback(() => {
    const n = now.current;
    if (n.off) return false;
    if (n.changed !== undefined) return n.changed;
    return was.current === null || (was.current !== undefined && !!box.current && contents(box.current) !== was.current);
  }, [box]);
  const ask = useCallback((a: Asked) => setAsked(a), []);
  const keep = useCallback(() => { const a = now.current.asked; setAsked(undefined); a?.stay?.(); setTimeout(() => back.current?.focus()); }, []);
  const leave = useCallback(() => {
    if (now.current.asked) keep(); // Back, while being asked
    else if (changed()) ask({ leave: () => now.current.close() });
    else now.current.close();
  }, [ask, changed, keep]);
  const fresh = useCallback(() => { was.current = undefined; }, []);
  useEffect(() => {
    const el = box.current, me: Open = { changed, ask };
    const look = (e: Event) => { if (was.current === undefined && el) was.current = e.type === "input" ? null : contents(el); };
    const inField = (e: Event) => { back.current = e.target as HTMLElement; };
    el?.addEventListener("focusin", inField);
    const kinds = ["pointerdown", "keydown", "paste", "input"];
    for (const k of kinds) el?.addEventListener(k, look, true);
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && now.current.asked) { e.stopImmediatePropagation(); keep(); } };
    addEventListener("keydown", esc, true);
    open.add(me);
    if (now.current.panel) inPanel = me;
    return () => {
      el?.removeEventListener("focusin", inField);
      for (const k of kinds) el?.removeEventListener(k, look, true);
      removeEventListener("keydown", esc, true);
      open.delete(me);
      if (inPanel === me) inPanel = undefined;
    };
  }, [ask, box, changed, keep]);
  const asking = asked && createPortal(
    <div className="dialog-back asking" onMouseDown={(e) => e.stopPropagation()}>
      <div className="dialog" role="alertdialog" aria-modal aria-label={t("Throw away what you changed?")}>
        <h2>{t("Throw away what you changed?")}</h2>
        <div className="dialog-body"><p>{t("It has not been saved.")}</p></div>
        <div className="dialog-actions"><span className="grow" />
          <button type="button" className="danger-quiet" onClick={() => { setAsked(undefined); asked.leave(); }}>{t("Throw away")}</button>
          <button type="button" className="primary" autoFocus onClick={keep}>{t("Keep editing")}</button>
        </div>
      </div>
    </div>, document.body);
  return { leave, changed, fresh, asking };
}

// Ctrl+Enter: the form's own button, so it checks the fields and can't be pressed twice
addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || document.querySelector(".asking, .whose")) return;
  const from = e.target instanceof Element && e.target !== document.body ? e.target.closest("form") : [...document.querySelectorAll<HTMLFormElement>("form.dialog")].at(-1);
  const save = from?.querySelector<HTMLButtonElement>("button[type=submit]:not(.danger)");
  if (save) { e.preventDefault(); save.click(); }
});

/** A click anywhere on something opens it, but not on a link in it, or while marking its text. */
export const opensOnClick = (run: () => void) => (e: React.MouseEvent) => {
  if ((e.target as Element).closest("a, button, input, label, summary") || getSelection()?.isCollapsed === false) return;
  run();
};
