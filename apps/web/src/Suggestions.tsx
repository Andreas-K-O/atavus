// Suggestions: whoever can only look says what should be different about
// someone; whoever edits the tree approves it or says no. Lists & charts ›
// Suggestions shows them to both: to one who only looks, their own.

import { locale, lower } from "./words";
import { useEffect, useMemo, useState } from "react";
import { say, t, tn,
  confidenceLabel, displayName, msg, type Marked, SUGGESTED_RELATIVES, suggestedDate, SUGGESTION_WORDS, SUGGESTIONS,
  type CiteTarget, type EditCommand, type FamilyGraph, type Profile, type Sex, type SuggestionInput, type SuggestionKind, did, ago } from "@atavus/model";
import { api, errorText, onTreeChange, type SuggestionRow } from "./api";
import { Avatar } from "./Avatar";
import { findCite, SentPhoto, useBrought, type Brought } from "./Brought";
import { DateField, Dialog, Field, placeInput, PlaceField, type PlaceValue } from "./editors";
import { ApproveMany } from "./ManySuggestions";
import { may, myRole, who } from "./me";
import { ToolPage } from "./Menus";
import type { ProfileSection } from "./PersonActions";
import { AddRelativeDialog, type AddChoice } from "./Relatives";

/** Only someone who can't change it themself, about someone they can see. Also on a phone. */
export const canSuggest = (p: Profile) => !!who.user && !who.user.guest && myRole() === "viewer" && (may.living || !p.livingSet);

/** A source by itself comes from assistants; people say how they know. */
const kinds = (Object.entries(SUGGESTIONS) as [SuggestionKind, Marked][]).filter(([k]) => k !== "source");
const SEXES: [Sex, Marked][] = [["M", msg("Male")], ["F", msg("Female")], ["X", msg("Other")], ["U", msg("Unknown")]];
const own = (p: Profile, type: "birth" | "death") => p.events.find((e) => e.kind === "own" && e.type === type);
const surnameOf = (p: Profile) => p.names[0]?.input.surnames.map((s) => [s.prefix, s.name].filter(Boolean).join(" ")).join(" ") ?? "";

// ---------------------------------------------------------------- suggesting

