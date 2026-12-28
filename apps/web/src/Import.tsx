// Importing a file as a new tree: choose it, watch it come in, see how it
// went. And the files of photos the tree only knows by name, from a folder.

import { locale } from "./words";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { count as n, decimal, listOf, ago, say, type Marked, t, tn, msg, checkOk, isWebLink, matchFiles, MEDIA_TYPES } from "@atavus/model";
import { api, errorText, imports, trees, type ImportStatus, type ImportSummary, type TreeRow } from "./api";
import { size } from "./Backups";
import { may } from "./me";
import { RememberedDialog } from "./Remembered";
import { ToolPage } from "./Menus";
import { Dialog, Field } from "./editors";
import { addressOf, here, isHere } from "./tree-address";
import { doing } from "./doing";

const STEPS: Record<ImportStatus["step"], Marked> = { upload: msg("Taking in the file"), read: msg("Reading the file"), records: msg("Working out who is who"), photos: msg("Copying photos and documents"), save: msg("Writing the tree") };
const KINDS = { gedcom: "GEDCOM", gramps: "Gramps" /* not shown */ } as const, kindOf = (f: string) => KINDS[f as keyof typeof KINDS] ?? t("Atavus archive") /* reports from before the program was called Atavus */;

/** The file on its way to the server; goes on when the page of the import is closed. */
let sending: AbortController | undefined;
addEventListener("beforeunload", (e) => { if (sending) e.preventDefault(); });

export function ImportPage({ treeName, onClose, onExport, onAside }: { treeName: string; onClose: () => void; onExport: () => void; onAside: () => void }) {
  const [aside, setAside] = useState<{ file: string; at: string } | null>(null), [kept, setKept] = useState<string[]>([]), [seeing, setSeeing] = useState(false);
  const look = () => void api.asideRemembered().then((l) => setKept(l.map((m) => m.file)), () => {});
  useEffect(() => { if (may.own) { api.asideFile().then(setAside, () => {}); look(); } }, []);
  return (
    <ToolPage name="bk-page im-page" label={t("Import and export")} onClose={onClose}>
      <div className="set-row"><div><strong>{t("Export")}</strong><span className="muted small">{t("The open tree as GEDCOM or Gramps XML for other programs, or as an Atavus archive with everything in it")}</span></div><button onClick={onExport}>{t("Export…")}</button></div>
      {aside && <div className="set-row"><div><strong>{t("{file} is beside this tree", { file: aside.file || t("A file") })}</strong><span className="muted small">{t("Read on {date}", { date: new Date(aside.at).toLocaleDateString(locale()) })}</span></div><button onClick={onAside}>{t("See who is in it")}</button></div>}
      {kept.length > 0 && <div className="set-row"><div><strong>{t("Remembered from relatives")}</strong><span className="muted small">{t("What you said about {list}, for a newer file from them", { list: listOf(kept.map((f) => f || t("a file"))) })}</span></div><button onClick={() => setSeeing(true)}>{t("See…")}</button></div>}
      {seeing && <RememberedDialog onClose={() => setSeeing(false)} onChange={look} />}
      {may.own && <><h2 className="bk-head">{t("Import")}</h2><ImportPanel into={{ name: treeName, onAside }} /></>}
    </ToolPage>
  );
}

