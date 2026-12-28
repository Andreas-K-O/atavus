import { emptyGraph, type ChildRelation, type FamilyGraph } from "@atavus/model";

// ---- a made-up tree: several generations with remarriages, cousins who marry, adopted children and loners
function rng(seed: number) { return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648); }
export function made(people: number, seed = 1): FamilyGraph {
  const g = emptyGraph(), r = rng(seed);
  let n = 0, f = 0;
  const person = (sex: "M" | "F" | "U") => { const id = `p${n++}`; g.persons.set(id, { id, given: `N${n}`, surname: "Example", sex, birth: "", death: "", deceased: false, childOf: [], partnerIn: [] }); return id; };
  const family = (partners: string[], children: string[], relation?: Record<string, ChildRelation>) => {
    const id = `f${f++}`;
    g.families.set(id, { id, partners, children, ...(relation && { relation }) });
    for (const p of partners) g.persons.get(p)!.partnerIn.push(id);
    for (const c of children) g.persons.get(c)!.childOf.push(id);
  };
  let gen = Array.from({ length: Math.ceil(people / 60) }, () => person(r() < 0.5 ? "M" : "F"));
  while (n < people && gen.length) {
    const next: string[] = [], single = [...gen];
    while (single.length && n < people) {
      const a = single.shift()!, sex = g.persons.get(a)!.sex;
      if (r() < 0.2) continue;
      for (let k = r() < 0.12 ? 3 : 1; k > 0; k--) {
        // now and then someone from the tree itself, so branches meet again
        const cousin = r() < 0.12 ? single.findIndex((s) => g.persons.get(s)!.sex !== sex && g.persons.get(s)!.childOf[0] !== g.persons.get(a)!.childOf[0]) : -1;
        const b = cousin >= 0 ? single.splice(cousin, 1)[0]! : person(sex === "M" ? "F" : "M");
        const kids = Array.from({ length: Math.floor(r() * 7) }, () => person(r() < 0.5 ? "M" : "F"));
        family(sex === "M" ? [a, b] : [b, a], kids, kids[0] && r() < 0.1 ? { [kids[0]]: "adopted" } : undefined);
        next.push(...kids);
        if (r() < 0.3) family([person("M"), person("F")], [b]); // the partner's own parents
      }
    }
    gen = next;
  }
  person("U"); person("M"); // two nobody is related to
  // someone with two sets of parents
  const both = [...g.persons.values()].find((p) => p.childOf.length === 1 && p.partnerIn.length === 1)!;
  family([person("M"), person("F")], [both.id], { [both.id]: "adopted" });
  return g;
}