export function SuggestDialog({ p, onClose, onSent }: { p: Profile; onClose: () => void; onSent: () => void }) {
  const birth = own(p, "birth"), death = own(p, "death");
  const [start] = useState<Record<string, Partial<SuggestionInput>>>(() => ({
    birth: { birthDate: birth?.edit?.date ?? "", birthPlace: birth?.place ?? "" },
    death: { deathDate: death?.edit?.date ?? "", deathPlace: death?.place ?? "" },
    name: { given: p.names[0]?.input.given ?? "", surname: surnameOf(p) },
    relative: { as: "child", sex: "U", given: "", surname: "", birthDate: "", birthPlace: "", deathDate: "", deathPlace: "", dead: false },
    photo: { title: "", date: "" },
    other: {},
  }));
  const [file, setFile] = useState<File>(), preview = useMemo(() => (file?.type.startsWith("image/") ? URL.createObjectURL(file) : undefined), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const [kind, setKind] = useState<SuggestionKind>("birth"), [all, setAll] = useState(start), [text, setText] = useState("");
  const v = all[kind]!, set = (x: Partial<SuggestionInput>) => setAll({ ...all, [kind]: { ...v, ...x } });
  const line = (k: "given" | "surname" | "birthPlace" | "deathPlace", label: string) => <Field label={label}><input value={v[k] ?? ""} maxLength={300} onChange={(e) => set({ [k]: e.target.value })} /></Field>;
  const send = async () => {
    if (kind === "photo") {
      if (!file) throw new Error(t("Choose a photo."));
      if (file.size > 30 * 1024 * 1024) throw new Error(t("This file is too big: at most 30 MB."));
      await api.suggestPhoto(p.person.id, file, { ...v, text });
      return onSent();
    }
    if (kind !== "other" && kind !== "relative" && JSON.stringify(v) === JSON.stringify(start[kind])) throw new Error(t("This is what the tree says already. Write what it should be."));
    await api.suggest({ ...v, personId: p.person.id, kind, text });
    onSent();
  };
  return (
    <Dialog title={t("Suggest a change to {name}", { name: p.person.name })} onClose={onClose} onSave={send} saveLabel={t("Send")}>
      <p className="muted small">{t("Nothing changes yet: someone who looks after the tree reads it first.")}</p>
      <Field label={t("What about?")}>
        <select value={kind} onChange={(e) => setKind(e.target.value as SuggestionKind)}>{kinds.map(([k, l]) => <option key={k} value={k}>{say(l)}</option>)}</select>
      </Field>
      {kind === "relative" && <div className="qe-grid">
        <Field label={t("What are they to {name}?", { name: p.person.name })}>
          <select value={v.as} onChange={(e) => set({ as: e.target.value as SuggestionInput["as"] })}>{Object.entries(SUGGESTED_RELATIVES).map(([k, l]) => <option key={k} value={k}>{say(l)}</option>)}</select>
        </Field>
        <Field label={t("Sex")}><select value={v.sex} onChange={(e) => set({ sex: e.target.value as Sex })}>{SEXES.map(([k, l]) => <option key={k} value={k}>{say(l)}</option>)}</select></Field>
      </div>}
      {(kind === "name" || kind === "relative") && <>{line("given", t("Given names"))}{line("surname", t("Surname"))}</>}
      {(kind === "birth" || kind === "relative") && <><DateField label={t("Birth date")} value={v.birthDate ?? ""} onChange={(birthDate) => set({ birthDate })} />{line("birthPlace", t("Birth place"))}</>}
      {kind === "relative" && <label className="check"><input type="checkbox" checked={!!v.dead} onChange={(e) => set({ dead: e.target.checked, ...(!e.target.checked && { deathDate: "", deathPlace: "" }) })} />{" "}{t("They have died")}</label>}
      {(kind === "death" || (kind === "relative" && v.dead)) && <><DateField label={t("Death date")} value={v.deathDate ?? ""} onChange={(deathDate) => set({ deathDate })} />{line("deathPlace", t("Death place"))}</>}
      {kind === "photo" && <>
        <Field label={t("Photo or PDF")} hint={t("Of {name}, or of something about them. At most 30 MB.", { name: p.person.name })}><input type="file" accept="image/*,.pdf" onChange={(e) => setFile(e.target.files?.[0])} /></Field>
        {preview && <img className="sg-photo" src={preview} alt="" />}
        <Field label={t("Title (optional)")}><input value={v.title ?? ""} maxLength={300} onChange={(e) => set({ title: e.target.value })} /></Field>
        <DateField label={t("When was it taken? (optional)")} value={v.date ?? ""} onChange={(date) => set({ date })} />
      </>}
      <Field label={kind === "other" ? t("What should be different?") : kind === "photo" ? t("Who and what is on it? (optional)") : t("How do you know? (optional)")}>
        <textarea rows={kind === "other" ? 5 : 2} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} placeholder={kind === "other" || kind === "photo" ? "" : t("A gravestone, a letter, my own memory…")} />
      </Field>
    </Dialog>
  );
}

// ---------------------------------------------------------------- approving

/** The place they wrote: the one in the tree with that name, or a new one to look at. */
async function findPlace(text: string | undefined, now: PlaceValue): Promise<PlaceValue> {
  if (!text) return null;
  const same = (a: string) => a.toLowerCase() === text.toLowerCase();
  if (now && "id" in now && same(now.chain)) return now;
  const first = text.split(",")[0]!.trim(), hits = await api.places(text).catch(() => []), hit = hits.find((h) => same(h.chain)) ?? (hits.length === 1 ? hits[0] : undefined);
  if (hit) return { id: hit.id, chain: hit.chain };
  // a new one, inside the rest of what they wrote when that is in the tree
  const rest = text.split(",").slice(1).map((x) => x.trim()).filter(Boolean).join(", ");
  const parent = rest ? (await api.places(rest).catch(() => [])).find((h) => h.chain.toLowerCase() === rest.toLowerCase()) : undefined;
  return { name: first, ...(parent && { parent: { id: parent.id, chain: parent.chain } }) };
}