/** `into`: the open tree, when a file can also be for that one. */
export function ImportPanel({ into }: { into?: { name: string; onAside: () => void } }) {
  const [forThis, setForThis] = useState(false);
  const [st, setSt] = useState<ImportStatus | null>(), [error, setError] = useState<string>(), [asked, setAsked] = useState(0);
  const [file, setFile] = useState<File>(), [name, setName] = useState(""), [over, setOver] = useState(false), pick = useRef<HTMLInputElement>(null);
  const [others, setOthers] = useState<TreeRow[]>([]), [other, setOther] = useState("");
  useEffect(() => { if (into) trees.list().then((l) => setOthers(l.filter((t) => !isHere(t.id) && !t.problem).sort((a, b) => a.name.localeCompare(b.name))), () => {}); }, [!into]);
  const running = !!st && !st.tree && !st.error && !st.cancelled;
  useEffect(() => {
    let on = true, timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      let again = false;
      try { const s = await imports.status(); if (!on) return; setSt(s); again = !!sending || (!!s && !s.tree && !s.error && !s.cancelled); } catch { again = true; }
      if (on && again) timer = setTimeout(look, 400);
    };
    void look();
    return () => { on = false; clearTimeout(timer); };
  }, [asked]);

  const choose = (f: File | undefined) => { if (f) { setFile(f); setError(undefined); } };
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); choose(e.dataTransfer.files[0]); };
  const start = async () => {
    if (!file) return;
    setError(undefined);
    const stop = (sending = new AbortController()), was = await imports.status().then((s) => s?.id, () => undefined);
    const sent = imports.start(file, into && forThis ? "" : name.trim(), stop.signal, into && forThis ? here() : undefined);
    setTimeout(() => setAsked((a) => a + 1), 150);
    try { await sent; } catch (e) {
      // a broken-off request says little: the server knows more
      const s = await imports.status().catch(() => null);
      if (!stop.signal.aborted && !(s && s.id !== was && s.error)) setError(/fetch/i.test(String(e)) ? t("The file could not be sent to the server.") : errorText(e));
    } finally { sending = undefined; setAsked((a) => a + 1); }
  };
  const readTree = async () => { setError(undefined); try { await imports.fromTree(other, here()); } catch (e) { setError(errorText(e)); } setAsked((a) => a + 1); };
  const again = async () => { sending?.abort(); if (st) await imports.clear(st.id).catch(() => {}); setSt(null); setFile(undefined); setName(""); };

  if (st === undefined) return <div className="spinner" />;
  if (running) return (
    <div className="bk-box im-box" role="status">
      <strong>{st.file}</strong>
      <span>{st.from && st.step === "read" ? t("Opening the tree") : st.from && st.step === "photos" ? t("Taking over photos and documents") : say(STEPS[st.step])}{st.done !== undefined && st.total ? st.step === "photos" ? `: ${t("{n} of {all}", { n: n(st.done), all: n(st.total) })}` : `: ${Math.floor((100 * st.done) / st.total)}%` : "…"}</span>
      <progress aria-label={say(STEPS[st.step])} {...(st.done !== undefined && st.total ? { value: st.done, max: st.total } : {})} />
      <p className="muted small">{st.step === "upload" ? t("Keep this browser tab open until the file is in.") : t("You can go on working in the other trees meanwhile.")}</p>
      <div className="tr-acts"><button onClick={() => void again()}>{t("Cancel")}</button></div>
    </div>
  );
  if (st?.tree && st.into && st.summary) return (
    <>
      <p className="im-ok">{tn(st.summary.people, "✓ {file} is read: {n} person. Nothing has been added to the tree.", "✓ {file} is read: {n} people. Nothing has been added to the tree.", { file: st.file })}</p>
      <div className="tr-acts">
        {into && isHere(st.tree) ? <button className="primary" onClick={() => { void imports.clear(st.id); into.onAside(); }}>{t("See who is in it")}</button> : <a className="button primary" href={`${addressOf(st.tree)}#l=aside`} onClick={() => void imports.clear(st.id)}>{t("See who is in it")}</a>}
        <button onClick={() => void again()}>{t("Import another file")}</button>
      </div>
    </>
  );
  if (st?.tree && st.summary) return (
    <>
      <div className="tr-acts">
        <a className="button primary" href={addressOf(st.tree)} onClick={() => void imports.clear(st.id)}>{t("Open the tree")}</a>
        {st.summary.files.missing.length > 0 && <a className="bk-dl" href={`${addressOf(st.tree)}#do=photos`} onClick={() => void imports.clear(st.id)}>{t("Add photos from a folder…")}</a>}
        <button onClick={() => void again()}>{t("Import another file")}</button>
      </div>
      <Report r={st.summary} />
    </>
  );
  return (
    <>
      {!into && <p>{t("The file becomes a new tree of its own. Your other trees are not touched, and nor is the file.")}</p>}
      {st?.error && <p className="error" role="alert">“{st.file}”: {st.error}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className={`im-drop${over ? " over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
        <input ref={pick} type="file" hidden accept=".ged,.gdz,.zip,.gramps,.gpkg,.atavus,.oftb" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
        {file ? <span><strong>{file.name}</strong> <span className="muted">{size(file.size)}</span></span> : <span className="muted">{t("Drop a file here, or")}</span>}
        <button className={file ? "" : "primary"} onClick={() => pick.current?.click()}>{file ? t("Another file…") : t("Choose a file…")}</button>
      </div>
      {into && !file && others.length > 0 && (
        <form className="im-tree" onSubmit={(e) => { e.preventDefault(); void readTree(); }}>
          <label className="field"><span className="field-label">{t("Or another tree on this server")}</span>
            <select value={other} onChange={(e) => setOther(e.target.value)}><option value="">{t("Choose a tree…")}</option>{others.map((x) => <option key={x.id} value={x.id}>{x.name} ({tn(x.people, "{n} person", "{n} people")})</option>)}</select>
          </label>
          <button type="submit" disabled={!other}>{t("See who is in it")}</button>
          <p className="muted small">{t("See who in it is here already, who is new and what differs. Then bring in what you want. The other tree is not changed.")}</p>
        </form>
      )}
      {file && (
        <form className="im-form" onSubmit={(e) => { e.preventDefault(); void start(); }}>
          {into && (
            <fieldset className="im-what">
              <legend className="field-label">{t("What is it for?")}</legend>
              <label><input type="radio" name="im-what" checked={!forThis} onChange={() => setForThis(false)} /><span>{t("A new tree of its own")}<span className="muted small">{t("Your other trees are not touched.")}</span></span></label>
              <label><input type="radio" name="im-what" checked={forThis} onChange={() => setForThis(true)} /><span>{t("This tree, {name}", { name: into.name })}<span className="muted small">{t("See who in the file is here already, who is new and what differs. Then bring in what you want.")}</span></span></label>
            </fieldset>
          )}
          {!(into && forThis) && <Field label={t("Name of the tree (optional)")}><input value={name} maxLength={200} placeholder={t("Taken from the file")} onChange={(e) => setName(e.target.value)} /></Field>}
          <div><button className="primary" type="submit">{into && forThis ? t("Read the file") : t("Import")}</button></div>
        </form>
      )}
      <dl className="im-kinds">
        <dt>{t("GEDCOM")}{" "}<span className="muted">{t(".ged, .gdz, .zip")}</span></dt><dd>{t("From nearly every family tree program and website. A .ged file has no photos in it: you can add them from a folder afterwards.")}</dd>
        <dt>{t("Gramps")}{" "}<span className="muted">{t(".gpkg, .gramps")}</span></dt><dd>{t("Choose .gpkg in Gramps to take the photos along.")}</dd>
        <dt>{t("Atavus archive")}{" "}<span className="muted">{t(".atavus")}</span></dt><dd>{t("A complete copy from this program, with its history.")}</dd>
      </dl>
    </>
  );
}

// ---------------------------------------------------------------- how it went

/** "warning: unused notes" → "unused notes" */
const plain = (k: string) => k.replace(/^\w+: /, "").replace(/_/g, " ");
const SHOWN = 300;
function Listed({ title, items, children }: { title: string; items: string[]; children?: string }) {
  if (!items.length) return null;
  return (
    <details className="im-more"><summary>{title}</summary>
      {children && <p className="muted small">{children}</p>}
      <ul className="small">{items.slice(0, SHOWN).map((x, i) => <li key={i}>{x}</li>)}{items.length > SHOWN && <li className="muted">{tn(items.length - SHOWN, "and {n} more", "and {n} more")}</li>}</ul>
    </details>
  );
}

export function Report({ r }: { r: ImportSummary }) {
  const wrong = r.checks.filter((c) => !checkOk(c)), counted = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${plain(k)}: ${n(v)}`), sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0), f = r.files;
  return (
    <div className="im-report">
      <h3 className="bk-head">{r.name}: {tn(r.people, "{n} person", "{n} people")}</h3>
      <p className="muted small">{r.program ? t("{file} · {kind} from {program} · imported {when}, in {n} s", { file: r.file, kind: kindOf(r.format), program: r.program, when: new Date(r.at).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" }), n: r.ms < 10_000 ? decimal(r.ms / 1000) : n(Math.round(r.ms / 1000)) }) : t("{file} · {kind} · imported {when}, in {n} s", { file: r.file, kind: kindOf(r.format), when: new Date(r.at).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" }), n: r.ms < 10_000 ? decimal(r.ms / 1000) : n(Math.round(r.ms / 1000)) })}</p>
      <p className={wrong.length ? "error" : "im-ok"}>{wrong.length ? tn(wrong.length, "One count differs from the file. See the table.", "{n} counts differ from the file. See the table.") : r.checks.every((c) => c.inFile === c.imported) ? t("✓ All counts agree with the file.") : t("✓ Everything came across. Where a count differs, the table says why.")}</p>
      <table className="im-table">
        <thead><tr><th scope="col">{t("What")}</th><th scope="col">{t("In the file")}</th><th scope="col">{t("In the tree")}</th><th scope="col" /></tr></thead>
        <tbody>{r.checks.map((c) => <tr key={c.what} className={checkOk(c) ? "" : "bad"}><td>{ago(c.what)}</td><td>{n(c.inFile)}</td><td>{n(c.imported)}</td><td className="small">{c.inFile === c.imported ? "✓" : (c.note && ago(c.note)) ?? t("differs")}</td></tr>)}</tbody>
      </table>
      {(f.copied > 0 || f.missing.length > 0 || f.web > 0) && <p>{[f.copied > 0 && t("{n} photo and document files copied in ({size}).", { n: n(f.copied), size: size(f.bytes) }), f.missing.length > 0 && tn(f.missing.length, "{n} photo or document has no file yet.", "{n} photos and documents have no file yet."), f.web > 0 && tn(f.web, "{n} is a link to a website.", "{n} are links to a website.")].filter(Boolean).join(" ")}</p>}
      <Listed title={t("Without a file ({n})", { n: n(f.missing.length) })} items={f.missing}>{t("Where they were, as the file says.")}</Listed>
      <Listed title={t("Files nobody uses ({n})", { n: n(f.unlinked.length) })} items={f.unlinked}>{t("They were in the package, but no photo in the tree points to them. They are kept in the tree's folder, under media/unlinked.")}</Listed>
      <Listed title={t("Files changed since they were linked ({n})", { n: n(f.changed.length) })} items={f.changed}>{t("They were copied in as they are now.")}</Listed>
      <Listed title={t("Kept, but not shown ({n})", { n: n(sum(r.unmapped)) })} items={counted(r.unmapped)}>{t("Things this program has no place for. They stay with the tree and go along in an export.")}</Listed>
      <Listed title={t("Remarks ({n})", { n: n(r.warnings.length) })} items={r.warnings.map(ago)} />
      <Listed title={t("Loose ends in the tree ({n})", { n: n(sum(r.problems)) })} items={counted(r.problems)}>{t("They were there in the file too. Settings › Dates and ages helps to clear them up.")}</Listed>
    </div>
  );
}

