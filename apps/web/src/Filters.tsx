// The filter in the People list: conditions one adds, and filters saved with
// the tree. What can be asked is not written here: every condition, with its
// fields, comes from FILTER_FIELDS (model/filters.ts).

import { rich } from "./words";
import { useEffect, useState } from "react";
import { count, inEnglish, say, t, displayName, FILTER_FIELDS, FILTER_IDEAS, filterField, newId, ruleSays, type FamilyGraph, type FilterPart, type FilterRule, type PeopleFilter, type SavedFilter } from "@atavus/model";
import { api, errorText, onTreeChange, type FilterInfo } from "./api";
import { Dialog } from "./editors";
import { may } from "./me";
import { PersonPicker } from "./Relatives";

/** The saved filters, tags and kinds of facts; `again` after saving one. */
export function useFilterInfo(): { info?: FilterInfo; again: () => Promise<void> } {
  const [info, setInfo] = useState<FilterInfo>();
  const again = () => api.filters().then(setInfo, () => {});
  useEffect(() => { void again(); return onTreeChange(() => void again()); }, []);
  return { info, again };
}

/** Who fits, a moment after the last change; undefined when nothing is asked. */
export function useFiltered(filter: PeopleFilter): { ids?: Set<string>; error?: string } {
  const says = filter.rules.filter(ruleSays), key = says.length ? JSON.stringify({ ...filter, rules: says }) : "";
  const [found, setFound] = useState<{ ids?: Set<string>; error?: string }>({});
  useEffect(() => {
    if (!key) { setFound({}); return; }
    let live = true;
    const load = () => void api.filter(JSON.parse(key) as PeopleFilter).then((ids) => live && setFound({ ids: new Set(ids) }), (e) => live && setFound((f) => ({ ...f, error: errorText(e) })));
    const t = setTimeout(load, 200), off = onTreeChange(load);
    return () => { live = false; clearTimeout(t); off(); };
  }, [key]);
  return found;
}

const fields = (info?: FilterInfo) => FILTER_FIELDS.filter((f) => (may.edit || !f.edits) && (!f.parts.includes("saved") || !!info?.saved.length) && (!f.parts.includes("tag") || !!info?.tags.length));
function FieldOptions({ info, also }: { info?: FilterInfo; /** The one chosen stays in the list. */ also?: string }) {
  const list = fields(info), had = also && !list.some((f) => f.id === also) ? filterField(also) : undefined, all = had ? [...list, had] : list;
  return <>{[...new Set(all.map((f) => f.group))].map((g) => <optgroup key={inEnglish(g)} label={say(g)}>{all.filter((f) => f.group === g).map((f) => <option key={f.id} value={f.id}>{say(f.label)}</option>)}</optgroup>)}</>;
}

/** The conditions, one a line. */
export function FilterBuilder({ graph, filter, info, savedId, onChange }: { graph: FamilyGraph; filter: PeopleFilter; info?: FilterInfo; /** The filter it is: one can't ask for itself. */ savedId?: string; onChange: (f: PeopleFilter) => void }) {
  const [asking, setAsking] = useState<number>();
  const rules = filter.rules, put = (i: number, r: FilterRule) => onChange({ ...filter, rules: rules.map((x, j) => (j === i ? r : x)) });
  return (
    <div className="flt">
      {rules.length > 1 && (
        <label className="flt-any">{t("People who fit")}{" "}<select value={filter.any ? "any" : "all"} onChange={(e) => onChange({ rules, ...(e.target.value === "any" && { any: true as const }) })}>
          <option value="all">{t("all of these")}</option><option value="any">{t("at least one of these")}</option></select></label>
      )}
      {rules.map((r, i) => {
        const f = filterField(r.field)!, set = (x: Partial<FilterRule>) => { const next = { ...r, ...x } as Record<string, unknown>; for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === "") delete next[k]; put(i, next as unknown as FilterRule); };
        return (
          <div key={i} className={`flt-rule${ruleSays(r) ? "" : " unsaid"}`} role="group" aria-label={t("Condition {n}: {label}", { n: i + 1, label: say(f.label) })}>
            <select value={r.field} aria-label={t("What about")} onChange={(e) => put(i, { field: e.target.value })}><FieldOptions info={info} also={r.field} /></select>
            <select value={r.not ? "not" : ""} aria-label={t("Is or is not")} onChange={(e) => set({ not: e.target.value ? true : undefined })}><option value="">{say(f.is[0])}</option><option value="not">{say(f.is[1])}</option></select>
            {f.parts.map((p) => <Part key={p} part={p} r={r} set={set} info={info} graph={graph} savedId={savedId} onPerson={() => setAsking(i)} />)}
            <button className="flt-x" onClick={() => onChange({ ...filter, rules: rules.filter((_, j) => j !== i) })} title={t("Take this condition away")} aria-label={t("Take away condition {n}", { n: i + 1 })}>×</button>
            {!ruleSays(r) && <span className="muted small">{t("Fill it in to use it")}</span>}
          </div>
        );
      })}
      <div className="flt-add">
        <select value="" aria-label={t("Add a condition")} onChange={(e) => { if (e.target.value) onChange({ ...filter, rules: [...rules, { field: e.target.value }] }); }}><option value="">{t("+ Add a condition…")}</option><FieldOptions info={info} /></select>
        {!rules.length && <><span className="muted">{t("or start with")}</span>{FILTER_IDEAS.map((x) => <button key={inEnglish(x.label)} className="chip-add" onClick={() => onChange(structuredClone(x.filter))}>{say(x.label)}</button>)}</>}
      </div>
      {asking !== undefined && rules[asking] && (
        <Dialog title={t("{label} whom?", { label: say(filterField(rules[asking].field)!.label) })} readOnly onClose={() => setAsking(undefined)} onSave={() => {}}>
          <button type="button" className="chip-add" onClick={() => { const { person: _, ...r } = rules[asking]!; put(asking, r); setAsking(undefined); }}>{t("The home person, whoever it is")}</button>
          <PersonPicker graph={graph} onPick={(person) => { put(asking, { ...rules[asking]!, person }); setAsking(undefined); }} />
        </Dialog>
      )}
    </div>
  );
}

