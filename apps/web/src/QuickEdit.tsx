// Quick edit in the side panel: the basics (sex, names, birth and death date
// and place) in one small form, saved as one change (one undo). Everything
// else is edited on the profile page.

import { useRef, useState, type FormEvent } from "react";
import { t, type EditCommand, type Profile, type ProfileEvent, type Sex, type Surname } from "@atavus/model";
import { api, errorText } from "./api";
import { useUnsaved } from "./forms";
import { CiteFields, citeInput, rememberCite, type Cite } from "./Sources";
import { useForm } from "./together";
import { DateField, Field, originLabel, placeInput, PlaceField, type PlaceValue } from "./editors";

type Fact = "birth" | "death";
const ownEvent = (p: Profile, type: string) => p.events.find((e) => e.kind === "own" && e.type === type);
const placeOf = (e?: ProfileEvent): PlaceValue => (e?.placeId ? { id: e.placeId, chain: e.place ?? "" } : null);
const samePlace = (a: PlaceValue, b: PlaceValue) => JSON.stringify(a) === JSON.stringify(b);

export function QuickEdit({ p: now, onDone, onBiography }: { p: Profile; onDone: () => void; onBiography: () => void }) {
  // as it was when the form opened: what others change meanwhile must not look like something typed here
  const [p] = useState(now);
  const name = p.names[0]!.input;
  const birth = ownEvent(p, "birth"), death = ownEvent(p, "death");
  const [sex, setSex] = useState<Sex>(p.sex);
  const [given, setGiven] = useState(name.given);
  const [surnames, setSurnames] = useState<Surname[]>(() => (name.surnames.length ? name.surnames.map((s) => ({ ...s })) : [{ name: "" }]));
  const [bDate, setBDate] = useState(birth?.edit?.date ?? "");
  const [bPlace, setBPlace] = useState<PlaceValue>(placeOf(birth));
  const [dDate, setDDate] = useState(death?.edit?.date ?? "");
  const [dPlace, setDPlace] = useState<PlaceValue>(placeOf(death));
  const [busy, setBusy] = useState(false);
  useForm();
  const [error, setError] = useState<string>();
  const [cites, setCites] = useState<Record<Fact, Cite[]>>({ birth: [], death: [] });
  const box = useRef<HTMLFormElement>(null);
  const { leave, asking } = useUnsaved(box, onDone, { off: busy, panel: true });

  const eventCommand = (type: Fact, e: ProfileEvent | undefined, date: string, place: PlaceValue): EditCommand | undefined => {
    const dateChanged = date !== (e?.edit?.date ?? ""), placeChanged = !samePlace(place, placeOf(e));
    if (!e && !date.trim() && !place) {
      if (cites[type].length) throw new Error(type === "birth" ? t("Give a date or a place for the birth first: the source is for that.") : t("Give a date or a place for the death first: the source is for that."));
      return undefined;
    }
    if (!dateChanged && !placeChanged) return undefined;
    return {
      cmd: "event.save", owner: { kind: "person", id: p.person.id }, type, ...(e ? { eventId: e.id } : {}),
      ...(dateChanged ? { date } : {}), ...(placeChanged ? { place: placeInput(place) } : {}),
      ...(!e && cites[type].length ? { cites: cites[type].map(citeInput) } : {}),
    };
  };

  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    setError(undefined);
    const commands: EditCommand[] = [];
    const cleanSurnames = surnames.filter((s) => s.name.trim() || s.prefix);
    const namesChanged = given !== name.given || JSON.stringify(cleanSurnames) !== JSON.stringify(name.surnames);
    if (namesChanged || sex !== p.sex) {
      commands.push({
        cmd: "person.update", personId: p.person.id, sex,
        // every name is listed (a name left out would be removed); only the first changes
        ...(namesChanged ? { names: p.names.map((n, index) => ({ ...n.input, index, date: undefined, ...(index === 0 ? { given, surnames: cleanSurnames } : {}) })) } : {}),
      });
    }
    try {
      for (const c of [eventCommand("birth", birth, bDate, bPlace), eventCommand("death", death, dDate, dPlace)]) if (c) commands.push(c);
    } catch (e) { setError(errorText(e)); return; }
    for (const [type, e] of [["birth", birth], ["death", death]] as const) {
      if (e) for (const c of cites[type]) commands.push({ cmd: "citation.save", target: { kind: "event", id: e.id }, ...citeInput(c) });
    }
    if (!commands.length) { onDone(); return; }
    setBusy(true);
    try {
      await api.edit(commands.length === 1 ? commands[0]! : { cmd: "batch", commands });
      const newest = cites.death.at(-1) ?? cites.birth.at(-1);
      if (newest) void rememberCite(newest);
      onDone();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  const head = (fact: Fact, title: string, e: ProfileEvent | undefined) => <CiteFields what={fact} title={title} had={e?.cites.length ?? 0} cites={cites[fact]} onChange={(l) => setCites({ ...cites, [fact]: l })} />;

  return (<>
    <form className="quick-edit" ref={box} onSubmit={save} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); leave(); } }}>
      <div className="qe-grid">
        <Field label={t("Given names")}><input value={given} onChange={(e) => setGiven(e.target.value)} autoFocus /></Field>
        <Field label={t("Sex")}>
          <select value={sex} onChange={(e) => setSex(e.target.value as Sex)}>
            <option value="M">{t("Male")}</option><option value="F">{t("Female")}</option><option value="X">{t("Other")}</option><option value="U">{t("Unknown")}</option>
          </select>
        </Field>
      </div>
      {surnames.map((s, i) => (
        <div key={i} className="row-inline">
          <Field label={i === 0 ? t("Surname") : `${t("Surname {n}", { n: i + 1 })}${s.origin ? ` (${originLabel(s.origin)})` : ""}`}>
            <input value={s.name} onChange={(e) => setSurnames((l) => l.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          </Field>
        </div>
      ))}
      {head("birth", t("Birth"), birth)}
      <DateField value={bDate} onChange={setBDate} />
      <PlaceField value={bPlace} onChange={setBPlace} />
      {head("death", t("Death"), death)}
      <DateField value={dDate} onChange={setDDate} />
      <PlaceField value={dPlace} onChange={setDPlace} />
      {!birth && ownEvent(p, "christening") && <p className="muted small">{t("There is a christening but no birth: a birth date here adds a birth.")}</p>}
      <p className="qe-links">
        <button type="button" className="link" onClick={onBiography}>{p.biography ? t("Edit the biography") : t("Write a biography")}</button>
        <span className="muted small">{t("Other names, facts and notes: the profile.")}</span>
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="qe-actions">
        <button type="button" onClick={onDone}>{t("Cancel")}</button>
        <button type="submit" title={t("Ctrl+Enter")} className="primary" disabled={busy}>{busy ? t("Saving…") : t("Save")}</button>
      </div>
    </form>
    {asking}
  </>);
}
