// Lists & charts › What to look for: people with something missing that a
// record could tell, the closest to the home person first. Searching is on
// their profile; how it went there decides which of the lists they are in.

import { useEffect, useState } from "react";
import { say, type Marked, t, tn, msg,
  dateText, displayName, parseDateInput, WORTH_FROM, WORTH_GROUPS, WORTH_KINDS, WORTH_VIEWS, worthKey, worthTodo, years,
  type AncestorLine, type FamilyGraph, type LinesKnown, type WorthGroup, type WorthKind, type WorthPage as Found, type WorthRow, type WorthView,
} from "@atavus/model";
import { api, errorText, onTreeChange } from "./api";
import { Avatar } from "./Avatar";
import { LinesPage, lineWords, generation } from "./LinesKnown";
import { ToolPage } from "./Menus";
import { lower } from "./words";
import type { ProfileSection } from "./PersonActions";

const PAGE = 50;
// coming back finds it as it was
const left: { kind: WorthKind; view: WorthView; group?: WorthGroup; old: boolean; /** Only these ancestors: a line, one generation of it. */ line?: AncestorLine; gen?: number; /** The other page: how complete it is. */ lines?: boolean; /** The line shown there. */ at?: AncestorLine } = { kind: "parents", view: "fresh", old: false };
const NONE: Record<WorthView, Marked> = { fresh: msg("Nobody left here."), searched: msg("Nobody searched for yet. How a search went is noted on the profile, after you open a site, or with “Note a search” there."), aside: msg("Nobody put aside.") };

