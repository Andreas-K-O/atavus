// Approving many suggestions together: first everything that would change, on
// one page; then those that are ticked, as one change. What someone has to
// decide about stays behind, with the reason (model/suggest-many.ts).

import { useCallback, useEffect, useState } from "react";
import { tn, say, t, displayName, suggestedDate, SUGGESTION_WORDS, type FamilyGraph } from "@atavus/model";
import { api, errorText, type SuggestionRow, type SuggestionsPlan } from "./api";
import { Dialog } from "./editors";

const count = (n: number) => tn(n, "{n} suggestion", "{n} suggestions");

export function ApproveMany({ rows, graph, heading, onClose, onDone }: { rows: SuggestionRow[]; graph: FamilyGraph; heading: (s: SuggestionRow) => string; onClose: () => void; onDone: () => void }) {
  const [plan, setPlan] = useState<SuggestionsPlan>(), [out, setOut] = useState<ReadonlySet<string>>(new Set()), [error, setError] = useState<string>();
  const [ids] = useState(() => rows.map((s) => s.id)), by = new Map(rows.map((s) => [s.id, s]));
  const load = useCallback(() => api.planSuggestions(ids).then((p) => { setPlan(p); setError(undefined); }, (e) => setError(errorText(e))), [ids]);
  useEffect(() => { void load(); }, [load]);
  const ready = plan?.ready.filter((r) => by.has(r.id)) ?? [], look = plan?.look.filter((r) => by.has(r.id)) ?? [], chosen = ready.filter((r) => !out.has(r.id));
  const name = (s: SuggestionRow) => { const p = graph.persons.get(s.personId); return p ? displayName(p) : t("Someone no longer in the tree"); };
  const save = async () => {
    if (!chosen.length) throw new Error(t("Choose at least one."));
    try { await api.approveSuggestions(chosen.map((r) => r.id), plan!.version); } catch (e) { await load(); throw e; }
    onDone();
  };
  return (
    <Dialog title={tn(rows.length, "Approve {n} suggestion", "Approve {n} suggestions")} wide readOnly={!!plan && !ready.length} saveLabel={plan ? t("Approve {n}", { n: chosen.length }) : t("Approve")} onClose={onClose} onSave={save}>
      {error ? <p className="error" role="alert">{error}</p> : !plan ? <div className="spinner" /> : <>
        {ready.length > 0 && <section>
          <h3>{t("These go in as they were suggested")}</h3>
          <p className="muted small">{t("Read them first: approving is your word for it. Untick what you doubt. It is one change, so one Undo takes it all back.")}</p>
          <ul className="sm-list">{ready.map(({ id, newPlaces }) => {
            const s = by.get(id)!, rel = s.kind === "relative";
            return <li key={id}><label><input type="checkbox" checked={!out.has(id)} onChange={(e) => { const x = new Set(out); if (e.target.checked) x.delete(id); else x.add(id); setOut(x); }} />
              <span><strong>{name(s)}</strong> · {heading(s)}
                {SUGGESTION_WORDS.filter(([k]) => s[k]).map(([k, label]) => {
                  const to = k === "date" || k.endsWith("Date" /* not shown */) ? suggestedDate(s[k]!) : s[k]!, was = rel || k === "title" || k === "date" ? undefined : s.now[k];
                  return <span key={k} className="sm-what">{say(label)}: {was && was !== to && <><s>{was}</s> → </>}<strong>{to}</strong>{was === to && <span className="muted"> {t("(as now)")}</span>}</span>;
                })}
                {s.source && <span className="sm-what muted">{(s.file && s.kind !== "photo") ? t("Source: {list}, with a scan", { list: [s.source.id ? s.sourceTitle : s.source.title, s.source.page].filter(Boolean).join(", ") }) : t("Source: {list}", { list: [s.source.id ? s.sourceTitle : s.source.title, s.source.page].filter(Boolean).join(", ") })}</span>}
                {!s.source && s.kind !== "photo" && <span className="sm-what muted">{s.text ? s.text.length > 160 ? t("No source. They write: {text}…", { text: s.text.slice(0, 160) }) : t("No source. They write: {text}", { text: s.text }) : t("No source")}</span>}
                {newPlaces.length > 0 && <span className="sm-what">{t("New place: {list}", { list: newPlaces.join("; ") })}</span>}
              </span></label></li>;
          })}</ul>
        </section>}
        {look.length > 0 && <section>
          <h3>{ready.length ? t("These need a look by themselves") : t("All of these need a look by themselves")}</h3>
          <p className="muted small">{t("They stay here. Approve them one at a time, where you can choose or correct.")}</p>
          <ul className="sm-list">{look.map(({ id, why }) => { const s = by.get(id)!; return <li key={id}><strong>{name(s)}</strong> · {heading(s)}<span className="sm-what">{why}</span></li>; })}</ul>
        </section>}
      </>}
    </Dialog>
  );
}
