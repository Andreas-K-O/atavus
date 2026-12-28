// Edit forms for the profile page. Each one sends a single command
// (model/edit.ts); the change is saved at once and can be undone.

import { createPortal } from "react-dom";
import { useBackCloses } from "./back-forward";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BIOGRAPHY, DETAIL_KINDS, NOTE_KINDS, PERSONAL_FACTS, inEnglish, keptWord, msg, nameTypeLabel, t, tn, toKeep, type Marked, say,
  asGregorian, dateText, displayName, EVENT_LABELS, type FamilyGraph, parseDateInput,
  type AttributeInput, type EditCommand, type EventType, type NameInput, type NameType, type Owner, type PlaceInput, type ProfileEvent,
  type Sex, type Surname,
} from "@atavus/model";
import { api, errorText } from "./api";
import { rich } from "./words";
import { HoldFocus } from "./focus";
import { useUnsaved } from "./forms";
import { CiteFields, citeInput, rememberCite, type Cite } from "./Sources";
import { PartFields, partDrafts, partInput } from "./OtherPeople";
import { useForm } from "./together";
import { PrivateBox, PrivateCheck, privateHint } from "./Private";

// ---------------------------------------------------------------- dialog

/** A modal form. Esc, Back or the backdrop cancels, and asks first when something was changed; Enter in a field or Ctrl+Enter saves. */
export function Dialog({ title, onClose, onSave, children, danger, wide, saveLabel = t("Save"), saveDanger, readOnly, another }: {
  title: string; onClose: () => void; /** Closes after it, unless it gives false. */ onSave: () => Promise<void | false> | void | false; children: ReactNode;
  danger?: { label: string; confirm: string; run: () => Promise<void> }; wide?: boolean;
  saveLabel?: string; saveDanger?: boolean; /** Nothing to save: only a Close button. */ readOnly?: boolean;
  /** Save, and stay open for the next one. */ another?: { label: string; run: () => Promise<void>; /** Some were saved: closing is no longer cancelling. */ some?: boolean };
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  useForm();
  const box = useRef<HTMLFormElement>(null);
  const { leave, fresh, asking } = useUnsaved(box, onClose, { off: readOnly || busy });
  useBackCloses(leave);
  useEffect(() => {
    // only the window in front, when one is opened from another
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && [...document.querySelectorAll("form.dialog")].at(-1) === box.current) { e.stopImmediatePropagation(); leave(); } };
    addEventListener("keydown", onKey, true);
    (box.current?.querySelector<HTMLElement>("[data-autofocus]") ?? box.current?.querySelector<HTMLElement>("input, select, textarea, [contenteditable]"))?.focus();
    return () => removeEventListener("keydown", onKey, true);
  }, []);
  const run = async (fn: () => Promise<void | false> | void | false) => {
    setBusy(true); setError(undefined);
    try { if ((await fn()) !== false) onClose(); else fresh(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const next = () => { if (!busy && box.current!.reportValidity()) void run(async () => { await another!.run(); return false as const; }); };
  const submit = (e: FormEvent) => { e.preventDefault(); e.stopPropagation(); if (!busy) void run(onSave); };
  // on the body: a page has its own stacking order, under the top bar
  return createPortal(
    <div className="dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget) leave(); }}>
      <form className={`dialog${wide ? " wide" : ""}`} ref={box} onSubmit={submit} role="dialog" aria-modal aria-label={title}>
        <h2>{title}</h2>
        <div className="dialog-body">{children}</div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {danger && (confirming
            ? <span className="confirm">{danger.confirm} <button type="button" className="danger" disabled={busy} onClick={() => void run(danger.run)}>{danger.label}</button>
                <button type="button" onClick={() => setConfirming(false)}>{t("No")}</button></span>
            : <button type="button" className="danger-quiet" onClick={() => setConfirming(true)}>{danger.label}</button>)}
          <span className="grow" />
          <button type="button" onClick={onClose}>{readOnly ? t("Close") : another?.some ? t("Done") : t("Cancel")}</button>
          {another && <button type="button" disabled={busy} onClick={next}>{another.label}</button>}
          {!readOnly && <button type="submit" title={t("Ctrl+Enter")} className={saveDanger ? "danger" : "primary"} disabled={busy}>{busy ? t("Saving…") : saveLabel}</button>}
        </div>
        <HoldFocus />
      </form>
      {asking}
    </div>,
    document.body,
  );
}

export function Field({ label, hint, children, wide }: { label: string; hint?: ReactNode; children: ReactNode; wide?: boolean }) {
  const id = useId(), box = useRef<HTMLLabelElement>(null);
  useLayoutEffect(() => { // the name is the label alone; without this the hint, and what is found below, are read as part of it
    const el = box.current!.querySelector("input, select, textarea, [contenteditable]");
    if (!el || el.hasAttribute("aria-label")) return;
    el.setAttribute("aria-labelledby", `${id}l`);
    if (hint) el.setAttribute("aria-describedby", `${id}h`); else el.removeAttribute("aria-describedby");
  });
  return (
    <label className={`field${wide ? " wide" : ""}`} ref={box}>
      <span className="field-label" id={`${id}l`}>{label}</span>
      {children}
      {hint && <span className="field-hint" id={`${id}h`}>{hint}</span>}
    </label>
  );
}

// ---------------------------------------------------------------- dates and places

/** A date as typed, with what it will be read as underneath. */
const bold = (s: ReactNode) => <b>{s}</b>;
export function DateField({ label = t("Date"), value, onChange }: { label?: string; value: string; onChange: (v: string) => void }) {
  const parsed = parseDateInput(value);
  const hint = !value.trim() ? t("e.g. 12 Mar 1850, abt 1850, bef. 1900, 1850–1855")
    : parsed.understood ? (parsed.value && asGregorian(parsed.value) !== parsed.value ? rich("Reads as <b>{date}</b>, which is {other}", { b: bold, date: dateText(parsed.value), other: dateText(asGregorian(parsed.value)) })
      : rich("Reads as <b>{date}</b>", { b: bold, date: dateText(parsed.value) }))
    : <span className="warn">{t("Not read as a date: it will be kept as written")}</span>;
  return <Field label={label} hint={hint}><input value={value} onChange={(e) => onChange(e.target.value)} placeholder={t("Date")} /></Field>;
}

export type PlaceValue = { id: string; chain: string } | { name: string; parent?: { id: string; chain: string } } | null;
export const placeInput = (v: PlaceValue): PlaceInput | null =>
  !v ? null : "id" in v ? { id: v.id } : { name: v.name, ...(v.parent ? { parentId: v.parent.id } : {}) };

/** Pick a place from the tree's places, or name a new one (optionally inside an existing one). */
export function PlaceField({ label = t("Place"), value, onChange }: { label?: string; value: PlaceValue; onChange: (v: PlaceValue) => void }) {
  if (value && !("id" in value)) {
    return (
      <div className="field wide place-new">
        <span className="field-label">{t("{place}: new place", { place: label })}</span>
        <div className="row-inline">
          <input value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} aria-label={t("New place name")} />
          <button type="button" onClick={() => onChange(null)}>{t("Clear")}</button>
        </div>
        <PlaceSearch label={t("Lies in (optional)")} chosen={value.parent} onPick={(p) => onChange({ ...value, parent: p ?? undefined })} />
      </div>
    );
  }
  return <PlaceSearch label={label} chosen={value ?? undefined} onPick={(p) => onChange(p)} onNew={(name) => onChange({ name })} wide />;
}

export function PlaceSearch({ label, chosen, onPick, onNew, wide }: {
  label: string; chosen?: { id: string; chain: string }; onPick: (p: { id: string; chain: string } | null) => void; onNew?: (name: string) => void; wide?: boolean;
}) {
  const [q, setQ] = useState(chosen?.chain ?? "");
  const [hits, setHits] = useState<{ id: string; name: string; chain: string }[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const box = useRef<HTMLInputElement>(null);
  // typed but not chosen would be left out without a word
  const loose = !!q.trim() && q !== chosen?.chain;
  useEffect(() => { box.current?.setCustomValidity(loose ? t("Choose a place from the list, or empty the field.") : ""); }, [loose]);
  useEffect(() => { setQ(chosen?.chain ?? ""); }, [chosen?.id, chosen?.chain]);
  useEffect(() => {
    if (!open || !q.trim() || q === chosen?.chain) { setHits([]); return; }
    let live = true;
    const t = setTimeout(() => void api.places(q).then((h) => { if (live) { setHits(h); setActive(0); } }), 120);
    return () => { live = false; clearTimeout(t); };
  }, [q, open, chosen?.chain]);
  const options: ({ kind: "place"; id: string; chain: string } | { kind: "new"; name: string })[] = [
    ...hits.map((h) => ({ kind: "place" as const, id: h.id, chain: h.chain })),
    ...(onNew && q.trim() && q !== chosen?.chain ? [{ kind: "new" as const, name: q.trim().split(",")[0]!.trim() }] : []),
  ];
  const pick = (o: (typeof options)[number] | undefined) => {
    if (!o) return;
    setOpen(false);
    if (o.kind === "place") onPick({ id: o.id, chain: o.chain }); else onNew?.(o.name);
  };
  return (
    <Field label={label} wide={wide} hint={chosen ? undefined : onNew ? t("Search the tree's places, or type a new one") : undefined}>
      <div className="combo">
        <input ref={box} value={q} role="combobox" aria-expanded={open && options.length > 0} aria-controls={listId} aria-activedescendant={open && options.length ? `${listId}-${active}` : undefined} placeholder={t("Search places")}
          onChange={(e) => { setQ(e.target.value); setOpen(true); if (!e.target.value) onPick(null); }}
          onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (!open || !options.length || e.ctrlKey || e.metaKey) return;
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, options.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); pick(options[active]); }
          }} />
        {open && options.length > 0 && (
          <ul className="results" id={listId} role="listbox">
            {options.map((o, i) => (
              <li key={o.kind === "place" ? o.id : "new"} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={i === active ? "active" : ""}
                onMouseDown={(e) => { e.preventDefault(); pick(o); }} onMouseEnter={() => setActive(i)}>
                {o.kind === "place" ? <span className="nm">{o.chain}</span> : <span className="nm">{rich("New place: <b>{name}</b>", { b: bold, name: o.name })}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Field>
  );
}

// ---------------------------------------------------------------- facts and events

/** Whether a custom fact is one of the personal ones. */
export const isPersonalFact = (customType?: string) => PERSONAL_FACTS.some((k) => inEnglish(k) === customType);

const LIFE: EventType[] = [
  "birth", "christening", "baptism", "confirmation", "first_communion", "education", "graduation", "occupation", "residence",
  "military", "emigration", "immigration", "naturalization", "census", "religion", "property", "nobility_title", "ordination",
  "retirement", "will", "probate", "adoption", "death", "burial", "cremation",
];
const FAMILY: EventType[] = ["engagement", "marriage_banns", "marriage_license", "marriage_contract", "marriage", "marriage_settlement", "divorce_filed", "divorce", "annulment"];

/** What the description of a kind of fact means, for the form. */
const DESCRIPTION: Partial<Record<EventType, Marked>> = {
  occupation: msg("Occupation"), residence: msg("Address or farm"), education: msg("School or subject"), graduation: msg("School or degree"),
  military: msg("Service, unit or rank"), religion: msg("Religion"), nobility_title: msg("Title", "nobility"), property: msg("Property"), census: msg("Household or note"),
  will: msg("Summary"), probate: msg("Summary"),
};

export interface EventDraft { kind: string; custom: string; date: string; place: PlaceValue; description: string; cause: string; agency: string; age: string }

/** Add or edit one fact. `owner` is the person, or the family for family events. */
export function EventEditor({ graph, event, owner, familyOwners, initialKind, onClose }: {
  graph: FamilyGraph;
  event?: ProfileEvent; owner: Owner; familyOwners: { id: string; label: string }[]; initialKind?: string; onClose: () => void;
}) {
  const ed = event?.edit;
  const startKind = event ? (event.type === "custom" ? (isPersonalFact(ed?.customType) ? `p:${ed!.customType}` : "custom") : event.type) : initialKind ?? "occupation";
  const [d, setD] = useState<EventDraft>({
    kind: startKind, custom: event?.type === "custom" && startKind === "custom" ? ed?.customType ?? "" : "",
    date: ed?.date ?? "", place: event?.placeId ? { id: event.placeId, chain: event.place ?? "" } : null,
    description: event?.description ?? "", cause: event?.cause ?? "", agency: event?.agency ?? "", age: ed?.age ?? "",
  });
  const [familyId, setFamilyId] = useState(owner.kind === "family" ? owner.id : familyOwners[0]?.id);
  const [cites, setCites] = useState<Cite[]>([]);
  // edited from the profile of who only took part: they are one of the others
  const part = event?.kind === "part", [had] = useState(() => partDrafts(event, { id: owner.id, name: graph.persons.has(owner.id) ? displayName(graph.persons.get(owner.id)!) : t("This person") }));
  const [parts, setParts] = useState(had);
  const [priv, setPriv] = useState(!!event?.private);
  const set = (p: Partial<EventDraft>) => setD((x) => ({ ...x, ...p }));
  const isFamilyKind = FAMILY.includes(d.kind as EventType);
  const personal = d.kind.startsWith("p:");
  const type: EventType = personal || d.kind === "custom" ? "custom" : (d.kind as EventType);
  const customType = personal ? d.kind.slice(2) : d.kind === "custom" ? d.custom : undefined;
  const target: Owner | undefined = event ? owner : isFamilyKind ? (familyId ? { kind: "family", id: familyId } : undefined) : owner;
  const label = personal ? keptWord(d.kind.slice(2)) : d.kind === "custom" ? keptWord(d.custom) || t("Other fact") : say(EVENT_LABELS[type]);

  const save = async () => {
    if (!target) throw new Error(t("A fact about a couple needs a partner: add the partner first."));
    const cmd: EditCommand = {
      cmd: "event.save", owner: target, ...(event ? { eventId: event.id } : {}), type, customType,
      description: d.description, cause: d.cause, agency: d.agency, age: d.age,
      place: placeInput(d.place), ...(cites.length ? { cites: cites.map(citeInput) } : {}),
      ...(JSON.stringify(parts) !== JSON.stringify(had) ? { people: parts.map(partInput) } : {}),
      ...(priv !== !!event?.private ? { private: priv } : {}),
    };
    if (!event || d.date !== (ed?.date ?? "")) cmd.date = d.date; // an unchanged date is left exactly as stored
    await api.edit(cmd);
    if (cites.length) void rememberCite(cites.at(-1)!);
  };
  const remove = async () => { await api.edit({ cmd: "event.remove", owner, eventId: event!.id }); };

  return (
    <Dialog title={event ? t("Edit {label}", { label: event.label }) : t("Add a fact")} onClose={onClose} onSave={save}
      danger={event ? { label: t("Remove"), confirm: part ? t("Take this person off it? The fact stays with whose it is.") : ed && ed.shared > 0 ? t("Remove it from this person (others keep it)?") : t("Remove this fact?"), run: remove } : undefined}>
      <div className="grid2">
        <Field label={t("Kind")}>
          <select value={d.kind} onChange={(e) => set({ kind: e.target.value })}>
            <optgroup label={t("Life")}>{LIFE.map((k) => <option key={k} value={k}>{say(EVENT_LABELS[k])}</option>)}</optgroup>
            {(owner.kind === "family" || familyOwners.length > 0 || isFamilyKind) && <optgroup label={t("With a partner")}>{FAMILY.map((k) => <option key={k} value={k}>{say(EVENT_LABELS[k])}</option>)}</optgroup>}
            <optgroup label={t("Personal")}>{PERSONAL_FACTS.map((k) => <option key={inEnglish(k)} value={`p:${inEnglish(k)}`}>{say(k)}</option>)}</optgroup>
            <optgroup label={t("Other")}><option value="custom">{t("Other fact (name it)…")}</option></optgroup>
          </select>
        </Field>
        {d.kind === "custom" ? <Field label={t("Name of the fact")}><input value={keptWord(d.custom)} onChange={(e) => set({ custom: toKeep([...PERSONAL_FACTS, ...DETAIL_KINDS], e.target.value) })} placeholder={t("e.g. Award")} /></Field>
          : isFamilyKind && !event && familyOwners.length > 1 ? (
            <Field label={t("With")}><select value={familyId} onChange={(e) => setFamilyId(e.target.value)}>{familyOwners.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></Field>
          ) : <span />}
      </div>
      {personal ? (
        <Field label={label} wide><textarea rows={4} value={d.description} onChange={(e) => set({ description: e.target.value })} /></Field>
      ) : (
        <>
          <div className="grid2">
            <DateField value={d.date} onChange={(date) => set({ date })} />
            <Field label={t("Age at the time")} hint={t("Only if a record gives it")}><input value={d.age} onChange={(e) => set({ age: e.target.value })} /></Field>
          </div>
          <PlaceField value={d.place} onChange={(place) => set({ place })} />
          <Field label={say(DESCRIPTION[type] ?? msg("Description"))} wide><input value={d.description} onChange={(e) => set({ description: e.target.value })} /></Field>
          {(type === "death" || type === "burial") && <Field label={t("Cause")} wide><input value={d.cause} onChange={(e) => set({ cause: e.target.value })} /></Field>}
          <details className="more-fields">
            <summary>{t("More")}</summary>
            <Field label={t("Agency")} hint={t("Church, school, employer, authority…")} wide><input value={d.agency} onChange={(e) => set({ agency: e.target.value })} /></Field>
            {type !== "death" && type !== "burial" && <Field label={t("Cause")} wide><input value={d.cause} onChange={(e) => set({ cause: e.target.value })} /></Field>}
          </details>
        </>
      )}
      {!personal && <PartFields graph={graph} type={type} parts={parts} not={part || owner.kind === "family" ? undefined : owner.id} onChange={setParts} />}
      <CiteFields what="fact" had={event?.cites.length ?? 0} cites={cites} onChange={setCites} />
      <PrivateCheck on={priv} onChange={setPriv} />
      {ed && ed.shared > 0 && <p className="muted small">{tn(ed.shared, "Shared with {n} other person: changes show for them too.", "Shared with {n} other people: changes show for them too.")}</p>}
    </Dialog>
  );
}

// ---------------------------------------------------------------- names, sex

const NAME_TYPES: NameType[] = ["birth", "married", "aka", "maiden", "immigrant", "religious", "other"];
/** Where a surname is from; other words come with files from Gramps, and are shown as they are. */
const ORIGINS: Record<string, Marked> = {
  patronymic: msg("patronymic", "surname"), matronymic: msg("matronymic", "surname"), location: msg("farm / place", "surname"), inherited: msg("inherited", "surname"), given: msg("given", "surname"), taken: msg("taken", "surname"),
  occupation: msg("occupation", "surname"), feudal: msg("feudal", "surname"), pseudonym: msg("pseudonym", "surname"), unknown: msg("unknown", "surname"),
};
export const originLabel = (o: string) => (ORIGINS[o] ? say(ORIGINS[o]) : o || "—");

export function NamesEditor({ personId, names, sex, living, livingDerived, onClose }: {
  personId: string; names: NameInput[]; sex: Sex; living?: boolean; livingDerived: boolean; onClose: () => void;
}) {
  const [list, setList] = useState<NameInput[]>(() => names.map((n, index) => ({ ...structuredClone(n), index, date: n.date ?? "" })));
  const [sx, setSx] = useState(sex);
  const [lv, setLv] = useState<"auto" | "yes" | "no">(living === undefined ? "auto" : living ? "yes" : "no");
  const upd = (i: number, p: Partial<NameInput>) => setList((l) => l.map((n, j) => (j === i ? { ...n, ...p } : n)));
  const updS = (i: number, k: number, p: Partial<Surname>) => upd(i, { surnames: list[i]!.surnames.map((s, j) => (j === k ? { ...s, ...p } : s)) });
  const save = async () => {
    await api.edit({
      cmd: "person.update", personId, sex: sx, living: lv === "auto" ? null : lv === "yes",
      names: list.map((n) => ({ ...n, date: n.date === (n.index !== undefined ? names[n.index]!.date ?? "" : "") ? undefined : n.date })),
    });
  };
  return (
    <Dialog title={t("Names and sex")} onClose={onClose} onSave={save} wide>
      <div className="grid3">
        <Field label={t("Sex")}>
          <select value={sx} onChange={(e) => setSx(e.target.value as Sex)}>
            <option value="M">{t("Male")}</option><option value="F">{t("Female")}</option><option value="X">{t("Other")}</option><option value="U">{t("Unknown")}</option>
          </select>
        </Field>
        <Field label={t("Living")} hint={lv === "auto" ? livingDerived ? t("Worked out from the facts: living") : t("Worked out from the facts: deceased") : undefined}>
          <select value={lv} onChange={(e) => setLv(e.target.value as typeof lv)}>
            <option value="auto">{t("From the facts")}</option><option value="yes">{t("Living")}</option><option value="no">{t("Deceased")}</option>
          </select>
        </Field>
      </div>
      {list.map((n, i) => (
        <fieldset key={i} className="name-box">
          <legend>
            {i === 0 ? t("Preferred name") : (
              <select value={n.type ?? "other"} onChange={(e) => upd(i, { type: e.target.value as NameType })} aria-label={t("Kind of name")}>
                {NAME_TYPES.map((v) => <option key={v} value={v}>{nameTypeLabel(v)}</option>)}
              </select>
            )}
            {i > 0 && <>
              <button type="button" className="link" onClick={() => setList((l) => [l[i]!, ...l.filter((_, j) => j !== i)])}>{t("Make preferred")}</button>
              <button type="button" className="link danger-text" onClick={() => setList((l) => l.filter((_, j) => j !== i))}>{t("Remove")}</button>
            </>}
          </legend>
          <div className="grid3">
            <Field label={t("Given names")}><input value={n.given} onChange={(e) => upd(i, { given: e.target.value })} /></Field>
            <Field label={t("Called")} hint={t("The name used day to day")}><input value={n.call ?? ""} onChange={(e) => upd(i, { call: e.target.value })} /></Field>
            <Field label={t("Nickname")}><input value={n.nickname ?? ""} onChange={(e) => upd(i, { nickname: e.target.value })} /></Field>
          </div>
          {n.surnames.map((s, k) => (
            <div key={k} className="grid-surname">
              <Field label={k === 0 ? t("Surname") : t("and", undefined, "between two names")}><input value={s.name} onChange={(e) => updS(i, k, { name: e.target.value })} /></Field>
              <Field label={t("Origin")}>
                <select value={s.origin ?? ""} onChange={(e) => updS(i, k, { origin: e.target.value || undefined })}>
                  {[...new Set(["", ...Object.keys(ORIGINS), s.origin ?? ""])].map((o) => <option key={o} value={o}>{originLabel(o)}</option>)}
                </select>
              </Field>
              {n.surnames.length > 1 && (
                <label className="check" title={t("The surname to sort and group by")}><input type="radio" name={`primary-${i}`} checked={!!s.primary}
                  onChange={() => upd(i, { surnames: n.surnames.map((x, j) => ({ ...x, primary: j === k || undefined })) })} /> {t("main", undefined, "surname")}</label>
              )}
              <button type="button" className="icon small" aria-label={t("Remove this surname")} onClick={() => upd(i, { surnames: n.surnames.filter((_, j) => j !== k) })}>×</button>
            </div>
          ))}
          <button type="button" className="link" onClick={() => upd(i, { surnames: [...n.surnames, { name: "" }] })}>{t("+ Surname")}</button>
          <div className="grid3">
            <Field label={t("Title")} hint={t("Before the name: Dr., Rev.")}><input value={n.title ?? ""} onChange={(e) => upd(i, { title: e.target.value })} /></Field>
            <Field label={t("Suffix")} hint={t("Jr., Sr., III")}><input value={n.suffix ?? ""} onChange={(e) => upd(i, { suffix: e.target.value })} /></Field>
            {i > 0 ? <DateField label={t("Used from")} value={n.date ?? ""} onChange={(date) => upd(i, { date })} /> : <span />}
          </div>
        </fieldset>
      ))}
      <button type="button" onClick={() => setList((l) => [...l, { type: "married", given: l[0]?.given ?? "", surnames: [{ name: "" }], date: "" }])}>{t("+ Another name")}</button>
    </Dialog>
  );
}

// ---------------------------------------------------------------- details (attributes)


export function DetailsEditor({ owner, details, onClose }: { owner: Owner; details: { type: string; value: string; index: number; private?: boolean }[]; onClose: () => void }) {
  const [list, setList] = useState<AttributeInput[]>(() => details.map(({ type, value, index, private: priv }) => ({ type, value, index, private: !!priv })));
  const upd = (i: number, p: Partial<AttributeInput>) => setList((l) => l.map((a, j) => (j === i ? { ...a, ...p } : a)));
  return (
    <Dialog title={t("Details")} onClose={onClose} onSave={async () => { await api.edit({ cmd: "attributes.set", owner, attributes: list.filter((a) => a.type.trim() || a.value.trim()) }); }}>
      <datalist id="detail-kinds">{DETAIL_KINDS.map((k) => <option key={inEnglish(k)} value={say(k)} />)}</datalist>
      {list.map((a, i) => (
        <div key={i} className="grid-detail">
          <input value={keptWord(a.type)} list="detail-kinds" placeholder={t("Kind")} aria-label={t("Kind")} onChange={(e) => upd(i, { type: toKeep(DETAIL_KINDS, e.target.value) })} />
          <input value={a.value} placeholder={t("Value")} aria-label={t("Value")} onChange={(e) => upd(i, { value: e.target.value })} />
          <PrivateBox on={!!a.private} onChange={(on) => upd(i, { private: on })} />
          <button type="button" className="icon small" aria-label={t("Remove")} onClick={() => setList((l) => l.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <button type="button" onClick={() => setList((l) => [...l, { type: "", value: "" }])}>{t("+ Detail")}</button>
      {list.some((a) => a.private) && <p className="muted small">{privateHint()}</p>}
      <p className="muted small">{t("Ids from other programs (MyHeritage RIN) are kept and not shown here.")}</p>
    </Dialog>
  );
}

// ---------------------------------------------------------------- notes and biography

/** Formatted text: bold, italic, lists, links. What is stored is made safe on the server. */
export function RichText({ html, onChange }: { html: string; onChange: (html: string) => void }) {
  const el = useRef<HTMLDivElement>(null);
  // real paragraphs from the first line on: they get space between them, here and where they are printed
  useEffect(() => { document.execCommand("defaultParagraphSeparator", false, "p"); if (el.current) el.current.innerHTML = html || "<p><br></p>"; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const cmd = (name: string, arg?: string) => { el.current?.focus(); document.execCommand(name, false, arg); onChange(el.current!.innerHTML); };
  const tool = (label: ReactNode, title: string, run: () => void) => (
    <button type="button" title={title} aria-label={title} onMouseDown={(e) => { e.preventDefault(); run(); }}>{label}</button>
  );
  return (
    <div className="rich">
      <div className="rich-tools">
        {tool(<b>B</b>, t("Bold"), () => cmd("bold"))}
        {tool(<i>I</i>, t("Italic"), () => cmd("italic"))}
        {tool(<u>U</u>, t("Underline"), () => cmd("underline"))}
        {tool("H", t("Heading"), () => cmd("formatBlock", "h3"))}
        {tool("¶", t("Paragraph"), () => cmd("formatBlock", "p"))}
        {tool("•", t("List"), () => cmd("insertUnorderedList"))}
        {tool("1.", t("Numbered list"), () => cmd("insertOrderedList"))}
        {tool("🔗", t("Link"), () => { const url = prompt(t("Link to (https://…)")); if (url && /^(https?:|mailto:)/i.test(url)) cmd("createLink", url); })}
        {tool("⌫", t("Remove formatting"), () => cmd("removeFormat"))}
      </div>
      <div ref={el} className="rich-body note-body" contentEditable suppressContentEditableWarning
        onInput={() => onChange(el.current!.innerHTML)}
        onPaste={(e) => { e.preventDefault(); document.execCommand("insertText", false, e.clipboardData.getData("text/plain")); }} />
    </div>
  );
}

/** Edit (or write) a note: formatted text for HTML notes and the biography, plain text otherwise. */
export function NoteEditor({ owner, note, biography, onClose, children }: {
  /** Without one, a note that is there is changed wherever it is used. */
  owner?: Owner; note?: { id: string; type?: string; html: string; text?: string; rich?: boolean; private?: boolean }; biography?: boolean; onClose: () => void; children?: ReactNode;
}) {
  const rich = biography || !note || !!note.rich || note.text === undefined;
  const [html, setHtml] = useState(note?.html ?? "");
  const [text, setText] = useState(note?.text ?? "");
  const [type, setType] = useState(note?.type ?? (biography ? BIOGRAPHY : inEnglish(NOTE_KINDS[0]!)));
  const [priv, setPriv] = useState(!!note?.private);
  const save = async () => {
    await api.edit({
      cmd: "note.save", owner, ...(note ? { noteId: note.id } : {}), type: biography ? BIOGRAPHY : type,
      ...(rich ? { format: "html", text: html } : { format: "plain", text }),
      ...(priv !== !!note?.private ? { private: priv } : {}),
    });
  };
  const remove = async () => { await api.edit({ cmd: "note.remove", owner, noteId: note!.id }); };
  return (
    <Dialog title={biography ? (note ? t("Edit biography") : t("Write a biography")) : note ? t("Edit note") : t("Add a note")} onClose={onClose} onSave={save} wide
      danger={note ? { label: biography ? t("Delete biography") : t("Delete note"), confirm: t("Delete it? (You can undo.)"), run: remove } : undefined}>
      {!biography && (
        <Field label={t("Kind of note")}>
          <input value={keptWord(type)} list="note-kinds" onChange={(e) => setType(toKeep(NOTE_KINDS, e.target.value))} />
          <datalist id="note-kinds">{NOTE_KINDS.map((k) => <option key={inEnglish(k)} value={say(k)} />)}</datalist>
        </Field>
      )}
      {rich ? <RichText html={html} onChange={setHtml} /> : <textarea className="note-text" rows={14} value={text} onChange={(e) => setText(e.target.value)} />}
      <PrivateCheck on={priv} onChange={setPriv} />
      {children}
    </Dialog>
  );
}
