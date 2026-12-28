import type { FamilyGraph } from "@atavus/model";

/** The people closest to someone (a marriage counts as two steps), with only the links between them. */
export function nearest(g: FamilyGraph, from: string, n: number): FamilyGraph {
  const far = new Map<string, number>(), q: string[][] = [[from]];
  for (let d = 0; d < q.length && far.size < n; d++) for (const id of q[d] ?? []) {
    if (far.has(id) || far.size >= n) continue;
    far.set(id, d);
    const p = g.persons.get(id)!, go = (x: string, c: number) => { if (!far.has(x) && g.persons.has(x)) (q[d + c] ??= []).push(x); };
    for (const f of p.childOf) for (const x of g.families.get(f)!.partners) go(x, 1);
    for (const f of p.partnerIn) { for (const x of g.families.get(f)!.partners) if (x !== id) go(x, 1); for (const x of g.families.get(f)!.children) go(x, 1); }
  }
  const families = new Map([...g.families].map(([id, f]) => [id, { ...f, partners: f.partners.filter((x) => far.has(x)), children: f.children.filter((x) => far.has(x)) }] as const).filter(([, f]) => f.partners.length + f.children.length > 1));
  const persons = new Map([...far.keys()].map((id) => { const p = g.persons.get(id)!; return [id, { ...p, childOf: p.childOf.filter((x) => families.has(x)), partnerIn: p.partnerIn.filter((x) => families.has(x)) }] as const; }));
  return { persons, families };
}