export function ImportReportPage({ onClose, onPhotos }: { onClose: () => void; onPhotos: () => void }) {
  const [r, setR] = useState<ImportSummary | null>(), [error, setError] = useState<string>();
  useEffect(() => { api.importReport().then(setR, (e) => setError(errorText(e))); }, []);
  return (
    <ToolPage name="bk-page im-page" label={t("How the import went")} onClose={onClose}>
      {error ? <p className="error" role="alert">{error}</p> : r === undefined ? <div className="spinner" /> : !r ? <p>{t("There is no report for this tree.")}</p> : <>
        <p className="muted">{t("As it was right after the import.")}</p>
        <Report r={r} />
        {r.files.missing.length > 0 && <div className="tr-acts"><button onClick={onPhotos}>{t("Add photos from a folder…")}</button></div>}
      </>}
    </ToolPage>
  );
}

// ---------------------------------------------------------------- photos from a folder

const LARGEST = 200 * 1024 * 1024, AT_ONCE = 3;
const known = (f: File) => Object.hasOwn(MEDIA_TYPES, /\.([a-z0-9]{1,5})$/i.exec(f.name)?.[1]?.toLowerCase() ?? "");

export function PhotoFolderDialog({ onClose }: { onClose: () => void }) {
  const [missing, setMissing] = useState<{ id: string; path: string }[]>(), [files, setFiles] = useState<File[]>(), [failed, setFailed] = useState<string>();
  const [done, setDone] = useState<number>(), [result, setResult] = useState<string>(), pick = useRef<HTMLInputElement>(null), stopped = useRef(false);
  useEffect(() => { api.mediaMissing().then((l) => setMissing(l.filter((m) => m.path && !isWebLink(m.path))), (e) => setFailed(errorText(e))); return () => { stopped.current = true; }; }, []);
  useEffect(() => { stopped.current = false; pick.current?.setAttribute("webkitdirectory", ""); }); // not known to React's types
  const fit = useMemo(() => files && missing && matchFiles(missing, files.map((f) => ({ path: f.webkitRelativePath || f.name, size: f.size }))), [files, missing]);
  const add = () => doing("photos", t("Adding photos from a folder"), async (tell) => {
    const todo = [...fit!.found], got: { mediaId: string; ext: string; checksum: string }[] = [];
    let at = 0, bad = 0;
    setDone(0);
    const next = async () => { while (at < todo.length && !stopped.current) { const [id, i] = todo[at++]!; try { got.push({ mediaId: id, ...(await api.mediaFile(id, files![i]!)) }); } catch { bad++; } setDone(got.length + bad); tell(got.length + bad, todo.length); } };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
    if (got.length) await api.mediaFiles(got); // also when closed halfway: no files that belong to nothing
    if (stopped.current) return;
    setResult((bad ? tn(got.length, "{n} file added. {bad} could not be read.", "{n} files added. {bad} could not be read.", { bad: n(bad) }) : tn(got.length, "{n} file added.", "{n} files added.")));
  });
  const none = missing?.length === 0;
  return (
    <Dialog title={t("Photos from a folder")} saveLabel={fit?.found.size ? tn(fit.found.size, "Add {n} file", "Add {n} files") : t("Add")} readOnly={!!result || none || !fit?.found.size} onClose={onClose} onSave={async () => { await add(); return false as const; }}>
      {failed && <p className="error" role="alert">{failed}</p>}
      {result ? <p role="status">{t("{result} You can undo it as one change.", { result })}</p> : done !== undefined ? <><p role="status">{t("Adding files: {done} of {n}", { done: n(done), n: n(fit!.found.size) })}</p><progress value={done} max={fit!.found.size} /></>
        : none ? <p>{t("All photos and documents have their file.")}</p> : <>
          <p>{missing ? tn(missing.length, "{n} photo or document has no file. Choose the folder they are in; folders inside it are searched too. Files are found by their name, and only those that belong to the tree are copied.", "{n} photos and documents have no file. Choose the folder they are in; folders inside it are searched too. Files are found by their name, and only those that belong to the tree are copied.") : t("Looking… Choose the folder they are in; folders inside it are searched too. Files are found by their name, and only those that belong to the tree are copied.")}</p>
          <div><input ref={pick} type="file" multiple hidden onChange={(e) => { setFiles([...(e.target.files ?? [])].filter((f) => known(f) && f.size && f.size <= LARGEST)); e.target.value = ""; }} /><button type="button" disabled={!missing} onClick={() => pick.current?.click()}>{files ? t("Another folder…") : t("Choose a folder…")}</button></div>
          {fit && <p role="status">{fit.found.size ? <strong>{t("{n} found.", { n: n(fit.found.size) })}</strong> : t("None of them are in this folder.")}{fit.found.size > 0 && missing!.length > fit.found.size + fit.unsure.length && ` ${tn(missing!.length - fit.found.size - fit.unsure.length, "{n} not in this folder.", "{n} not in this folder.")}`}{fit.unsure.length > 0 && ` ${tn(fit.unsure.length, "{n} left out: several files have that name, and it can't be told which is the right one.", "{n} left out: several files have that name, and it can't be told which is the right one.")}`}</p>}
        </>}
    </Dialog>
  );
}
