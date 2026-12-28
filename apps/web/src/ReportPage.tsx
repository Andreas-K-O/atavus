// Lists & charts › every kind of report (model/reports/list.ts): the report as
// it will be on paper, the choices its kind offers, printing, and the same page
// as a file. The search box and Home in the top bar choose whom it is about.

import { PageBar } from "./Menus";
import { may } from "./me";
import { useEffect, useMemo, useRef, useState } from "react";
import { choiceLabel, FILTER_IDEAS, inEnglish, listOf, ruleSays, t, say, displayName, readReportValues, reportKind, type FamilyGraph, type PeopleFilter, type ReportLiving, type ReportValues } from "@atavus/model";
import { api, errorText, keepFile, onTreeChange } from "./api";
import { printFrame } from "./print";
import { canCalendar, MakeCalendar } from "./Calendars";
import { usualPaper } from "./paper";
import { Dialog, PlaceSearch } from "./editors";
import { FilterBuilder, useFilterInfo } from "./Filters";
import { PersonPicker } from "./Relatives";

/** The choices made last, per kind of report; living people start as names only every time the app opens. */
const left = new Map<string, ReportValues>();
let leftLiving: ReportLiving = "names";
/** Kinds that start with more than the others keep their own choice. */
const own = new Map<string, ReportLiving>();

/** Who a list is about, as it was left. from: what was chosen, "" for nothing yet. */
interface Who { from: string; filter: PeopleFilter; title: string }
let leftWho: Who = { from: "", filter: { rules: [] }, title: "" };
/** The list of people starts with those who fit this. */
export const listThose = (filter: PeopleFilter) => { leftWho = { from: "own", filter, title: "" }; };

/** The same, a moment after it last changed. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => { const w = setTimeout(() => setSettled(value), ms); return () => clearTimeout(w); }, [value, ms]);
  return settled;
}

/** Which kind of report, and what it is about: as much of it as its kind asks for. */
export interface ReportOf { kind: string; person?: string; place?: string; /** The second person. */ other?: string; /** Only this source. */ source?: string; surname?: string }
/** In the address: what it is about first, and the person beside it. */
export function reportAt(r: ReportOf): { k: string; of?: string; to?: string } {
  const about = reportKind(r.kind)?.about;
  return { k: r.kind, ...(about === "place" ? { of: r.place } : about === "source" ? { of: r.source, to: r.person } : about === "surname" ? { of: r.surname, to: r.person } : about === "two" ? { of: r.person, to: r.other } : { of: r.person }) };
}
export function reportFrom(kind: string, of: string | undefined, to: string | undefined, known: (id?: string) => string | undefined): ReportOf {
  const about = reportKind(kind)?.about;
  return { kind, ...(about === "place" ? { place: of } : about === "source" ? { source: of, person: known(to) } : about === "surname" ? { surname: of, person: known(to) } : about === "two" ? { person: known(of), other: known(to) } : { person: known(of) }) };
}

