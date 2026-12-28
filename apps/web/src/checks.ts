// How much each check finds, for the Check & fix overview and the menu beside
// it. Worked out when one of those pages is open, and again when the tree has
// changed, one check at a time so that the rest of the app stays quick.

import { useEffect, useState } from "react";
import { isMarked, peopleGroups, type FamilyGraph } from "@atavus/model";
import { api, errorText, onTreeChange } from "./api";
import { pairKey } from "@atavus/model";

type Counts = Record<string, number | undefined>;

export function useCounts(on: boolean, graph: FamilyGraph): { counts: Counts; error?: string } {
  const [counts, setCounts] = useState<Counts>({}), [error, setError] = useState<string>(), [version, setVersion] = useState(0);
  // after a change the old numbers stay until the new ones are there
  useEffect(() => { let t: ReturnType<typeof setTimeout>; const off = onTreeChange(() => { clearTimeout(t); t = setTimeout(() => setVersion((v) => v + 1), 800); }); return () => { clearTimeout(t); off(); }; }, []);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const look: [string, () => Promise<number> | number][] = [
      ["disconnected", () => Math.max(0, peopleGroups(graph).length - 1)],
      ["consistency", () => api.consistency().then((d) => d.findings.filter((f) => !isMarked(f, d.marks)).length)],
      ["data-check", () => api.dataCheck().then((d) => d.length)],
      ["unreadable", () => api.gaps().then((d) => d.dates.length + d.places.rows.length)],
      ["locate", () => api.placeList().then((l) => l.filter((p) => !p.geo).length)],
      ["duplicates", () => api.duplicates().then((d) => { const no = new Set(d.notSame); return d.pairs.filter((p) => !no.has(pairKey(p))).length; })],
    ];
    void (async () => {
      setError(undefined);
      for (const [id, count] of look) {
        if (!live) return;
        try { const n = await count(); if (live) setCounts((c) => ({ ...c, [id]: n })); } catch (e) { if (live) setError(errorText(e)); }
      }
    })();
    return () => { live = false; };
  }, [on, version, graph]);
  return { counts, error };
}
