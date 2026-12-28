// All the trees: the menu on the tree's name, the page to manage them, a new
// tree, and the start page for when there is none to show.

import { locale } from "./words";
import { AccountMenu } from "./Login";
import { may, who } from "./me";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { listOf, ago, t, tn, type Sex } from "@atavus/model";
import { api, errorText, trees, type RemovedTree, type TreeDetails, type TreeRow, type TreeStakes } from "./api";
import { leaveMessage, size } from "./Backups";
import { ToolPage } from "./Menus";
import { ImportPanel } from "./Import";
import { DateField, Dialog, Field } from "./editors";
import { addressOf, isHere, lastTree } from "./tree-address";

const people = (n: number) => tn(n, "{n} person", "{n} people");
/** "today", "yesterday", "3 days ago", or the date. */
function timeAgo(at: string): string {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), d = new Date(at), n = Math.round((day(new Date()) - day(d)) / 86_400_000);
  return n <= 0 ? t("today") : n < 2 ? t("yesterday") : n < 7 ? tn(n, "{n} day ago", "{n} days ago") : d.toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });
}
const go = (id: string, message?: string) => { if (message) leaveMessage(message); location.href = addressOf(id); return new Promise<void>(() => {}); /* until the page is gone */ };
/** Shown in the menu from this many. */
const SEARCH_FROM = 10;

// ---------------------------------------------------------------- the menu on the tree's name

