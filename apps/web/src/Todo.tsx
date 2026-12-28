// To-dos: what there is to find out about someone. Added from the menus and on
// their profile, listed together under Lists & charts › To do.

import { useEffect, useState } from "react";
import { count, dateText, displayName, parseDateInput, t, years, type FamilyGraph, type Todo, type TodoRow } from "@atavus/model";
import { api, errorText, onTreeChange } from "./api";
import { Avatar } from "./Avatar";
import { Dialog, Field } from "./editors";
import { may } from "./me";
import { ToolPage } from "./Menus";
import type { ProfileSection } from "./PersonActions";

export const today = () => { const d = new Date(), two = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
export const day = (iso: string) => dateText(parseDateInput(iso).value) || iso;

/** Add one, or change what it says. */
export function TodoDialog({ personId, name, todo, onClose }: { personId: string; name?: string; todo?: Todo; onClose: () => void }) {
  const [text, setText] = useState(todo?.text ?? "");
  return (
    <Dialog title={todo ? t("Change the to-do") : name ? t("To do for {name}", { name }) : t("To do")} onClose={onClose} onSave={async () => { await api.edit({ cmd: "todo.save", personId, ...(todo && { noteId: todo.id }), text }); }}>
      <Field label={t("What is there to find out or do?")} wide><textarea rows={3} maxLength={2000} value={text} data-autofocus placeholder={t("e.g. Find the confirmation, about 1865")} onChange={(e) => setText(e.target.value)} /></Field>
    </Dialog>
  );
}

/** One to-do with its tick box; on the page of all of them, with whose it is. */
export function TodoItem({ personId, todo, onEdit, onError, children }: { personId: string; todo: Todo; onEdit: () => void; onError: (e: string | undefined) => void; children?: React.ReactNode }) {
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); onError(undefined); try { await fn(); } catch (e) { onError(errorText(e)); } finally { setBusy(false); } };
  return (
    <li className={todo.done ? "td-done" : ""}>
      <div className="ck-main">
        {children}
        <label className="td-text"><input type="checkbox" checked={!!todo.done} disabled={busy || !may.edit} onChange={(e) => { const on = e.target.checked ? today() : null; void act(() => api.edit({ cmd: "todo.done", personId, noteId: todo.id, on })); }} />
          <span><span className="td-words">{todo.text}</span>{todo.done && <span className="muted small"> {t("done {date}", { date: day(todo.done) })}</span>}</span></label>
      </div>
      {may.edit && !todo.done && <button disabled={busy} onClick={onEdit}>{t("Edit")}</button>}
      {may.edit && <button disabled={busy} title={t("It can be undone")} onClick={() => void act(() => api.edit({ cmd: "note.remove", owner: { kind: "person", id: personId }, noteId: todo.id }))}>{t("Remove")}</button>}
    </li>
  );
}

export function TodoPage({ graph, onClose, onPerson }: { graph: FamilyGraph; onClose: () => void; onPerson: (id: string, section?: ProfileSection) => void }) {
  const [d, setD] = useState<{ open: TodoRow[]; done: TodoRow[] }>(), [view, setView] = useState<"open" | "done">("open"), [error, setError] = useState<string>(), [editing, setEditing] = useState<TodoRow>();
  useEffect(() => {
    let live = true;
    const load = () => void api.todos().then((x) => live && setD(x), (e) => live && setError(errorText(e)));
    load();
    const off = onTreeChange(load);
    return () => { live = false; off(); };
  }, []);
  const rows = d?.[view].filter((r) => graph.persons.has(r.personId)) ?? [];
  return (
    <ToolPage name="todo-page" label={t("To do")} onClose={onClose}>
      <p className="muted">{view === "open" ? t("What you want to find out about people, the closest to the home person first.") : t("What you want to find out about people, the latest first.")} {t("Add one with “+ To do” under More on a person, or with “Put on my list” in What to look for.")}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!d ? !error && <div className="spinner" /> : <>
        <div className="seg" role="group" aria-label={t("Which list")}>
          {(["open", "done"] as const).map((v) => <button key={v} className={v === view ? "on" : ""} aria-pressed={v === view} onClick={() => setView(v)}>{v === "open" ? t("To do") : t("Done")} <span className="muted">{count(d[v].length)}</span></button>)}
        </div>
        {!rows.length && <p className="muted">{view === "open" ? t("Nothing on the list.") : t("Nothing ticked off yet.")}</p>}
        <ul className="ck-list">
          {rows.map((r) => { const p = graph.persons.get(r.personId)!; return (
            <TodoItem key={`${r.personId} ${r.id}`} personId={r.personId} todo={r} onEdit={() => setEditing(r)} onError={setError}>
              <button className="dp-person link" onClick={() => onPerson(r.personId, "todo")}><Avatar person={p} size={36} /><span><strong>{displayName(p)}</strong><span className="muted small"> {years(p) || t("no dates")}{r.words && ` · ${r.words}`}</span></span></button>
            </TodoItem>
          ); })}
        </ul>
      </>}
      {editing && <TodoDialog personId={editing.personId} todo={editing} onClose={() => setEditing(undefined)} />}
    </ToolPage>
  );
}
