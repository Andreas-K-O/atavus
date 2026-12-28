// A file that was read for this tree, beside it: who of the file is here
// already, who may be, who is new, and what differs. The answers are kept with
// the file. Bring in puts it into the tree, as one change.

import { useEffect, useMemo, useRef, useState } from "react";
import { count as n, say, type Marked, t, tn, msg, displayName, FINDING_KINDS, nameMatcher, pairKey, years, type AsideAnswer, type AsideCompare, type AsideDiffers, type AsideKin, type BringReport, type Choice, type FactRow, type FamilyGraph } from "@atavus/model";
import { api, errorText, imports, onTreeChange, type AsideChecks, type AsideFile } from "./api";
import { Avatar } from "./Avatar";
import { Dialog } from "./editors";
import { Panel } from "./Media";
import { PageBar } from "./Menus";
import { here } from "./tree-address";
import { MergeDialog } from "./Merge";
import { PersonPicker } from "./Relatives";
import { dayOf, RememberedDialog } from "./Remembered";
import { sortRows, Table, type Column, type Sort } from "./Table";

const year = (s: string) => { const m = /\d{3,4}/.exec(s); return m ? Number(m[0]) : undefined; };
type Tab = "look" | "here" | "new" | "differs" | "said" | "checks";
/** Opening a person leaves the page: come back to the same list. */
let last: { at: string; tab: Tab } | undefined;
interface Pair { id: string; a: string; name: string; years: string; b: string; there: string; thereYears: string; why: string; adds: number; differs: number }
interface New { id: string; name: string; years: string; of: string; group: string }
interface Said { id: string; a: string; b: string; name: string; there: string; same: boolean }

const pairs = (): Column<Pair>[] => [
  { id: "name", label: t("In the file"), width: 170, grow: 2, text: (r) => r.name },
  { id: "years", label: t("Years"), width: 100, text: (r) => r.years, sort: (r) => year(r.years) },
  { id: "there", label: t("In this tree"), width: 170, grow: 2, text: (r) => r.there },
  { id: "thereYears", label: t("Years"), width: 100, text: (r) => r.thereYears, sort: (r) => year(r.thereYears) },
  { id: "why", label: t("Why"), width: 240, grow: 3, text: (r) => r.why },
];
const hereCols = (): Column<Pair>[] => [...pairs(),
  { id: "adds", label: t("Adds"), width: 80, text: (r) => (r.adds ? tn(r.adds, "{n} fact", "{n} facts") : ""), sort: (r) => r.adds || undefined },
  { id: "differs", label: t("Differs"), width: 80, text: (r) => (r.differs ? tn(r.differs, "{n} fact", "{n} facts") : ""), sort: (r) => r.differs || undefined },
];
const fresh = (): Column<New>[] => [
  { id: "name", label: t("Name"), width: 190, grow: 2, text: (r) => r.name },
  { id: "years", label: t("Years"), width: 100, text: (r) => r.years, sort: (r) => year(r.years) },
  { id: "of", label: t("Belongs to"), width: 230, grow: 2, text: (r) => r.of },
  { id: "group", label: t("Connected"), width: 230, grow: 2, text: (r) => r.group },
];
const ABOUT: Record<Tab, Marked> = {
  look: msg("Click someone to see both side by side and say whether they are the same."),
  here: msg("The same person in both. Click someone to compare, or to say that they are not."),
  new: msg("Those ticked will come in. Whoever is left out takes along those who are connected only through them."),
  differs: msg("Your tree stays as it is, unless you choose otherwise."),
  said: msg("What you said about them. Take it back to have them looked at again."),
  checks: msg("Mistakes that came along, and people who may be here twice now. What was here before is not listed."),
};
/** Another tree of this server instead of a file. */
const inIt = (f: { from?: string } | null | undefined) => (f?.from ? t("In the other tree") : t("In the file"));
const named = <R,>(cols: Column<R>[], f: { from?: string } | null | undefined) => cols.map((c) => (c.label === t("In the file") ? { ...c, label: inIt(f) } : c));
const WORDS: Record<Choice, Marked> = { mine: msg("Mine"), theirs: msg("Theirs"), both: msg("Both") };

function Keep({ row, choice, busy, onChoose }: { row: FactRow; choice: Choice; busy: boolean; onChoose: (c: Choice) => void }) {
  return (
    <span className="seg as-keep" role="group" aria-label={t("{what}: which to keep", { what: row.what })} onClick={(e) => e.stopPropagation()}>
      {row.can?.map((c) => <button key={c} type="button" disabled={busy} aria-pressed={c === choice} className={c === choice ? "on" : ""} onClick={() => onChoose(c)}>{say(WORDS[c])}</button>)}
    </span>
  );
}

