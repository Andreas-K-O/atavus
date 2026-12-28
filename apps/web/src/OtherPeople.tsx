// People who aren't family: who else took part in a fact (witnesses,
// godparents), and links such as neighbour, employer or friend. They show on
// the profiles only, and are never drawn in the tree or on a chart.

import { useState, type ReactNode } from "react";
import { listOf, t, displayName, linkLabel, keptWord, LINK_KINDS, toKeep, inEnglish, say, PART_ROLES, roleLabel, years, type EventRole, type FamilyGraph, type Id, type PartInput, type Profile, type ProfileEvent, type ProfileLink, type Sex } from "@atavus/model";
import { api } from "./api";
import { lower, rich } from "./words";
import { Avatar } from "./Avatar";
import { Dialog, Field } from "./editors";
import { PersonPicker } from "./Relatives";
import { RichNote } from "./RichNote";
import { CiteFields, citeInput, rememberCite, type Cite } from "./Sources";

// ---------------------------------------------------------------- who took part in a fact

export interface PartDraft { key: number; personId?: Id; name: string; role: EventRole; customRole: string }
let lastKey = 0;

/** Everyone who took part, `self` among them when it is edited from their own profile. */
export function partDrafts(e: ProfileEvent | undefined, self: { id: Id; name: string }): PartDraft[] {
  const out = (e?.people ?? []).map((p): PartDraft => ({ key: ++lastKey, personId: p.person?.id, name: p.name, role: p.role, customRole: p.customRole ?? "" }));
  if (e?.kind === "part") out.unshift({ key: ++lastKey, personId: self.id, name: self.name, role: e.edit!.role, customRole: e.role ?? "" });
  // "unknown" says nothing: there it is asked for
  return out.map((p) => (p.role === "unknown" ? { ...p, role: "custom", customRole: "" } : p.role === "custom" ? p : { ...p, customRole: "" }));
}
export const partInput = (p: PartDraft): PartInput => ({ ...(p.personId ? { personId: p.personId } : { name: p.name }), role: p.role, ...(p.role === "custom" && { customRole: p.customRole }) });

/** At a baptism it is mostly godparents, elsewhere witnesses. */
const usual = (type: string): EventRole => (type === "baptism" || type === "christening" ? "godparent" : type === "death" ? "informant" : "witness");

