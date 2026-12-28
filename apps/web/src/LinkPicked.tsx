// People picked in the tree, made each other's relatives: partners, brothers
// and sisters, or parents and children. One change, so one undo.

import { useMemo, useState } from "react";
import { listOf, t, tn, displayName, years, type EditCommand, type FamilyGraph, didN } from "@atavus/model";
import { api } from "./api";
import { Dialog, Field } from "./editors";

type How = "partners" | "siblings" | "children";

export function LinkPicked({ graph, ids, onClose }: { graph: FamilyGraph; ids: string[]; onClose: () => void }) {
  const people = useMemo(() => ids.flatMap((id) => graph.persons.get(id) ?? []), [ids, graph]);
  const [how, setHow] = useState<How>(people.length === 2 ? "partners" : "siblings");
  const [parents, setParents] = useState<string[]>([]);
  const [family, setFamily] = useState("");
  const name = (id: string) => displayName(graph.persons.get(id)!);
  const names = (list: string[]) => listOf(list.map(name));

  // brothers and sisters: they get the parents of whoever has some in the tree
  const anchor = people.find((p) => p.childOf.length) ?? people[0]!, home = graph.families.get(anchor.childOf[0] ?? "");
  // one parent with several partners: which of them the children are with
  const one = parents.length === 1 ? graph.persons.get(parents[0]!) : undefined;
  const families = (one?.partnerIn ?? []).map((id) => ({ id, with: graph.families.get(id)!.partners.filter((x) => x !== one!.id) }));
  const chosen = families.find((f) => f.id === family) ?? families[0];
  const into = how === "siblings" ? home : how !== "children" ? undefined : parents.length === 2
    ? [...graph.families.values()].find((f) => parents.every((x) => f.partners.includes(x))) : family === "new" ? undefined : graph.families.get(chosen?.id ?? "");
  const kids = (how === "siblings" ? people.filter((p) => p !== anchor) : how === "children" ? people.filter((p) => !parents.includes(p.id)) : []).filter((p) => !into?.children.includes(p.id));
  const second = kids.filter((p) => p.childOf.length);

  const save = async () => {
    const commands: EditCommand[] = how === "partners" ? [{ cmd: "relation.add", personId: people[0]!.id, as: "partner", relativeId: people[1]!.id }]
      : how === "siblings" ? kids.map((p) => ({ cmd: "relation.add", personId: anchor.id, as: "sibling", relativeId: p.id }))
      : kids.map((p, i) => ({
        cmd: "relation.add", personId: parents[0]!, as: "child", relativeId: p.id,
        // a new family is made by the first child; the others go into the same one
        ...(parents.length === 2 ? { otherParentId: parents[1]! } : family === "new" ? { familyId: "new" as const } : chosen ? { familyId: chosen.id } : {}),
      }));
    if (how === "children" && !parents.length) throw new Error(t("Choose who the parents are."));
    if (how === "children" && family === "new" && kids.length > 1) {
      // the family made for the first one is found again as that one's only parents
      const first = kids.find((p) => !p.childOf.length);
      if (!first) throw new Error(t("All of them have parents already: link these one at a time."));
      commands.splice(0, commands.length, { cmd: "relation.add", personId: parents[0]!, as: "child", relativeId: first.id, familyId: "new" },
        ...kids.filter((p) => p !== first).map((p): EditCommand => ({ cmd: "relation.add", personId: first.id, as: "sibling", relativeId: p.id })));
    }
    if (!commands.length) throw new Error(t("They are linked that way already."));
    await api.edit(commands.length === 1 ? commands[0]! : { cmd: "batch", label: didN(people.length, "Linked {n} person", "Linked {n} people"), commands });
  };
  const tick = (id: string) => setParents((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id].slice(-2)));

  return (
    <Dialog title={people.length === 2 ? t("Link {names}", { names: names(ids) }) : tn(people.length, "Link these {n} people", "Link these {n} people")} saveLabel={t("Link")} onClose={onClose} onSave={save}>
      <fieldset className="lp-how">
        <legend className="field-label">{t("They are")}</legend>
        {people.length === 2 && <label className="check"><input type="radio" name="how" checked={how === "partners"} onChange={() => setHow("partners")} /> {t("Partners")}</label>}
        <label className="check"><input type="radio" name="how" checked={how === "siblings"} onChange={() => setHow("siblings")} /> {t("Brothers and sisters")}</label>
        <label className="check"><input type="radio" name="how" checked={how === "children"} onChange={() => setHow("children")} /> {people.length === 2 ? t("Parent and child") : t("Parents and children")}</label>
      </fieldset>
      {how === "children" && (
        <fieldset className="lp-how">
          <legend className="field-label">{people.length === 2 ? t("The parent is") : t("The parents are (one or two)")}</legend>
          <div className="lp-people">
            {people.map((p) => (
              <label key={p.id} className="check"><input type={people.length === 2 ? "radio" : "checkbox"} name="parent" checked={parents.includes(p.id)} onChange={() => (people.length === 2 ? setParents([p.id]) : tick(p.id))} />
                <span>{displayName(p)} <span className="muted">{years(p)}</span></span></label>
            ))}
          </div>
        </fieldset>
      )}
      {how === "children" && one && families.length > 0 && (
        <Field label={t("The other parent")}>
          <select value={family || families[0]!.id} onChange={(e) => setFamily(e.target.value)}>
            {families.map((f) => <option key={f.id} value={f.id}>{f.with.length ? names(f.with) : t("Not known (the family that is there)")}</option>)}
            <option value="new">{t("Someone else, not known")}</option>
          </select>
        </Field>
      )}
      {how === "siblings" && <p className="muted small">{home?.partners.length ? t("They all become children of {names}.", { names: names(home.partners) }) : t("Their parents aren't in the tree yet. You can add them later, for all of them at once.")}</p>}
      {second.length > 0 && <p className="warn">{second.length > 1 ? tn(second.length, "{n} of them already have parents in the tree. These are added as a second set of parents.", "{n} of them already have parents in the tree. These are added as a second set of parents.")
        : t("{name} already has parents in the tree. These are added as a second set of parents.", { name: displayName(second[0]!) })}</p>}
    </Dialog>
  );
}