export function AsidePage({ graph, onClose, onPerson, onImport, onShow }: { graph: FamilyGraph; onClose: () => void; onPerson: (id: string) => void; onImport: () => void; /** These in the People list. */ onShow: (ids: string[]) => void }) {
  const [d, setD] = useState<AsideFile | null>(), [error, setError] = useState<string>(), [picked, setPicked] = useState<Tab>(), [checks, setChecks] = useState<AsideChecks>(), [q, setQ] = useState("");
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<string>(), [open, setOpen] = useState<{ a: string; b?: string; /** The rows after this one. */ queue?: string[] }>();
  const [dropping, setDropping] = useState(false), [remember, setRemember] = useState(true), [kept, setKept] = useState(0), [choosing, setChoosing] = useState(false), [old, setOld] = useState(false), [bringing, setBringing] = useState(false), [done, setDone] = useState<{ report: BringReport; people: string[] }>(), [sorts, setSorts] = useState<Partial<Record<Tab, Sort>>>({}), live = useRef(true);
  useEffect(() => {
    live.current = true;
    const load = () => void api.aside().then((x) => { if (live.current) { setD(x); setError(undefined); } }, (e) => live.current && setError(errorText(e)));
    load();
    const off = onTreeChange(load);
    return () => { live.current = false; off(); };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".dialog")) onClose(); };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose]);

  const checked = !!d?.checked, setTab = (tab: Tab) => { setPicked(tab); if (d) last = { at: d.at, tab }; }, chosen = picked ?? (d && last?.at === d.at ? last.tab : undefined);
  const check = () => { if (checked) void api.asideChecks().then((x) => live.current && setChecks(x), (e) => live.current && setError(errorText(e))); };
  useEffect(check, [d, checked]);
  useEffect(() => { if (d) void api.asideRemembered().then((l) => live.current && setKept(l.length), () => {}); }, [d?.at, choosing]);
  const toCheck = checks ? checks.findings.length + checks.pairs.length : 0;

  const name = (id: string) => { const p = graph.persons.get(id); return p ? displayName(p) : ""; };
  const rows = useMemo(() => {
    const pairs = (l: AsideFile["here"]): Pair[] => l.flatMap(({ a, b, reasons, adds = 0, differs = 0 }) => {
      const p = graph.persons.get(b);
      return p ? [{ id: `${a.id} ${b}`, a: a.id, name: a.name, years: a.years, b, there: displayName(p), thereYears: years(p), why: reasons.join(", "), adds, differs }] : [];
    });
    return d && {
      look: pairs(d.look), here: pairs(d.here), differs: d.differs,
      new: d.fresh.map((p): New => ({ id: p.id, name: p.name, years: p.years, of: p.of ?? "", group: p.why === "parent" ? (p.through === p.name ? t("another parent than here: see Differs") : t("only through {through}, another parent than here", { through: p.through ?? "" })) : p.through ? (p.why === "look" ? t("only through {through}, who may be here: answer that first", { through: p.through }) : t("only through {through}, who is left out", { through: p.through })) : p.loose ? (p.loose > 1 ? t("to nobody in this tree ({n} together)", { n: n(p.loose) }) : t("to nobody in this tree")) : p.known ? t("to someone in this tree") : (d.from ? t("through others in the other tree") : t("through others in the file")) })),
      said: d.said.map((s): Said => ({ id: `${s.a.id} ${s.b}`, a: s.a.id, b: s.b, name: s.a.name, there: name(s.b) || t("someone no longer here"), same: s.same })),
    };
  }, [d, graph]);
  // what was there last time is set apart, and only shown when asked for
  const before = useMemo(() => new Set([...(d?.fresh ?? []), ...(d?.differs ?? [])].flatMap((x) => (x.before ? [x.id] : []))), [d]), since = (l: { id: string }[] | undefined) => l?.filter((x) => !before.has(x.id)).length ?? 0, freshNow = since(d?.fresh), differsNow = since(d?.differs);
  const ticked = useMemo(() => new Set(d?.fresh.filter((p) => p.comes).map((p) => p.id)), [d]);
  const looks = d ? new Set(d.look.map((p) => p.a.id)).size : 0, loose = d ? d.fresh.filter((p) => p.loose && !p.before).length : 0;
  const tab: Tab = (chosen === "said" && !d?.said.length) || (chosen === "checks" && !checked) ? "here" : chosen ?? (looks ? "look" : freshNow ? "new" : d?.since && differsNow ? "differs" : "here");
  const fits = useMemo(() => (q.trim() ? nameMatcher(q) : undefined), [q]);
  const shown = (r: { id: string }) => old || !before.has(r.id), is = (...names: string[]) => !fits || names.some((x) => fits(x) !== undefined);

  /** Keep an answer. Gives what is on the page then, or nothing when it was refused. */
  const [reading, setReading] = useState(false);
  const readAgain = async () => {
    setReading(true); setError(undefined);
    try {
      const { id } = await imports.fromTree(d!.from!, here());
      for (;;) {
        await new Promise((r) => setTimeout(r, 300));
        const s = await imports.status();
        if (s?.id === id && !s.tree && !s.error && !s.cancelled) continue;
        if (s?.id === id) { void imports.clear(id).catch(() => {}); if (s.error) throw new Error(s.error); }
        break;
      }
      const now = await api.aside();
      if (live.current) { if (now && last) last = { ...last, at: now.at }; setD(now); }
    } catch (e) { if (live.current) setError(errorText(e)); } finally { if (live.current) setReading(false); }
  };
  const answer = async (x: AsideAnswer): Promise<AsideFile | undefined> => {
    setBusy(true); setError(undefined); setSaid(undefined);
    try {
      const next = await api.asideAnswer(d!.at, x);
      if (!live.current) return undefined;
      if (x.do === "same" || x.do === "not") {
        // who was asked about and is not any more, besides this one
        const left = new Set(next.look.map((p) => p.a.id)), here = new Set(next.here.map((p) => p.a.id)), was = new Set([...d!.look.map((p) => p.a.id), ...d!.fresh.map((p) => p.id)]);
        const also = [...was].filter((id) => id !== x.a && !left.has(id) && here.has(id)).length;
        const who = next.here.find((p) => p.a.id === x.a)?.a.name ?? [...d!.look, ...d!.here].find((p) => p.a.id === x.a)?.a.name ?? "";
        setSaid((x.do === "same" ? also ? tn(also, "{who}: the same person. That settled {n} relative too.", "{who}: the same person. That settled {n} relatives too.", { who }) : t("{who}: the same person.", { who }) : also ? tn(also, "{who}: not the same person. That settled {n} relative too.", "{who}: not the same person. That settled {n} relatives too.", { who }) : t("{who}: not the same person.", { who })));
      }
      setD(next);
      return next;
    } catch (e) { setError(errorText(e)); return undefined; } finally { setBusy(false); }
  };
  const next = (queue: string[] | undefined, look: AsideFile["look"]) => {
    const there = new Set(look.map((p) => `${p.a.id} ${p.b}`)), i = queue?.findIndex((id) => there.has(id)) ?? -1;
    if (!queue || i < 0) return setOpen(undefined);
    const [a, b] = queue[i]!.split(" ");
    setOpen({ a: a!, b, queue: queue.slice(i + 1) });
  };

  const DIFFERS: Column<AsideDiffers>[] = [
    { id: "name", label: t("Who"), width: 170, grow: 2, text: (r) => name(r.b) || r.name },
    { id: "what", label: t("What"), width: 120, grow: 1, text: (r) => r.what },
    { id: "theirs", label: inIt(d), width: 200, grow: 3, text: (r) => r.theirs, cell: (r) => <>{r.state === "better" && <span className="as-more" title={t("It says the same as yours, more exactly")}>{t("more exact")}</span>}{r.theirs}</> },
    { id: "mine", label: t("In this tree"), width: 200, grow: 3, text: (r) => r.mine },
    { id: "keep", label: t("Keep"), width: 190, text: (r) => say(WORDS[r.choice]), cell: (r) => <Keep row={r} choice={r.choice} busy={busy} onChoose={(as) => void answer({ do: "choose", ids: [r.id], as })} /> },
  ];
  const SAID: Column<Said>[] = [
    { id: "name", label: inIt(d), width: 170, grow: 2, text: (r) => r.name },
    { id: "there", label: t("In this tree"), width: 170, grow: 2, text: (r) => r.there },
    { id: "same", label: t("You said"), width: 160, grow: 1, text: (r) => (r.same ? t("The same person") : t("Not the same")) },
    { id: "back", label: "", width: 110, text: () => "", cell: (r) => <button className="link" disabled={busy} onClick={(e) => { e.stopPropagation(); void answer({ do: "forget", a: r.a, b: r.b }); }}>{t("Take back")}</button> },
  ];
  const sort = sorts[tab] ?? { col: "" }, more = d?.differs.filter((r) => r.state === "better" && shown(r)) ?? [], taken = more.filter((r) => r.choice === "theirs").length;
  const base = { label: d?.from ? t("People in the other tree") : t("People in the file"), sort, onSort: (s: Sort) => setSorts({ ...sorts, [tab]: s }) };
  const list = () => {
    if (!rows) return null;
    const none = <p className="muted ls-msg">{q.trim() ? t("Nobody with that name.") : (tab === "new" || tab === "differs") && d?.since ? t("Nothing new since last time.") : tab === "look" ? t("Nobody left to look at.") : tab === "differs" ? t("Nothing differs.") : t("Nobody.")}</p>;
    if (tab === "new") {
      const l = sortRows(rows.new.filter((r) => shown(r) && is(r.name)), fresh(), sort);
      const tick = (to: Set<string>) => { const on = [...to].filter((id) => !ticked.has(id)), off = [...ticked].filter((id) => !to.has(id)); if (!busy && (on.length || off.length)) void answer({ do: "tick", ids: on.length ? on : off, on: on.length > 0 }); };
      return l.length ? <Table {...base} key={tab} rows={l} cols={fresh()} onOpen={(r) => setOpen({ a: r.id })} ticked={ticked} onTick={tick} /> : none;
    }
    if (tab === "differs") {
      const l = sortRows(rows.differs.filter((r) => shown(r) && is(r.name, name(r.b))), DIFFERS, sort);
      return l.length ? <Table {...base} key={tab} rows={l} cols={DIFFERS} onOpen={(r) => setOpen({ a: r.a, b: r.b })} /> : none;
    }
    if (tab === "said") {
      const l = sortRows(rows.said.filter((r) => is(r.name, r.there)), SAID, sort);
      return l.length ? <Table {...base} key={tab} rows={l} cols={SAID} onOpen={(r) => graph.persons.has(r.b) && setOpen({ a: r.a, b: r.b })} /> : none;
    }
    if (tab === "checks") return checks ? <Checks c={{ findings: checks.findings.filter((f) => is(...f.people.map(name))), pairs: checks.pairs.filter((p) => is(name(p.a), name(p.b))) }} file={d!} graph={graph} onPerson={onPerson} onChange={check} onMerged={setD} /> : <div className="spinner" />;
    const cols = named(tab === "here" ? hereCols() : pairs(), d), l = sortRows(rows[tab].filter((r) => is(r.name, r.there)), cols, sort);
    return l.length ? <Table {...base} key={tab} rows={l} cols={cols} onOpen={(r) => setOpen({ a: r.a, b: r.b, ...(tab === "look" && { queue: l.slice(l.indexOf(r) + 1).map((x) => x.id) }) })} /> : none;
  };
  const tabs: [Tab, string, number][] = d ? [["look", t("May be here"), looks], ["here", t("Here already"), d.here.length], ["new", t("New"), freshNow], ["differs", t("Differs"), differsNow], ...(d.said.length ? [["said", t("Your answers"), d.said.length] as [Tab, string, number]] : []), ...(checked ? [["checks", t("To check"), toCheck] as [Tab, string, number]] : [])] : [];
  return (
    <div className="page list-page as-page" role="region" aria-label={d?.from ? t("Another tree beside this tree") : t("File beside this tree")}>
      <PageBar title={d ? d.file || t("File beside this tree") : t("File beside this tree")} onClose={onClose}>{d && <>{d.from && <button disabled={reading} title={t("The other tree as it is now. Your answers are kept.")} onClick={() => void readAgain()}>{reading ? t("Reading…") : t("Read again")}</button>}<button onClick={() => setDropping(true)}>{t("Put away…")}</button><button className="primary" onClick={() => setBringing(true)}>{t("Bring in…")}</button></>}</PageBar>
      {error && !open && <p className="error as-sum" role="alert">{error}</p>}
      {d === undefined ? !error && <div className="page-msg"><div className="spinner" /></div>
        : !d ? <div className="ls-msg"><p>{t("No file or other tree has been read for this tree.")}</p><p><button className="primary" onClick={onImport}>{t("Import…")}</button></p></div> : <>
          <p className="as-sum">
            <strong>{d.from ? tn(d.people, "{n} person in that tree:", "{n} people in that tree:") : tn(d.people, "{n} person in the file:", "{n} people in the file:")}</strong> {t("In this tree already: {here}. May be here: {looks}. New: {fresh}.", { here: d.here.length, looks, fresh: freshNow })}{loose > 0 && ` ${tn(loose, "{n} of the new is connected to nobody here.", "{n} of the new are connected to nobody here.")}`}{" "}{d.brought.length ? <span className="muted">{tn(d.brought.length, "{n} person was brought in from it.", "{n} people were brought in from it.")}{" "}<button className="link" onClick={() => onShow(d.brought)}>{t("Show who")}</button></span> : <span className="muted">{t("Nothing has been added to your tree yet. Your answers are kept, so you can go on another time.")}</span>}
          </p>
          {(d.since || kept > 0) && <p className="as-sum as-since">{d.since ? t("A newer version of {file}, read on {date}: what you said about it then is used, and only what is new since is listed.", { file: d.since.file || t("a file"), date: dayOf(d.since.at) }) : t("Compared as the first one from this relative.")}{" "}<button className="link" onClick={() => setChoosing(true)}>{d.since ? t("Change…") : t("Is it a newer version of another?")}</button></p>}
          <div className="tabs" role="tablist">
            {tabs.map(([id, label, x]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>{label}<span className="count">{n(x)}</span></button>)}
          </div>
          <div className="ls-tools">
            <input type="search" className="wide" value={q} placeholder={t("Name")} aria-label={t("Name")} spellCheck={false} onChange={(e) => setQ(e.target.value)} />
            <span className="muted">{say(ABOUT[tab])}</span>
            {tab === "new" && freshNow > 0 && <strong>{t("{n} of {all} will come in", { n: n(ticked.size), all: n(freshNow) })}</strong>}
            {(tab === "new" ? d.fresh.length > freshNow : tab === "differs" && d.differs.length > differsNow) && <label className="check"><input type="checkbox" checked={old} onChange={(e) => setOld(e.target.checked)} />{" "}{t("Also those from last time ({n})", { n: n(tab === "new" ? d.fresh.length - freshNow : d.differs.length - differsNow) })}</label>}
            {tab === "differs" && more.length > 0 && <button disabled={busy} onClick={() => void answer({ do: "choose", ids: more.map((r) => r.id), as: taken === more.length ? "mine" : "theirs" })}>{taken === more.length ? tn(more.length, "Keep mine for the more exact one", "Keep mine for the {n} more exact ones") : tn(more.length, "Take the more exact one", "Take the {n} more exact ones")}</button>}
            {said && !open && <span role="status" className="im-ok">{said}</span>}
          </div>
          {list()}
        </>}
      {open && d && (
        <Compare key={`${open.a} ${open.b}`} a={open.a} b={open.b} file={d} graph={graph} busy={busy} error={error} said={said} left={open.queue && looks} onClose={() => setOpen(undefined)} onPerson={(id) => { setOpen(undefined); onPerson(id); }}
          onNext={open.queue && (() => next(open.queue, d.look))} onChoose={(id, as) => void answer({ do: "choose", ids: [id], as })}
          onSay={async (x) => { const now = await answer(x); if (now) next(open.queue, now.look); }} />
      )}
      {bringing && d && <BringIn file={d} onClose={() => setBringing(false)} onDone={setDone} />}
      {done && (
        <Panel title={t("Brought in")} onClose={() => setDone(undefined)}>
          <div className="dialog-body">
            <Brought r={done.report} past />
            <h3 className="as-not">{t("Checked for mistakes and duplicates")}</h3>
            <p role="status">{!checks || !checked ? t("Checking…") : !toCheck ? t("Nothing found.") : <>{[checks.pairs.length > 0 && tn(checks.pairs.length, "{n} person who may be here twice now", "{n} people who may be here twice now"), checks.findings.length > 0 && tn(checks.findings.length, "{n} date or family link to look at", "{n} dates and family links to look at")].filter((x) => x !== false).join("; ")}. <button className="link" onClick={() => { setDone(undefined); setTab("checks"); }}>{tn(toCheck, "Look at it", "Look at them")}</button></>}</p>
            <p className="muted">{t("All of it is one change: Undo takes it back. A backup was made before it.")}</p>
          </div>
          <div className="dialog-actions"><span className="grow" /><button onClick={() => setDone(undefined)}>{t("Close")}</button>{done.people.length > 0 && <button className="primary" onClick={() => onShow(done.people)}>{tn(done.people.length, "Show them", "Show all {n}")}</button>}</div>
        </Panel>
      )}
      {choosing && d && <RememberedDialog file={d} onClose={() => setChoosing(false)} onChange={(now) => { if (now) setD(now); }} />}
      {dropping && (
        <Dialog title={d?.from ? t("Put the other tree away") : t("Put the file away")} saveLabel={t("Put away")} onClose={() => setDropping(false)} onSave={async () => { await api.dropAside(remember); onImport(); }}>
          <p>{(d?.said.length || d?.fresh.some((p) => p.comes === !!p.loose) || d?.differs.some((r) => r.choice !== "mine")) && !remember ? t("What was read from it goes, with your answers.") : t("What was read from it goes.")}{" "}
            {d?.from ? t("Your tree and the other tree itself stay as they are.") : t("Your tree and the file itself stay as they are.")}{d?.brought.length ? ` ${t("What was brought in stays too.")}` : ""}</p>
          <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />{" "}{d?.from ? t("Remember who is who and what you answered, for the next time you compare with it") : t("Remember who is who and what you answered, for a newer file from the same relative")}</label>
          {remember && <p className="muted">{t("Next time only what is new is listed: whoever did not come in now counts as left out, and where something differs yours counts as kept.")}</p>}
        </Dialog>
      )}
    </div>
  );
}

