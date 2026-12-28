// Settings › Dates and ages: what can't be right, what is worth a look, and
// leftovers. Each finding links to the people; "This is right" hides it for as
// long as its dates stay the same (kept with the tree).

import { ToolPage } from "./Menus";
import { useEffect, useMemo, useState } from "react";
import { count, tn, say, type Marked, t, msg, DEFAULT_LIMITS, displayName, FINDING_KINDS, isMarked, years, type CheckLimits, type FamilyGraph, type Finding, type FindingKind, type FindingLevel } from "@atavus/model";
import { api, errorText, onTreeChange, type Consistency } from "./api";
import { Avatar } from "./Avatar";
import { RemoveMany } from "./Cleanup";

const LEVELS: [FindingLevel, Marked][] = [["impossible", msg("Can't be right")], ["unlikely", msg("Worth a look")], ["leftover", msg("Leftovers")]];
const LIMITS: [keyof CheckLimits, Marked][] = [
  ["maxAge", msg("Oldest age")], ["minParentAge", msg("Youngest parent")], ["maxMotherAge", msg("Oldest mother")], ["maxFatherAge", msg("Oldest father")],
  ["minMarriageAge", msg("Youngest at marriage")], ["maxPartnerGap", msg("Age gap between partners")], ["maxSiblingSpan", msg("Years from first to last child")],
];
const PAGE = 100;
// opening a person leaves the page: come back to the same kind
let lastKind: FindingKind | undefined;