/** One thing to fill in. */
function Part({ part, r, set, info, graph, savedId, onPerson }: { part: FilterPart; r: FilterRule; set: (x: Partial<FilterRule>) => void; info?: FilterInfo; graph: FamilyGraph; savedId?: string; onPerson: () => void }) {
  const f = filterField(r.field)!;
  const number = (k: "from" | "to", words: string) => <input inputMode="numeric" className="flt-n" value={r[k] ?? ""} placeholder={words} aria-label={`${say(f.label)}: ${words}`} onChange={(e) => { const v = e.target.value.replace(/\D/g, "").slice(0, 4); set({ [k]: v ? Number(v) : undefined }); }} />;
  const choose = (label: string, value: string | undefined, options: { value: string; label: string }[], none: string, k: "value" | "kind") => (
    <select value={value ?? ""} aria-label={label} onChange={(e) => set({ [k]: e.target.value || undefined })}>
      <option value="">{none}</option>
      {value && !options.some((o) => o.value === value) && <option value={value}>{k === "kind" ? value.replace(/^custom:/, "") : t("(no longer there)")}</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
  switch (part) {
    case "text": return <input type="search" maxLength={200} value={r.text ?? ""} placeholder={say(f.hint!)} aria-label={`${say(f.label)}: ${say(f.hint!)}`} spellCheck={false} onChange={(e) => set({ text: e.target.value })} />;
    case "place": return <span>{t("at")}{" "}<input type="search" maxLength={200} value={r.place ?? ""} placeholder={t("any place")} aria-label={t("{label}: place", { label: say(f.label) })} spellCheck={false} onChange={(e) => set({ place: e.target.value })} /></span>;
    case "years": return <span>{rich("in {from} – {to}", { from: number("from", t("from year")), to: number("to", t("to year")) })}</span>;
    case "number": return <span>{number("from", t("at least"))} – {number("to", t("at most"))}{f.hint ? ` ${say(f.hint)}` : ""}</span>;
    case "kind": return choose(t("Kind of fact"), r.kind, (info?.kinds ?? []).map((k) => ({ value: k.id, label: `${k.label} (${count(k.facts)})` })), t("any kind"), "kind");
    case "tag": return choose(t("Tag"), r.value, (info?.tags ?? []).map((t) => ({ value: t.name, label: `${t.name} (${count(t.people)})` })), t("choose…"), "value");
    case "saved": return choose(t("Filter"), r.value, (info?.saved ?? []).filter((x) => x.id !== savedId).map((x) => ({ value: x.id, label: x.name })), t("choose…"), "value");
    case "choice": return choose(say(f.label), r.value, (f.choices ?? []).map((c) => ({ value: c.value, label: say(c.label) })), t("choose…"), "value");
    case "person": { const p = r.person ? graph.persons.get(r.person) : undefined; return <button onClick={onPerson}>{p ? displayName(p) : r.person ? t("(no longer in the tree)") : t("the home person")} ▾</button>; }
  }
}

/** Keep the filter under a name: a new one, or `was` with another name. */
export function SaveFilter({ filter, was, onSaved, onClose }: { filter: PeopleFilter; was?: SavedFilter; onSaved: (f: SavedFilter) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(was?.name ?? "");
  return (
    <Dialog title={was ? t("Rename the filter") : t("Save the filter")} onClose={onClose} onSave={async () => {
      const f: SavedFilter = { id: was?.id ?? newId(), name: name.trim(), ...(filter.any && { any: true }), rules: filter.rules.filter(ruleSays) };
      await api.saveFilter(f); await onSaved(f);
    }}>
      <label className="flt-name">{t("Name")}{" "}<input value={name} maxLength={80} required data-autofocus placeholder={t("e.g. Emigrants without a source")} onChange={(e) => setName(e.target.value)} /></label>
      {!was && <p className="muted small">{t("It is kept with the tree, and is found under “Show” here and under “Who” when you export.")}</p>}
    </Dialog>
  );
}