export function TreeMenu({ name, count, onNew, onImport, onManage }: { name: string; count: number; onNew: () => void; onImport: () => void; onManage: () => void }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState<TreeRow[]>();
  const [error, setError] = useState<string>();
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    setQ(""); setError(undefined);
    trees.list().then(setAll).catch((e) => setError(errorText(e)));
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopImmediatePropagation(); setOpen(false); button.current?.focus(); return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const items = [...ref.current!.querySelectorAll<HTMLElement>(".menu-item")], i = items.indexOf(document.activeElement as HTMLElement);
      items[(i + (e.key === "ArrowDown" ? 1 : i < 0 ? 0 : -1) + items.length) % items.length]?.focus();
    };
    addEventListener("mousedown", down);
    addEventListener("keydown", key, true);
    return () => { removeEventListener("mousedown", down); removeEventListener("keydown", key, true); };
  }, [open]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), rows = all?.filter((t) => words.every((w) => t.name.toLowerCase().includes(w)));
  const item = (label: string, act: () => void) => <button role="menuitem" className="menu-item" onClick={() => { setOpen(false); act(); }}><span className="menu-label">{label}</span></button>;
  return (
    <div className="title menu-wrap" ref={ref}>
      <button ref={button} className={`tr-open${open ? " on" : ""}`} aria-haspopup="menu" aria-expanded={open} title={t("{name}: switch to another tree", { name })} onClick={() => setOpen(!open)}>
        <span className="tr-name"><strong>{name}</strong><span aria-hidden>▾</span></span>
        <span className="muted">{people(count)}</span>
      </button>
      {open && (
        <div className="menu-panel tr-panel" role="menu" aria-label={t("Trees")}>
          <div className="menu-group">
            <div className="menu-title">{t("Your trees")}</div>
            {(all?.length ?? 0) > SEARCH_FROM && <input className="tr-find" type="search" autoFocus placeholder={t("Find a tree")} aria-label={t("Find a tree")} value={q} onChange={(e) => setQ(e.target.value)} />}
            {error ? <p className="error small">{error}</p> : !rows && <p className="muted small tr-wait">{t("Loading…")}</p>}
            <div className="tr-rows">
              {rows?.map((x) => (
                // a link, so that it can be opened in another tab as any other
                <a key={x.id} role="menuitem" className="menu-item" href={addressOf(x.id)} aria-current={isHere(x.id) || undefined} onClick={(e) => { if (isHere(x.id) && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); setOpen(false); } }}>
                  <span className="menu-label"><span className="tr-tick" aria-hidden>{isHere(x.id) ? "✓" : ""}</span>{x.name}</span>
                  <span className="muted small tr-about">{x.problem ? <span className="warn">{t("Can't be opened")}</span> : people(x.people)}{x.openedAt && !isHere(x.id) && ` · ${t("opened {when}", { when: timeAgo(x.openedAt) })}`}{x.worry && <span className="warn"> · {t("second copy not working")}</span>}</span>
                </a>
              ))}
              {rows && !rows.length && <p className="muted small tr-wait">{t("No tree with that name.")}</p>}
            </div>
          </div>
          {may.own && !may.phone && <div className="menu-group">{item(t("New tree…"), onNew)}{item(t("Import a file…"), onImport)}{item(t("Manage trees…"), onManage)}</div>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- a new tree

interface First { given: string; surname: string; sex: Sex; birthDate: string; deceased: boolean }
const NOBODY: First = { given: "", surname: "", sex: "U", birthDate: "", deceased: false };
const asPerson = (p: First) => {
  if (!p.given.trim() && !p.surname.trim()) throw new Error(t("Give the first person a first or last name."));
  return { given: p.given, surname: p.surname, sex: p.sex, birthDate: p.birthDate || undefined, ...(p.deceased ? { living: false } : {}) };
};
function FirstPerson({ value: p, onChange, autoFocus }: { value: First; onChange: (p: First) => void; autoFocus?: boolean }) {
  return (
    <>
      <div className="qe-grid">
        <Field label={t("Given names")}><input data-autofocus={autoFocus || undefined} value={p.given} onChange={(e) => onChange({ ...p, given: e.target.value })} /></Field>
        <Field label={t("Sex")}>
          <select value={p.sex} onChange={(e) => onChange({ ...p, sex: e.target.value as Sex })}>
            <option value="U">{t("Unknown")}</option><option value="F">{t("Female")}</option><option value="M">{t("Male")}</option><option value="X">{t("Other")}</option>
          </select>
        </Field>
      </div>
      <Field label={t("Surname")}><input value={p.surname} onChange={(e) => onChange({ ...p, surname: e.target.value })} /></Field>
      <div className="qe-grid two">
        <DateField label={t("Birth date (optional)")} value={p.birthDate} onChange={(birthDate) => onChange({ ...p, birthDate })} />
        <div className="seg small" role="radiogroup" aria-label={t("Living or deceased")}>
          <button type="button" role="radio" aria-checked={!p.deceased} className={!p.deceased ? "on" : ""} onClick={() => onChange({ ...p, deceased: false })}>{t("Living")}</button>
          <button type="button" role="radio" aria-checked={p.deceased} className={p.deceased ? "on" : ""} onClick={() => onChange({ ...p, deceased: true })}>{t("Deceased")}</button>
        </div>
      </div>
    </>
  );
}

export function NewTreeDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [person, setPerson] = useState(NOBODY);
  return (
    <Dialog title={t("New tree")} saveLabel={t("Make the tree")} onClose={onClose} onSave={async () => {
      if (!name.trim()) throw new Error(t("Give the tree a name."));
      await go((await trees.create(name, asPerson(person))).id);
    }}>
      <Field label={t("Name of the tree")}><input data-autofocus value={name} maxLength={200} placeholder={t("My family")} onChange={(e) => setName(e.target.value)} /></Field>
      <h3 className="tr-sub">{t("The first person")}</h3>
      <p className="muted">{t("Yourself, or whoever the tree is about. Parents, partners and children are added from there.")}</p>
      <FirstPerson value={person} onChange={setPerson} />
    </Dialog>
  );
}

// ---------------------------------------------------------------- when there is no tree to show

/** The name of the program, on the pages before a tree. */
export const Brand = () => <p className="brand"><img src="/icon.svg" alt="" width="28" height="28" />{t("Atavus")}</p>;
const Splash = ({ children }: { children: ReactNode }) => <div className="tr-start"><div className="tr-card"><Brand />{children}</div></div>;

/** At the start address: on to the tree used last, or a page to begin from. `error`: why the tree asked for can't be shown. */
export function StartPage({ error }: { error?: string }) {
  const [all, setAll] = useState<TreeRow[]>(), [removed, setRemoved] = useState<RemovedTree[]>([]);
  const [failed, setFailed] = useState<string>(), [making, setMaking] = useState(false), [importing, setImporting] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => {
    trees.list().then((list) => {
      const good = list.filter((t) => !t.problem), last = lastTree(), to = good.find((t) => t.id === last) ?? good[0];
      if (!error && to) { location.replace(addressOf(to.id) + location.hash); return; }
      setAll(list);
      if (may.own) void trees.removed().then(setRemoved).catch(() => {});
    }).catch(() => setFailed(t("The server doesn't answer. Is it running?")));
  }, [error]);
  const act = async (fn: () => Promise<{ id: string }>) => { setBusy(true); setFailed(undefined); try { await go((await fn()).id); } catch (e) { setFailed(errorText(e)); setBusy(false); } };
  if (!all) return failed ? <Splash><h1>{t("Can't load the trees")}</h1><p>{failed}</p><div><button className="primary" onClick={() => location.reload()}>{t("Try again")}</button></div></Splash> : <div className="splash"><div className="spinner" />{t("Loading…")}</div>;
  if (importing) return <Splash><div><button onClick={() => { setImporting(false); void trees.list().then(setAll).catch(() => {}); }}>{t("‹ Back")}</button></div><h1>{t("Import a file")}</h1><ImportPanel /></Splash>;
  return (
    <Splash>
      <h1>{error ? t("This tree can't be shown") : may.own ? t("Start your family tree") : t("No tree for you yet")}</h1>
      {error ? <p>{error}</p> : <p>{!may.own ? t("You are signed in, but you have not been given a family tree to look at. Ask the owner.") : who.login ? t("Everything stays on this server. You can have as many trees as you like.") : t("Everything stays on this computer. You can have as many trees as you like.")}</p>}
      {all.length > 0 && (
        <ul className="tr-pick">{all.map((x) => <li key={x.id}><a href={addressOf(x.id)}><strong>{x.name}</strong> <span className="muted small">{x.problem ? t("Can't be opened") : people(x.people)}</span></a>{x.problem && <span className="small warn">{x.problem}</span>}</li>)}</ul>
      )}
      {may.own && <div className="tr-acts">
        <button className="primary" disabled={busy} onClick={() => setMaking(true)}>{t("New tree…")}</button>
        <button disabled={busy} onClick={() => setImporting(true)}>{t("Import a file…")}</button>
        <button disabled={busy} onClick={() => void act(trees.example)}>{t("Look at an example")}</button>
      </div>}
      {who.user && <div className="tr-acts"><AccountMenu /></div>}
      {removed.length > 0 && !all.length && (
        <><h2>{t("Removed trees")}</h2>
          <ul className="tr-pick">{removed.map((x) => <li key={x.file}><span><strong>{x.name}</strong> <span className="muted small">{people(x.people)}</span></span><button disabled={busy} onClick={() => void act(() => trees.putBack(x.file))}>{t("Put back")}</button></li>)}</ul></>
      )}
      {failed && <p className="error" role="alert">{failed}</p>}
      {making && <NewTreeDialog onClose={() => setMaking(false)} />}
    </Splash>
  );
}

/** A tree with nobody in it. */
export function EmptyTree({ name }: { name: string }) {
  const [person, setPerson] = useState(NOBODY), [error, setError] = useState<string>(), [busy, setBusy] = useState(false), [others, setOthers] = useState<TreeRow[]>([]);
  useEffect(() => { trees.list().then((l) => setOthers(l.filter((t) => !isHere(t.id) && !t.problem))).catch(() => {}); }, []);
  const add = async () => { setBusy(true); setError(undefined); try { await api.edit({ cmd: "person.add", person: asPerson(person) }); location.reload(); } catch (e) { setError(errorText(e)); setBusy(false); } };
  return (
    <Splash>
      <h1>{name}</h1>
      <p>{may.edit ? t("There is nobody in this tree yet. Who is the first?") : t("There is nobody in this tree yet.")}</p>
      {may.edit && <form onSubmit={(e) => { e.preventDefault(); if (!busy) void add(); }}>
        <FirstPerson value={person} onChange={setPerson} />
        {error && <p className="error" role="alert">{error}</p>}
        <div className="tr-acts"><button type="submit" className="primary" disabled={busy}>{t("Add this person")}</button><button type="button" onClick={() => void api.undo().then(() => location.reload()).catch(() => setError(t("There is nothing to undo.")))}>{t("Undo the last change")}</button></div>
      </form>}
      {who.user && <div className="tr-acts"><AccountMenu /></div>}
      {others.length > 0 && <p className="small">{t("Other trees:")}{" "}{others.slice(0, 5).map((t, i) => <span key={t.id}>{i ? ", " : ""}<a href={addressOf(t.id)}>{t.name}</a></span>)}</p>}
    </Splash>
  );
}

// ---------------------------------------------------------------- managing them

type Asking = { do: "rename" | "copy" | "remove"; t: TreeRow } | { do: "delete"; r: RemovedTree } | { do: "new" | "move" };

export function TreesPage({ onClose, onExport, onImport, onReport, onRenamed }: { onClose: () => void; onExport: () => void; onImport: () => void; /** How the import of the open tree went. */ onReport: () => void; onRenamed: () => void }) {
  const [all, setAll] = useState<TreeRow[]>(), [removed, setRemoved] = useState<RemovedTree[]>([]), [more, setMore] = useState<Record<string, TreeDetails>>({});
  const [error, setError] = useState<string>(), [asking, setAsking] = useState<Asking>(), [said, setSaid] = useState<string>();
  const load = useCallback(async () => {
    try {
      const [l, r] = await Promise.all([trees.list(), trees.removed()]);
      setAll(l); setRemoved(r); setError(undefined);
      // the open tree first, then the order of the list; sizes one by one, as they take a moment
      for (const t of [...l].sort((a, b) => Number(isHere(b.id)) - Number(isHere(a.id)))) if (!t.problem) await trees.details(t.id).then((d) => setMore((m) => ({ ...m, [t.id]: d })), () => {});
    } catch (e) { setError(errorText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const close = () => setAsking(undefined), [report, setReport] = useState(false);
  useEffect(() => { api.importReport().then((r) => setReport(!!r), () => {}); }, []);
  const [home, setHome] = useState<string | null>(null);
  useEffect(() => { trees.home().then((h) => setHome(h.dir), () => {}); }, []);
  const putBack = async (r: RemovedTree) => { try { await trees.putBack(r.file); setSaid(t("“{name}” is back.", { name: r.name })); await load(); } catch (e) { setError(errorText(e)); } };
  return (
    <ToolPage name="bk-page tr-page" label={t("Manage trees")} onClose={onClose}>
      <div className="tr-acts"><button className="primary" onClick={() => setAsking({ do: "new" })}>{t("New tree…")}</button><button onClick={onImport}>{t("Import a file…")}</button></div>
      {error && <p className="error" role="alert">{error}</p>}
      {said && <p role="status">{said}</p>}
      {!all && !error && <div className="spinner" />}
      <ul className="ck-list">
        {all?.map((x) => {
          const d = more[x.id], here = isHere(x.id);
          return (
            <li key={x.id}>
              <div className="ck-main">
                <div>{here ? <strong>{x.name}</strong> : <a href={addressOf(x.id)}><strong>{x.name}</strong></a>}{here && <span className="muted small">{t("· open now")}</span>}</div>
                {x.problem ? <div className="small warn">{t("Can't be opened: {problem}", { problem: x.problem })}</div>
                  : <div className="small muted">{people(x.people)}{d && ` · ${tn(d.media, "{n} photo or document", "{n} photos and documents")} · ${size(d.bytes)}`}</div>}
                <div className="small muted">{[x.changedAt && t("Changed {ago}", { ago: timeAgo(x.changedAt) }), !here && x.openedAt && t("opened {ago}", { ago: timeAgo(x.openedAt) }), d && (d.backupAt ? t("last backup {ago}", { ago: timeAgo(d.backupAt) }) : t("no backup yet"))].filter(Boolean).join(" · ")}</div>
                {x.worry && <div className="small warn">{ago(x.worry)}</div>}
              </div>
              <div className="dp-acts">
                {!x.problem && <>
                  {here && report && <button onClick={onReport}>{t("Import report")}</button>}
                  <button onClick={() => setAsking({ do: "rename", t: x })}>{t("Rename…")}</button>
                  <button onClick={() => setAsking({ do: "copy", t: x })}>{t("Copy…")}</button>
                  {here ? <button onClick={onExport}>{t("Export…")}</button> : <a className="bk-dl" href={`${addressOf(x.id)}#do=export`}>{t("Export…")}</a>}
                </>}
                <button className="danger-quiet" onClick={() => setAsking({ do: "remove", t: x })}>{t("Remove…")}</button>
              </div>
            </li>
          );
        })}
      </ul>
      {removed.length > 0 && <>
        <h3 className="bk-head">{t("Removed trees")}</h3>
        <p className="muted small">{t("Kept until you delete them, with their photos and backups.")}</p>
        <ul className="ck-list">
          {removed.map((r) => (
            <li key={r.file}>
              <div className="ck-main"><div><strong>{r.name}</strong></div><div className="small muted">{people(r.people)}{r.changedAt && ` · ${t("changed {ago}", { ago: timeAgo(r.changedAt) })}`}{r.at && ` · ${t("removed {ago}", { ago: timeAgo(r.at) })}`}</div></div>
              <div className="dp-acts"><button onClick={() => void putBack(r)}>{t("Put back")}</button><button className="danger-quiet" onClick={() => setAsking({ do: "delete", r })}>{t("Delete for good…")}</button></div>
            </li>
          ))}
        </ul>
      </>}
      {home && <>
        <h3 className="bk-head">{t("Where your trees are")}</h3>
        <div className="set-row"><div><strong className="bk-path">{home}</strong><span className="muted small">{t("All your trees, with their photos and backups. The folder stays when you replace or remove the program.")}</span></div>
          <div className="set-has"><button onClick={() => setAsking({ do: "move" })}>{t("Move…")}</button></div></div>
      </>}
      {asking?.do === "move" && (
        <Dialog title={t("Move your trees to another folder")} saveLabel={t("Close and choose")} onClose={close} onSave={async () => { await trees.moveHome(); await new Promise(() => {}); }}>
          <p>{t("Atavus closes, and asks which folder you want. Everything is moved there, and Atavus opens again. If you cancel, nothing is moved.")}</p>
        </Dialog>
      )}
      {asking?.do === "new" && <NewTreeDialog onClose={close} />}
      {asking?.do === "rename" && <NameDialog title={t("Rename the tree")} save={t("Rename")} start={asking.t.name} onClose={close} onSave={async (n) => { await trees.rename(asking.t.id, n); if (isHere(asking.t.id)) onRenamed(); await load(); }} />}
      {asking?.do === "copy" && (
        <NameDialog title={t("Copy “{name}”", { name: asking.t.name })} save={t("Make a copy")} start={t("{name} (copy)", { name: asking.t.name })} onClose={close} onSave={async (n) => { await trees.copy(asking.t.id, n); setSaid(t("“{name}” is made.", { name: n.trim() })); void load(); }}>
          <p>{t("Everything goes along: people, photos, sources, settings and the history of changes. After that the two trees have nothing to do with each other.")}</p>
          <p className="muted small">{t("With many photos this takes a moment.")}</p>
        </NameDialog>
      )}
      {asking?.do === "remove" && (
        <GoneDialog title={t("Remove “{name}”?", { name: asking.t.name })} save={t("Remove")} look={() => trees.stakes(asking.t.id)} onClose={close} onSave={async () => {
          await trees.remove(asking.t.id);
          if (isHere(asking.t.id)) { leaveMessage(t("“{name}” was removed. You can put it back under Manage trees.", { name: asking.t.name })); location.href = "/"; await new Promise(() => {}); }
          setSaid(t("“{name}” was removed.", { name: asking.t.name })); void load();
        }}>
          <p>{t("The tree is put aside, with its photos and backups. Nothing is deleted: you can put it back from this page.")}</p>
        </GoneDialog>
      )}
      {asking?.do === "delete" && (
        <GoneDialog title={t("Delete “{name}” for good?", { name: asking.r.name })} save={t("Delete for good")} forGood look={() => trees.stakesOfRemoved(asking.r.file)} onClose={close} onSave={async () => { await trees.deleteForGood(asking.r.file); setSaid(t("“{name}” is deleted.", { name: asking.r.name })); void load(); }}>
          <p>{t("The tree, its photos and the backups kept with it are deleted.")}{" "}<strong>{t("This can't be undone.")}</strong></p>
        </GoneDialog>
      )}
    </ToolPage>
  );
}

/**
 * Before a tree goes: what is in it, what another tree much like it lacks, and
 * whether there is a copy. Two trees can have nearly the same name.
 */
function GoneDialog({ title, save, forGood, look, onSave, onClose, children }: { title: string; save: string; forGood?: boolean; look: () => Promise<TreeStakes>; onSave: () => Promise<void>; onClose: () => void; children: ReactNode }) {
  const [s, setS] = useState<TreeStakes | null>(), [sure, setSure] = useState(false), first = useRef(look);
  useEffect(() => { first.current().then(setS, () => setS(null)); }, []);
  const only = s?.like?.onlyHere, missing = only && listOf([only.people > 0 && people(only.people), only.changes > 0 && tn(only.changes, "{n} change", "{n} changes")].filter((x) => x !== false));
  const last = !!s?.copy?.latest || (!!only && !missing && !only.records), ask = !!forGood && s !== undefined && !last;
  return (
    <Dialog title={title} saveLabel={save} saveDanger onClose={onClose} onSave={async () => {
      if (s === undefined) throw new Error(t("Wait a moment: the tree is being looked at."));
      if (ask && !sure) throw new Error(t("Tick the box first, if you are sure."));
      await onSave();
    }}>
      {children}
      {s === undefined ? <p className="muted">{t("Looking at what is in it…")}</p> : !s ? <p className="warn">{t("What is in this tree can't be read.")}</p> : <dl className="tr-stakes">
        <dt>{t("In it")}</dt><dd>{people(s.people)}, {tn(s.media, "{n} photo or document", "{n} photos and documents")}</dd>
        <dt>{t("Last changed")}</dt><dd>{s.changedAt ? new Date(s.changedAt).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" }) : t("never")}</dd>
        {s.like && <><dt>{t("Much like")}</dt><dd>{s.like.changedAt ? t("“{name}”, which stays: {people}, changed {ago}.", { name: s.like.name, people: people(s.like.people), ago: timeAgo(s.like.changedAt) }) : t("“{name}”, which stays: {people}.", { name: s.like.name, people: people(s.like.people) })}{" "}
          {missing ? <strong className="warn">{forGood ? tn(only!.people + only!.changes, "{missing} is only in the tree you are about to delete.", "{missing} are only in the tree you are about to delete.", { missing }) : tn(only!.people + only!.changes, "{missing} is only in the tree you are about to remove.", "{missing} are only in the tree you are about to remove.", { missing })}</strong> : only!.records ? <strong className="warn">{tn(only!.records, "It has the same people, but {n} record isn't the same there.", "It has the same people, but {n} records aren't the same there.")}</strong> : t("It has everything that is in this one.")}</dd></>}
        <dt>{t("Other copy")}</dt><dd>{s.copy ? <>{t("In its backup folder, from {ago}", { ago: timeAgo(s.copy.at) })}{s.copy.latest ? t(", with everything in it") : <strong className="warn">{t(". Later changes are not in it")}</strong>}.</> : s.elsewhere ? t("You said it is backed up some other way.") : <strong className="warn">{t("None found in a second backup folder.")}</strong>}</dd>
      </dl>}
      {ask && <label className="check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />{" "}{(s?.copy) ? t("I know that the latest changes may be lost") : t("I know that this may be the only copy")}</label>}
    </Dialog>
  );
}

function NameDialog({ title, save, start, onSave, onClose, children }: { title: string; save: string; start: string; onSave: (name: string) => Promise<void>; onClose: () => void; children?: ReactNode }) {
  const [name, setName] = useState(start);
  return (
    <Dialog title={title} saveLabel={save} onClose={onClose} onSave={() => onSave(name)}>
      <Field label={t("Name")}><input value={name} required maxLength={200} onChange={(e) => setName(e.target.value)} /></Field>
      {children}
    </Dialog>
  );
}