export function ConsistencyPage({ graph, homeId, onClose, onPerson }: { graph: FamilyGraph; homeId?: string; onClose: () => void; onPerson: (id: string) => void }) {
  const [data, setData] = useState<Consistency>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [kind, setKind] = useState<FindingKind | undefined>(lastKind);
  const [showMarked, setShowMarked] = useState(false);
  const [showLimits, setShowLimits] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [removing, setRemoving] = useState<Finding[]>();
  const again = () => setAttempt((x) => x + 1);
  useEffect(() => onTreeChange(again), []);
  useEffect(() => {
    let live = true;
    api.consistency().then((d) => live && setData(d)).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [attempt]);
  useEffect(() => { lastKind = kind; setShown(PAGE); }, [kind, showMarked]);

  const { byKind, marked } = useMemo(() => {
    const byKind = new Map<FindingKind, Finding[]>();
    let marked = 0;
    for (const f of data?.findings ?? []) {
      const m = isMarked(f, data!.marks);
      if (m) marked++;
      if (m === showMarked) byKind.set(f.kind, [...(byKind.get(f.kind) ?? []), f]);
    }
    return { byKind, marked };
  }, [data, showMarked]);
  const kinds = Object.keys(FINDING_KINDS) as FindingKind[];
  const current = kind && byKind.has(kind) ? kind : kinds.find((k) => byKind.has(k));
  const leftover = !!current && FINDING_KINDS[current].level === "leftover";
  const rows = current ? byKind.get(current)! : [];

  const act = async (fn: () => Promise<unknown>) => { setError(undefined); try { await fn(); again(); } catch (e) { setError(errorText(e)); } };
  const who = (id: string) => {
    const p = graph.persons.get(id);
    return p && (
      <button key={id} className="dp-person link" onClick={() => onPerson(id)}>
        <Avatar person={p} size={32} />
        <span><strong>{displayName(p)}</strong><span className="muted small"> {years(p) || t("no dates")}</span></span>
      </button>
    );
  };

  return (
    <ToolPage name="check-page" label={t("Dates and ages")} onClose={onClose}>
          <div className="ck-top">
            <p className="muted">
              {t("Dates and family links that can't be right, or are worth a second look. Vague dates get the benefit of the doubt. Mark one \"This is right\" to hide it; it shows again if its dates change.")}
            </p>
            <button className="link" aria-expanded={showLimits} onClick={() => setShowLimits(!showLimits)}>{t("Limits…")}</button>
            {(marked > 0 || showMarked) && <button className="link" onClick={() => setShowMarked(!showMarked)}>{showMarked ? t("Back to the list") : t("Show the {marked} marked as right", { marked })}</button>}
          </div>
          {showLimits && data && <Limits value={data.limits} onSave={(l) => void act(() => api.saveCheckLimits(l))} />}
          {error && <p className="error" role="alert">{error}</p>}
          {!data ? !error && <div className="spinner" /> : !current ? <p className="muted">{showMarked ? t("None marked.") : t("Nothing found. Everything adds up.")}</p> : (
            <div className="ck-cols">
              <nav className="ck-kinds" aria-label={t("Kinds of problem")}>
                {LEVELS.map(([level, label]) => {
                  const ks = kinds.filter((k) => FINDING_KINDS[k].level === level && byKind.has(k));
                  return ks.length > 0 && (
                    <div key={level}>
                      <span className="field-label">{say(label)}</span>
                      {ks.map((k) => (
                        <button key={k} className={k === current ? "on" : ""} aria-current={k === current} onClick={() => setKind(k)}>
                          <span>{say(FINDING_KINDS[k].label)}</span><span className="muted">{count(byKind.get(k)!.length)}</span>
                        </button>
                      ))}
                    </div>
                  );
                })}
              </nav>
              <section>
                <div className="cl-bar">
                  <h2>{say(FINDING_KINDS[current].label)}</h2>
                  {leftover && !showMarked && <button className="danger" onClick={() => setRemoving(rows)}>{t("Remove all {n}…", { n: rows.length })}</button>}
                </div>
                <ul className="ck-list">
                  {rows.slice(0, shown).map((f) => (
                    <li key={f.key}>
                      <div className="ck-main">
                        {f.people.length > 0 && <div className="ck-people">{f.people.map(who)}</div>}
                        {f.why ? <div><strong>{f.why}</strong> <span className="small muted">{f.detail}</span></div> : <div className="small">{f.detail}</div>}
                      </div>
                      {leftover && !showMarked && <button onClick={() => setRemoving([f])}>{t("Remove…")}</button>}
                      {showMarked
                        ? <button onClick={() => void act(() => api.mark("right", f.key, null))}>{t("Put back")}</button>
                        : <button onClick={() => void act(() => api.mark("right", f.key, f.mark ?? f.detail))}>{t("This is right")}</button>}
                    </li>
                  ))}
                </ul>
                {rows.length > shown && <button className="more" onClick={() => setShown(shown + PAGE)}>{tn(rows.length - shown, "Show more ({n} left)", "Show more ({n} left)")}</button>}
              </section>
            </div>
          )}
      {removing && <RemoveLeftovers graph={graph} homeId={homeId} found={removing} onClose={() => setRemoving(undefined)} />}
    </ToolPage>
  );
}

function RemoveLeftovers({ graph, homeId, found, onClose }: { graph: FamilyGraph; homeId?: string; found: Finding[]; onClose: () => void }) {
  // records go as records; people linked to no one as people
  const { ids, records } = useMemo(() => ({
    ids: found.flatMap((f) => (f.record ? [] : f.people)), records: found.flatMap((f) => (f.record ? [f.record] : [])),
  }), [found]);
  return <RemoveMany graph={graph} homeId={homeId} ids={ids} records={records} title={tn(found.length, "Remove this?", "Remove these {n}?")} onClose={onClose} />;
}

function Limits({ value, onSave }: { value: CheckLimits; onSave: (l: CheckLimits) => void }) {
  const [text, setText] = useState(() => Object.fromEntries(LIMITS.map(([k]) => [k, String(value[k])])));
  const ok = LIMITS.every(([k]) => /^\d{1,3}$/.test(text[k]!.trim()) && Number(text[k]) <= 200);
  return (
    <form className="ck-limits" onSubmit={(e) => { e.preventDefault(); if (ok) onSave(Object.fromEntries(LIMITS.map(([k]) => [k, Number(text[k])])) as unknown as CheckLimits); }}>
      {LIMITS.map(([k, label]) => (
        <label key={k}><span>{say(label)}</span><input inputMode="numeric" value={text[k]} onChange={(e) => setText({ ...text, [k]: e.target.value })} /></label>
      ))}
      <button className="primary" disabled={!ok}>{t("Use these")}</button>
      <button type="button" onClick={() => { setText(Object.fromEntries(LIMITS.map(([k]) => [k, String(DEFAULT_LIMITS[k])]))); onSave(DEFAULT_LIMITS); }}>{t("Defaults")}</button>
      {!ok && <span className="error" role="alert">{t("Whole years, up to 200.")}</span>}
    </form>
  );
}
