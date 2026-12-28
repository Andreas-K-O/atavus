// Names to search in, and the places people lived. Those are fetched the first
// time a search is shown, and again when the tree has changed.

import { useEffect, useMemo, useState } from "react";
import { buildSearchIndex, withPlaces, type FamilyGraph, type PersonPlaces, type SearchIndex } from "@atavus/model";
import { api } from "./api";

const asked = new WeakMap<FamilyGraph, Promise<PersonPlaces | undefined>>();
let last: PersonPlaces | undefined;

export function useSearchIndex(graph: FamilyGraph): SearchIndex {
  const names = useMemo(() => buildSearchIndex(graph), [graph]);
  const [places, setPlaces] = useState(last);
  useEffect(() => {
    let live = true, p = asked.get(graph);
    // names alone will do when it can't be had
    if (!p) asked.set(graph, (p = api.personPlaces().then((x) => (last = x), () => { asked.delete(graph); return undefined; })));
    void p.then((x) => { if (live && x) setPlaces(x); });
    return () => { live = false; };
  }, [graph]);
  return useMemo(() => withPlaces(names, places), [names, places]);
}
