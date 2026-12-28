// Speed tests, on a made-up tree of 16,000 people:  pnpm speed
// Each thing people wait for is timed and held against what it took before
// (baseline.json). One that has become clearly slower is told about, and the
// command fails. After a change that is meant to cost time, or that made
// something faster:  pnpm speed --save
// How a tree of another size does, held against nothing:  pnpm speed --people=256000
// Only some of the things:  pnpm speed "list of|backup"
//
// Computers differ, and one computer differs from hour to hour, so times are
// not kept in milliseconds but in "units": how long a fixed piece of work
// takes right then. The best of several runs counts; other programs can only
// make a run slower.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readReportValues, asideView, asideWork, buildIndex, matchTrees, noAnswers, alikeIndex, alikePeople, buildProfile, buildSearchIndex, dataProblems, decodeGraph, emptyTree, encodeGraph, findDuplicates, findSamePlaces, kinship, mapFacts, reportKind, searchNames, type Tree, type WireGraph } from "@atavus/model";
import { layoutFamily } from "@atavus/layout";
import { makeChart } from "@atavus/layout/chart";
import { backup, backupDir, closeTree, openTree, saveTree, testBackup } from "@atavus/store";
import { importGedcom, syntheticGedcom, writeGedcom } from "../../../../packages/gedcom/src/index";
import { reportPage } from "../reports";
import { LISTS, TreeState } from "../tree-state";
import { slower, type Units } from "./compare";

const USUAL = 16_000, PEOPLE = Number(process.argv.find((a) => a.startsWith("--people="))?.slice(9) ?? USUAL), other = PEOPLE !== USUAL, BASELINE = fileURLToPath(new URL("./baseline.json", import.meta.url));
const save = !other && process.argv.includes("--save"), only = process.argv.slice(2).find((a) => !a.startsWith("-"));

/** Facts have places, some records have sources and notes: the generator leaves those out. */
function furnish(t: Tree) {
  const blank = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] });
  for (let i = 0; i < 40; i++) t.places.set(`area${i}`, { id: `area${i}`, name: `County ${i}`, type: "County", enclosedBy: [], ...blank() } as never);
  for (let i = 0; i < 1500; i++) t.places.set(`pl${i}`, { id: `pl${i}`, name: `Farm ${i % 1400}`, enclosedBy: [{ placeId: `area${i % 40}` }], lat: 50 + (i % 100) / 10, long: (i % 77) / 7, ...blank() } as never);
  for (let i = 0; i < 80; i++) t.sources.set(`s${i}`, { id: `s${i}`, title: `Parish register ${i}`, repositoryRefs: [], ...blank() });
  let n = 0;
  for (const e of t.events.values()) {
    n++;
    e.placeId = `pl${(n * 7919) % 1500}`;
    if (n % 5 === 0) { t.citations.set(`c${n}`, { id: `c${n}`, sourceId: `s${n % 80}`, page: `p. ${n}`, ...blank() }); e.citationIds.push(`c${n}`); }
  }
  for (const p of t.persons.values()) if (++n % 8 === 0) { t.notes.set(`n${n}`, { id: `n${n}`, text: `<p>A made-up note about a life on <b>Farm ${n % 1400}</b>.</p>`, format: "html" } as never); p.noteIds.push(`n${n}`); }
}

/** The fixed piece of work: objects, maps, text and sorting, as the app does. */
function yardstick(): number {
  const at = performance.now(), m = new Map<string, { id: string; n: number; l: string[] }>();
  for (let i = 0; i < 30_000; i++) m.set(`k${(i * 7919) % 30_011}`, { id: `k${i}`, n: i, l: [`${i % 97}`] });
  const l = JSON.parse(JSON.stringify([...m.values()])) as { id: string; n: number }[];
  l.sort((a, b) => (a.id < b.id ? -1 : 1));
  let sum = 0;
  for (const x of l) sum += m.get(`k${x.n}`)?.n ?? 0;
  if (sum < 0) throw new Error();
  return performance.now() - at;
}

interface Item { name: string; /** Done before each run, not timed. */ before?: () => unknown; run: () => unknown }

