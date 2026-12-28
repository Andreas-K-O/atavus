import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildServer } from "./server";
import { Trees } from "./trees";
import { working, workNow, type Work } from "./working";

const rest = () => new Promise((r) => setTimeout(r, 5));

describe("what is going on", () => {
  it("is told from beginning to end, also when it fails", async () => {
    let end!: () => void, fail!: (e: Error) => void;
    const a = working({ kind: "export", label: "A", tree: "One" }, (tell) => { tell(1, 4); return new Promise<void>((r) => { end = r; }); });
    const b = working({ kind: "copy", label: "B" }, () => new Promise<void>((_r, no) => { fail = no; }));
    expect(workNow().map((w) => [w.label, w.tree, w.done, w.total])).toEqual([["A", "One", 1, 4], ["B", undefined, undefined, undefined]]);
    end(); await a;
    expect(workNow().map((w) => w.label)).toEqual(["B"]);
    fail(new Error("no")); await expect(b).rejects.toThrow("no");
    expect(workNow()).toEqual([]);
  });

  it("covers work in any tree, and an import until it has been seen", async () => {
    const root = mkdtempSync(join(tmpdir(), "atavus-work-")), trees = new Trees({ folder: root }), server = await buildServer(trees);
    const work = async () => (await server.inject("/api/work")).json() as { now: Work[]; ended: { id: number; tree?: string; error?: string } | null };
    /** What is shown while something runs. */
    const during = async (run: PromiseLike<unknown>) => { const seen = new Set<string>(); let over = false; const p = Promise.resolve(run).finally(() => { over = true; }); while (!over) { for (const w of workNow()) seen.add(`${w.kind}: ${w.label}`); await new Promise((r) => setImmediate(r)); } await p; return [...seen]; };
    try {
      expect(await work()).toEqual({ now: [], ended: null });
      const { id } = (await server.inject({ method: "POST", url: "/api/trees", payload: { example: true } })).json() as { id: string };
      expect(await during(server.inject({ method: "POST", url: `/t/${id}/api/export`, payload: { format: "gramps", photos: "files" } }))).toEqual(["export: Exporting the tree"]);
      expect(await during(server.inject(`/t/${id}/api/charts/chart.pdf`))).toContain("chart: Making the PDF of the chart");
      expect(await during(server.inject({ method: "POST", url: `/api/trees/${id}/copy`, payload: { name: "Two" } }))).toEqual(["tree-copy: Copying “Example family”"]);
      const file = Buffer.from("0 HEAD\n1 GEDC\n2 VERS 5.5.1\n0 @I1@ INDI\n1 NAME Uma /Example/\n0 TRLR\n");
      await server.inject({ method: "POST", url: "/api/import?file=a.ged", headers: { "content-type": "application/octet-stream" }, payload: file });
      expect((await work()).now).toMatchObject([{ kind: "import", label: "Importing a.ged" }]);
      let w = await work();
      while (!w.ended) { await rest(); w = await work(); }
      expect(w).toMatchObject({ now: [], ended: { tree: "a" } });
      await server.inject({ method: "DELETE", url: `/api/import/${w.ended.id}` });
      expect((await work()).ended).toBeNull();
    } finally { await server.close(); await trees.close(); rmSync(root, { recursive: true, force: true }); }
  }, 30_000);
});
