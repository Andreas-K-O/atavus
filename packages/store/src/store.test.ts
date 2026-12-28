import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyOps, buildIndex, emptyTree, newId, runCommand, treeCounts, type Person } from "@atavus/model";
import {
  backup, backupIfDue, closeTree, counts, deleteObject, history, listBackups, loadTree, openTree, putObject,
  recordChange, redoChange, saveTree, undoChange,
} from "./index";

const person = (given: string): Person => ({
  id: newId(), sex: "F", names: [{ given, surnames: [{ name: "Lien" }] }], eventRefs: [],
  noteIds: [], citationIds: [], mediaRefs: [],
});

describe("tree store", () => {
  it("saves, loads and edits a tree", () => {
    const dir = mkdtempSync(join(tmpdir(), "atavus-store-"));
    try {
      const t = emptyTree("Test");
      t.meta.homePersonId = "x";
      const kari = person("Kari");
      kari.ref = "I1";
      t.persons.set(kari.id, kari);
      t.notes.set("n1", { id: "n1", text: "Æ Ø Å – a note\nwith two lines" });

      let s = openTree(dir);
      saveTree(s, t);
      closeTree(s);

      s = openTree(dir); // reopen: migrations must be idempotent
      const back = loadTree(s);
      expect(back.meta).toEqual({ name: "Test", homePersonId: "x" });
      expect(back.persons.get(kari.id)).toEqual(kari);
      expect(back.notes.get("n1")!.text).toBe("Æ Ø Å – a note\nwith two lines");
      expect(treeCounts(back)).toMatchObject({ persons: 1, notes: 1, families: 0 });

      const ola = person("Ola");
      putObject(s, "persons", ola);
      putObject(s, "persons", { ...kari, names: [{ given: "Kari Anne", surnames: [{ name: "Lien" }] }] });
      deleteObject(s, "notes", "n1");
      expect(counts(s)).toMatchObject({ persons: 2, notes: 0 });
      expect(loadTree(s).persons.get(kari.id)!.names[0]!.given).toBe("Kari Anne");
      closeTree(s);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("changes", () => {
  it("records, undoes and redoes changes in the database, and keeps backups", () => {
    const dir = mkdtempSync(join(tmpdir(), "atavus-store-"));
    try {
      const t = emptyTree("Test");
      const kari = person("Kari");
      t.persons.set(kari.id, kari);
      const s = openTree(dir);
      saveTree(s, t);

      const edit = (given: string) => {
        const ch = runCommand(t, buildIndex(t), { cmd: "person.update", personId: kari.id, names: [{ index: 0, given, surnames: [] }] });
        applyOps(t, ch.ops);
        return recordChange(s, ch);
      };
      const given = () => loadTree(s).persons.get(kari.id)!.names[0]!.given;
      edit("Kari Anne");
      edit("Kari Anne Marie");
      expect(given()).toBe("Kari Anne Marie");
      expect(history(s).map((h) => [h.label, h.undone])).toEqual([["Changed name of Kari Anne Marie", false], ["Changed name of Kari Anne", false]]);

      const u = undoChange(s)!;
      applyOps(t, u.ops, "undo");
      expect(given()).toBe("Kari Anne");
      undoChange(s);
      expect(given()).toBe("Kari");
      expect(undoChange(s)).toBeUndefined();
      redoChange(s);
      expect(given()).toBe("Kari Anne");
      expect(history(s).map((h) => h.undone)).toEqual([true, false]);

      // a new change drops what was undone
      applyOps(t, runCommand(t, buildIndex(t), { cmd: "person.update", personId: kari.id, sex: "U" }).ops, "do");
      recordChange(s, { label: "x", ops: [] });
      expect(history(s).map((h) => h.label)).toEqual(["x", "Changed name of Kari Anne"]);
      expect(redoChange(s)).toBeUndefined();

      // backups: a full copy that opens as a tree
      const b = backup(s);
      expect(listBackups(s)[0]!.file).toBe(b.file);
      expect(backupIfDue(s)).toBeUndefined(); // one was just made
      const copy = openTree(join(dir, "copy"));
      closeTree(copy);
      closeTree(s);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