/** Name, birth or death: what they wrote, to be corrected before it is saved. */
function ApproveFact({ s, cite, p, places, onClose, onDone }: Brought & { p: Profile; places: PlaceValue; onClose: () => void; onDone: () => void }) {
  const type = s.kind === "death" ? "death" : "birth", event = own(p, type), name = p.names[0]?.input;
  const now: PlaceValue = event?.placeId ? { id: event.placeId, chain: event.place ?? "" } : null;
  // what they left empty stays as it is
  const [date, setDate] = useState((type === "death" ? s.deathDate : s.birthDate) ?? event?.edit?.date ?? ""), [place, setPlace] = useState<PlaceValue>(places ?? now);
  const [given, setGiven] = useState(s.given ?? name?.given ?? ""), [surname, setSurname] = useState(s.surname ?? surnameOf(p));
  const wrote = type === "death" ? s.deathPlace : s.birthPlace, several = (name?.surnames.length ?? 0) > 1;
  const from = useBrought({ s, cite }, s.kind === "name" ? "name" : type, (s.kind === "name" ? p.names[0]?.cites : event?.cites)?.length);
  const save = async () => {
    let command: EditCommand;
    if (s.kind === "name") {
      const surnames = surname.trim() === surnameOf(p) ? name?.surnames ?? [] : surname.trim() ? [{ ...(several ? {} : name?.surnames[0]), prefix: undefined, name: surname.trim() }] : [];
      command = { cmd: "person.update", personId: p.person.id, names: p.names.map((n, index) => ({ ...n.input, index, date: undefined, ...(index === 0 ? { given, surnames } : {}) })) };
      if (from.cites.length) command = { cmd: "batch", label: did("Changed {what} of {name}", { what: did("name"), name: p.person.name }), commands: [command, ...from.cites.map((c): EditCommand => ({ cmd: "citation.save", target: { kind: "person", id: p.person.id, nameIndex: 0 }, ...c }))] };
    } else command = { cmd: "event.save", owner: { kind: "person", id: p.person.id }, type, ...(event && { eventId: event.id }), date, place: placeInput(place), ...(from.cites.length && { cites: from.cites }) };
    await api.edit(command, s.id, from.scan);
    onDone();
  };
  return (
    <Dialog title={t("{suggestions} of {name}", { suggestions: say(SUGGESTIONS[s.kind]), name: p.person.name })} onClose={onClose} onSave={save} saveLabel={t("Approve")}>
      {s.text && <p className="sg-said">{s.text}</p>}
      {s.kind === "name" ? <>
        <Field label={t("Given names")}><input value={given} onChange={(e) => setGiven(e.target.value)} /></Field>
        <Field label={t("Surname")} hint={several && surname.trim() !== surnameOf(p) ? t("They have {n} surnames; this replaces them with one.", { n: name!.surnames.length }) : undefined}><input value={surname} onChange={(e) => setSurname(e.target.value)} /></Field>
      </> : <>
        <DateField value={date} onChange={setDate} />
        <PlaceField value={place} onChange={setPlace} />
        {wrote && (!place || !("id" in place) || place.chain !== wrote) && <p className="muted small">{t("They wrote “{wrote}”.", { wrote })}</p>}
      </>}
      {from.fields(p.person.name)}
    </Dialog>
  );
}

/** A source for what is in the tree already. */
function ApproveSource({ s, cite, name, onClose, onDone }: Brought & { name: string; onClose: () => void; onDone: () => void }) {
  const from = useBrought({ s, cite }, "source");
  const save = async () => {
    if (!from.cites.length) throw new Error(t("There is no source left. Say no to the suggestion instead."));
    const target: CiteTarget = s.fact === "name" ? { kind: "person", id: s.personId, nameIndex: 0 } : s.fact ? { kind: "event", id: s.fact } : { kind: "person", id: s.personId };
    const each = from.cites.map((c): EditCommand => ({ cmd: "citation.save", target, ...c }));
    await api.edit(each.length === 1 ? each[0]! : { cmd: "batch", commands: each }, s.id, from.scan);
    onDone();
  };
  return (
    <Dialog title={s.factLabel ? t("A source for {fact} of {name}", { fact: lower(s.factLabel), name }) : t("A source for {name}", { name })} onClose={onClose} onSave={save} saveLabel={t("Approve")}>
      {s.text && <p className="sg-said">{s.text}</p>}
      {from.fields(name)}
    </Dialog>
  );
}

/** A photo: looked at, and given its title and date, before it is one of the tree's. */
function ApprovePhoto({ s, cite, name, onClose, onDone }: Brought & { name: string; onClose: () => void; onDone: () => void }) {
  const [title, setTitle] = useState(s.title ?? ""), [date, setDate] = useState(s.date ?? ""), from = useBrought({ s, cite }, "photo");
  return (
    <Dialog title={t("Add this photo to {name}?", { name })} onClose={onClose} onSave={async () => { await api.approvePhoto(s.id, { title, date, cites: from.cites }); onDone(); }} saveLabel={t("Approve")}>
      <SentPhoto s={s} />
      {s.text && <p className="sg-said">{s.text}</p>}
      <Field label={t("Title")}><input value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} /></Field>
      <DateField value={date} onChange={setDate} />
      {s.source && from.fields()}
    </Dialog>
  );
}