/** What the checks found among what came in. */
function Checks({ c, file, graph, onPerson, onChange, onMerged }: { c: AsideChecks; file: AsideFile; graph: FamilyGraph; onPerson: (id: string) => void; onChange: () => void; onMerged: (now: AsideFile) => void }) {
  const [error, setError] = useState<string>(), [merging, setMerging] = useState<{ a: string; b: string }>();
  const act = async (fn: () => Promise<unknown>) => { setError(undefined); try { await fn(); onChange(); } catch (e) { setError(errorText(e)); } };
  const who = (id: string) => { const p = graph.persons.get(id); return p ? <button key={id} className="dp-person link" onClick={() => onPerson(id)}><Avatar person={p} size={32} /><span><strong>{displayName(p)}</strong><span className="muted small"> {years(p) || t("no dates")}</span></span></button> : null; };
  const pairs = c.pairs.filter((p) => graph.persons.has(p.a) && graph.persons.has(p.b));
  // merged: whoever is left is who they are in the file, so that they are not new again. Twice in the file as well: then one of the two stays out
  const merged = async ({ a, b }: { a: string; b: string }, kept: string) => {
    const x = file.here.find((p) => p.b === (kept === a ? b : a));
    if (x) await act(() => api.asideAnswer(file.at, file.here.some((p) => p.b === kept) ? { do: "tick", ids: [x.a.id], on: false } : { do: "same", a: x.a.id, b: kept }).then(onMerged));
  };
  return (
    <div className="as-checks">
      {error && <p className="error" role="alert">{error}</p>}
      {!pairs.length && !c.findings.length && <p className="muted">{t("Nothing left to look at.")}</p>}
      {pairs.length > 0 && <section>
        <h2>{t("May be here twice")}</h2>
        <ul className="dp-list">{pairs.map((p) => (
          <li key={pairKey(p)}>{who(p.a)}<span className="dp-amp">≈</span>{who(p.b)}<span className="dp-why muted small">{p.reasons.join(", ")}</span>
            <span className="dp-acts"><button onClick={() => setMerging(p)}>{t("Compare…")}</button><button onClick={() => void act(() => api.mark("notSame", pairKey(p), ""))}>{t("Not the same")}</button></span></li>
        ))}</ul>
      </section>}
      {c.findings.length > 0 && <section>
        <h2>{t("Dates and family links")}</h2>
        <ul className="ck-list">{c.findings.slice(0, 500).map((f) => (
          <li key={f.key}><div className="ck-main"><strong>{say(FINDING_KINDS[f.kind].label)}</strong>{f.people.length > 0 && <div className="ck-people">{f.people.map(who)}</div>}<div className="small">{f.detail}</div></div>
            <button onClick={() => void act(() => api.mark("right", f.key, f.mark ?? f.detail))}>{t("This is right")}</button></li>
        ))}</ul>
        {c.findings.length > 500 && <p className="muted">{t("The first 500 of {n}.", { n: n(c.findings.length) })}</p>}
      </section>}
      {merging && <MergeDialog a={merging.a} b={merging.b} onClose={() => setMerging(undefined)} onDone={(kept) => void merged(merging, kept)} />}
    </div>
  );
}