export function WorthPage({ graph, onClose, onPerson, onReport }: { graph: FamilyGraph; onClose: () => void; /** The same on paper. */ onReport: () => void; onPerson: (id: string, section?: ProfileSection) => void }) {
  const [ask, setAsk] = useState({ ...left }), [count, setCount] = useState(PAGE), [data, setData] = useState<Found>(), [error, setError] = useState<string>(), [attempt, setAttempt] = useState(0);
  const turn = (to: Partial<typeof left>) => { const next = { ...ask, ...to }; Object.assign(left, next); setAsk(next); setCount(PAGE); };
  const again = () => setAttempt((x) => x + 1);
  useEffect(() => onTreeChange(again), []);
  const [known, setKnown] = useState<LinesKnown>();
  useEffect(() => {
    let live = true;
    if (ask.lines) { api.worthLines().then((k) => { if (live) { setKnown(k); setError(undefined); } }, (e) => { if (live) setError(errorText(e)); }); return () => { live = false; }; }
    api.worth({ ...ask, count }).then((d) => { if (live) { setData(d); setError(undefined); } }, (e) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [ask, count, attempt]);
  const aside = async (w: WorthRow, on: boolean) => { try { await api.mark("notWorth", worthKey(w), on ? "" : null); again(); } catch (e) { setError(errorText(e)); } };
  const list = async (w: WorthRow) => { try { await api.edit({ cmd: "todo.save", personId: w.id, text: worthTodo(w) }); } catch (e) { setError(errorText(e)); } };
  const keys = <K extends string>(o: Record<K, Marked>) => (Object.entries(o) as [K, Marked][]).map(([k, label]) => [k, say(label)] as const);

  return (
    <ToolPage name="worth-page" label={t("What to look for")} onClose={onClose}>
      <div className="worth-top"><div className="seg" role="group" aria-label={t("What to see")}>
        <button className={ask.lines ? "" : "on"} aria-pressed={!ask.lines} onClick={() => turn({ lines: false })}>{t("Who to look for")}</button>
        <button className={ask.lines ? "on" : ""} aria-pressed={!!ask.lines} onClick={() => turn({ lines: true })}>{t("How complete is it?")}</button>
        </div><button onClick={onReport} title={t("Where the lines stop, what is missing and what there is to do, to print and take along")}>{t("Report…")}</button>
      </div>
      {ask.lines ? <>
        {error && <p className="error" role="alert">{error}</p>}
        {known ? <LinesPage known={known} start={left.at ?? ""} onLine={(line) => { left.at = line; }} onList={(line, gen, kind) => turn({ lines: false, line, gen, kind, view: "fresh", group: undefined, old: true })} /> : !error && <div className="spinner" />}
      </> : <>
      <p className="muted">
        {(data?.home) ? t("People with something missing that a record could tell, the closest to {home} first. People who may be living, and those without a first name, are not here.", { home: data.home }) : t("People with something missing that a record could tell, the closest to the home person first once one is chosen. People who may be living, and those without a first name, are not here.")}
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      {ask.line !== undefined && (
        <p className="worth-only"><span>{ask.gen ? t("Only {line}: {generation}", { line: lineWords(ask.line, known), generation: lower(generation(ask.gen)) }) : t("Only {line}", { line: lineWords(ask.line, known) })}</span>
          <button className="link" onClick={() => turn({ line: undefined, gen: undefined, old: false })}>{t("Show everyone")}</button></p>
      )}
      {!data ? !error && <div className="spinner" /> : (
        <div className="ck-cols">
          <nav className="ck-kinds" aria-label={t("What is missing")}>
            <div>
              <span className="field-label">{t("Missing")}</span>
              {keys(WORTH_KINDS).map(([k, label]) => (
                <button key={k} className={k === ask.kind ? "on" : ""} aria-current={k === ask.kind} onClick={() => turn({ kind: k, group: undefined })}><span>{label}</span><span className="muted">{data.kinds[k].toLocaleString()}</span></button>
              ))}
            </div>
            {ask.line === undefined && <div>
              <span className="field-label">{t("Who")}</span>
              <button className={!ask.group ? "on" : ""} aria-current={!ask.group} onClick={() => turn({ group: undefined })}><span>{t("Everyone")}</span><span className="muted">{data.kinds[ask.kind].toLocaleString()}</span></button>
              {keys(WORTH_GROUPS).filter(([g]) => data.groups[g] || g === ask.group).map(([g, label]) => (
                <button key={g} className={g === ask.group ? "on" : ""} aria-current={g === ask.group} onClick={() => turn({ group: g })}><span>{label}</span><span className="muted">{data.groups[g].toLocaleString()}</span></button>
              ))}
            </div>}
          </nav>
          <section>
            <div className="seg" role="group" aria-label={t("Which list")}>
              {keys(WORTH_VIEWS).map(([v, label]) => <button key={v} className={v === ask.view ? "on" : ""} aria-pressed={v === ask.view} onClick={() => turn({ view: v, group: undefined })}>{label} <span className="muted">{data.views[v].toLocaleString()}</span></button>)}
            </div>
            {!data.rows.length && <p className="muted">{say(NONE[ask.view])}</p>}
            <ul className="ck-list">
              {data.rows.map((w) => {
                const p = graph.persons.get(w.id);
                return p && (
                  <li key={worthKey(w)}>
                    <div className="ck-main">
                      <button className="dp-person link" onClick={() => onPerson(w.id)}>
                        <Avatar person={p} size={36} />
                        <span><strong>{displayName(p)}</strong><span className="muted small"> {years(p) || t("no dates")}{w.words && ` · ${w.words}`}</span></span>
                      </button>
                      <span className="small"><strong>{w.missing}.</strong>{" "}{t("Try: {hint}", { hint: w.hint })}</span>
                      {w.looked && <span className="small muted">{w.looked.last.outcome === "found" ? tn(w.looked.sites, "Searched in one place, last {site} on {date}: found something", "Searched in {n} places, last {site} on {date}: found something", { site: w.looked.last.site, date: dateText(parseDateInput(w.looked.last.on).value) }) : tn(w.looked.sites, "Searched in one place, last {site} on {date}: nothing there", "Searched in {n} places, last {site} on {date}: nothing there", { site: w.looked.last.site, date: dateText(parseDateInput(w.looked.last.on).value) })}</span>}
                    </div>
                    <button onClick={() => onPerson(w.id, "sites")}>{t("Search…")}</button>
                    {w.listed ? <button onClick={() => onPerson(w.id, "todo")} title={t("See their to-dos")}>{t("✓ On my list")}</button> : <button title={t("As a to-do on this person")} onClick={() => void list(w)}>{t("Put on my list")}</button>}
                    {ask.view === "aside" ? <button onClick={() => void aside(w, false)}>{t("Put back")}</button> : <button title={t("Take them off this list. They stay in the tree")} onClick={() => void aside(w, true)}>{t("Put aside")}</button>}
                  </li>
                );
              })}
            </ul>
            {data.total > data.rows.length && <button className="more" onClick={() => setCount(count + PAGE)}>{tn(data.total - data.rows.length, "Show more ({n} left)", "Show more ({n} left)")}</button>}
            {ask.view === "fresh" && (data.old > 0 || ask.old) && (
              <p className="small muted">{ask.old ? t("Those born before {year} are here too.", { year: WORTH_FROM }) : t("{old} born before {year} are left out: there are few records of them.", { old: data.old, year: WORTH_FROM })} <button className="link" onClick={() => turn({ old: !ask.old })}>{ask.old ? t("Leave them out") : t("Show them too")}</button></p>
            )}
          </section>
        </div>
      )}
      </>}
    </ToolPage>
  );
}
