// Settings › Check & fix: removing many people or leftovers as one change, always
// after a preview of everything that goes. RemoveMany is that preview; it is
// used by Disconnected people, Remove a branch, the consistency checker's
// leftovers and the people picked in the tree. SamePlaces merges doubled places.

import { ToolPage } from "./Menus";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { count as num, tn, say, type Marked, t, msg, branchOf, cutOff, displayName, leftAlone, peopleGroups, years, type BranchKind, type ChangeSummary, type Collection, type EditCommand, type FamilyGraph, type RecordRef, type SamePlaces } from "@atavus/model";
import { api, errorText, onTreeChange } from "./api";
import { Avatar } from "./Avatar";
import { Dialog } from "./editors";
import { PersonPicker } from "./Relatives";

const COUNTS: Record<Collection, (n: number) => string> = {
  persons: (n) => tn(n, "{n} person", "{n} people"), families: (n) => tn(n, "{n} family", "{n} families"), events: (n) => tn(n, "{n} fact", "{n} facts"), places: (n) => tn(n, "{n} place", "{n} places"), sources: (n) => tn(n, "{n} source", "{n} sources"),
  citations: (n) => tn(n, "{n} citation", "{n} citations"), repositories: (n) => tn(n, "{n} repository", "{n} repositories"), notes: (n) => tn(n, "{n} note", "{n} notes"), media: (n) => tn(n, "{n} photo or document", "{n} photos and documents"),
};
const count = (n: number, c: Collection) => COUNTS[c](n);
const people = (n: number) => count(n, "persons");
const NAMES = 12, NOBODY: string[] = [];

/** Ask the server what a command would do, each time it changes. */
function usePreview(command: EditCommand | undefined) {
  const [sum, setSum] = useState<ChangeSummary>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    setSum(undefined); setError(undefined);
    if (command) api.preview(command).then((s) => live && setSum(s)).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [command]);
  return { sum, error };
}

