// Merging two families, and merging two sources: both side by side, what it
// will become, and then one change that can be undone.

import { useEffect, useState } from "react";
import { listOf, say, type Marked, t, tn, msg, familiesApart, SOURCE_FIELDS, type FamilyGraph, type FamilySide, type FamilyType, type SourceDetail, type SourceField, type SourceSummary } from "@atavus/model";
import { api, errorText } from "./api";
import { Panel } from "./Media";

// ---------------------------------------------------------------- families

/** The other families of these people that could be the same family as this one. */
export function sameFamilies(graph: FamilyGraph, familyId: string, among: Iterable<string>): string[] {
  const f = graph.families.get(familyId);
  if (!f) return [];
  return [...new Set(among)].filter((id) => { const o = graph.families.get(id); return id !== familyId && o && !familiesApart(f, o); });
}

type Ask = (keepId: string, mergeId: string) => void;
let ask: Ask | undefined;
/** Opens the window, on the page itself: the menu that asked may be gone after the merge. */
export const askMergeFamilies: Ask = (a, b) => ask?.(a, b);
export function MergeFamilies() {
  const [pair, setPair] = useState<[string, string]>();
  useEffect(() => { ask = (a, b) => setPair([a, b]); return () => { ask = undefined; }; }, []);
  return pair ? <FamilyMergeDialog key={pair.join()} keepId={pair[0]} mergeId={pair[1]} onClose={() => setPair(undefined)} /> : null;
}

const TYPES: [FamilyType, Marked][] = [["married", msg("Married")], ["unmarried", msg("Unmarried")], ["civil", msg("Civil union")], ["unknown", msg("Not recorded")]];
const names = (l: { name: string }[]) => listOf(l.map((x) => x.name));
const eventKey = (e: FamilySide["events"][number]) => [e.label, e.date, e.place, e.description].join("|");

function FamilyColumn({ f, other, title, drop, toggle }: { f: FamilySide; other: FamilySide; title: string; drop: Set<string>; toggle: (id: string) => void }) {
  const theirs = new Set(other.events.map(eventKey));
  return (
    <div className="mg-side">
      <span className="field-label">{title}</span>
      <strong>{names(f.partners) || t("Unknown parents")}</strong>
      <span className="muted small">{f.type === "unknown" ? t("Partnership not recorded") : f.typeLabel}</span>
      <ul className="mg-facts">
        {f.events.map((e) => (
          <li key={e.id}><label>
            <input type="checkbox" checked={!drop.has(e.id)} onChange={() => toggle(e.id)} />
            <span><strong>{e.label}</strong> {[e.date, e.place, e.description].filter(Boolean).join(", ")}{theirs.has(eventKey(e)) ? <span className="muted">{t("(same)")}</span> : null}</span>
          </label></li>
        ))}
        {!f.events.length && <li className="muted small">{t("No facts.")}</li>}
      </ul>
      <dl className="mg-rel small">
        <div><dt>{t("Children")}</dt><dd>{f.children.map((c) => c.name).join(", ") || t("none")}</dd></div>
        <div><dt>{t("Also")}</dt><dd>{[t("{photos} photos", { photos: f.photos }), t("{sources} sources", { sources: f.sources }), t("{notes} notes", { notes: f.notes })].join(" · ")}</dd></div>
      </dl>
    </div>
  );
}

