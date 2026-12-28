// What can be done with a person: the same buttons, in the same order, in the
// panel beside the tree and on the profile page.

import { useEffect, useRef, useState } from "react";
import { t, tn, type FamilyGraph, type Profile } from "@atavus/model";
import type { TreeView } from "@atavus/treeview";
import { api } from "./api";
import { may } from "./me";
import { canSuggest, SuggestDialog } from "./Suggestions";
import { AddMenu, keepInside, RemovePersonDialog, type AddChoice } from "./Relatives";
import { TodoDialog } from "./Todo";

/** The pages of a profile (ProfilePage.tsx). */
export type ProfileSection = "overview" | "biography" | "events" | "personal" | "names" | "details" | "notes" | "photos" | "sources" | "family" | "others" | "related" | "charts" | "sites" | "todo" | "merge" | "records";

export interface PersonActionProps {
  graph: FamilyGraph;
  view: TreeView;
  isHome: boolean;
  /** Nothing: link someone who is in the tree already. */
  onAdd: (c?: AddChoice) => void;
  onShowInTree: () => void;
  /** Open one of the pages of their profile. */
  onSection: (s: ProfileSection) => void;
  onHome: () => void;
  /** Open another person: the one kept after a merge. */
  onPerson: (id: string) => void;
}

/** Someone who is only "Living" here has nothing to search with. */
export const canSearch = (p: Profile) => may.living || !p.livingSet;

/** Keep someone from everyone who can only look, or not any more. It can be undone like any change. */
const privacy = (p: Profile) => ({ label: p.private ? t("No longer private") : t("Make private"), act: () => void api.edit({ cmd: "person.update", personId: p.person.id, private: !p.private }) });

export interface ActionItem { label: string; act: () => void; danger?: boolean; /** Opens a window in place of a card's menu. */ stays?: boolean }
/** What is under More in the panel, and at the bottom of a card's menu in the tree. */
export function moreItems(p: Profile, o: Pick<PersonActionProps, "isHome" | "onSection" | "onHome"> & { copies: number; onJump?: () => void; onRemove: () => void; onTodo: () => void }): ActionItem[] {
  return [
    ...(o.copies > 1 && o.onJump ? [{ label: tn(o.copies, "Go to the copy with ancestors (shown {n} time)", "Go to the copy with ancestors (shown {n} times)"), act: o.onJump }] : []),
    { label: t("How are we related?"), act: () => o.onSection("related") },
    { label: t("Charts and reports"), act: () => o.onSection("charts") },
    ...(canSearch(p) ? [{ label: t("Search on other sites"), act: () => o.onSection("sites") }] : []),
    ...(may.edit ? [
      { label: t("+ To do…"), act: o.onTodo, stays: true },
      ...(o.isHome ? [] : [{ label: t("Make home person"), act: o.onHome }]),
      { label: t("Merge with…"), act: () => o.onSection("merge") },
      privacy(p),
      { label: t("Remove from the tree…"), act: o.onRemove, danger: true, stays: true },
    ] : []),
  ];
}

/** Under More on a profile: its own menu at the left has the rest. */
const profileMore = (p: Profile, o: Pick<PersonActionProps, "isHome" | "onHome" | "onAdd"> & { onRemove: () => void; onTodo: () => void }): ActionItem[] => !may.edit ? [] : [
  { label: t("+ To do…"), act: o.onTodo },
  { label: t("Link to someone already in the tree…"), act: () => o.onAdd() },
  ...(o.isHome ? [] : [{ label: t("Make home person"), act: o.onHome }]),
  privacy(p),
  { label: t("Remove from the tree…"), act: o.onRemove, danger: true },
];

/** Add relative, show in tree, and the rest under "More". The buttons for editing come before these. */
export function PersonActions({ p, inTree, inProfile, addFirst, copies = 0, onJump, ...props }: PersonActionProps & { p: Profile; /** The tree is about them already. */ inTree?: boolean; inProfile?: boolean; /** Adding a relative is the main thing here. */ addFirst?: boolean; copies?: number; onJump?: () => void }) {
  const id = p.person.id, { graph } = props;
  const [open, setOpen] = useState<"add" | "more">(), [asking, setAsking] = useState<"remove" | "suggest" | "sent" | "todo">();
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => { setOpen(undefined); setAsking(undefined); }, [id]);
  useEffect(() => {
    if (open !== "more") return;
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(undefined); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); setOpen(undefined); } };
    addEventListener("mousedown", down); addEventListener("keydown", key, true);
    return () => { removeEventListener("mousedown", down); removeEventListener("keydown", key, true); };
  }, [open]);
  const onRemove = () => setAsking("remove"), onTodo = () => setAsking("todo");
  const more = inProfile ? profileMore(p, { ...props, onRemove, onTodo }) : moreItems(p, { ...props, copies, onJump, onRemove, onTodo });
  const item = (label: string, act: () => void, danger?: boolean) => <button key={label} role="menuitem" className={`menu-item${danger ? " danger-text" : ""}`} onClick={() => { setOpen(undefined); act(); }}>{label}</button>;
  return (
    <>
      {may.edit && (
        <span className="add-wrap">
          <button className={addFirst ? "primary" : open === "add" ? "on" : ""} aria-haspopup="menu" aria-expanded={open === "add"} onClick={() => setOpen(open === "add" ? undefined : "add")} title={t("Add a father, mother, partner, child or sibling")}>{t("+ Add relative")}</button>
          {open === "add" && graph.persons.has(id) && <AddMenu graph={graph} personId={id} style={{ left: 0, top: "calc(100% + 4px)" }} onClose={() => setOpen(undefined)} onPick={(c) => { setOpen(undefined); props.onAdd(c); }} />}
        </span>
      )}
      {canSuggest(p) && <button onClick={() => setAsking("suggest")} title={t("Something is wrong or missing")}>{t("Suggest a change…")}</button>}
      {!inTree && <button onClick={props.onShowInTree} title={t("The tree around this person (T)")}>{t("Show in tree")}</button>}
      {more.length > 0 && <span className="menu-wrap" ref={box}>
        <button className={open === "more" ? "on" : ""} aria-haspopup="menu" aria-expanded={open === "more"} onClick={() => setOpen(open === "more" ? undefined : "more")}>⋯ {t("More")}</button>
        {open === "more" && (
          <div className="menu-panel pa-more" ref={keepInside} role="menu" aria-label={t("More")}>
            {more.map((m) => item(m.label, m.act, m.danger))}
          </div>
        )}
      </span>}
      {asking === "sent" && <span className="muted small" role="status">{t("Sent. What comes of it is in Lists & charts › Suggestions.")}</span>}
      {asking === "suggest" && <SuggestDialog p={p} onClose={() => setAsking((a) => (a === "sent" ? a : undefined))} onSent={() => setAsking("sent")} />}
      {asking === "todo" && <TodoDialog personId={id} name={p.person.name} onClose={() => setAsking(undefined)} />}
      {asking === "remove" && <RemovePersonDialog p={p} view={props.view} graph={graph} onClose={() => setAsking(undefined)} />}
    </>
  );
}
