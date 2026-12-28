// Merging two records of the same person: compare side by side, choose what
// to keep, merge (one undoable change). And Settings › Possible duplicates: likely
// pairs, best first, each with "Compare and merge" or "Not the same".

import { ToolPage } from "./Menus";
import { useEffect, useMemo, useRef, useState } from "react";
import { listOf, say, type Marked, t, tn, msg, displayName, pairKey, years, type DuplicatePair, type FamilyGraph, type Profile } from "@atavus/model";
import { api, errorText, onTreeChange } from "./api";
import { Avatar } from "./Avatar";
import { Panel } from "./Media";
import { PersonPicker } from "./Relatives";

const SEX: Record<string, Marked> = { M: msg("Male"), F: msg("Female"), U: msg("Unknown"), X: msg("Other") };
const factKey = (e: Profile["events"][number]) => `${e.label}|${e.date}|${e.place ?? ""}`;

/** One side of the comparison. */
function Side({ p, other, drop, toggle, title }: { p: Profile; other: Profile; drop: Set<string>; toggle: (id: string) => void; title: string }) {
  const own = p.events.filter((e) => !e.role);
  const theirs = new Set(other.events.map(factKey));
  return (
    <div className="mg-side">
      <span className="field-label">{title}</span>
      <div className="mg-head"><Avatar person={p.person} size={48} /><div><strong>{p.person.name}</strong><div className="muted small">{p.person.years || t("No dates")} · {SEX[p.sex] && say(SEX[p.sex]!)}{p.ref ? ` · ${p.ref}` : ""}</div></div></div>
      {p.names.length > 1 && <p className="small">{t("Also known as: {list}", { list: p.names.slice(1).map((n) => n.full).join(", ") })}</p>}
      <ul className="mg-facts">
        {own.map((e) => (
          <li key={e.id}>
            <label title={theirs.has(factKey(e)) ? t("The other has the same fact: it will be kept once") : undefined}>
              <input type="checkbox" checked={!drop.has(e.id)} onChange={() => toggle(e.id)} />
              <span><strong>{e.label}</strong> {e.date}{e.place ? `, ${e.place}` : ""}{theirs.has(factKey(e)) ? <span className="muted">{t("(same)")}</span> : null}</span>
            </label>
          </li>
        ))}
        {!own.length && <li className="muted small">{t("No facts.")}</li>}
      </ul>
      <dl className="mg-rel small">
        {p.parents.map((f) => <div key={f.familyId}><dt>{t("Parents")}</dt><dd>{listOf([f.father?.name, f.mother?.name].filter((x): x is string => !!x)) || t("unknown")}</dd></div>)}
        {p.families.map((f) => <div key={f.familyId}><dt>{t("Partner")}</dt><dd>{f.partner?.name ?? t("unknown")}{f.children.length ? ` · ${tn(f.children.length, "{n} child", "{n} children")}` : ""}</dd></div>)}
        <div><dt>{t("Also")}</dt><dd>{[t("{n} photos", { n: p.media.length }), t("{n} sources", { n: p.sources.length }), t("{n} notes", { n: p.notes.length })].join(" · ")}</dd></div>
      </dl>
    </div>
  );
}

type Offer = (keptId: string) => void;
const offers = new Set<Offer>();