const RELATIVE: Record<string, [Marked, Marked, Marked]> = { parent: [msg("Father"), msg("Mother"), msg("Parent")], partner: [msg("Partner"), msg("Partner"), msg("Partner")], child: [msg("Son"), msg("Daughter"), msg("Child")], sibling: [msg("Brother"), msg("Sister"), msg("Sibling")] };
function choiceFor(s: SuggestionRow, graph: FamilyGraph): AddChoice {
  const as = s.as!, sex = s.sex ?? "U", family = graph.persons.get(s.personId)?.childOf[0], full = as === "parent" && !!family && (graph.families.get(family)?.partners.length ?? 0) > 1;
  return { as, sex, label: RELATIVE[as]![sex === "M" ? 0 : sex === "F" ? 1 : 2], ...(full ? { familyId: "new" as const, hint: msg("Both parents are in the tree already") } : (as === "parent" || as === "sibling") && family ? { familyId: family } : {}) };
}

type Doing = Brought & ({ what: "no" } | { what: "photo" } | { what: "source" } | { what: "fact"; p: Profile; place: PlaceValue } | { what: "relative"; places: [PlaceValue, PlaceValue] });

const headingOf = (s: SuggestionRow) => (s.kind === "relative" ? t("{relative} missing", { relative: say(RELATIVE[s.as!]![s.sex === "M" ? 0 : s.sex === "F" ? 1 : 2]) })
  : s.kind === "source" ? (s.fact ? t("A source for {fact}", { fact: s.factLabel ? lower(s.factLabel) : t("a fact that is gone") }) : t("A source for the person")) : say(SUGGESTIONS[s.kind]));
const day = (at: string) => new Date(at).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });

