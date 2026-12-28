// The menu of a card in the tree, opened with a right-click: what is done most
// on top, then what is under More in the panel.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FamilyGraph, Profile } from "@atavus/model";
import { displayName, t } from "@atavus/model";
import type { TreeView } from "@atavus/treeview";
import { api } from "./api";
import { may, who } from "./me";
import { moreItems, type PersonActionProps } from "./PersonActions";
import { AddMenu, RemovePersonDialog, type AddChoice } from "./Relatives";
import { canSuggest, SuggestDialog } from "./Suggestions";
import { TodoDialog } from "./Todo";
import { star, useStars } from "./Stars";

export interface CardSpot { personId: string; x: number; y: number }

export function CardMenu({ at, graph, view, inTree, isHome, copies, onEdit, onAdd, onShowInTree, onJump, onSection, onHome, onSaid, onClose }: Omit<PersonActionProps, "onPerson"> & {
  at: CardSpot; graph: FamilyGraph; view: TreeView; inTree: boolean; copies: number; onEdit: () => void; onAdd: (c?: AddChoice) => void; onJump: () => void;
  onSaid: (text: string) => void; onClose: () => void;
}) {
  const id = at.personId;
  const [p, setP] = useState<Profile>();
  const [now, setNow] = useState<"menu" | "add" | "remove" | "suggest" | "todo">("menu"), starred = useStars().includes(id);
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => { let live = true; api.person(id).then((x) => live && setP(x), () => live && close.current()); return () => { live = false; }; }, [id]);
  // beside the mouse, but never outside the window
  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    b.style.left = `${Math.max(8, Math.min(at.x, innerWidth - r.width - 8))}px`;
    b.style.top = `${Math.max(8, Math.min(at.y, innerHeight - r.height - 8))}px`;
  }, [at, now, p]);
  useEffect(() => { if (p && now === "menu") box.current?.querySelector("button")?.focus({ preventScroll: true }); }, [p, now]);
  useEffect(() => {
    if (now !== "menu") return;
    const down = (e: Event) => { if (!box.current?.contains(e.target as Node)) close.current(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopImmediatePropagation(); close.current(); return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const all = [...(box.current?.querySelectorAll("button") ?? [])], i = all.indexOf(document.activeElement as HTMLButtonElement);
      e.preventDefault();
      all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
    };
    addEventListener("pointerdown", down, true); addEventListener("wheel", down, true); addEventListener("blur", close.current); addEventListener("keydown", key, true);
    const shut = close.current;
    return () => { removeEventListener("pointerdown", down, true); removeEventListener("wheel", down, true); removeEventListener("blur", shut); removeEventListener("keydown", key, true); };
  }, [now]);
  if (!p) return null;
  if (now === "remove") return <RemovePersonDialog p={p} view={view} graph={graph} onClose={onClose} />;
  if (now === "todo") return <TodoDialog personId={id} name={p.person.name} onClose={onClose} />;
  if (now === "suggest") return <SuggestDialog p={p} onClose={onClose} onSent={() => onSaid(t("Sent. What comes of it is in Lists & charts › Suggestions."))} />;
  const item = (label: string, act: () => void, danger?: boolean, stay?: boolean) => (
    <button key={label} role="menuitem" className={`menu-item${danger ? " danger-text" : ""}`} onClick={() => { if (!stay) onClose(); act(); }}>{label}</button>
  );
  if (now === "add") return (
    <div className="card-menu-at" ref={box}><AddMenu graph={graph} personId={id} style={{ position: "static" }} onClose={onClose} onPick={(c) => { onClose(); onAdd(c); }} /></div>
  );
  return (
    <div className="menu-panel pa-more card-menu-at" ref={box} role="menu" aria-label={t("Menu for {name}", { name: p.person.name })} onContextMenu={(e) => e.preventDefault()}>
      <div className="muted small cm-name">{displayName(graph.persons.get(id)!)}</div>
      {item(t("Profile"), () => onSection("overview"))}
      {may.edit && item(t("Edit"), onEdit)}
      {may.edit && item(t("Add relative…"), () => setNow("add"), false, true)}
      {canSuggest(p) && item(t("Suggest a change…"), () => setNow("suggest"), false, true)}
      <hr />
      {!inTree && item(t("Show in tree"), onShowInTree)}
      {!who.user?.guest && item(starred ? t("★ Take the star away") : t("☆ Star"), () => void star(id, !starred, (x) => graph.persons.has(x)))}
      {moreItems(p, { copies, isHome, onJump, onSection, onHome, onRemove: () => setNow("remove"), onTodo: () => setNow("todo") }).map((m) => item(m.label, m.act, m.danger, m.stays))}
    </div>
  );
}