export function ReportPage({ of, onOf, graph, homeId, covered, onClose, onPerson }: {
  of: ReportOf; onOf: (change: Partial<ReportOf>) => void; graph: FamilyGraph; homeId?: string;
  /** Someone's page lies over the report. */ covered: boolean; onClose: () => void; onPerson: (id: string) => void;
}) {
  const { kind: kindId, person: asked, place } = of, kind = reportKind(kindId)!, frame = useRef<HTMLIFrameElement>(null);
  const [values, setValues] = useState<ReportValues>(() => ({ ...readReportValues(kind, {}), ...left.get(kindId) }));
  const [living, setLiving] = useState<ReportLiving>(own.get(kindId) ?? kind.living ?? leftLiving);
  const [family, setFamily] = useState<string>();
  const [picking, setPicking] = useState<"person" | "other">();
  const [following, setFollowing] = useState(false);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string>();
  const about = [asked, homeId].find((id) => id && graph.persons.has(id)) ?? graph.persons.keys().next().value, who = about ? graph.persons.get(about) : undefined;
  const families = kind.about === "family" && who ? [...who.partnerIn, ...who.childOf] : [];
  const fid = family && families.includes(family) ? family : families[0];
  const listed = kind.about === "people", placed = kind.about === "place", two = kind.about === "two", sourced = kind.about === "source", named = kind.about === "surname";
  /** Whether the person chosen matters. */
  const personal = !listed && !placed && !named && (kind.needsPerson?.(values) ?? true);
  // the second: whoever was chosen, or else the home person
  const other = two ? [of.other, homeId].find((id) => id && id !== about && graph.persons.has(id)) : undefined;
  const typed = named ? of.surname ?? who?.surname ?? "" : "", surname = useSettled(typed.trim(), 350);
  const surnames = useMemo(() => (named ? [...new Set([...graph.persons.values()].map((p) => p.surname).filter(Boolean))].sort((a, b) => a.localeCompare(b)) : []), [named, graph]);
  const [sources, setSources] = useState<{ id: string; title: string }[]>();
  useEffect(() => { if (sourced) api.sources().then((all) => setSources(all.filter((s) => s.uses)), () => {}); }, [sourced, version]);
  const [those, setThose] = useState(leftWho), [building, setBuilding] = useState(those.from === "own"), { info } = useFilterInfo();
  useEffect(() => { leftWho = those; }, [those]);
  const says = JSON.stringify({ ...(those.filter.any && { any: true }), rules: those.filter.rules.filter(ruleSays) }), idea = those.from.startsWith("i:") ? FILTER_IDEAS[Number(those.from.slice(2))] : undefined;
  const chosen = useSettled(listed ? JSON.stringify([says, those.title.trim() || (idea ? say(idea.label) : "")]) : "", 350);
  /** Something is still to be chosen before there is a report. */
  const waits = placed ? !place : two ? !other : named ? !surname : listed && (!those.from || (those.from !== "all" && !those.filter.rules.some(ruleSays)));
  const [chain, setChain] = useState<{ id: string; chain: string }>();
  useEffect(() => {
    if (!placed || !place || chain?.id === place) return;
    let live = true;
    api.place(place).then((p) => live && setChain({ id: p.id, chain: p.chain }), () => {});
    return () => { live = false; };
  }, [placed, place, chain]);
  const ask = useMemo(() => ({ ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)])), living, ...(about && { person: about }), ...(fid && { family: fid }), ...(placed && place && { place }), ...(other && { other }), ...(sourced && of.source && { source: of.source }), ...(surname && { surname }), ...(chosen && (([filter, title]: string[]) => ({ filter: filter!, ...(title && { title }) }))(JSON.parse(chosen) as string[])) }), [values, living, about, fid, placed, place, chosen, other, sourced, of.source, surname]);
  const key = JSON.stringify([kindId, ask]);
  const [got, setGot] = useState<{ key: string; title: string; html: string; hidden: boolean; ics?: string }>();

  useEffect(() => onTreeChange(() => setVersion((v) => v + 1)), []);
  useEffect(() => { left.set(kindId, values); if (kind.living) own.set(kindId, living); else leftLiving = living; }, [kindId, values, living]);
  useEffect(() => {
    let live = true;
    setError(undefined);
    if (waits) return;
    api.report(kindId, ask).then((r) => live && setGot({ key, ...r })).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [key, version, waits]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !covered && !document.querySelector(".dialog")) onClose(); };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [covered, onClose]);

  // an address of its own: in a srcDoc, a link to a place on the page would open the app inside it
  const [page, setPage] = useState<string>();
  useEffect(() => {
    if (!got) return;
    const url = URL.createObjectURL(new Blob([got.html], { type: "text/html" }));
    setPage(url);
    return () => URL.revokeObjectURL(url);
  }, [got]);

  const ready = got?.key === key && !error && !waits;
  const print = () => {
    const w = frame.current?.contentWindow;
    if (w && got) void printFrame(w, got.title);
  };
  const save = (text = got!.html, type = "html") => keepFile(new Blob([text], { type: type === "html" ? "text/html" : "text/calendar" }), `${got!.title.slice(0, 110)}.${type}`);
  const [writing, setWriting] = useState(false), [failed, setFailed] = useState<string>();
  useEffect(() => setFailed(undefined), [key]);
  const word = async () => {
    setWriting(true); setFailed(undefined);
    try { await api.reportWord(kindId, { ...ask, paper: usualPaper() === "letter" ? "letter" : "a4" }, got!.title); } catch (e) { setFailed(errorText(e)); }
    setWriting(false);
  };
  const familyName = (id: string) => {
    const f = graph.families.get(id), own = who!.partnerIn.includes(id), names = (f?.partners ?? []).filter((p) => !own || p !== about).map((p) => displayName(graph.persons.get(p)!));
    return own ? (names[0] ? t("With {names}", { names: names[0] }) : t("Children, partner not recorded")) : t("As a child of {list}", { list: listOf(names) || t("unknown parents") });
  };
  return (
    <div className="page chart-page" role="region" aria-label={say(kind.label)}>
      <PageBar title={say(kind.label)} onClose={onClose} className="report-bar">
        {who && personal && <button className="chart-who" onClick={() => setPicking("person")} title={t("Choose another person")}>{displayName(who)} ▾</button>}
        {two && <button className={`chart-who${other ? "" : " primary"}`} onClick={() => setPicking("other")} title={t("Choose the second person")}>{other ? displayName(graph.persons.get(other)!) : t("Choose the second person")} ▾</button>}
        {families.length > 1 && (
          <select value={fid} onChange={(e) => setFamily(e.target.value)} aria-label={t("Which family")} title={t("Which family")}>
            {families.map((id) => <option key={id} value={id}>{familyName(id)}</option>)}
          </select>
        )}
        {may.living && <select value={living} onChange={(e) => setLiving(e.target.value as ReportLiving)} aria-label={t("Living people")} title={t("Living people")}>
          <option value="names">{t("Living people: names only")}</option>
          <option value="none">{t("Living people: no names")}</option>
          <option value="all">{t("Living people: everything")}</option>
        </select>}
        <button onClick={() => void word()} disabled={!ready || writing} title={t("A .docx file to edit in Word, LibreOffice or Google Docs")}>{writing ? t("Making the file…") : t("Save for Word")}</button>
        <button onClick={() => save()} disabled={!ready} title={t("One file that opens in any browser")}>{t("Save as web page")}</button>
        {got?.ics && <button onClick={() => save(got.ics, "ics")} disabled={!ready} title={t("A file to open in Outlook, Google Calendar or a phone: the days come back every year")}>{t("Save for a calendar app")}</button>}
        {kindId === "calendar" && canCalendar() && <button onClick={() => setFollowing(true)} title={t("An address relatives add to their calendar app, that stays up to date")}>{t("Let relatives follow…")}</button>}
        <button className="primary" onClick={print} disabled={!ready} title={t("Print, or choose “Save as PDF” as the printer")}>{t("Print or PDF…")}</button>
      </PageBar>
      {placed && <div className="report-opts report-about"><PlaceSearch label={t("Place")} chosen={place && chain?.id === place ? chain : undefined} onPick={(p) => { if (p) setChain(p); onOf({ place: p?.id }); }} /></div>}
      {sourced && (
        <div className="report-opts report-about">
          <label>{t("Source")}{" "}<select value={of.source ?? ""} onChange={(e) => onOf({ source: e.target.value || undefined })}>
            <option value="">{t("All sources")}</option>
            {sources?.map((s) => <option key={s.id} value={s.id}>{s.title.length > 90 ? `${s.title.slice(0, 88)}…` : s.title}</option>)}
          </select></label>
        </div>
      )}
      {named && (
        <div className="report-opts report-about">
          <label>{t("Surname")}{" "}<input type="search" value={typed} maxLength={200} list="report-surnames" spellCheck={false} autoComplete="off" onChange={(e) => onOf({ surname: e.target.value })} /></label>
          <datalist id="report-surnames">{surnames.map((s) => <option key={s} value={s} />)}</datalist>
          <span className="muted small">{t("Several with commas between them")}</span>
        </div>
      )}
      {listed && (
        <div className="report-opts report-about">
          <label>{t("Who")}{" "}<select value={those.from} onChange={(e) => {
            const from = e.target.value, is = from.slice(2), kept = from.startsWith("f:") ? info?.saved.find((f) => f.id === is) : undefined, idea = from.startsWith("i:") ? FILTER_IDEAS[Number(is)] : undefined;
            setThose({ title: from === "own" ? those.title : "", from, filter: kept ? { rules: kept.rules, ...(kept.any && { any: true as const }) } : idea ? structuredClone(idea.filter) : from.startsWith("t:") ? { rules: [{ field: "tag", value: is }] } : from === "own" ? those.filter : { rules: [] } });
            setBuilding(from === "own");
          }}>
            {!those.from && <option value="">{t("choose…")}</option>}
            <option value="own">{t("A filter of your own")}</option>
            <option value="all">{t("Everyone in the tree")}</option>
            {!!info?.saved.length && <optgroup label={t("Saved filters")}>{info.saved.map((f) => <option key={f.id} value={`f:${f.id}`}>{f.name}</option>)}</optgroup>}
            {!!info?.tags.length && <optgroup label={t("Tags")}>{info.tags.map((x) => <option key={x.name} value={`t:${x.name}`}>{x.name}</option>)}</optgroup>}
            <optgroup label={t("Ideas")}>{FILTER_IDEAS.map((x, i) => <option key={inEnglish(x.label)} value={`i:${i}`}>{say(x.label)}</option>)}</optgroup>
          </select></label>
          {those.from && those.from !== "all" && <button aria-expanded={building} className={building ? "on" : ""} onClick={() => setBuilding(!building)}>{t("Conditions ▾")}</button>}
          <label>{t("Title")}{" "}<input value={those.title} maxLength={200} placeholder={t("made from the filter")} onChange={(e) => setThose({ ...those, title: e.target.value })} /></label>
        </div>
      )}
      {listed && building && those.from && those.from !== "all" && <div className="flt-box report-flt"><FilterBuilder graph={graph} filter={those.filter} info={info} onChange={(filter) => setThose({ ...those, from: "own", filter })} /></div>}
      <div className="report-opts">
        {kind.options.map((o) => (o.choices ? (
          <select key={o.id} value={values[o.id]} onChange={(e) => setValues({ ...values, [o.id]: Number(e.target.value) })} aria-label={say(o.label)} title={say(o.label)}>
            {o.choices.map((c) => <option key={c.value} value={c.value}>{choiceLabel(c.label)}</option>)}
          </select>
        ) : (
          <label key={o.id} className="check"><input type="checkbox" checked={!!values[o.id]} onChange={(e) => setValues({ ...values, [o.id]: e.target.checked ? 1 : 0 })} /> {say(o.label)}</label>
        )))}
        {about && personal && !("whole" in kind) && <button className="link" onClick={() => onPerson(about)}>{t("Open profile")}</button>}
        {may.living && kind.living === "all" && living === "all" && <span className="muted small">{t("This has the birth dates of living people: think about who you share it with.")}</span>}
        {living !== "all" && !!values.notes && <span className="muted small">{t("Notes are included as written: check them for living people before you share.")}</span>}
      </div>
      {failed && <div className="report-note" role="alert">{t("The Word file could not be made. {failed}", { failed })}</div>}
      {ready && got.hidden && (
        <div className="report-note" role="status">{kind.about === "person" ? t("This person counts as living, or is marked private, so only the name is used.") : t("Someone in this couple counts as living, or is marked private, so only the name is used.")}{" "}{may.living && <button onClick={() => setLiving("all")}>{t("Show everything")}</button>}</div>
      )}
      <div className="chart-wrap report-wrap">
        {got && page && !waits && <iframe ref={frame} className="report" title={got.title} src={page} />}
        {waits && <div className="chart-msg">{placed ? t("Choose a farm, a village, a parish or any other place above.") : two ? t("Choose the second person above.") : named ? t("Type a surname above.") : t("Choose above who is to be in the list.")}</div>}
        {!ready && !error && !waits && <div className="chart-msg" role="status"><div className="spinner" />{t("Making the report…")}</div>}
        {error && <div className="chart-msg error" role="alert">{error}<button onClick={() => setVersion(version + 1)}>{t("Try again")}</button></div>}
      </div>
      {following && <MakeCalendar values={values} person={about} living={living === "all"} onClose={() => setFollowing(false)} />}
      {picking && (
        <Dialog title={picking === "other" ? t("Related to whom?") : t("Who is the report about?")} readOnly onClose={() => setPicking(undefined)} onSave={() => {}}>
          <PersonPicker graph={graph} picked={picking === "other" ? other : about} {...(two && { exclude: picking === "other" ? about : other })} onPick={(id) => { setPicking(undefined); onOf(picking === "other" ? { other: id } : { person: id }); }} />
        </Dialog>
      )}
    </div>
  );
}
