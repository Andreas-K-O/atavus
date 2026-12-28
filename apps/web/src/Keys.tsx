// What the keys do ("?"), and the keys of the tree itself. Charts and the map
// have the same ones for moving around, in their own pages.

import { Fragment, useEffect, useRef } from "react";
import { msg, say, t, type Marked } from "@atavus/model";
import type { TreeView } from "@atavus/treeview";
import { Dialog } from "./editors";
import { may } from "./me";

export const typing = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);
/** Something lies over the tree and has the keys. */
const covered = () => !!document.querySelector(".page, .dialog, .viewer, .menu-panel, .add-menu, .history");

const WAYS = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" } as const;

/** Keys while the tree is what one looks at. */
export function useTreeKeys(view: TreeView | undefined, onOpen: (personId: string) => void) {
  const open = useRef(onOpen);
  open.current = onOpen;
  useEffect(() => {
    if (!view) return;
    // after a click in the panel the arrows scroll it, as anywhere
    let inPanel = false;
    const press = (e: PointerEvent) => { inPanel = !!(e.target as Element).closest?.(".panel-scroll"); };
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || covered()) return;
      const way = WAYS[e.key as keyof typeof WAYS], chosen = view.selectedId;
      if (way) {
        if (inPanel) return;
        if (chosen && !e.shiftKey) view.step(way); else view.steer(e.key);
      } else if (e.key === "+" || e.key === "=") view.zoomBy(1.25);
      else if (e.key === "-") view.zoomBy(0.8);
      else if (e.key === "0") view.fit();
      else if (e.key === "Enter" && !chosen && e.target === view.element && view.focusId) view.select(view.focusId);
      else if (e.key === "Enter" && chosen && !(e.target as Element).closest?.("button, a, summary, [role=button]")) open.current(chosen);
      else return;
      e.preventDefault();
    };
    addEventListener("pointerdown", press, true); addEventListener("keydown", key);
    return () => { removeEventListener("pointerdown", press, true); removeEventListener("keydown", key); };
  }, [view]);
}

/** The key, marked when it has words in it, and what it does. */
type Key = [key: Marked | string, what: Marked];
const KEYS: { title: Marked; keys: Key[] }[] = [
  { title: msg("The tree, charts and the map"), keys: [
    ["+  −", msg("Zoom in and out")], ["0", msg("Fit everything in the window")], ["←  →  ↑  ↓", msg("Move the view, for as long as you hold them")],
    [msg("Tab, then Enter", "keys"), msg("In the tree: choose the person it is around")],
  ] },
  { title: msg("The tree, with someone chosen"), keys: [
    ["↑  ↓", msg("Go to a parent or a child")], ["←  →", msg("Go to the one beside: a partner, brother or sister")], [msg("Shift + arrow", "keys"), msg("Move the view")], [msg("Enter", "keys"), msg("Open the profile")], [msg("T  Double-click", "keys"), msg("Show in tree: the tree around them")], [msg("Esc", "keys"), msg("Choose nobody")],
    [msg("Right-click", "keys"), msg("A menu for that person")], [msg("Ctrl + click", "keys"), msg("Pick several people")],
    [msg("Ctrl + P", "keys"), msg("Print the tree as it is opened")],
  ] },
  { title: msg("Everywhere"), keys: [
    ["/", msg("Search")], ["T", msg("Show in tree: whoever's profile is open, or who is chosen on a chart")], [msg("Esc", "keys"), msg("Close what is open")], ["?", msg("This list")],
    ...(may.edit ? [[msg("Ctrl + Enter", "keys"), msg("Save what you are filling in")], [msg("Ctrl + Z", "keys"), msg("Undo")], [msg("Ctrl + Y", "keys"), msg("Redo")]] as Key[] : []),
  ] },
  { title: msg("Photos"), keys: [["←  →", msg("The photo before and after")]] },
];

export function KeysDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title={t("Keys and mouse")} readOnly onClose={onClose} onSave={() => {}}>
      <dl className="keys">
        {KEYS.map((g) => <Fragment key={say(g.title)}><h3>{say(g.title)}</h3>{g.keys.map(([k, what]) => <div key={say(what)}><dt>{say(k as Marked).split(" + ").map((x, i) => <Fragment key={x}>{i > 0 && " + "}{x.split("  ").map((y) => <kbd key={y}>{y}</kbd>)}</Fragment>)}</dt><dd>{say(what)}</dd></div>)}</Fragment>)}
      </dl>
    </Dialog>
  );
}