interface Going { id: string; name: string; about?: string; /** Others have it too. */ shared?: boolean }
/** "Are you sure", with everything that would go. */
export function RemoveMany({ graph, homeId, ids = NOBODY, families, facts, records, what, title, onClose, onDone }: {
  graph: FamilyGraph; homeId?: string; ids?: string[]; families?: Going[]; facts?: Going[]; records?: RecordRef[]; /** For the history: "the descendants of …". */ what?: string; title: string;
  onClose: () => void; onDone?: () => void;
}) {
  const [withAlone, setWithAlone] = useState(false);
  const [all, setAll] = useState(false);
  const chosen = useMemo(() => new Set(ids), [ids]);
  const alone = useMemo(() => leftAlone(graph, chosen), [graph, chosen]);
  const gone = useMemo(() => new Set(withAlone ? [...ids, ...alone] : ids), [ids, alone, withAlone]);
  // the page may draw anew under the window: the same ones are the same question
  const shut = families?.map((x) => x.id).join("\n") ?? "", facts_ = facts?.map((x) => x.id).join("\n") ?? "";
  const cut = useMemo(() => (homeId ? cutOff(graph, gone, homeId, new Set(shut.split("\n"))) - (withAlone ? 0 : alone.length) : 0), [graph, gone, homeId, alone, withAlone, shut]);
  const command = useMemo<EditCommand>(() => ({ cmd: "bulk.remove", people: [...gone], records, what, ...(shut && { families: shut.split("\n") }), ...(facts_ && { facts: facts_.split("\n") }) }), [gone, records, what, shut, facts_]);
  const { sum, error } = usePreview(command);
  const list = [...gone].map((id) => graph.persons.get(id)).filter((p) => !!p);
  const named = families ?? facts ?? [];
  // those that are named above are not counted again
  const also = sum ? (Object.entries(sum.removed) as [Collection, number][]).map(([c, n]): [Collection, number] => [c, n - (c === "families" ? families?.length ?? 0 : c === "events" ? facts?.length ?? 0 : 0)]).filter(([c, n]) => c !== "persons" && n > 0) : [];
  const remove = async () => {
    if (!sum) throw new Error(error ?? t("Still working out what goes. Try again in a moment."));
    await api.edit(command);
    onDone?.();
  };
  return (
    <Dialog title={title} onClose={onClose} onSave={remove} saveLabel={gone.size ? t("Remove {people}", { people: people(gone.size) }) : t("Remove")} saveDanger>
      {homeId && gone.has(homeId) && <p className="error rm-warn">{t("This includes the home person.")}</p>}
      {list.length > 0 && (
        <div className="rm-names">
          {list.slice(0, all ? 500 : NAMES).map((p) => <span key={p.id}>{displayName(p)} <span className="muted small">{years(p)}</span></span>)}
          {!all && list.length > NAMES && <button type="button" className="link" onClick={() => setAll(true)}>{tn(list.length - NAMES, "and {n} more", "and {n} more")}</button>}
          {all && list.length > 500 && <span className="muted">{tn(list.length - 500, "and {n} more", "and {n} more")}</span>}
        </div>
      )}
      {named.length > 0 && (
        <div className="rm-names">
          {named.slice(0, all ? 500 : NAMES).map((x) => <span key={x.id}>{x.name} <span className="muted small">{x.about}</span></span>)}
          {!all && named.length > NAMES && <button type="button" className="link" onClick={() => setAll(true)}>{tn(named.length - NAMES, "and {n} more", "and {n} more")}</button>}
          {all && named.length > 500 && <span className="muted">{tn(named.length - 500, "and {n} more", "and {n} more")}</span>}
        </div>
      )}
      {!!families?.length && <p>{t("The people stay in the tree. They are no longer linked as partners, or as parents and children.")}</p>}
      {named.some((x) => x.shared) && <p>{t("A fact that several people share goes for all of them.")}</p>}
      {alone.length > 0 && (
        <label className="rm-check"><input type="checkbox" checked={withAlone} onChange={(e) => setWithAlone(e.target.checked)} />
          <span>{t("Also remove {people} who would be left linked to no one", { people: people(alone.length) })}{" "}<span className="muted small">{t("(often their partners)")}</span></span></label>
      )}
      {error ? <p className="error" role="alert">{error}</p> : !sum ? <p className="muted">{t("Working out what goes…")}</p> : (
        <>
          {also.length > 0 && <p>{gone.size || named.length ? t("With them go") : t("This removes")}: {also.map(([c, n]) => count(n, c)).join(", ")}.</p>}
          {sum.photosLeft > 0 && <p>{t("{count} would be linked to no one. They stay in the tree, and so do places and sources.", { count: count(sum.photosLeft, "media") })}</p>}
          {cut > 0 && <p>{t("{cut} who stay would no longer be connected to the home person. They show under People not connected afterwards.", { cut: people(cut) })}</p>}
        </>
      )}
      <p className="muted small">{t("One change: a single undo (Ctrl+Z) brings it all back.")}</p>
    </Dialog>
  );
}

interface PageProps { graph: FamilyGraph; homeId?: string; onClose: () => void; onPerson: (id: string) => void }

function Who({ graph, id, onPerson }: { graph: FamilyGraph; id: string; onPerson: (id: string) => void }) {
  const p = graph.persons.get(id);
  return p ? (
    <button className="dp-person link" onClick={() => onPerson(id)}>
      <Avatar person={p} size={32} />
      <span><strong>{displayName(p)}</strong><span className="muted small"> {years(p) || t("no dates")}</span></span>
    </button>
  ) : null;
}

// ---------------------------------------------------------------- disconnected people