/** Compare two people and merge them; `onDone` gets the id of the one kept. */
export function MergeDialog({ a, b, onClose, onDone }: { a: string; b: string; onClose: () => void; onDone?: (keptId: string) => void }) {
  const [keepId, setKeepId] = useState(a);
  const mergeId = keepId === a ? b : a;
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [nameFrom, setNameFrom] = useState<"keep" | "merge">("keep");
  const [drop, setDrop] = useState(new Set<string>());
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([api.person(a), api.person(b)]).then(([x, y]) => setProfiles({ [a]: x, [b]: y })).catch((e) => setError(errorText(e)));
  }, [a, b]);
  const keep = profiles[keepId], from = profiles[mergeId];
  const toggle = (id: string) => setDrop((d) => { const n = new Set(d); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const merge = async () => {
    setBusy(true); setError(undefined);
    try {
      await api.edit({ cmd: "person.merge", keepId, mergeId, name: nameFrom, ...(drop.size ? { dropEventIds: [...drop] } : {}) });
      onDone?.(keepId);
      for (const f of offers) f(keepId);
      onClose();
    } catch (e) { setError(errorText(e)); setBusy(false); }
  };
  return (
    <Panel title={t("Merge two people")} onClose={onClose} wide busy={busy}>
      <div className="dialog-body">
        {!keep || !from ? (error ? <p className="error" role="alert">{error}</p> : <div className="spinner" />) : (
          <>
            <div className="mg-cols">
              <Side p={keep} other={from} drop={drop} toggle={toggle} title={t("Stays")} />
              <button className="mg-swap" onClick={() => { setKeepId(mergeId); setNameFrom("keep"); }} title={t("Keep the other one instead")}>⇄</button>
              <Side p={from} other={keep} drop={drop} toggle={toggle} title={t("Merged in, then removed")} />
            </div>
            <div className="mg-choices">
              <span className="field-label">{t("Main name")}</span>
              <label><input type="radio" checked={nameFrom === "keep"} onChange={() => setNameFrom("keep")} /> {keep.person.name}</label>
              {from.person.name !== keep.person.name && <label><input type="radio" checked={nameFrom === "merge"} onChange={() => setNameFrom("merge")} /> {from.person.name}</label>}
            </div>
            {keep.sex !== from.sex && keep.sex !== "U" && from.sex !== "U" && <p className="error" role="alert">{t("They are recorded as different sexes. Check they really are the same person.")}</p>}
            <p className="muted small">
              {t("Everything is kept: the other name becomes an alternative name, and parents, partners, children, photos, sources and notes all move to the person who stays. Untick a fact to leave it out. Facts that are exactly the same are kept once, and so are the families they share. You can undo the merge.")}
            </p>
          </>
        )}
        {error && keep && <p className="error" role="alert">{error}</p>}
      </div>
      <div className="dialog-actions">
        <span className="grow" />
        <button onClick={onClose} disabled={busy}>{t("Cancel")}</button>
        <button className="primary" disabled={!keep || !from || busy} onClick={() => void merge()}>{t("Merge")}</button>
      </div>
    </Panel>
  );
}

interface Twins extends DuplicatePair { /** Whose parents they are. */ child: string; name: (id: string) => string; years: (id: string) => string }
/** Pairs who look the same among the parents of these people, unless marked as not the same. */
async function parentTwins(ids: Iterable<string>): Promise<Twins[]> {
  const [d, ...people] = await Promise.all([api.duplicates(), ...[...ids].map((id) => api.person(id).catch(() => undefined))]); // one of them may be merged away by now
  const out: Twins[] = [], no = new Set(d.notSame);
  for (const p of people) {
    if (!p || p.parents.length < 2) continue;
    const parents = new Map(p.parents.flatMap((f) => [f.father, f.mother]).flatMap((x) => (x ? [[x.id, x] as const] : []))), order = [...parents.keys()];
    for (const pair of d.pairs) {
      if (!parents.has(pair.a) || !parents.has(pair.b) || no.has(pairKey(pair)) || out.some((o) => pairKey(o) === pairKey(pair))) continue;
      // the one of the main parents stays
      const [a, b] = [pair.a, pair.b].sort((x, y) => order.indexOf(x) - order.indexOf(y));
      out.push({ ...pair, a: a!, b: b!, child: p.person.name, name: (id) => parents.get(id)!.name, years: (id) => parents.get(id)!.years || t("no dates") });
    }
  }
  return out;
}

/**
 * After a merge: when the person now has parents who look like they were
 * entered twice too, offers to merge those, and then theirs. On the page
 * itself, since the window that merged may be gone with the person.
 */
export function ParentsToo() {
  const about = useRef(new Set<string>());
  const [pairs, setPairs] = useState<Twins[]>([]);
  const [compare, setCompare] = useState<Twins>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const look = () => parentTwins(about.current).then((p) => { setPairs(p); if (!p.length) about.current.clear(); }).catch((e) => setError(errorText(e)));
  useEffect(() => {
    const f: Offer = (id) => { about.current.add(id); void look(); };
    offers.add(f);
    return () => { offers.delete(f); };
  }, []);
  const close = () => { about.current.clear(); setPairs([]); setError(undefined); };
  const all = async () => {
    setBusy(true); setError(undefined);
    try {
      const now = new Map<string, string>(), of = (id: string): string => { const x = now.get(id); return x ? of(x) : id; }; // entered three times
      for (const p of pairs) {
        const keepId = of(p.a), mergeId = of(p.b);
        if (keepId === mergeId) continue;
        await api.edit({ cmd: "person.merge", keepId, mergeId });
        now.set(mergeId, keepId);
        about.current.add(keepId);
      }
    } catch (e) { setError(errorText(e)); }
    await look();
    setBusy(false);
  };
  const differ = async (p: Twins) => { try { await api.mark("notSame", pairKey(p), ""); await look(); } catch (e) { setError(errorText(e)); } };
  if (compare) return <MergeDialog a={compare.a} b={compare.b} onClose={() => setCompare(undefined)} />;
  if (!pairs.length) return null;
  const children = [...new Set(pairs.map((p) => p.child))];
  return (
    <Panel title={t("Merge the parents too?")} onClose={close} wide busy={busy}>
      <div className="dialog-body">
        <p>{tn(children.length, "{list} now has more than one set of parents, and they look like the same people entered twice.", "{list} now have more than one set of parents, and they look like the same people entered twice.", { list: listOf(children) })}</p>
        <ul className="dp-list mg-too">
          {pairs.map((p) => (
            <li key={pairKey(p)}>
              <span><strong>{p.name(p.a)}</strong><span className="muted small"> {p.years(p.a)}</span></span>
              <span className="dp-amp">≈</span>
              <span><strong>{p.name(p.b)}</strong><span className="muted small"> {p.years(p.b)}</span></span>
              <span className="dp-why muted small">{p.reasons.join(", ")}</span>
              <span className="dp-acts"><button disabled={busy} onClick={() => setCompare(p)}>{t("Compare…")}</button><button disabled={busy} onClick={() => void differ(p)}>{t("Not the same")}</button></span>
            </li>
          ))}
        </ul>
        <p className="muted small">{t("Everything is kept, and parents who become the same couple become one family. Each merge can be undone.")}</p>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      <div className="dialog-actions">
        <span className="grow" />
        <button onClick={close} disabled={busy}>{t("Not now")}</button>
        <button className="primary" disabled={busy} onClick={() => void all()}>{busy ? t("Merging…") : pairs.length === 2 ? t("Merge both pairs") : tn(pairs.length, "Merge them", "Merge all {n} pairs")}</button>
      </div>
    </Panel>
  );
}

/** "Merge with…": pick the other person, then compare. */
export function MergeWith({ personId, graph, onDone }: { personId: string; graph: FamilyGraph; onDone?: (keptId: string) => void }) {
  const [other, setOther] = useState<string>();
  return (
    <>
      <p className="muted">{t("Is this person in the tree twice? Find the other one. You'll see both side by side before anything changes.")}</p>
      <PersonPicker graph={graph} exclude={personId} autoFocus={false} label={t("The same person, entered again")} onPick={setOther} />
      {other && <MergeDialog a={personId} b={other} onClose={() => setOther(undefined)} onDone={onDone} />}
    </>
  );
}

// ---------------------------------------------------------------- Settings › Possible duplicates

const NOT_SAME = "atavus.notDuplicates";
/** Marks used to be kept in the browser: move any into the tree, once. */
async function moveOldMarks() {
  let old: string[];
  try { old = JSON.parse(localStorage.getItem(NOT_SAME) ?? "[]") as string[]; } catch { old = []; }
  for (const k of old) await api.mark("notSame", k, "");
  localStorage.removeItem(NOT_SAME);
}

export function DuplicatesPage({ graph, onClose, onPerson }: { graph: FamilyGraph; onClose: () => void; onPerson: (id: string) => void }) {
  const [pairs, setPairs] = useState<DuplicatePair[]>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [notSame, setNotSame] = useState(new Set<string>());
  const [showHidden, setShowHidden] = useState(false);
  const [open, setOpen] = useState<DuplicatePair>();
  useEffect(() => onTreeChange(() => setAttempt((x) => x + 1)), []);
  useEffect(() => { void moveOldMarks().then(api.duplicates).then((d) => { setPairs(d.pairs); setNotSame(new Set(d.notSame)); }).catch((e) => setError(errorText(e))); }, [attempt]);
  const rows = useMemo(() => (pairs ?? []).filter((p) => graph.persons.has(p.a) && graph.persons.has(p.b) && showHidden === notSame.has(pairKey(p))), [pairs, graph, notSame, showHidden]);
  const hidden = (pairs ?? []).filter((p) => notSame.has(pairKey(p))).length;
  const mark = async (p: DuplicatePair, on: boolean) => {
    setError(undefined);
    try { await api.mark("notSame", pairKey(p), on ? "" : null); } catch (e) { setError(errorText(e)); return; }
    const n = new Set(notSame);
    if (on) n.add(pairKey(p)); else n.delete(pairKey(p));
    setNotSame(n);
  };
  const who = (id: string) => {
    const p = graph.persons.get(id)!;
    return (
      <button className="dp-person link" onClick={() => onPerson(id)}>
        <Avatar person={p} size={32} />
        <span><strong>{displayName(p)}</strong><span className="muted small"> {years(p) || t("no dates")}</span></span>
      </button>
    );
  };
  return (
    <ToolPage name="dup-page" label={t("Possible duplicates")} onClose={onClose}>
          <p className="muted">
            {t("People who may have been entered twice: a similar name (other spellings such as Kristian/Christian, Müller/Mueller or Ivanov/Иванов count as the same), and something about their lives that matches. Best matches first. Compare each pair before merging.")}
          </p>
          {(hidden > 0 || showHidden) && <div><button className="link" onClick={() => setShowHidden(!showHidden)}>{showHidden ? t("Back to the list") : t("Show the {hidden} marked \"not the same\"", { hidden })}</button></div>}
          {error && <p className="error" role="alert">{error}</p>}
          {!pairs ? <div className="spinner" /> : !rows.length ? <p className="muted">{showHidden ? t("None.") : t("No likely duplicates found.")}</p> : (
            <ul className="dp-list">
              {rows.map((p) => (
                <li key={pairKey(p)}>
                  {who(p.a)}
                  <span className="dp-amp">≈</span>
                  {who(p.b)}
                  <span className="dp-why muted small">{p.reasons.join(", ")}</span>
                  <span className="dp-acts">
                    {showHidden
                      ? <button onClick={() => void mark(p, false)}>{t("Put back")}</button>
                      : <><button className="primary" onClick={() => setOpen(p)}>{t("Compare…")}</button><button onClick={() => void mark(p, true)}>{t("Not the same")}</button></>}
                  </span>
                </li>
              ))}
            </ul>
          )}
      {open && <MergeDialog a={open.a} b={open.b} onClose={() => setOpen(undefined)} />}
    </ToolPage>
  );
}
