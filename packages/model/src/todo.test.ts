// To-dos on people, on the made-up example family.
import { describe, expect, it } from "vitest";
import { applyOps, buildIndex, buildProfile, exampleTree, runCommand, todoList, todosOf, worthTodo, type EditCommand, type Tree } from "./index";

const run = (t: Tree, c: EditCommand) => {
  const before = JSON.stringify([[...t.persons], [...t.notes]]), ch = runCommand(t, buildIndex(t), c);
  applyOps(t, ch.ops); applyOps(t, ch.ops, "undo");
  expect(JSON.stringify([[...t.persons], [...t.notes]])).toBe(before);
  applyOps(t, ch.ops);
  return ch.label;
};
const of = (t: Tree, id = "p20") => todosOf(t, t.persons.get(id)!);

describe("to-dos", () => {
  it("are added, changed, ticked off, taken back and removed", () => {
    const t = exampleTree();
    expect(run(t, { cmd: "todo.save", personId: "p20", text: " Find the confirmation\r\nin Lyon " })).toMatch(/^Added a to-do for /);
    const [x] = of(t), noteId = x!.id, text = () => t.notes.get(noteId)!.text;
    expect([x, t.notes.get(noteId)!.type, text()]).toEqual([{ id: noteId, text: "Find the confirmation\nin Lyon" }, "To Do", "To do: Find the confirmation\nin Lyon"]);
    run(t, { cmd: "todo.done", personId: "p20", noteId, on: "2026-03-01" });
    expect([text(), of(t)]).toEqual(["Done 2026-03-01: Find the confirmation\nin Lyon", [{ id: noteId, text: "Find the confirmation\nin Lyon", done: "2026-03-01" }]]);
    run(t, { cmd: "todo.save", personId: "p20", noteId, text: "Ask Rose" });
    expect(text()).toBe("Done 2026-03-01: Ask Rose");
    run(t, { cmd: "todo.done", personId: "p20", noteId, on: null });
    expect(text()).toBe("To do: Ask Rose");
    run(t, { cmd: "note.remove", owner: { kind: "person", id: "p20" }, noteId });
    expect([of(t), t.notes.has(noteId)]).toEqual([[], false]);
  });

  it("are read from other programs: with their type, with formatting, or by their words alone", () => {
    const t = exampleTree(), p = t.persons.get("p20")!, add = (id: string, type: string | undefined, text: string, format?: "html") => { t.notes.set(id, { id, text, ...(type && { type }), ...(format && { format }) }); p.noteIds.push(id); };
    const had = buildProfile(t, buildIndex(t), "p20")!.notes.length;
    add("a", "To Do", "Look in the census"); add("b", "To Do", "<p><b>Ask</b> an aunt</p>", "html"); add("c", undefined, "Done 2025-01-02: Visit the grave"); add("d", "Research", "To do: is no to-do"); add("e", undefined, "To dos are nice");
    expect(of(t)).toEqual([{ id: "a", text: "Look in the census" }, { id: "b", text: "Ask an aunt" }, { id: "c", text: "Visit the grave", done: "2025-01-02" }]);
    run(t, { cmd: "todo.done", personId: "p20", noteId: "b", on: "2026-01-01" });
    expect([t.notes.get("b")!.text.endsWith("<p><b>Ask</b> an aunt</p>"), of(t)[1]]).toEqual([true, { id: "b", text: "Ask an aunt", done: "2026-01-01" }]);
    run(t, { cmd: "todo.done", personId: "p20", noteId: "b", on: null });
    expect(of(t)[1]).toEqual({ id: "b", text: "Ask an aunt" });
    // on the profile they are not among the notes
    const x = buildProfile(t, buildIndex(t), "p20")!;
    expect([x.todos.map((y) => y.id), x.notes.length - had]).toEqual([["a", "b", "c"], 2]);
  });

  it("are listed closest to the home person first, and those done the latest first", () => {
    const t = exampleTree();
    t.meta.homePersonId = "p20";
    expect(todoList(t, buildIndex(t))).toEqual({ open: [], done: [] });
    const father = [...t.families.values()].find((f) => f.children.some((c) => c.personId === "p20"))!.fatherId!;
    for (const personId of ["p1", father, "p20"]) run(t, { cmd: "todo.save", personId, text: `For ${personId}` });
    const l = todoList(t, buildIndex(t));
    expect([l.open.map((r) => r.personId), l.open[1]!.words]).toEqual([["p20", father, "p1"], "father"]);
    run(t, { cmd: "todo.done", personId: "p1", noteId: l.open[2]!.id, on: "2026-01-01" }); run(t, { cmd: "todo.done", personId: "p20", noteId: l.open[0]!.id, on: "2026-01-02" });
    expect(todoList(t, buildIndex(t)).done.map((r) => r.personId)).toEqual(["p20", "p1"]);
    expect(worthTodo({ hint: "Marriage record, 1850", missing: "No parents" })).toBe("Marriage record, 1850 (no parents)");
  });

  it("refuses what makes no sense", () => {
    const t = exampleTree();
    t.notes.set("n", { id: "n", text: "A plain note" }); t.persons.get("p20")!.noteIds.push("n");
    const bad: EditCommand[] = [
      { cmd: "todo.save", personId: "p20", text: "  " }, { cmd: "todo.save", personId: "nobody", text: "x" }, { cmd: "todo.save", personId: "p20", noteId: "n", text: "x" },
      { cmd: "todo.done", personId: "p20", noteId: "n", on: "2026-01-01" }, { cmd: "todo.done", personId: "p20", noteId: "gone", on: null }, { cmd: "todo.done", personId: "p20", noteId: "n", on: "today" },
    ];
    for (const c of bad) expect(() => run(t, c)).toThrow();
  });
});