export function SuggestionsPage({ graph, onClose, onPerson }: { graph: FamilyGraph; onClose: () => void; onPerson: (id: string, section?: ProfileSection) => void }) {
  const edits = may.edit, [rows, setRows] = useState<SuggestionRow[]>(), [error, setError] = useState<string>(), [answered, setAnswered] = useState(false);
  const [doing, setDoing] = useState<Doing>(), [why, setWhy] = useState(""), [busy, setBusy] = useState(false);
  const load = () => void api.suggestions().then((r) => { setRows(r); setError(undefined); }, (e) => setError(errorText(e)));
  useEffect(() => { load(); addEventListener(NEWS, load); const off = onTreeChange(load); return () => { removeEventListener(NEWS, load); off(); }; }, []);
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); load(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  const approve = (s: SuggestionRow) => act(async () => {
    const cite = await findCite(s);
    if (s.kind === "photo" || s.kind === "source") return setDoing({ s, cite, what: s.kind });
    if (s.kind === "relative") return setDoing({ s, cite, what: "relative", places: [await findPlace(s.birthPlace, null), await findPlace(s.deathPlace, null)] });
    const p = await api.person(s.personId), e = own(p, s.kind === "death" ? "death" : "birth");
    setDoing({ s, cite, what: "fact", p, place: await findPlace(s.kind === "death" ? s.deathPlace : s.birthPlace, e?.placeId ? { id: e.placeId, chain: e.place ?? "" } : null) });
  });
  const open = rows?.filter((s) => s.state === "open") ?? [], done = rows?.filter((s) => s.state !== "open") ?? [], shown = answered ? done : open;
  const close = () => setDoing(undefined);
  // many at once
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set()), [many, setMany] = useState<{ what: "yes" | "no"; rows: SuggestionRow[] }>();
  const several = edits && !answered && open.length > 1, chosen = several ? open.filter((s) => ticked.has(s.id)) : [];
  const tick = (id: string, on: boolean) => { const x = new Set(ticked); if (on) x.add(id); else x.delete(id); setTicked(x); };

  return (
    <ToolPage name="suggestions-page" label={t("Suggestions")} onClose={onClose}>
      <p className="muted">{edits ? t("What relatives and AI assistants who can only look think should be different. Nothing changes until you approve it.")
        : t("What you have suggested, and what came of it. To suggest something, open a person and choose Suggest a change.")}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!rows ? !error && <div className="spinner" /> : <>
        <div className="seg" role="group" aria-label={t("Which suggestions")}>
          <button className={answered ? "" : "on"} aria-pressed={!answered} onClick={() => setAnswered(false)}>{t("Waiting")}{" "}<span className="muted">{open.length}</span></button>
          <button className={answered ? "on" : ""} aria-pressed={answered} onClick={() => setAnswered(true)}>{t("Answered")}{" "}<span className="muted">{done.length}</span></button>
        </div>
        {!shown.length && <p className="muted">{answered ? t("Nothing answered yet.") : t("Nothing is waiting.")}</p>}
        {several && <div className="sg-many">
          <label className="check"><input type="checkbox" checked={chosen.length === open.length} ref={(b) => { if (b) b.indeterminate = chosen.length > 0 && chosen.length < open.length; }}
            onChange={(e) => setTicked(new Set(e.target.checked ? open.map((s) => s.id) : []))} /> {chosen.length ? t("{n} chosen", { n: chosen.length }) : t("Choose all")}</label>
          <button className="primary" disabled={!chosen.length || busy} onClick={() => setMany({ what: "yes", rows: chosen })}>{chosen.length ? t("Approve {n}…", { n: chosen.length }) : t("Approve…")}</button>
          <button disabled={!chosen.length || busy} onClick={() => { setWhy(""); setMany({ what: "no", rows: chosen }); }}>{chosen.length ? t("Say no to {n}…", { n: chosen.length }) : t("Say no…")}</button>
          <span className="muted small">{t("You see all that would change before anything does.")}</span>
        </div>}
        <ul className="sg-list">
          {shown.map((s) => {
            const p = graph.persons.get(s.personId), rel = s.kind === "relative";
            return (
              <li key={s.id}>
                {several && <input type="checkbox" className="sg-tick" checked={ticked.has(s.id)} aria-label={(p ? t("Choose {suggestion}, {name}", { suggestion: headingOf(s), name: displayName(p) }) : t("Choose {suggestion}, someone", { suggestion: headingOf(s) }))} onChange={(e) => tick(s.id, e.target.checked)} />}
                <div className="sg-main">
                  {p ? <button className="dp-person link" onClick={() => onPerson(s.personId)}><Avatar person={p} size={36} /><span><strong>{displayName(p)}</strong> <span className="muted small">{s.person?.years}</span></span></button>
                    : <strong>{t("Someone no longer in the tree")}</strong>}
                  <div><strong>{headingOf(s)}</strong> <span className="muted small">{edits && `${s.by.name}, `}{day(s.at)}</span></div>
                  {s.file && <SentPhoto s={s} />}
                  {s.kind !== "other" && s.kind !== "source" && (s.kind !== "photo" || s.title || s.date) && <dl className="sg-what">
                    {SUGGESTION_WORDS.filter(([k]) => s[k]).map(([k, label]) => {
                      const to = k === "date" || k.endsWith("Date" /* not shown */) ? suggestedDate(s[k]!) : s[k]!, was = k === "title" || k === "date" ? undefined : s.now[k];
                      return <div key={k}><dt>{say(label)}</dt><dd><strong>{to}</strong>{!rel && s.kind !== "photo" && s.state === "open" && <span className="muted"> {was === to ? t("(as now)") : was ? t("(now {was})", { was }) : t("(nothing now)")}</span>}</dd></div>;
                    })}
                    {rel && s.dead && !s.deathDate && !s.deathPlace && <div><dt>{t("Died")}</dt><dd>{t("yes, not known when")}</dd></div>}
                  </dl>}
                  {s.source && <dl className="sg-what">
                    <div><dt>{t("Source")}</dt><dd>{s.source.id ? s.sourceTitle ?? t("one that is gone") : s.source.title}{s.source.author && `, ${s.source.author}`} <span className="muted small">{s.source.id ? t("in the tree already") : ""}</span></dd></div>
                    {(s.source.page || s.source.url) && <div><dt>{t("Where")}</dt><dd>{s.source.page} {s.source.url && <a href={s.source.url} target="_blank" rel="noreferrer">{s.source.page ? t("Open the page") : s.source.url}</a>}</dd></div>}
                    {s.source.date && <div><dt>{t("Recorded")}</dt><dd>{suggestedDate(s.source.date)}</dd></div>}
                    {s.source.text && <div><dt>{t("It says")}</dt><dd className="sg-says">{s.source.text}</dd></div>}
                    {s.source.confidence !== undefined && <div><dt>{t("Reliability")}</dt><dd>{confidenceLabel(s.source.confidence)}</dd></div>}
                  </dl>}
                  {s.text && <p className="sg-said">{s.text}</p>}
                  {s.answer && <p className="small"><strong>{s.state === "yes" ? t("Approved") : t("Not used")}</strong> <span className="muted">{t("by {by}, {date}", { by: ago(s.answer.by), date: day(s.answer.at) })}</span>{s.answer.text && `: ${s.answer.text}`}</p>}
                </div>
                <div className="sg-do">
                  {edits ? s.state === "open" ? <>
                    {s.kind === "other" ? <button className="primary" disabled={busy} title={t("When you have changed it yourself")} onClick={() => void act(() => api.answerSuggestion(s.id, "yes"))}>{t("Mark as done")}</button>
                      : p && <button className="primary" disabled={busy} onClick={() => void approve(s)}>{t("Approve…")}</button>}
                    <button disabled={busy} onClick={() => { setWhy(""); setDoing({ s, what: "no" }); }}>{t("Say no…")}</button>
                  </> : <button disabled={busy} title={t("Put it back with those that wait. What was changed in the tree stays; Undo takes back both")} onClick={() => void act(() => api.answerSuggestion(s.id, "open"))}>{t("Open again")}</button>
                    : s.state === "open" && <button disabled={busy} onClick={() => void act(() => api.takeBackSuggestion(s.id))}>{t("Take back")}</button>}
                </div>
              </li>
            );
          })}
        </ul>
      </>}
      {many?.what === "yes" && <ApproveMany rows={many.rows} graph={graph} heading={headingOf} onClose={() => setMany(undefined)} onDone={() => { setTicked(new Set()); load(); }} />}
      {many?.what === "no" && (
        <Dialog title={tn(many.rows.length, "Say no to {n} suggestion?", "Say no to {n} suggestions?")} saveLabel={t("Say no")} onClose={() => setMany(undefined)} onSave={async () => { await api.refuseSuggestions(many.rows.map((s) => s.id), why); setTicked(new Set()); load(); }}>
          <p>{t("They move to Answered. You can open them again there.")}</p>
          <Field label={t("Why (optional; whoever made them can read it)")}><textarea rows={3} maxLength={2000} value={why} onChange={(e) => setWhy(e.target.value)} /></Field>
        </Dialog>
      )}
      {doing?.what === "no" && (
        <Dialog title={t("Say no to this suggestion?")} saveLabel={t("Say no")} onClose={close} onSave={async () => { await api.answerSuggestion(doing.s.id, "no", why); load(); }}>
          <Field label={t("Why (optional; {name} can read it)", { name: doing.s.by.name })}><textarea rows={3} maxLength={2000} value={why} onChange={(e) => setWhy(e.target.value)} /></Field>
        </Dialog>
      )}
      {doing?.what === "source" && <ApproveSource s={doing.s} cite={doing.cite} name={displayName(graph.persons.get(doing.s.personId)!)} onClose={close} onDone={load} />}
      {doing?.what === "photo" && <ApprovePhoto s={doing.s} cite={doing.cite} name={displayName(graph.persons.get(doing.s.personId)!)} onClose={close} onDone={load} />}
      {doing?.what === "fact" && <ApproveFact s={doing.s} cite={doing.cite} p={doing.p} places={doing.place} onClose={close} onDone={load} />}
      {doing?.what === "relative" && graph.persons.has(doing.s.personId) && (
        <AddRelativeDialog graph={graph} personId={doing.s.personId} choice={choiceFor(doing.s, graph)} onClose={() => { close(); load(); }}
          suggested={{ id: doing.s.id, given: doing.s.given ?? "", surname: doing.s.surname ?? "", birthDate: doing.s.birthDate ?? "", deathDate: doing.s.deathDate ?? "", dead: !!doing.s.dead, birthPlace: doing.places[0], deathPlace: doing.places[1], text: doing.s.text, brought: { s: doing.s, cite: doing.cite } }} />
      )}
    </ToolPage>
  );
}
/** Sent on the window when the number of those waiting is another. */
export const NEWS = "atavus-suggestions";