function FamilyMergeDialog({ keepId, mergeId, onClose }: { keepId: string; mergeId: string; onClose: () => void }) {
  const [sides, setSides] = useState<[FamilySide, FamilySide]>();
  const [type, setType] = useState<FamilyType>("unknown");
  const [drop, setDrop] = useState(new Set<string>());
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([api.family(keepId), api.family(mergeId)]).then(([a, b]) => { setSides([a, b]); setType(a.type === "unknown" ? b.type : a.type); }).catch((e) => setError(errorText(e)));
  }, [keepId, mergeId]);
  const merge = async () => {
    setBusy(true); setError(undefined);
    try { await api.edit({ cmd: "family.merge", keepId, mergeId, type, ...(drop.size && { dropEventIds: [...drop] }) }); onClose(); } catch (e) { setError(errorText(e)); setBusy(false); }
  };
  const [a, b] = sides ?? [];
  const parents = a && b ? [...a.partners, ...b.partners.filter((p) => !a.partners.some((x) => x.id === p.id))] : [];
  const children = a && b ? [...a.children, ...b.children.filter((c) => !a.children.some((x) => x.id === c.id))] : [];
  // children who get a parent they did not have in either family
  const gains = a && b ? children.flatMap((c) => {
    const had = [a, b].filter((f) => f.children.some((x) => x.id === c.id)).flatMap((f) => f.partners.map((p) => p.id));
    return parents.filter((p) => !had.includes(p.id)).map((p) => t("{name} also becomes a child of {name2}.", { name: c.name, name2: p.name }));
  }) : [];
  return (
    <Panel title={t("Merge two families")} onClose={onClose} wide busy={busy}>
      <div className="dialog-body">
        {!a || !b ? (error ? <p className="error" role="alert">{error}</p> : <div className="spinner" />) : (
          <>
            <div className="mg-cols two">
              {([a, b] as const).map((f, i) => (
                <FamilyColumn key={f.id} f={f} other={i ? a : b} title={i ? t("Merged in") : t("Stays")} drop={drop}
                  toggle={(id) => setDrop((d) => { const n = new Set(d); if (!n.delete(id)) n.add(id); return n; })} />
              ))}
            </div>
            <div className="mg-becomes">
              <span className="field-label">{t("Becomes one family")}</span>
              <p><strong>{names(parents) || t("Unknown parents")}</strong>, {children.length ? tn(children.length, "with {n} child: {list}", "with {n} children: {list}", { list: children.map((c) => c.name).join(", ") }) : t("no children")}</p>
              {gains.map((g) => <p key={g} className="mg-gain">{g}</p>)}
              <label className="mg-type">{t("Partnership")}{" "}<select value={type} onChange={(e) => setType(e.target.value as FamilyType)}>{TYPES.map(([v, l]) => <option key={v} value={v}>{say(l)}</option>)}</select></label>
            </div>
            <p className="muted small">{t("Everything is kept, and facts that are exactly the same are kept once. Untick a fact to leave it out. You can undo the merge.")}</p>
          </>
        )}
        {error && a && <p className="error" role="alert">{error}</p>}
      </div>
      <div className="dialog-actions">
        <span className="grow" />
        <button onClick={onClose} disabled={busy}>{t("Cancel")}</button>
        <button className="primary" disabled={!a || busy} onClick={() => void merge()}>{t("Merge")}</button>
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- sources

const FIELD: Record<SourceField, Marked> = { title: msg("Title"), author: msg("Author"), pubInfo: msg("Publication"), abbrev: msg("Short title"), text: msg("Text") };
const uses = (s: SourceDetail) => tn(s.citations.length, "{n} citation", "{n} citations");

/** Choose the other source, then what to keep where they differ. `onDone` gets the one kept. */
export function MergeSources({ source, onClose, onDone }: { source: SourceDetail; onClose: () => void; onDone: (keptId: string) => void }) {
  const [q, setQ] = useState(source.title.split(/\s+/).slice(0, 2).join(" "));
  const [found, setFound] = useState<SourceSummary[]>();
  const [other, setOther] = useState<SourceDetail>();
  const [swapped, setSwapped] = useState(false);
  const [take, setTake] = useState(new Set<SourceField>());
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => void api.sources(q).then((l) => live && setFound(l.filter((s) => s.id !== source.id).slice(0, 30))).catch((e) => live && setError(errorText(e))), 150);
    return () => { live = false; clearTimeout(t); };
  }, [q, source.id]);
  const keep = swapped && other ? other : source, from = swapped ? source : other;
  const merge = async () => {
    if (!from) return;
    setBusy(true); setError(undefined);
    try { await api.edit({ cmd: "source.merge", keepId: keep.id, mergeId: from.id, ...(take.size && { take: [...take] }) }); onDone(keep.id); onClose(); } catch (e) { setError(errorText(e)); setBusy(false); }
  };
  const differ = from ? SOURCE_FIELDS.filter((f) => keep[f]?.trim() && from[f]?.trim() && keep[f]!.trim() !== from[f]!.trim()) : [];
  const column = (s: SourceDetail, title: string) => (
    <div className="mg-side">
      <span className="field-label">{title}</span>
      <strong>{s.title}</strong>
      <dl className="mg-rel small">
        {SOURCE_FIELDS.filter((f) => f !== "title" && s[f]).map((f) => <div key={f}><dt>{say(FIELD[f])}</dt><dd>{s[f]!.length > 200 ? `${s[f]!.slice(0, 200)}…` : s[f]}</dd></div>)}
        {s.repository && <div><dt>{t("Held by")}</dt><dd>{[s.repository.name, s.repository.callNumber].filter(Boolean).join(" · ")}</dd></div>}
        <div><dt>{t("Has")}</dt><dd>{uses(s)}{s.notes.length ? ` · ${tn(s.notes.length, "{n} note", "{n} notes")}` : ""}</dd></div>
      </dl>
    </div>
  );
  return (
    <Panel title={t("Merge “{title}” with…", { title: source.title })} onClose={onClose} wide={!!other} busy={busy}>
      <div className="dialog-body">
        {!from ? (
          <>
            <label className="field"><span className="field-label">{t("The same source, entered again")}</span><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Search sources")} /></label>
            <ul className="mg-found">
              {found?.map((s) => (
                <li key={s.id}><button className="sp-row" onClick={() => void api.source(s.id).then(setOther).catch((e) => setError(errorText(e)))}>
                  <span className="sp-title">{s.title}</span><span className="muted small">{[s.author, s.repository].filter(Boolean).join(" · ") || "\u00a0"}</span><span className="sp-count">{s.uses || t("unused")}</span>
                </button></li>
              ))}
              {found && !found.length && <li className="muted small">{t("No other source matches.")}</li>}
            </ul>
            <p className="muted small">{t("You'll see both side by side before anything changes.")}</p>
          </>
        ) : (
          <>
            <div className="mg-cols">
              {column(keep, t("Stays"))}
              <button className="mg-swap" onClick={() => { setSwapped(!swapped); setTake(new Set()); }} title={t("Keep the other one instead")}>⇄</button>
              {column(from, t("Merged in, then removed"))}
            </div>
            {differ.map((f) => (
              <div key={f} className="mg-choices">
                <span className="field-label">{say(FIELD[f])}</span>
                {([[keep, false], [from, true]] as const).map(([s, on]) => (
                  <label key={s.id}><input type="radio" name={`mg-${f}`} checked={take.has(f) === on} onChange={() => setTake((t) => { const n = new Set(t); if (on) n.add(f); else n.delete(f); return n; })} /> {s[f]!.length > 90 ? `${s[f]!.slice(0, 90)}…` : s[f]}</label>
                ))}
              </div>
            ))}
            <p className="muted small">
              {from.citations.length ? differ.length ? tn(from.citations.length, "Its {citations} moves to the source that stays. What is missing there is filled in, and what you don't choose is kept in a note. You can undo the merge.", "Its {citations} move to the source that stays. What is missing there is filled in, and what you don't choose is kept in a note. You can undo the merge.", { citations: uses(from) }) : tn(from.citations.length, "Its {citations} moves to the source that stays. What is missing there is filled in. You can undo the merge.", "Its {citations} move to the source that stays. What is missing there is filled in. You can undo the merge.", { citations: uses(from) }) : differ.length ? tn(from.citations.length, "What is missing there is filled in, and what you don't choose is kept in a note. You can undo the merge.", "What is missing there is filled in, and what you don't choose is kept in a note. You can undo the merge.") : tn(from.citations.length, "What is missing there is filled in. You can undo the merge.", "What is missing there is filled in. You can undo the merge.")}
            </p>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      <div className="dialog-actions">
        {other && <button onClick={() => { setOther(undefined); setSwapped(false); setTake(new Set()); }} disabled={busy}>{t("‹ Choose another")}</button>}
        <span className="grow" />
        <button onClick={onClose} disabled={busy}>{t("Cancel")}</button>
        {other && <button className="primary" disabled={busy} onClick={() => void merge()}>{t("Merge")}</button>}
      </div>
    </Panel>
  );
}