export function PartFields({ graph, type, parts, not, onChange }: {
  graph: FamilyGraph; /** The kind of fact. */ type: string; parts: PartDraft[]; /** Whose fact it is. */ not?: Id; onChange: (p: PartDraft[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  const set = (key: number, x: Partial<PartDraft>) => onChange(parts.map((p) => (p.key === key ? { ...p, ...x } : p)));
  const add = (x: { personId?: Id; name: string }) => {
    setAdding(false);
    onChange([...parts, { key: ++lastKey, ...x, role: parts.at(-1)?.role ?? usual(type), customRole: parts.at(-1)?.customRole ?? "" }]);
  };
  return (
    <div className="part-fields">
      <div className="cf-head"><span className="field-label">{t("Who else took part")}</span>
        {!adding && <button type="button" className="link" onClick={() => setAdding(true)} title={t("Witnesses, godparents, the minister…")}>{t("+ Add someone")}</button>}</div>
      {parts.map((p) => (
        <div key={p.key} className="part-row">
          <span className="nm">{p.name}{p.personId ? graph.persons.has(p.personId) && <span className="muted small"> {years(graph.persons.get(p.personId)!)}</span> : <span className="muted small"> {t("not in the tree")}</span>}</span>
          <select value={p.role} aria-label={t("What {name} was", { name: p.name })} onChange={(e) => set(p.key, { role: e.target.value as EventRole })}>
            {PART_ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
            <option value="custom">{t("Something else…")}</option>
          </select>
          {p.role === "custom" && <input value={p.customRole} required aria-label={t("What {name} was, in your own words", { name: p.name })} placeholder={t("e.g. Best man")} onChange={(e) => set(p.key, { customRole: e.target.value })} />}
          <button type="button" className="icon" aria-label={t("Take {name} off", { name: p.name })} title={t("Take off")} onClick={() => onChange(parts.filter((x) => x !== p))}>×</button>
        </div>
      ))}
      {adding && <FindOrName graph={graph} exclude={not} onPick={(id) => add({ personId: id, name: displayName(graph.persons.get(id)!) })}
        onName={(name) => add({ name })} nameLabel={(q) => rich("Only the name: <b>{name}</b>", { b: (s) => <b>{s}</b>, name: q })} onClose={() => setAdding(false)} />}
    </div>
  );
}

/** Someone in the tree, or the name as it was typed. Enter takes the first. */
function FindOrName({ graph, exclude, onPick, onName, nameLabel, onClose }: {
  graph: FamilyGraph; exclude?: Id; onPick: (id: Id) => void; onName: (name: string) => void; nameLabel: (q: string) => ReactNode; onClose?: () => void;
}) {
  return (
    <div className="find-or-name" onKeyDown={(e) => {
      if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement) || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      e.currentTarget.querySelector<HTMLElement>(".pick-list button")?.click();
    }}>
      <PersonPicker graph={graph} exclude={exclude} onPick={onPick} onName={onName} nameLabel={nameLabel} label={t("Search the tree, or type a name")} focusNow />
      {onClose && <button type="button" className="link small" onClick={onClose}>{t("Never mind")}</button>}
    </div>
  );
}

// ---------------------------------------------------------------- links

export function OtherPeople({ p, cites, onPerson, onEdit }: { p: Profile; cites: (ns: number[]) => ReactNode; onPerson: (id: string) => void; onEdit?: (l: ProfileLink) => void }) {
  if (!p.links.length) return <p className="muted">{t("People who aren't family but belong in the story: a neighbour, an employer, a friend. They show here, on both profiles, and are never drawn in the tree.")}</p>;
  return (
    <dl className="others">
      {p.links.map((l) => (
        <div key={`${l.of ? "of" : "is"} ${l.person.id} ${l.relation}`}>
          <dt>{linkLabel(l)}{cites(l.cites)}</dt>
          <dd>
            <button className="person-link" onClick={() => onPerson(l.person.id)}><Avatar person={l.person} size={26} /> {l.person.name}</button> <span className="muted">{l.person.years}</span>
            {onEdit && <button className="edit-btn" onClick={() => onEdit(l)} title={t("Edit {label}", { label: lower(keptWord(l.relation)) })} aria-label={t("Edit {label}", { label: `${lower(linkLabel(l))} ${l.person.name}` })}>✎</button>}
            {l.notes.map((n) => <RichNote key={n.id} note={n} />)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Add a link, or change one: also from the other's profile, where it is still about the same two. */
export function LinkDialog({ graph, personId, name, link, onClose }: { graph: FamilyGraph; personId: Id; name: string; link?: ProfileLink; onClose: () => void }) {
  const [who, setWho] = useState<{ id: Id; name: string } | undefined>(link && { id: link.person.id, name: link.person.name });
  const [fresh, setFresh] = useState<{ given: string; surname: string; sex: Sex }>();
  const [relation, setRelation] = useState(link?.relation ?? ""), [cites, setCites] = useState<Cite[]>([]);
  const stored = link?.notes[0], plain = !stored || stored.text !== undefined, [note, setNote] = useState(stored?.text ?? "");
  // whose link it is, and who is what
  const owner = link?.of ? { id: link.person.id, name: link.person.name } : { id: personId, name }, other = link?.of ? personId : who?.id;
  const theirName = link?.of ? name : who?.name ?? ([fresh?.given, fresh?.surname].filter(Boolean).join(" ").trim());
  const save = async () => {
    if (!who && !fresh) throw new Error(t("Choose a person first."));
    await api.edit({
      cmd: "link.save", personId: owner.id, ...(fresh ? { person: fresh } : { otherId: other }), relation, ...(link && { was: link.relation }),
      ...(plain && note !== (stored?.text ?? "") && { note }), ...(cites.length && { cites: cites.map(citeInput) }),
    });
    if (cites.length) void rememberCite(cites.at(-1)!);
  };
  const start = (q: string) => { const w = q.trim().split(/\s+/); setFresh({ given: w.length > 1 ? w.slice(0, -1).join(" ") : q.trim(), surname: w.length > 1 ? w.at(-1)! : "", sex: "U" }); };
  return (
    <Dialog title={link ? listOf([theirName, owner.name]) : t("Someone {name} knew", { name })} onClose={onClose} onSave={save}
      danger={link ? { label: t("Remove"), confirm: t("Remove this link? Both people stay."), run: async () => { await api.edit({ cmd: "link.remove", personId: owner.id, otherId: other!, relation: link.relation }); } } : undefined}>
      {!link && (who ? (
        <div className="part-row picked"><Avatar person={graph.persons.get(who.id)!} size={30} /><span className="nm">{who.name} <span className="muted small">{years(graph.persons.get(who.id)!)}</span></span>
          <button type="button" className="link" onClick={() => setWho(undefined)}>{t("Someone else")}</button></div>
      ) : fresh ? <>
        <div className="grid3">
          <Field label={t("Given names")}><input value={fresh.given} data-autofocus onChange={(e) => setFresh({ ...fresh, given: e.target.value })} /></Field>
          <Field label={t("Surname")}><input value={fresh.surname} onChange={(e) => setFresh({ ...fresh, surname: e.target.value })} /></Field>
          <Field label={t("Sex")}><select value={fresh.sex} onChange={(e) => setFresh({ ...fresh, sex: e.target.value as Sex })}><option value="M">{t("Male")}</option><option value="F">{t("Female")}</option><option value="X">{t("Other")}</option><option value="U">{t("Unknown")}</option></select></Field>
        </div>
        <p className="muted small">{t("A new person with a profile of their own.")} <button type="button" className="link" onClick={() => setFresh(undefined)}>{t("Search the tree instead")}</button></p>
      </> : <FindOrName graph={graph} exclude={personId} onPick={(id) => setWho({ id, name: displayName(graph.persons.get(id)!) })} onName={start} nameLabel={(q) => rich("Add <b>{name}</b> as a new person", { b: (s) => <b>{s}</b>, name: q })} />)}
      <Field label={theirName ? t("What {name} was to {other}", { name: theirName, other: owner.name }) : t("What they were to {name}", { name: owner.name })} wide hint={t("Choose one, or type your own word")}>
        <input value={keptWord(relation)} list="link-words" required onChange={(e) => setRelation(toKeep(LINK_KINDS, e.target.value))} placeholder={t("e.g. Neighbour")} /></Field>
      <datalist id="link-words">{LINK_KINDS.map((w) => <option key={inEnglish(w)} value={say(w)} />)}</datalist>
      {plain ? <Field label={t("Note")} wide><textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("How they knew each other, when, where")} /></Field>
        : <div className="field wide"><span className="field-label">{t("Note")}</span><RichNote note={stored!} /></div>}
      <CiteFields what="link" had={link?.cites.length ?? 0} cites={cites} onChange={setCites} />
    </Dialog>
  );
}

