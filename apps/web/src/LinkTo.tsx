// Link a person to someone who is in the tree already: find them first, then
// say what they are to each other. (Adding a relative asks the other way round.)

import { useMemo, useState } from "react";
import { say, t, type Marked, msg, displayName, type ChildRelation, type EditCommand, type FamilyGraph, type GraphPerson, type Relation } from "@atavus/model";
import { api } from "./api";
import { lower } from "./words";
import { Dialog } from "./editors";
import { familyOptions, LinkFields, partnersOf, PersonPicker, PICK_OTHER, type AddChoice, type FamOption } from "./Relatives";

const WORDS: Record<Relation, Record<"M" | "F" | "U", Marked>> = {
  parent: { M: msg("Father"), F: msg("Mother"), U: msg("Parent") }, father: { M: msg("Father"), F: msg("Father"), U: msg("Father") }, mother: { M: msg("Mother"), F: msg("Mother"), U: msg("Mother") },
  partner: { M: msg("Partner"), F: msg("Partner"), U: msg("Partner") }, child: { M: msg("Son"), F: msg("Daughter"), U: msg("Child") }, sibling: { M: msg("Brother"), F: msg("Sister"), U: msg("Brother or sister") },
};
/** The child is in a family with one parent, and this is the other one. */
const THEIRS = "theirs:";

/** What they are to each other now, closest first. */
function already(g: FamilyGraph, p: GraphPerson, o: GraphPerson): Relation | undefined {
  if (p.childOf.some((f) => g.families.get(f)?.partners.includes(o.id))) return "parent";
  if (o.childOf.some((f) => g.families.get(f)?.partners.includes(p.id))) return "child";
  if (p.partnerIn.some((f) => g.families.get(f)?.partners.includes(o.id))) return "partner";
  return p.childOf.some((f) => o.childOf.includes(f)) ? "sibling" : undefined;
}

export function LinkTo({ graph, personId, onClose }: { graph: FamilyGraph; personId: string; onClose: () => void }) {
  const person = graph.persons.get(personId)!, name = displayName(person);
  const [picked, setPicked] = useState<string>(), [as, setAs] = useState<Relation>();
  const [family, setFamily] = useState<string>(), [otherParent, setOtherParent] = useState<string>(), [rel, setRel] = useState<ChildRelation>("birth");
  const them = picked ? graph.persons.get(picked) : undefined;
  const word = (r: Relation) => say(WORDS[r][them?.sex === "M" || them?.sex === "F" ? them.sex : "U"]);
  const isAlready = (p: GraphPerson, r: Relation) => t("{them} is already {name}'s {relation}.", { them: displayName(p), name, relation: lower(word(r)) });
  const now = them && already(graph, person, them);

  const optionsFor = (r: Relation, o: GraphPerson): FamOption[] => {
    const full = person.childOf.length > 0 && person.childOf.every((f) => partnersOf(graph, f).length > 1);
    const choice: AddChoice = { as: r, label: msg("Parent"), sex: o.sex, ...(r === "parent" && full ? { familyId: "new" } : {}) };
    const own = familyOptions(graph, person, choice);
    if (r === "parent" && full) return [{ id: "new", label: "" }];
    if (r !== "child") return own;
    const waiting = o.childOf.flatMap((f): FamOption[] => {
      const ps = partnersOf(graph, f);
      return ps.length === 1 && ps[0]!.id !== personId ? [{ id: THEIRS + f, label: t("{name}, already {child}'s parent", { name: displayName(ps[0]!), child: displayName(o) }), preferred: true }] : [];
    });
    return [...waiting, ...own];
  };
  const options = useMemo(() => (as && them ? optionsFor(as, them) : []), [as, them, graph]);
  const choose = (r: Relation | undefined, o: GraphPerson | undefined) => {
    setAs(r); setOtherParent(undefined);
    const opts = r && o ? optionsFor(r, o) : [];
    const first = (opts.find((x) => x.preferred) ?? opts[0])?.id;
    setFamily(first);
    // a set of parents besides the one that is there: seldom by birth
    setRel(r === "parent" && first === "new" && person.childOf.length ? "adopted" : "birth");
  };
  const theirs = family?.startsWith(THEIRS) ? family.slice(THEIRS.length) : undefined;
  // a brother or sister whose parents are in the tree, when this person's aren't
  const turned = as === "sibling" && !person.childOf.length && !!them?.childOf.length;
  const second = as === "parent" ? family === "new" && person.childOf.length ? name : ""
    : them && ((as === "child" && !theirs) || (as === "sibling" && !turned)) && them.childOf.length ? displayName(them) : "";

  const save = async () => {
    if (!them) throw new Error(t("Pick someone from the list."));
    if (!as) throw new Error(t("Choose what they are to each other."));
    if (as === now) throw new Error(isAlready(them, as));
    if (family === PICK_OTHER && !otherParent) throw new Error(t("Pick the other parent from the list."));
    const how = as !== "partner" && rel !== "birth" ? { rel } : {};
    const cmd: EditCommand = theirs ? { cmd: "relation.add", personId: them.id, as: "parent", relativeId: personId, familyId: theirs, ...how }
      : turned ? { cmd: "relation.add", personId: them.id, as: "sibling", relativeId: personId, ...how }
      : { cmd: "relation.add", personId, as, relativeId: them.id, ...how, ...(family === PICK_OTHER ? { otherParentId: otherParent } : { familyId: family }) };
    await api.edit(cmd);
  };

  return (
    <Dialog title={t("Link {name} to someone in the tree", { name })} saveLabel={t("Link")} onClose={onClose} onSave={save}>
      <PersonPicker graph={graph} exclude={personId} picked={picked} label={t("Who")} onPick={(id) => { setPicked(id); choose(as, graph.persons.get(id)); }} />
      {them && (
        <fieldset className="lp-how lt-how">
          <legend className="field-label">{t("{them} is {name}'s", { them: displayName(them), name })}</legend>
          <div className="seg" role="radiogroup" aria-label={t("What they are to each other")}>
            {(["parent", "partner", "child", "sibling"] as const).map((r) => <button key={r} type="button" role="radio" aria-checked={as === r} className={as === r ? "on" : ""} onClick={() => choose(r, them)}>{word(r)}</button>)}
          </div>
        </fieldset>
      )}
      {now && <p className="warn">{isAlready(them!, now)}</p>}
      {them && as && <LinkFields graph={graph} anchor={person} as={as} options={options} family={family} onFamily={setFamily} other={otherParent} onOther={setOtherParent} rel={rel} onRel={setRel} />}
      {second && <p className="warn">{t("{name} already has parents in the tree. These are added as a second set of parents.", { name: second })}</p>}
    </Dialog>
  );
}
