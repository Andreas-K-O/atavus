// Command line for tree folders.
//   pnpm --filter @atavus/store cli import <file.ged|.gramps|.gpkg> <tree folder> [--replace]
//   pnpm --filter @atavus/store cli check <tree folder>
//   pnpm --filter @atavus/store cli compare <tree A> <tree B>   (counts of differences, no names)
//   pnpm --filter @atavus/store cli export <tree folder> <out folder> --format=gedcom551|gedcom7|gramps|atavus
//        [--photos=none|links|files] [--living=full|name|exclude] [--no-private] [--no-notes] [--no-sources]
//   pnpm --filter @atavus/store cli restore <backup folder> <new tree folder> [--file=tree-….sqlite]
import { buildIndex, checkOk, checkTree, summarize, undeclaredLinks } from "@atavus/model";
import { importTreeFile } from "./import-file";
import { allSettings, closeTree, counts, fullHistory, loadTree, openTree, SCHEMA_VERSION, treeExists } from "./index";
import { rebuildFromFolder } from "./backup";
import { exportTree, type ExportFormat, type PhotoMode } from "./export";
import type { LivingMode } from "@atavus/model";
import { compareTrees } from "./compare";

const [cmd, ...args] = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const flag = (k: string) => args.find((x) => x.startsWith(`--${k}=`))?.split("=")[1];
const [a, b] = args.filter((x) => !x.startsWith("--"));

async function main() {
  if (cmd === "import" && a && b) {
    const r = await importTreeFile(a, b, { replace: flags.has("--replace") });
    const rep = r.report;
    console.log(JSON.stringify({
      source: rep.sourceProgram,
      checks: rep.checks.map((c) => `${checkOk(c) ? "ok  " : "DIFF"} ${c.what}: ${c.inFile} in file, ${c.imported} imported${c.note ? ` (${c.note})` : ""}`),
      ...("places" in rep ? { places: rep.places } : {}),
      unmapped: rep.unmapped,
      warnings: rep.warnings.length, firstWarnings: rep.warnings.slice(0, 5),
      problems: rep.problems,
      ...(r.media ? { media: { ...r.media, missing: r.media.missing.length, unlinked: r.media.unlinked.length, checksumDiffers: r.media.checksumDiffers.length, MB: Math.round(r.media.bytes / 1e6) } } : {}),
      ms: r.ms,
    }, null, 2));
    if (rep.checks.some((c) => !checkOk(c))) process.exitCode = 2;
    return;
  }
  if (cmd === "check" && a) {
    if (!treeExists(a)) throw new Error(`No tree in ${a}`);
    const s = openTree(a);
    const t0 = performance.now();
    const tree = loadTree(s);
    const t1 = performance.now();
    const ix = buildIndex(tree);
    const t2 = performance.now();
    const problems = checkTree(tree, ix);
    const t3 = performance.now();
    console.log(JSON.stringify({
      counts: counts(s), problems: summarize(problems), undeclaredLinks: undeclaredLinks(tree).length,
      ms: { load: Math.round(t1 - t0), index: Math.round(t2 - t1), check: Math.round(t3 - t2) },
    }, null, 2));
    closeTree(s);
    return;
  }
  if (cmd === "export" && a && b) {
    if (!treeExists(a)) throw new Error(`No tree in ${a}`);
    const s = openTree(a);
    try {
      const r = await exportTree(
        { tree: loadTree(s), mediaDir: s.mediaDir, settings: allSettings(s), history: fullHistory(s), schemaVersion: SCHEMA_VERSION },
        {
          format: (flag("format") ?? "gedcom551") as ExportFormat, photos: (flag("photos") ?? "links") as PhotoMode,
          living: (flag("living") ?? "full") as LivingMode, privateRecords: !flags.has("--no-private"), notes: !flags.has("--no-notes"), sources: !flags.has("--no-sources"),
        },
        b,
      );
      // counts and record ids only: no names
      console.log(JSON.stringify({
        file: r.name, MB: +(r.bytes / 1e6).toFixed(1), counts: r.counts, living: r.living, reduced: r.reduced, leftOut: r.leftOut,
        ok: r.verify.ok, failedChecks: r.verify.checks.filter((c) => !c.ok), differences: r.verify.differences, media: r.verify.media && { ...r.verify.media, damaged: r.verify.media.damaged.length, missing: r.verify.media.missing.length },
        losses: r.losses, missingFiles: r.missingFiles.length, ms: r.ms,
      }, null, 2));
      if (!r.verify.ok) process.exitCode = 2;
    } finally { closeTree(s); }
    return;
  }
  if (cmd === "restore" && a && b) {
    const r = await rebuildFromFolder(a, b, flag("file"));
    const s = openTree(b);
    try { console.log(JSON.stringify({ backup: r.backup.file, files: r.files, counts: counts(s) }, null, 2)); } finally { closeTree(s); }
    return;
  }
  if (cmd === "compare" && a && b) {
    const load = (d: string) => { const s = openTree(d); const t = loadTree(s); closeTree(s); return t; };
    console.log(JSON.stringify(compareTrees(load(a), load(b)), null, 2));
    return;
  }
  console.error("usage: cli import <file> <tree folder> [--replace] | cli check <tree folder> | cli compare <tree A> <tree B>");
  process.exitCode = 1;
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