/** What comes in, or came in, in a few lines. */
function Brought({ r, past }: { r: BringReport; past?: boolean }) {
  const lines = [
    r.people && (r.families ? t("{people}, in {families}", { people: tn(r.people, "{n} new person", "{n} new people"), families: tn(r.families, "{n} new family", "{n} new families") }) : tn(r.people, "{n} new person", "{n} new people")),
    r.linked && (past ? tn(r.linked, "{n} person who is here already got new relatives", "{n} people who are here already got new relatives") : tn(r.linked, "{n} person who is here already gets new relatives", "{n} people who are here already get new relatives")),
    r.facts && tn(r.facts, "{n} fact that was missing here", "{n} facts that were missing here"),
    r.changed && tn(r.changed, "{n} fact changed to what it says there, as you chose", "{n} facts changed to what it says there, as you chose"),
    r.photos && tn(r.photos, "{n} photo or document", "{n} photos and documents"),
    r.notes && tn(r.notes, "{n} note", "{n} notes"),
    r.sources && tn(r.sources, "{n} new source", "{n} new sources"),
    r.places && tn(r.places, "{n} new place", "{n} new places"),
  ].filter(Boolean);
  const not = [
    r.waiting > 0 && (past ? tn(r.waiting, "{n} person who may be here already: answer under May be here, then bring in again", "{n} people who may be here already: answer under May be here, then bring in again") : tn(r.waiting, "{n} person who may be here already: they wait until you have answered under May be here", "{n} people who may be here already: they wait until you have answered under May be here")),
    r.left > 0 && tn(r.left, "{n} new person left out: see New for why", "{n} new people left out: see New for why"),
    r.noPhoto > 0 && tn(r.noPhoto, "{n} photo named there, but without a file", "{n} photos named there, but without a file"),
  ].filter(Boolean);
  return <>
    {lines.length ? <ul className="as-lines">{lines.map((l) => <li key={String(l)}>{l}</li>)}</ul> : <p>{t("There is nothing to bring in: all of it is here already, or left out.")}</p>}
    {(not.length > 0 || r.not.length > 0) && <><h3 className="as-not">{past ? t("Did not come in") : t("Will not come in")}</h3><ul className="as-lines">{not.map((l) => <li key={String(l)}>{l}</li>)}</ul></>}
    {r.not.length > 0 && <details className="im-more"><summary>{tn(r.not.length, "{n} link to other parents than here", "{n} links to other parents than here")}</summary><ul>{r.not.slice(0, 200).map((l, i) => <li key={i}>{l}</li>)}</ul></details>}
  </>;
}