export function DisconnectedPage({ graph, homeId, onClose, onPerson }: PageProps) {
  const [ticked, setTicked] = useState(new Set<string>());
  const [removing, setRemoving] = useState<string[]>();
  const [shown, setShown] = useState(100);
  const { main, groups } = useMemo(() => {
    const all = peopleGroups(graph);
    const main = (homeId && all.find((g) => g.includes(homeId))) || all[0];
    return { main, groups: all.filter((g) => g !== main) };
  }, [graph, homeId]);
  useEffect(() => setTicked(new Set()), [graph]);
  const chosen = groups.filter((g) => ticked.has(g[0]!));
  const span = (g: string[]) => {
    const ys = g.flatMap((id) => { const p = graph.persons.get(id)!; return [p.birth, p.death]; }).flatMap((s) => s.match(/\d{3,4}/g) ?? []).map(Number);
    return ys.length ? `${Math.min(...ys)}–${Math.max(...ys)}` : t("no dates");
  };
  return (
    <ToolPage name="disc-page" label={t("People not connected")} onClose={onClose}>
      <p className="muted">
        {homeId ? t("{people} are connected to the home person. These are not: open one to link it to the tree, or remove it.", { people: people(main?.length ?? 0) }) : t("{people} are connected to the biggest group. These are not: open one to link it to the tree, or remove it.", { people: people(main?.length ?? 0) })}
      </p>
      {!groups.length ? <p>{t("Everyone is connected.")}</p> : (
        <>
          <div className="cl-bar">
            <label className="rm-check"><input type="checkbox" checked={chosen.length === groups.length} onChange={(e) => setTicked(new Set(e.target.checked ? groups.map((g) => g[0]!) : []))} />{" "}{t("All {n} groups", { n: groups.length })}</label>
            <button className="danger" disabled={!chosen.length} onClick={() => setRemoving(chosen.flat())}>{t("Remove ticked…")}</button>
          </div>
          <ul className="ck-list">
            {groups.slice(0, shown).map((g) => (
              <li key={g[0]}>
                <input type="checkbox" aria-label={t("Tick this group")} checked={ticked.has(g[0]!)}
                  onChange={(e) => { const n = new Set(ticked); if (e.target.checked) n.add(g[0]!); else n.delete(g[0]!); setTicked(n); }} />
                <div className="ck-main">
                  <div className="ck-people">{g.slice(0, 3).map((id) => <Who key={id} graph={graph} id={id} onPerson={onPerson} />)}</div>
                  <div className="small muted">{people(g.length)} · {span(g)}</div>
                </div>
              </li>
            ))}
          </ul>
          {groups.length > shown && <button className="more" onClick={() => setShown(shown + 200)}>{tn(groups.length - shown, "Show more ({n} left)", "Show more ({n} left)")}</button>}
        </>
      )}
      {removing && <RemoveMany graph={graph} homeId={homeId} ids={removing} what={t("not connected to the tree")} title={t("Remove {people}?", { people: people(removing.length) })} onClose={() => setRemoving(undefined)} />}
    </ToolPage>
  );
}

// ---------------------------------------------------------------- remove a branch

const BRANCHES: [BranchKind, Marked, Marked][] = [
  ["descendants", msg("All descendants"), msg("children, grandchildren and so on")],
  ["ancestors", msg("All ancestors"), msg("parents, grandparents and so on")],
  ["group", msg("Everyone connected"), msg("the whole group they belong to")],
];

export function BranchPage({ graph, homeId, startId, onClose, onPerson }: PageProps & { startId?: string }) {
  const [id, setId] = useState(startId);
  const [kind, setKind] = useState<BranchKind>("descendants");
  const [self, setSelf] = useState(false);
  const [removing, setRemoving] = useState(false);
  const person = id ? graph.persons.get(id) : undefined;
  const branches = useMemo(() => (person ? new Map(BRANCHES.map(([k]) => [k, branchOf(graph, person.id, k)])) : undefined), [graph, person]);
  const ids = useMemo(() => (branches && id ? [...branches.get(kind)!, ...(self ? [id] : [])] : []), [branches, kind, self, id]);
  return (
    <ToolPage name="branch-page" label={t("Remove a branch")} onClose={onClose}>
      <p className="muted">{t("Pick a person and what goes with them. You see everything that would go before anything is removed. For people here and there, Ctrl-click them in the tree instead.")}</p>
      <div className="br-form">
        {person ? (
          <div className="cl-bar"><Who graph={graph} id={person.id} onPerson={onPerson} /><button onClick={() => setId(undefined)}>{t("Someone else…")}</button></div>
        ) : <PersonPicker graph={graph} label={t("Starting from")} onPick={setId} />}
        {person && branches && (
          <>
            <fieldset>
              <legend className="field-label">{t("Remove")}</legend>
              {BRANCHES.map(([k, label, hint]) => (
                <label key={k} className="rm-check"><input type="radio" name="branch" checked={kind === k} onChange={() => setKind(k)} />
                  <span>{say(label)} <span className="muted small">{say(hint)}</span></span><span className="br-n">{num(branches.get(k)!.size)}</span></label>
              ))}
            </fieldset>
            <label className="rm-check"><input type="checkbox" checked={self} onChange={(e) => setSelf(e.target.checked)} /> <span>{t("And {name}", { name: displayName(person) })}</span></label>
            <div><button className="danger" disabled={!ids.length} onClick={() => setRemoving(true)}>{t("See what goes ({people})…", { people: people(ids.length) })}</button></div>
          </>
        )}
      </div>
      {removing && person && (
        <RemoveMany graph={graph} homeId={homeId} ids={ids} title={t("Remove {people}?", { people: people(ids.length) })}
          what={(kind === "group" ? t("everyone connected to {name}", { name: displayName(person) }) : kind === "ancestors" ? t("the ancestors of {name}", { name: displayName(person) }) : t("the descendants of {name}", { name: displayName(person) }))} onClose={() => setRemoving(false)} />
      )}
    </ToolPage>
  );
}

