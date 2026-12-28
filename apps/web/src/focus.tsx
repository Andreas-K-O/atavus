// Where the keyboard is. A window keeps it while it is open and gives it back;
// a page takes it when it opens, so that a screen reader starts reading there.

import { useEffect, useRef, useState } from "react";

const CAN = "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, iframe, [contenteditable=true], [tabindex]:not([tabindex='-1'])";
const last = (css: string) => [...document.querySelectorAll<HTMLElement>(css)].at(-1);
const lost = () => !document.activeElement || document.activeElement === document.body;
const give = (el: Element | null | undefined) => {
  if (!(el instanceof HTMLElement) || el === document.body || !el.isConnected || !el.getClientRects().length || el.closest("[inert]")) return false;
  el.focus({ preventScroll: true });
  return document.activeElement === el;
};
/** What lies in front, as a whole. */
const front = () => last(".dialog, .viewer") ?? last(".page") ?? last(".panel") ?? last(".tree");
const toFront = () => {
  const el = front();
  if (!el) return;
  if (!el.hasAttribute("tabindex")) el.tabIndex = -1;
  give(el);
};

/** Inside a window (dialog, photo): takes the keyboard in, and gives it back to what opened it. */
export function HoldFocus() {
  const me = useRef<HTMLSpanElement>(null);
  const [from] = useState(() => document.activeElement); // before a field of the window takes it
  useEffect(() => {
    const box = me.current!.parentElement!;
    if (!box.contains(document.activeElement)) { box.tabIndex = -1; box.focus({ preventScroll: true }); }
    return () => { setTimeout(() => { if (lost() && !give(from)) toFront(); }); };
  }, []);
  return <span ref={me} hidden />;
}

// whether one goes about with Tab: only then is the whole tree outlined when it has the keyboard
const byTab = (on: boolean) => document.documentElement.classList.toggle("by-tab", on);
addEventListener("pointerdown", () => byTab(false), true);
addEventListener("keydown", (e) => { if (e.key === "Tab") byTab(true); }, true);

// Tab goes round inside the window in front
addEventListener("keydown", (e) => {
  if (e.key !== "Tab" || e.ctrlKey || e.altKey || e.defaultPrevented) return;
  const box = last(".dialog, .viewer");
  if (!box) return;
  const all = [...box.querySelectorAll<HTMLElement>(CAN)].filter((x) => x.getClientRects().length), at = document.activeElement;
  const end = e.shiftKey ? all[0] : all.at(-1), next = e.shiftKey ? all.at(-1) : all[0];
  if (next && at !== end && at !== box && box.contains(at)) return;
  if (next && at === box && !e.shiftKey) return;
  e.preventDefault();
  next?.focus();
});

/** The pages over the tree: only the one in front can be reached, and it has the keyboard; closing it goes back to what opened it. */
export function usePageFocus(list: string | undefined, person: string | undefined, chosen: string | undefined) {
  const from = useRef<(Element | null)[]>([]), was = useRef({ list, person });
  useEffect(() => {
    const at = document.activeElement, before = was.current, pages = [...document.querySelectorAll<HTMLElement>(".page")];
    pages.forEach((p, i) => { p.inert = i < pages.length - 1; });
    was.current = { list, person };
    const deep = (x: typeof before) => +!!x.list + +!!x.person, now = deep({ list, person }), then = deep(before);
    if (now > then) from.current[then] = at;
    if (before.list === list && before.person === person) { if (lost()) toFront(); return; } // someone else was chosen, from something that is gone now
    if (document.querySelector(".dialog, .viewer") || front()?.contains(document.activeElement)) return;
    if (now < then && give(from.current[now])) return;
    toFront();
  }, [list, person, chosen]);
}