function BringIn({ file, onClose, onDone }: { file: AsideFile; onClose: () => void; onDone: (r: { report: BringReport; people: string[] }) => void }) {
  const [r, setR] = useState<BringReport>(), [error, setError] = useState<string>(), [cite, setCite] = useState(!file.from), [title, setTitle] = useState((file.from ? t("Family tree {file}", { file: file.file }) : t("Family tree file {file}", { file: file.file })));
  useEffect(() => { let on = true; api.bringPreview(file.at).then((x) => on && setR(x), (e) => on && setError(errorText(e))); return () => { on = false; }; }, [file.at]);
  const any = !!r && !!(r.people || r.families || r.linked || r.facts || r.changed || r.photos || r.notes || r.sources || r.places);
  return (
    <Dialog title={t("Bring in {file}", { file: file.file || t("the file") })} saveLabel={t("Bring in")} readOnly={!any} onClose={onClose} onSave={async () => { onDone(await api.bringIn(file.at, cite ? title : "")); }}>
      {error ? <p className="error" role="alert">{error}</p> : !r ? <div className="spinner" /> : <Brought r={r} />}
      {any && <>
        <label className="check"><input type="checkbox" checked={cite} onChange={(e) => setCite(e.target.checked)} />{" "}{file.from ? t("Put the other tree as a source on it, so you can see where it came from") : t("Put the file as a source on it, so you can see where it came from")}</label>
        {cite && <label className="field"><span className="field-label">{t("Name of the source")}</span><input value={title} required maxLength={500} onChange={(e) => setTitle(e.target.value)} /></label>}
        <p className="muted">{t("A backup is made first. All of it is one change, with one Undo. Where something differs, yours stays unless you chose otherwise.")}</p>
      </>}
    </Dialog>
  );
}