/** The best time of several runs, for about 0.8 s and at least 3 times: [ms, units]. */
async function time(it: Item): Promise<[number, number]> {
  let best = Infinity, unit = Infinity;
  const until = performance.now() + 800;
  for (let i = 0; i < (other ? 1 : 3) || (performance.now() < until && i < 60); i++) {
    unit = Math.min(unit, yardstick());
    await it.before?.();
    const at = performance.now();
    await it.run();
    best = Math.min(best, performance.now() - at);
  }
  return [best, best / unit];
}

/** In a tree of another size: how long one step of the preparations took. */
let stepAt = performance.now();
const step = (what: string) => { if (other) console.log(`       ${what.padEnd(46)}${(performance.now() - stepAt).toFixed(0).padStart(7)} ms`); stepAt = performance.now(); };

const root = mkdtempSync(join(tmpdir(), "atavus-speed-"));
let failed = false;
try {
  const text = syntheticGedcom({ persons: PEOPLE });
  step("(making the file up)");
  const { tree } = importGedcom(text);
  step("Read the GEDCOM file");
  furnish(tree);
  const whole: Tree = { ...emptyTree("speed"), ...tree }, dir = join(root, "tree"), s = openTree(dir);
  stepAt = performance.now();
  saveTree(s, whole); closeTree(s);
  step("Save the whole tree");
  const state = new TreeState(dir);
  try {
    const g = state.graph, ids = [...g.persons.keys()], some = (n: number) => ids.filter((_, i) => i % Math.floor(ids.length / n) === 0).slice(0, n);
    // someone with many around: the same person each time
    const around = [...g.persons.values()].filter((p) => p.childOf.length && p.partnerIn.length).sort((a, b) => b.partnerIn.length - a.partnerIn.length || (a.id < b.id ? -1 : 1))[0]!.id;
    const wire = JSON.stringify(encodeGraph(g)), names = buildSearchIndex(g), alike = alikeIndex(g), people20 = some(20), people200 = some(200);
    // the same people as in another program's file: without their marks
    const relatives: Tree = { ...whole, persons: new Map([...whole.persons].map(([id, p]) => [id, { ...p, uid: undefined }])) }, relativesIx = buildIndex(relatives);
    let turn = 0;
    // a real change each time: one that changes nothing leaves what was worked out before
    const change = () => { const v = state.version, n = turn++; state.edit({ cmd: "person.update", personId: ids[n % 50]!, living: Math.floor(n / 50) % 2 ? null : false }); if (state.version === v) throw new Error("Nothing was changed."); };
    change(); // the first change of all also makes a backup
    const kept = backup(state.store, { reason: "manual" });
    const report = (id: string, person: string, values: object = {}) => async () => { if (!(await reportPage(state, reportKind(id)!, { person, values } as never, "all" as never))) throw new Error(`No ${id}`); };
    const items: Item[] = [
      { name: "Open the tree", run: () => new TreeState(dir).close() },
      { name: "Send everyone to the browser", run: () => JSON.stringify(encodeGraph(g)) },
      { name: "Take everyone in, in the browser", run: () => decodeGraph(JSON.parse(wire) as WireGraph) },
      { name: "Get the name search ready", run: () => buildSearchIndex(g) },
      { name: "Search for names (20 times)", run: () => { for (const id of people20) { const p = g.persons.get(id)!; searchNames(names, `${p.given.slice(0, 3)} ${p.surname.slice(0, 4)}`); } } },
      { name: "Lay out the tree view (200 people)", run: () => { for (const id of people200) layoutFamily(g, id); } },
      { name: "Lay out the whole tree", run: () => makeChart(g, around) },
      { name: "Open a profile (200 people)", run: () => { for (const id of people200) buildProfile(state.tree, state.index, id); } },
      { name: "How are they related (20 pairs)", run: () => { people20.forEach((id, i) => kinship(state.tree, state.index, id, people20[(i + 7) % 20]!)); } },
      { name: "Someone who may already be there (20 times)", run: () => { for (const id of people20) { const p = g.persons.get(id)!; alikePeople(g, alike, { given: p.given, surname: p.surname, sex: p.sex, anchorId: around, as: "child" }); } } },
      { name: "Save a change (10 times)", run: () => { for (let i = 0; i < 10; i++) change(); } },
      { name: "Undo and redo", run: () => { state.undo(); state.redo(); } },
      ...LISTS.map((l) => ({ name: `List of ${l}`, before: change, run: () => state.list(l) })),
      { name: "Find duplicates", run: () => findDuplicates(state.tree, state.index) },
      { name: "Hold a file against the tree", run: () => matchTrees(relatives, relativesIx, state.tree, state.index) },
      { name: "What differs from a file", run: () => asideView(asideWork(relatives, relativesIx, state.graph, state.tree, state.index, noAnswers()), noAnswers()) },
      { name: "Check the facts", before: change, run: () => state.consistency() },
      { name: "What is worth looking for", before: change, run: () => state.worth({ kind: "parents", view: "fresh", count: 50 }) },
      { name: "Check the data", run: () => dataProblems(state.tree, state.index) },
      { name: "Places that are there twice", run: () => findSamePlaces(state.tree, state.index) },
      { name: "Facts for the map", run: () => JSON.stringify(mapFacts(state.tree, state.index)) },
      { name: "Person report", run: report("person-report", around) },
      { name: "Statistics", run: report("statistics", around) },
      { name: "List of everyone", run: report("people-list", around, readReportValues(reportKind("people-list")!, {})) },
      { name: "Report of all relatives", run: report("relatives", around, readReportValues(reportKind("relatives")!, { up: 0, down: 0 })) },
      { name: "Report of what to look for", run: report("look-for", around, readReportValues(reportKind("look-for")!, { who: 1, source: 1 })) },
      { name: "Report of all sources", run: report("source-report", around, readReportValues(reportKind("source-report")!, {})) },
      { name: "Write a GEDCOM file", run: () => writeGedcom(state.tree) },
      { name: "Make a backup", run: () => backup(state.store, { reason: "auto" }) },
      { name: "Test a backup", run: () => testBackup(join(backupDir(state.store), kept.file), root) },
    ].filter((x) => !only || only.toLowerCase().split("|").some((o) => x.name.toLowerCase().includes(o)));

    for (let i = 0; i < 20; i++) yardstick(); // warm
    const was = (() => { try { return other ? {} : JSON.parse(readFileSync(BASELINE, "utf8")) as Units; } catch { return {}; } })(), now: Units = {};
    console.log(`${ids.length} made-up people. Against last time: 1.0 = as fast, 2.0 = takes twice as long.\n`);
    const began = performance.now();
    for (const it of items) {
      let ms: number, units: number;
      try { [ms, units] = await time(it); }
      catch (e) { if (!other) throw e; console.log(`FAILED ${it.name.padEnd(46)} ${String(e).slice(0, 120)}`); continue; }
      // looks slower: once more, before saying so
      if (!save && slower(was[it.name], units, ms)) { const [m2, u2] = await time(it); if (u2 < units) [ms, units] = [m2, u2]; }
      now[it.name] = +units.toPrecision(3);
      const old = was[it.name], bad = slower(old, units, ms);
      if (bad) failed = true;
      console.log(`${bad ? "SLOWER" : "      "} ${it.name.padEnd(46)}${ms.toFixed(ms < 10 ? 1 : 0).padStart(7)} ms ${old ? (units / old).toFixed(1).padStart(6) : "   new"}`);
    }
    console.log(`\nTook ${Math.round((performance.now() - began) / 1000)} s.${other ? ` Memory: ${Math.round(process.memoryUsage().rss / 1048576)} MB.` : ""}`);
    if (save) { writeFileSync(BASELINE, `${JSON.stringify(only ? { ...was, ...now } : now, null, 2)}\n`); console.log("Saved as what to hold the next times against."); failed = false; }
    else if (failed) console.log("Something takes clearly longer than before. If that is meant to be so: pnpm speed --save");
  } finally { state.close(); }
} finally { rmSync(root, { recursive: true, force: true }); }
process.exitCode = failed ? 1 : 0;
