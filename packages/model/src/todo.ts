// To-dos: what someone wants to find out about a person. Each is a note on the
// person of the type "To Do", which Gramps has too. The text says so itself
// ("To do: …", "Done 2026-03-01: …"), so that it is still one after a trip
// through a program that knows no kinds of notes.

import { t as t_, msg, did } from "./words";
import { EditError, ownerName, str, type Tx } from "./edit";
import type { TreeIndex } from "./index-tree";
import { notePlain } from "./richtext";
import { newId, type Id, type Note, type Person, type Tree } from "./tree";
import { nearness, WORTH_GROUPS, wordsFor } from "./worth";

export const TODO = "To Do"; // not shown: kept in the tree
export interface Todo { /** Of the note. */ id: Id; text: string; /** The day it was ticked off, yyyy-mm-dd. */ done?: string }

const TYPED = /^to[\s-]?do$/i, PLAIN = /^(general|person note|note)$/i;
/** How the text begins; in a formatted note there can be tags before it. */
const HEAD = /^((?:\s|<[^>]*>)*)(?:To do|Done (\d{4}-\d\d-\d\d)):\s*/;

export function todoOf(n: Note | undefined): Todo | undefined {
  if (!n) return undefined;
  const m = HEAD.exec(n.text);
  if (!TYPED.test(n.type ?? "") && !(m && (!n.type || PLAIN.test(n.type)))) return undefined;
  const rest = m ? m[1]! + n.text.slice(m[0].length) : n.text;
  return { id: n.id, text: (n.format === "html" ? notePlain(rest) : rest).trim(), ...(m?.[2] && { done: m[2] }) };
}
export const todosOf = (t: Tree, p: Person): Todo[] => p.noteIds.flatMap((id) => todoOf(t.notes.get(id)) ?? []);

/** Add one, or change what one says (with noteId). */
export type TodoCommand = { cmd: "todo.save"; personId: Id; noteId?: Id; text: string }
  /** Tick one off, on the user's own day (yyyy-mm-dd), or take that back. */
  | { cmd: "todo.done"; personId: Id; noteId: Id; on: string | null };

const headOf = (done?: string) => (done ? `Done ${done}: ` : "To do: ");
function mine(tx: Tx, personId: Id, noteId: Id): [Note, Todo] {
  const p = tx.get<Person>("persons", personId, "person"), n = p.noteIds.includes(noteId) ? tx.get<Note>("notes", noteId, "note") : undefined, x = todoOf(n);
  if (!n || !x) throw new EditError(t_("That to-do is not there any more: reload."));
  return [n, x];
}
export function todoSave(tx: Tx, c: Extract<TodoCommand, { cmd: "todo.save" }>): string {
  const text = str(c.text, "To-do", 2000)?.replace(/\r\n/g, "\n").trim(), whose = ownerName(tx, { kind: "person", id: c.personId });
  if (!text) throw new EditError(t_("Say what there is to do."));
  if (c.noteId) {
    const [n, x] = mine(tx, c.personId, c.noteId);
    n.text = headOf(x.done) + text; n.type = TODO; delete n.format;
    return did("Changed a to-do for {whose}", { whose });
  }
  tx.get<Person>("persons", c.personId, "person").noteIds.push(tx.create<Note>("notes", { id: newId(), type: TODO, text: headOf() + text }).id);
  return did("Added a to-do for {whose}", { whose });
}
export function todoDone(tx: Tx, c: Extract<TodoCommand, { cmd: "todo.done" }>): string {
  if (c.on !== null && (typeof c.on !== "string" || !/^\d{4}-(0\d|1[0-2])-([0-2]\d|3[01])$/.test(c.on))) throw new EditError(t_("Bad date."));
  const [n] = mine(tx, c.personId, c.noteId), head = headOf(c.on ?? undefined);
  n.text = HEAD.test(n.text) ? n.text.replace(HEAD, (_, before: string) => before + head) : n.format === "html" ? `<p>${head}</p>${n.text}` : head + n.text;
  return c.on ? did("Ticked off a to-do for {whose}", { whose: ownerName(tx, { kind: "person", id: c.personId }) }) : did("Took back a to-do for {whose}", { whose: ownerName(tx, { kind: "person", id: c.personId }) });
}

export interface TodoRow extends Todo { personId: Id; /** What they are to the home person. */ words?: string }
/** All of them: those to do closest to the home person first, those done the latest first. */
export function todoList(t: Tree, ix: TreeIndex): { open: TodoRow[]; done: TodoRow[] } {
  const all: TodoRow[] = [...t.persons.values()].flatMap((p) => todosOf(t, p).map((x) => ({ ...x, personId: p.id })));
  if (!all.length) return { open: [], done: [] };
  const { close, via } = nearness(t, ix), groups = Object.keys(WORTH_GROUPS);
  const far = (r: TodoRow) => { const c = close.get(r.personId); return c ? groups.indexOf(c[0]) * 1e6 + c[1] : 1e9; };
  const rows = all.map((r) => { const words = wordsFor(t, ix, via, r.personId); return words ? { ...r, words } : r; });
  return { open: rows.filter((r) => !r.done).sort((a, b) => far(a) - far(b)), done: rows.filter((r) => r.done).sort((a, b) => (a.done! < b.done! ? 1 : a.done! > b.done! ? -1 : 0)) };
}