// ---------------------------------------------------------------- places that are there twice

export function SamePlacesDialog({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<SamePlaces[]>();
  const [error, setError] = useState<string>();
  const [ticked, setTicked] = useState(new Set<string>());
  const [attempt, setAttempt] = useState(0);
  useEffect(() => onTreeChange(() => setAttempt((x) => x + 1)), []);
  useEffect(() => {
    api.samePlaces().then((l) => { setList(l); setTicked(new Set(l.filter((g) => g.sure).map((g) => g.places[0]!.id))); }).catch((e) => setError(errorText(e)));
  }, [attempt]);
  const command = useMemo<EditCommand | undefined>(() => {
    const groups = (list ?? []).filter((g) => ticked.has(g.places[0]!.id)).map((g) => ({ keepId: g.places[0]!.id, mergeIds: g.places.slice(1).map((p) => p.id) }));
    return groups.length ? { cmd: "places.mergeSame", groups } : undefined;
  }, [list, ticked]);
  const { sum, error: refused } = usePreview(command);
  const n = sum?.removed.places ?? 0;
  const section = (sure: boolean, title: string, hint: string) => {
    const gs = (list ?? []).filter((g) => g.sure === sure);
    const keys = gs.map((g) => g.places[0]!.id);
    return gs.length > 0 && (
      <section>
        <label className="rm-check"><input type="checkbox" checked={keys.every((k) => ticked.has(k))}
          onChange={(e) => { const t = new Set(ticked); for (const k of keys) if (e.target.checked) t.add(k); else t.delete(k); setTicked(t); }} />
          <strong>{title} ({num(gs.length)})</strong></label>
        <p className="muted small">{hint}</p>
        <ul className="sp-same">
          {gs.map((g) => (
            <li key={g.places[0]!.id}>
              <label className="rm-check"><input type="checkbox" checked={ticked.has(g.places[0]!.id)}
                onChange={(e) => { const t = new Set(ticked); if (e.target.checked) t.add(g.places[0]!.id); else t.delete(g.places[0]!.id); setTicked(t); }} />
                <span>{g.places.map((p, i) => <span key={p.id} className="sp-line"><span className="muted small">{i ? t("merge") : t("keep")}</span> {p.chain} <span className="muted small">{count(p.facts, "events")}</span></span>)}</span></label>
            </li>
          ))}
        </ul>
      </section>
    );
  };
  return (
    <Dialog title={t("Merge places that are the same")} wide onClose={onClose} saveLabel={n ? t("Merge {n}", { n: count(n, "places") }) : t("Merge")}
      onSave={async () => { if (!command) throw new Error(t("Tick the places to merge first.")); await api.edit(command); }}>
      {error || refused ? <p className="error" role="alert">{error ?? refused}</p> : null}
      {!list ? !error && <div className="spinner" /> : !list.length ? <p>{t("No doubled places found.")}</p> : (
        <>
          {section(true, t("The same"), t("Same name and kind, in the same place."))}
          {section(false, t("Probably the same"), t("Same name, but one is written with fewer levels and fits only the other. Look them over and tick the right ones: a farm and a parish can share a name."))}
          <p className="muted small">{t("The facts move to the place that is kept, and another spelling stays as an alternative name. The same places inside them are merged too. One undo brings it all back.")}</p>
        </>
      )}
    </Dialog>
  );
}