const NOTE: Record<FactRow["state"], Marked> = { same: msg("same"), adds: msg("missing here"), better: msg("more exact"), differs: msg("differs"), ours: msg("only here") };
const Names = ({ l }: { l: AsideKin["mine"] }) => <>{l.map((p, i) => <span key={p.id} className="as-kin">{p.name}{p.years && <span className="muted"> {p.years}</span>}{p.both && <span title={t("The same person in both")} aria-label={t("the same person in both")}> ✓</span>}{i < l.length - 1 && ", "}</span>)}</>;

/** Someone in the file beside the one they may be here; without `b`, alone, with a way to say who they are. */
function Compare({ a, b, file, graph, busy, error, said, left, onClose, onPerson, onNext, onChoose, onSay }: {
  a: string; b?: string; file: AsideFile; graph: FamilyGraph; busy: boolean; error?: string; said?: string; /** How many are still to be looked at, when going through them. */ left?: number;
  onClose: () => void; onPerson: (id: string) => void; onNext?: () => void; onChoose: (id: string, as: Choice) => void; onSay: (x: AsideAnswer) => Promise<void>;
}) {
  const [c, setC] = useState<AsideCompare>(), [failed, setFailed] = useState<string>(), [picked, setPicked] = useState<string>(), there = b ?? picked;
  useEffect(() => {
    let on = true;
    api.asideCompare(a, there).then((x) => { if (on) { setC(x); setFailed(undefined); } }, (e) => on && setFailed(errorText(e)));
    return () => { on = false; };
  }, [a, there, file]);
  const here = !!b && file.here.some((p) => p.a.id === a && p.b === b), choices = new Map(file.differs.filter((r) => r.a === a).map((r) => [r.key, r]));
  return (
    <Panel title={left ? tn(left, "The same person? {n} person to look at", "The same person? {n} people to look at") : here ? t("The same person") : there ? t("The same person?") : file.from ? t("New in the other tree") : t("New in the file")} wide onClose={onClose} busy={busy}>
      <div className="dialog-body as-cmp">
        {said && onNext && <p className="im-ok" role="status">{said}</p>}
        {!c ? (failed ? <p className="error" role="alert">{failed}</p> : <div className="spinner" />) : <>
          <table className="as-table">
            <thead><tr>
              <th scope="col" aria-label={t("What")} />
              <th scope="col"><span className="field-label">{inIt(file)}</span>{c.a.name} <span className="muted">{c.a.years}</span></th>
              {c.b && <th scope="col"><span className="field-label">{t("In this tree")}</span><button className="link" title={t("Open their page")} onClick={() => onPerson(c.b!.id)}>{c.b.name}</button> <span className="muted">{c.b.years}</span></th>}
              {c.b && <th scope="col" aria-label={t("Outcome")} />}
            </tr></thead>
            <tbody>
              {c.facts.map((f) => { const r = choices.get(f.key); return <tr key={f.key} className={`is-${f.state}`}><th scope="row">{f.what}</th><td>{f.theirs}</td>{c.b && <td>{f.mine}</td>}{c.b && <td>{here && r ? <Keep row={f} choice={r.choice} busy={busy} onChoose={(as) => onChoose(r.id, as)} /> : <span className="as-note">{say(NOTE[f.state])}</span>}</td>}</tr>; })}
              {c.kin.map((k) => <tr key={k.what} className="as-kinrow"><th scope="row">{k.what}</th><td><Names l={k.theirs} /></td>{c.b && <td><Names l={k.mine} /></td>}{c.b && <td />}</tr>)}
              {!c.facts.length && !c.kin.length && <tr><td colSpan={4} className="muted">{t("Nothing else is known about them there.")}</td></tr>}
            </tbody>
          </table>
          {!b && <PersonPicker graph={graph} picked={picked} onPick={setPicked} label={t("In the tree already? Find them here")} autoFocus={false} />}
        </>}
        {(error || (failed && c)) && <p className="error" role="alert">{error ?? failed}</p>}
      </div>
      <div className="dialog-actions">
        <span className="grow" />
        <button onClick={onClose} disabled={busy}>{t("Close")}</button>
        {onNext && <button onClick={onNext} disabled={busy}>{t("Skip")}</button>}
        {b && <button onClick={() => void onSay({ do: "not", a, b })} disabled={busy || !c}>{t("Not the same")}</button>}
        {there && !here && <button className="primary" onClick={() => void onSay({ do: "same", a, b: there })} disabled={busy || !c}>{t("Same person")}</button>}
      </div>
    </Panel>
  );
}
