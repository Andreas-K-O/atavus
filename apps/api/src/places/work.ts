// The thread's side of lists.ts: reads one list and matches the places of one
// country (or, from the list of towns, of several) against it.

import { createReadStream } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { matchIn, RegisterReader, wantedIn, type PlaceMatch, type TreePlace } from "@atavus/geo";
import type { Id } from "@atavus/model";

export interface MatchJob { file: string; countries: string[]; townsOnly: boolean; places: TreePlace[] }
export type MatchAnswer = Map<string, Map<Id, PlaceMatch>>;
/** Spots offered when several fit. */
const MOST = 12;

const job = workerData as MatchJob;
const readers = new Map(job.countries.map((c) => [c, new RegisterReader(c, wantedIn(job.places, c), job.townsOnly)]));
let left = "";
for await (const chunk of createReadStream(job.file, { encoding: "utf8", highWaterMark: 1 << 20 })) {
  const lines = (left + (chunk as string)).split("\n");
  left = lines.pop()!;
  for (const l of lines) take(l);
}
if (left) take(left);

function take(l: string) {
  // the country is the ninth column
  let at = -1;
  for (let i = 0; i < 8; i++) { at = l.indexOf("\t", at + 1); if (at < 0) return; }
  readers.get(l.slice(at + 1, l.indexOf("\t", at + 1)))?.line(l);
}

const out: MatchAnswer = new Map();
for (const [c, r] of readers) {
  const reg = r.done(), m = matchIn(job.places, reg);
  for (const x of m.values()) {
    if (x.others && x.others.length >= MOST) x.others = x.others.slice(0, MOST - 1);
    for (const s of [x.spot, ...(x.others ?? [])]) if (s) s.within ??= reg.lies(s).join(", ");
  }
  out.set(c, m);
}
parentPort!.postMessage(out);
