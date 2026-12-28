// The layout graph in a compact form for sending to the browser: people and
// families as arrays, links as positions instead of 36-character ids. For the
// real tree this is about a third of plain JSON.

import { emptyGraph, type ChildRelation, type FamilyGraph, type GraphFamily, type GraphPerson, type GraphSex } from "./index";

export interface WireGraph {
  v: 1;
  /** Person ids, in order; links point at positions in this list. */
  ids: string[];
  fids: string[];
  /** [given, surname, sex, birth, death, deceased 0|1, photo key ("" = none), childOf, partnerIn] */
  p: [string, string, GraphSex, string, string, 0 | 1, string, number[], number[]][];
  /** [partners, children, relations: [child position, relation][]] */
  f: [number[], number[], [number, ChildRelation][]][];
}

export function encodeGraph(g: FamilyGraph): WireGraph {
  const ids = [...g.persons.keys()];
  const fids = [...g.families.keys()];
  const pi = new Map(ids.map((id, i) => [id, i]));
  const fi = new Map(fids.map((id, i) => [id, i]));
  const P = (id: string) => pi.get(id)!;
  const F = (id: string) => fi.get(id)!;
  return {
    v: 1, ids, fids,
    p: ids.map((id) => {
      const p = g.persons.get(id)!;
      return [p.given, p.surname, p.sex, p.birth, p.death, p.deceased ? 1 : 0, p.photo ?? "", p.childOf.map(F), p.partnerIn.map(F)];
    }),
    f: fids.map((id) => {
      const f = g.families.get(id)!;
      return [f.partners.map(P), f.children.map(P), Object.entries(f.relation ?? {}).map(([c, r]) => [P(c), r] as [number, ChildRelation])];
    }),
  };
}

export function decodeGraph(w: WireGraph): FamilyGraph {
  if (w.v !== 1) throw new Error(`Unknown graph format ${w.v}`);
  const g = emptyGraph();
  w.p.forEach(([given, surname, sex, birth, death, dec, photo, co, pi], i) => {
    const p: GraphPerson = {
      id: w.ids[i]!, given, surname, sex, birth, death, deceased: dec === 1,
      childOf: co.map((j) => w.fids[j]!), partnerIn: pi.map((j) => w.fids[j]!),
    };
    if (photo) p.photo = photo;
    g.persons.set(p.id, p);
  });
  w.f.forEach(([partners, children, rel], i) => {
    const f: GraphFamily = { id: w.fids[i]!, partners: partners.map((j) => w.ids[j]!), children: children.map((j) => w.ids[j]!) };
    if (rel.length) f.relation = Object.fromEntries(rel.map(([c, r]) => [w.ids[c]!, r]));
    g.families.set(f.id, f);
  });
  return g;
}
