// The tree for those who can't see it. The boxes are a drawing; this says who is
// chosen when the arrow keys go from one to the next, and has the family of the
// one the tree is around as buttons until somebody is chosen (then the panel has).

import { useEffect, useState } from "react";
import { displayName, sayYear, t, tn, years, type FamilyGraph } from "@atavus/model";

const family = (g: FamilyGraph, id: string) => {
  const p = g.persons.get(id)!, there = (ids: Iterable<string>) => [...new Set(ids)].filter((x) => x !== id && g.persons.has(x));
  const from = p.childOf.map((f) => g.families.get(f)).filter((f) => !!f), own = p.partnerIn.map((f) => g.families.get(f)).filter((f) => !!f);
  return { parents: there(from.flatMap((f) => f.partners)), siblings: there(from.flatMap((f) => f.children)), partners: there(own.flatMap((f) => f.partners)), children: there(own.flatMap((f) => f.children)) };
};
const lived = (p: Parameters<typeof years>[0]) => [p.birth && t("born {date}", { date: sayYear(p.birth) }), p.death ? t("died {date}", { date: sayYear(p.death) }) : p.deceased && t("deceased")].filter(Boolean).join(", ");

export function TreeWords({ graph, around, chosen, onChoose }: { graph: FamilyGraph; around: string; chosen?: string; onChoose: (id: string) => void }) {
  const [said, setSaid] = useState("");
  useEffect(() => { // not every box passed while an arrow key is held
    const timer = setTimeout(() => {
      const p = chosen && graph.persons.get(chosen);
      if (!p) { setSaid(""); return; }
      const f = family(graph, chosen);
      setSaid([displayName(p), lived(p), f.parents.length && tn(f.parents.length, "{n} parent", "{n} parents"), f.partners.length && tn(f.partners.length, "{n} partner", "{n} partners"), f.children.length && tn(f.children.length, "{n} child", "{n} children")].filter(Boolean).join(", "));
    }, 200);
    return () => clearTimeout(timer);
  }, [chosen, graph]);
  const p = graph.persons.get(around);
  const f = p && !chosen ? family(graph, around) : undefined;
  const person = (id: string) => { const x = graph.persons.get(id)!; return <button key={id} className="link" onClick={() => onChoose(id)}>{displayName(x)}{years(x) && <span className="muted"> {years(x)}</span>}</button>; };
  return (
    <>
      <div className="sr" role="status">{said}</div>
      {p && f && (
        <section className="tree-words" aria-label={t("The tree in words")}>
          <h2>{t("The tree is around {name}", { name: displayName(p) })}</h2>
          <ul>
            <li>{person(around)}</li>
            {([[t("Parents"), f.parents], [t("Partners"), f.partners], [t("Children"), f.children], [t("Brothers and sisters"), f.siblings]] as const).map(([label, ids]) => ids.length > 0 && (
              <li key={label}>{label}: <span>{ids.map(person)}</span></li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
