// What happened in the world, on the timeline: which sets are shown, and
// events of one's own.

import { t } from "@atavus/model";
import { useEffect, useState } from "react";
import { HISTORY, setLabel, MOST_OWN, type HistoryChoice } from "@atavus/layout/history";
import { api, errorText } from "./api";
import { Dialog } from "./editors";

interface Own { from: string; to: string; text: string }
const year = (s: string) => { const m = /^\s*(-?\d{1,4})\s*(BC|BCE)?\s*$/i.exec(s); return m && Number(m[1]) ? (m[2] ? -Math.abs(Number(m[1])) : Number(m[1])) : undefined; };

export function HistoryDialog({ shown, onClose }: { /** The sets on the timeline now. */ shown: ReadonlySet<string>; onClose: (changed: boolean) => void }) {
  const [sets, setSets] = useState<HistoryChoice["sets"]>();
  const [own, setOwn] = useState<Own[]>([]);
  const [error, setError] = useState<string>();
  useEffect(() => { api.timelineHistory().then((h) => { setSets(h.sets); setOwn(h.own.map((e) => ({ from: String(e.from), to: e.to === undefined ? "" : String(e.to), text: e.text }))); }).catch((e) => setError(errorText(e))); }, []);
  const change = (i: number, x: Partial<Own>) => setOwn(own.map((e, j) => (j === i ? { ...e, ...x } : e)));
  const save = async () => {
    const list = own.filter((e) => e.from.trim() || e.to.trim() || e.text.trim()).map((e) => {
      const from = year(e.from), to = e.to.trim() ? year(e.to) : undefined;
      if (from === undefined || (e.to.trim() && to === undefined)) throw new Error(t("“{text}” needs a year, such as 1890.", { text: e.text.trim() || e.from }));
      if (!e.text.trim()) throw new Error(t("Say what happened in {from}.", { from: e.from }));
      if (to !== undefined && to < from) throw new Error(t("“{text}” ends before it begins.", { text: e.text.trim() }));
      return { from, ...(to !== undefined && { to }), text: e.text.trim() };
    });
    await api.saveTimelineHistory({ sets: sets!, own: list });
    onClose(true);
  };
  return (
    <Dialog title={t("History on the timeline")} wide onClose={() => onClose(false)} onSave={save} readOnly={!sets}>
      {error && <p className="error" role="alert">{error}</p>}
      {!sets && !error && <div className="spinner" />}
      {sets && (
        <div className="history-opts">
          <p className="muted small">{t("Countries come along by themselves when enough of the people on the timeline lived there, for the years they did.")}</p>
          <div className="history-sets">
            {HISTORY.map((s) => (
              <label key={s.id}>
                <span>{setLabel(s)} {shown.has(s.id) && <span className="muted small">{t("shown now")}</span>}</span>
                <select value={sets[s.id] ?? ""} aria-label={setLabel(s)} onChange={(e) => { const { [s.id]: _, ...rest } = sets; setSets(e.target.value ? { ...rest, [s.id]: e.target.value as "on" | "off" } : rest); }}>
                  <option value="">{s.id === "world" ? t("Always") : t("When they lived there")}</option>
                  {s.id !== "world" && <option value="on">{t("Always")}</option>}
                  <option value="off">{t("Never")}</option>
                </select>
              </label>
            ))}
          </div>
          <h3>{t("Our own events")}</h3>
          {own.map((e, i) => (
            <div key={i} className="history-own">
              <input value={e.from} onChange={(x) => change(i, { from: x.target.value })} placeholder={t("Year")} aria-label={t("Year")} size={6} />
              <input value={e.to} onChange={(x) => change(i, { to: x.target.value })} placeholder={t("to (optional)")} aria-label={t("Last year, if it lasted")} size={10} />
              <input className="grow" value={e.text} maxLength={120} onChange={(x) => change(i, { text: x.target.value })} placeholder={t("What happened, e.g. The new house is built")} aria-label={t("What happened")} />
              <button type="button" className="icon small" aria-label={t("Remove")} onClick={() => setOwn(own.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
          <button type="button" disabled={own.length >= MOST_OWN} onClick={() => setOwn([...own, { from: "", to: "", text: "" }])}>{t("+ Event")}</button>
          <p className="muted small">{t("What you add is printed as written, on every timeline of this tree.")}</p>
        </div>
      )}
    </Dialog>
  );
}
