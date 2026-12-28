// Settings › Backups: the backups beside the tree, going back to
// one, and the second copy (tree and photos) in another place.

import { locale, richN, rich } from "./words";
import { decimal, ago, listOf, say, t, tn, msg } from "@atavus/model";
import { treeUrl } from "./tree-address";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, errorText, type BackupRow, type BackupStatus, type FolderLook, type UploadedBackup } from "./api";
import { ToolPage } from "./Menus";
import { Dialog, Field } from "./editors";
import { who } from "./me";

const when = (at: string) => new Date(at).toLocaleString(locale(), { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const size = (bytes: number) => (bytes >= 1e9 ? t("{n} GB", { n: decimal(bytes / 1e9) }) : bytes >= 1e6 ? t("{size} MB", { size: Math.round(bytes / 1e6) }) : t("{size} KB", { size: Math.max(1, Math.round(bytes / 1e3)) }));
const WHY = { auto: msg("Automatic"), manual: msg("Made by you"), restore: msg("Before a restore"), "bring-in": msg("Before a file was brought in") };
const LEVELS = { few: msg("Fewer"), normal: msg("Normal"), many: msg("More") } as const;

const AFTER = "atavus.after-reload";
/** A message left for after the page reloads (restoring reloads everything). */
export function messageAfterReload(): string | undefined {
  try { const m = sessionStorage.getItem(AFTER) ?? undefined; sessionStorage.removeItem(AFTER); return m; } catch { return undefined; }
}

export function leaveMessage(text: string) { try { sessionStorage.setItem(AFTER, text); } catch { /* no message, then */ } }

const SAME_DISK = msg("This folder is on the same disk as the tree: if that disk fails, both are gone. If it should be a network share or another drive, that is not connected now.");

type Asking = { restore: BackupRow; from: "here" | "folder" } | { remove: BackupRow } | { uploaded: UploadedBackup; name: string } | "make" | "folder";

export function BackupsPage({ onClose }: { onClose: () => void }) {
  const [st, setSt] = useState<BackupStatus>();
  const [error, setError] = useState<string>();
  const [asking, setAsking] = useState<Asking>();
  const [busy, setBusy] = useState<"test" | "upload">(), picker = useRef<HTMLInputElement>(null);
  const [there, setThere] = useState<{ rows?: BackupRow[]; error?: string }>();
  const [from, setFrom] = useState<"here" | "folder">("here");
  const load = useCallback(() => api.backups().then((s) => { setSt(s); setError(undefined); }).catch((e) => setError(errorText(e))), []);
  useEffect(() => void load(), [load]);
  const running = st?.copy.running;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 1000);
    return () => clearInterval(t);
  }, [running, load]);
  const showThere = () => { setThere({}); api.backupsInFolder().then((rows) => setThere({ rows })).catch((e) => setThere({ error: errorText(e) })); };
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); await load(); } catch (e) { setError(errorText(e)); } };
  const close = () => setAsking(undefined);
  const during = async (what: "test" | "upload", fn: () => Promise<unknown>) => { setBusy(what); setError(undefined); try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(undefined); } };
  const send = (file: File) => during("upload", async () => setAsking({ uploaded: await api.uploadBackup(file), name: file.name }));

  if (!st) return <ToolPage name="bk-page" label={t("Backups")} onClose={onClose}>{error ? <p className="error" role="alert">{error}</p> : <div className="spinner" />}</ToolPage>;
  const k = st.keepLevels[st.keep], c = st.copy, last = st.backups[0], total = st.backups.reduce((n, b) => n + b.bytes, 0), machine = st.docker ? t("the server", undefined, "for when it fails") : t("this computer", undefined, "for when it fails");
  const lists = !st.folder || from === "here" ? st.backups : there?.rows;
  return (
    <ToolPage name="bk-page" label={t("Backups")} onClose={onClose}>
      {error && <p className="error" role="alert">{error}</p>}

      <section className="bk-box">
        <div className="cl-bar"><h2 className="h3">{t("Automatic backups")}</h2><button className="primary" onClick={() => setAsking("make")}>{t("Back up now…")}</button></div>
        <p>{rich("<a>For when something goes wrong in the tree</a>, such as a bad import or a clean-up you regret. One is made before the first change of each hour, with nothing to set up. They hold everything but the photo files, which are never changed or deleted.", { a: (s) => <strong>{s}</strong> })}</p>
        <div>
          <Row label={t("Latest")} hint={last ? tn(st.backups.length, "{n} backup, using {total}", "{n} backups, using {total}", { total: size(total) }) : t("The first is made before your next change")}>
            <span>{last ? <>{when(last.at)}{since(last) && <span className="muted small"> · {since(last)}</span>}</> : t("None yet")}</span></Row>
          <Row label={t("Where they are")} hint={st.docker ? t("Beside the tree, inside the container. Always there, so that they work also when nothing else can be reached") : t("Beside the tree, on the same disk. Always there, so that they work also when nothing else can be reached")}><span className="bk-path small">{st.dir.includes("\\") ? t("{dir}\\backups", { dir: st.dir }) : t("{dir}/backups", { dir: st.dir })}</span></Row>
          <TestRow st={st} busy={busy === "test" || st.testing} onTest={() => void during("test", async () => { await api.testBackups(); await load(); })} />
          <label className="set-row"><div><strong>{t("How many to keep")}</strong><span className="muted small">{t("The newest {newest}, one a day for {days} days and one a month for {months} months. Those you make stay until you delete them", { newest: k.newest, days: k.days, months: k.months })}</span></div>
            <select value={st.keep} onChange={(e) => void act(() => api.backupSettings({ keep: e.target.value as BackupStatus["keep"] }))}>
              {(Object.keys(LEVELS) as (keyof typeof LEVELS)[]).map((l) => <option key={l} value={l}>{say(LEVELS[l])}</option>)}
            </select></label>
        </div>
      </section>

      <section className="bk-box">
        <div className="cl-bar">
          <h2 className="h3">{t("Second copy, in another place")}</h2>
          {st.folder ? <button className="primary" disabled={running} onClick={() => void act(api.copyBackup)}>{running ? t("Copying…") : t("Copy now")}</button>
            : <div className="dp-acts">{!st.elsewhere && <button onClick={() => void act(() => api.backupSettings({ elsewhere: true }))}>{t("I back this up another way")}</button>}
              <button className={st.elsewhere ? "" : "primary"} disabled={running} onClick={() => setAsking("folder")}>{t("Choose a folder…")}</button></div>}
        </div>
        {!st.folder && st.elsewhere ? (
          <>
            <p>{rich("You back this up another way. Let it include this folder, and at least <a>backups</a> and <b>media</b> in it:", { a: (s) => <code>{s}</code>, b: (s) => <code>{s}</code> })}</p>
            <p><strong className="bk-path">{st.dir}</strong></p>
            <p className="muted small">{st.docker ? rich("That is inside the container: on the server it is in what compose.yaml gives as /data. The files in <a>backups</a> are safe to copy at any time; <b>tree.sqlite</b> itself may be changing while it is copied.", { a: (s) => <code>{s}</code>, b: (s) => <code>{s}</code> }) : rich("The files in <a>backups</a> are safe to copy at any time; <b>tree.sqlite</b> itself may be changing while it is copied.", { a: (s) => <code>{s}</code>, b: (s) => <code>{s}</code> })}{" "}<button className="link" onClick={() => void act(() => api.backupSettings({ elsewhere: false }))}>{t("I don't any more")}</button></p>
          </>
        ) : !st.folder ? (
          <>
            <p>{rich("<a>For when {machine} fails</a>, is lost or is stolen. There is none yet: the tree, its photos and the backups above would all be gone. Choose a folder, and the tree and every photo are kept up to date there automatically.", { a: (s) => <strong>{s}</strong>, machine })}</p>
            <GoodPlaces docker={st.docker} />
          </>
        ) : (
          <>
            <p>{rich("<a>For when {machine} fails</a>, is lost or is stolen. The tree and every photo are kept up to date there automatically, with several earlier versions of the tree.", { a: (s) => <strong>{s}</strong>, machine })}</p>
            {st.sameDisk && <p className="error" role="alert">{say(SAME_DISK)}</p>}
            {c.failed && !running && <p className="error" role="alert">{t("The last try, {date}, failed: {error} It is tried again by itself while the server runs.", { date: when(c.failed.at), error: ago(c.failed.error) })}</p>}
            <div>
              <Row label={t("Folder")} hint={<span className="bk-path">{st.folder}</span>}><button disabled={running} onClick={() => setAsking("folder")}>{t("Change…")}</button></Row>
              <Row label={t("Last copied")} hint={c.last ? tn(c.last.files, "With {n} photo or document", "With {n} photos and documents") : undefined}>
                <span role="status">{running ? (c.progress?.step === "photos" && c.progress.total ? t("Copying photos and documents: {done} of {total}", { done: c.progress.done, total: c.progress.total }) : t("Copying the tree…"))
                  : c.last ? <>{when(c.last.at)}<span className="muted small"> · {c.upToDate ? t("✓ up to date") : t("the tree has changed since")}</span></> : t("Not yet")}</span></Row>
              <label className="set-row"><div><strong>{t("Copy automatically")}</strong><span className="muted small">{t("When something changed, once you have paused for 10 minutes")}</span></div>
                <select value={st.every} onChange={(e) => void act(() => api.backupSettings({ every: e.target.value as BackupStatus["every"] }))}>
                  <option value="hour">{t("Every hour")}</option><option value="day">{t("Every day")}</option><option value="week">{t("Every week")}</option>
                </select></label>
            </div>
          </>
        )}
      </section>

      <section className="bk-back">
        <div className="cl-bar">
          <h2 className="h3">{t("Go back to an earlier backup")}</h2>
          <button disabled={!!busy} onClick={() => picker.current?.click()} title={t("A backup file you have downloaded, also from another computer")}>{busy === "upload" ? t("Reading the file…") : t("Restore from a file…")}</button>
          <input ref={picker} type="file" accept=".sqlite" hidden aria-label={t("Backup file")} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void send(f); }} />
        </div>
        {st.folder && <div className="seg" role="group" aria-label={t("Which backups")}>
          <button aria-pressed={from === "here"} className={from === "here" ? "on" : ""} onClick={() => setFrom("here")}>{t("Beside the tree")}</button>
          <button aria-pressed={from === "folder"} className={from === "folder" ? "on" : ""} onClick={() => { setFrom("folder"); if (!there?.rows) showThere(); }}>{t("In the second copy")}</button>
        </div>}
        {from === "folder" && st.folder && there?.error ? <p className="error" role="alert">{there.error}</p> : !lists ? <div className="spinner" />
          : !lists.length ? <p>{from === "here" || !st.folder ? t("No backups yet.") : t("No copies there yet.")}</p>
            : <List key={from} rows={lists} onRestore={(b) => setAsking({ restore: b, from: st.folder ? from : "here" })} onRemove={from === "here" || !st.folder ? (b) => setAsking({ remove: b }) : undefined} />}
      </section>

      {asking === "make" && <MakeDialog onClose={close} onDone={load} />}
      {asking === "folder" && <FolderDialog st={st} onClose={close} onDone={() => { setThere(undefined); setFrom("here"); return load(); }} />}
      {typeof asking === "object" && "restore" in asking && <RestoreDialog b={asking.restore} from={asking.from} onClose={close} />}
      {typeof asking === "object" && "uploaded" in asking && <UploadedDialog u={asking.uploaded} name={asking.name} onClose={close} />}
      {typeof asking === "object" && "remove" in asking && (
        <Dialog title={t("Delete this backup?")} saveLabel={t("Delete")} saveDanger onClose={close} onSave={async () => { await api.deleteBackup(asking.remove.file); await load(); }}>
          <p>{(asking.remove.info?.note) ? t("The backup from {date} (“{note}”) is deleted from this computer. This can't be undone. The tree itself is not changed.", { date: when(asking.remove.at), note: ago(asking.remove.info.note) }) : t("The backup from {date} is deleted from this computer. This can't be undone. The tree itself is not changed.", { date: when(asking.remove.at) })}</p>
        </Dialog>
      )}
    </ToolPage>
  );
}

/** Where a second copy is safe. */
const GoodPlaces = ({ docker }: { docker: boolean }) => (
  <div className="bk-good">
    <strong>{t("Good places")}</strong>
    <ul>
      <li>{docker ? rich("<a>Another machine at home</a>, such as a NAS or a shared folder on another computer. Best for most: it is always there, so the copy is never old. Connect it to the server first.", { a: (s) => <strong>{s}</strong> }) : rich("<a>Another machine at home</a>, such as a NAS or a shared folder on another computer. Best for most: it is always there, so the copy is never old.", { a: (s) => <strong>{s}</strong> })}</li>
      <li><strong>{t("An external drive.")}</strong>{" "}{t("Copies are made while it is connected; Atavus tells you when it has been away for long. Keep it somewhere else, and a fire or a burglary doesn't take both.")}</li>
      {!docker && <li><strong>{t("A folder that OneDrive, Dropbox or the like keeps online.")}</strong>{" "}{t("It survives anything at home, but that company then has the tree with its living people. Atavus will say it is on the same disk: that is all right here, as long as it is really sent on.")}</li>}
    </ul>
    <p className="muted small">{t("Not another folder on the same disk: it fails together with the tree.")}</p>
  </div>
);
const Row = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => <div className="set-row"><div><strong>{label}</strong>{hint && <span className="muted small">{hint}</span>}</div><div className="set-has">{children}</div></div>;

/** Whether the newest backups can really be used, tried every week. */
function TestRow({ st, busy, onTest }: { st: BackupStatus; busy: boolean; onTest: () => void }) {
  const last = st.tested, bad = [last?.here?.error && t("The newest backup can't be used. {error} Make a new one, and check the disk the tree is on.", { error: ago(last.here.error) }), last?.folder?.error && t("The newest second copy can't be used. {error}", { error: ago(last.folder.error) })].filter(Boolean);
  const good = last && [last.here && !last.here.error && t("the newest backup"), last.folder && !last.folder.error && t("the newest second copy")].filter((x) => !!x) as string[];
  return (
    <Row label={t("Can they be used?")} hint={<>{bad.map((b) => <span key={b as string} className="error" role="alert">{b} </span>)}
      {busy ? t("Trying to bring the tree back from the newest backups…") : last && good?.length ? tn((last.here?.persons ?? last.folder?.persons)!, "Tried {good}: opened, with {n} person. Done every week, without touching the tree", "Tried {good}: opened, with {n} people. Done every week, without touching the tree", { good: listOf(good) }) : !bad.length && t("Every week the newest backups are opened and read, without touching the tree")}</>}>
      <span role="status">{busy ? t("Testing…") : bad.length ? t("No") : last && good?.length ? <>{t("✓ Tested {date}", { date: new Date(last.at).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" }) })}</> : t("Not tested yet")}</span>
      {st.backups.length > 0 && !busy && <button className="link" onClick={onTest}>{t("Test now")}</button>}
    </Row>
  );
}

function since(b: BackupRow) {
  return b.current ? t("Same as the tree now") : b.changesSince ? tn(b.changesSince, "{n} change since", "{n} changes since") : "";
}

/** What most come for is the newest. */
const FIRST = 6;
function List({ rows, onRestore, onRemove }: { rows: BackupRow[]; onRestore: (b: BackupRow) => void; onRemove?: (b: BackupRow) => void }) {
  const [all, setAll] = useState(false), some = all || rows.length <= FIRST + 2 ? rows : rows.slice(0, FIRST);
  return (<>
    <ul className="ck-list">
      {some.map((b) => (
        <li key={b.file}>
          <div className="ck-main">
            <div><strong>{when(b.at)}</strong> <span className="muted small">{say(WHY[b.info?.reason ?? "auto"])}{since(b) ? ` · ${since(b)}` : ""}</span></div>
            {b.info?.note && <div>{ago(b.info.note)}</div>}
            <div className="small muted">
              {b.info ? `${tn(b.info.persons, "{n} person", "{n} people")}${b.info.last ? ` · ${t("last change: {change}", { change: ago(b.info.last.label) })}` : ""} · ` : `${t("Can't be read")} · `}{size(b.bytes)}
            </div>
          </div>
          <div className="dp-acts">
            <button disabled={b.current} title={b.current ? t("The tree is already the same") : undefined} onClick={() => onRestore(b)}>{t("Restore…")}</button>
            {onRemove && <a className="bk-dl" href={treeUrl(`/api/backups/${b.file}/download`)} download>{t("Download")}</a>}
            {onRemove && <button className="danger-quiet" aria-label={t("Delete the backup from {date}", { date: when(b.at) })} onClick={() => onRemove(b)}>{t("Delete…")}</button>}
          </div>
        </li>
      ))}
    </ul>
    {some.length < rows.length && <button className="more" onClick={() => setAll(true)}>{t("Show all {n}", { n: rows.length })}</button>}
  </>);
}

function MakeDialog({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<unknown> }) {
  const [note, setNote] = useState("");
  return (
    <Dialog title={t("Back up now")} saveLabel={t("Back up")} onClose={onClose} onSave={async () => { await api.makeBackup(note.trim() || undefined); await onDone(); }}>
      <Field label={t("Note (optional)")}><input value={note} maxLength={200} placeholder={t("Before the big clean-up")} onChange={(e) => setNote(e.target.value)} /></Field>
    </Dialog>
  );
}

const Folder = () => <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 4.5a1 1 0 0 1 1-1h3.4l1.4 1.6h6.2a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>;

function FolderDialog({ st, onClose, onDone }: { st: BackupStatus; onClose: () => void; onDone: () => Promise<unknown> }) {
  const [look, setLook] = useState<FolderLook>(), [folder, setFolder] = useState(st.folder ?? ""), [error, setError] = useState<string>();
  const asked = useRef(0);
  const go = useCallback((path?: string) => {
    const n = ++asked.current;
    api.lookForFolder(path).then((l) => { if (n !== asked.current) return; setLook(l); setError(undefined); if (l.use) setFolder(l.use); }).catch((e) => { if (n === asked.current) setError(errorText(e)); });
  }, []);
  useEffect(() => go(st.folder ?? undefined), [go, st.folder]);
  const stop = async () => { await api.backupSettings({ folder: null }); await onDone(); };
  const danger = st.folder ? { label: t("Stop copying"), confirm: t("Stop? The copies already there stay."), run: stop } : undefined;
  const title = t("Folder for the second copy");

  if (!look) return <Dialog title={title} readOnly onClose={onClose} onSave={() => {}}>{error ? <p className="error" role="alert">{error}</p> : <div className="spinner" />}</Dialog>;
  if (look.docker && !look.places.length) return (
    <Dialog title={title} readOnly danger={danger} onClose={onClose} onSave={() => {}}>
      <p>{rich("The program runs in a container, and has not been given a folder for copies yet. On the server, next to <a>compose.yaml</a>, make a file <b>compose.override.yaml</b> with this in it:", { a: (s) => <code>{s}</code>, b: (s) => <code>{s}</code> })}</p>
      <pre className="bk-code">{t("services:\n  atavus:\n    volumes:\n      - /folder/on/the/server:/backups")}</pre>
      <p>{t("Put your own folder before the colon, such as a network share connected to the server. User 1000 must be able to write there. Then run this, and come back here:")}</p>
      <pre className="bk-code">{t("docker compose up -d")}</pre>
    </Dialog>
  );
  /** The place that the folder shown is in: "/" and "C:\\" hold the rest, but the home folder is nearer. */
  const within = (place: string, path: string) => { const holds = (p: string) => `${path.toLowerCase()}/`.replaceAll("\\", "/").startsWith(`${p.toLowerCase().replaceAll("\\", "/").replace(/\/$/, "")}/`); return holds(place) && !look.places.some((o) => o.path.length > place.length && holds(o.path)); };
  const inside = (name: string) => { const p = look.path!, s = p.includes("\\") ? "\\" : "/"; return p.endsWith(s) ? p + name : p + s + name; };
  return (
    <Dialog title={title} saveLabel={t("Use this folder")} onClose={onClose} danger={danger}
      onSave={async () => {
        await api.backupSettings({ folder });
        if (folder.trim() !== st.folder) await api.copyBackup();
        await onDone();
      }}>
      <details className="bk-where"><summary>{t("Where is a good place?")}</summary><GoodPlaces docker={look.docker} /></details>
      <div className="bk-pick">
        <div className="bk-places" role="group" aria-label={t("Where to look")}>
          {look.places.map((p) => <button key={p.path} type="button" className={look.path && within(p.path, look.path) ? "on" : ""} aria-pressed={!!look.path && within(p.path, look.path)} onClick={() => go(p.path)}>{p.name}</button>)}
        </div>
        <div className="bk-browse">
          {!look.path ? <p className="muted">{t("Choose where to look, on the left. What you open is shown here.")}</p> : <>
            <div className="bk-at"><button type="button" disabled={!look.parent} onClick={() => go(look.parent)}>{t("↑ Up")}</button> <strong className="bk-path">{look.path}</strong></div>
            {look.error ? <p className="error" role="alert">{look.error}</p> : look.folders?.length ? <ul>{look.folders.map((f) => <li key={f}><button type="button" onClick={() => go(inside(f))}><Folder />{f}</button></li>)}</ul> : <p className="muted">{t("No folders in here. The copies can still go here.")}</p>}
          </>}
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <Field label={t("The copies go in")} hint={look.docker ? t("A folder for this tree only. It is made if it doesn't exist.") : t("Filled in from what you open above. It is a folder for this tree only, made if it doesn't exist. You can type a path too, such as a network share.")}>
        <span className="bk-typed"><input value={folder} required spellCheck={false} placeholder={t("Nothing chosen yet")} onChange={(e) => setFolder(e.target.value)} />
          <button type="button" disabled={!folder.trim() || folder === look.use} onClick={() => go(folder.trim())}>{t("Open it above")}</button></span>
      </Field>
      {look.sameDisk && folder === look.use && <p className="error" role="status">{say(SAME_DISK)}</p>}
      <p>{t("The whole tree and every photo are copied there now; after that, only what is new. Each file is checked after copying.")}</p>
      <p>{who.login ? t("Copies are not encrypted: anyone who can open the folder can read them. The accounts are copied along, with the passwords scrambled.") : t("Copies are not encrypted: anyone who can open the folder can read them.")}</p>
    </Dialog>
  );
}

function UploadedDialog({ u, name, onClose }: { u: UploadedBackup; name: string; onClose: () => void }) {
  const restore = async () => {
    const r = await api.restoreBackup("", "upload");
    leaveMessage((r.missing ? tn(r.missing, "The tree is as it was in {name}. {n} photo or document is missing.", "The tree is as it was in {name}. {n} photos and documents are missing.", { name }) : t("The tree is as it was in {name}.", { name })));
    location.reload();
    await new Promise(() => {}); // the dialog stays until the page is gone
  };
  if (u.current) return <Dialog title={t("Nothing to restore")} readOnly onClose={onClose} onSave={() => {}}><p>{t("The tree is already the same as in {name}.", { name })}</p></Dialog>;
  return (
    <Dialog title={t("Go back to this backup?")} saveLabel={t("Restore")} saveDanger onClose={onClose} onSave={restore}>
      <p>{rich("{name} can be used. It holds “{tree}”, with {people} and {families}", { name: <strong>{name}</strong>, tree: u.tree, people: tn(u.persons, "{n} person", "{n} people"), families: tn(u.families, "{n} family", "{n} families") })}{u.at && <>{t(", last changed {date}", { date: when(u.at) })}</>}{u.last && ` (${ago(u.last)})`}.</p>
      {u.common === 0 && <p className="error" role="alert">{t("Nobody in it is in this tree. It looks like a backup of another tree: everything here would be replaced by it. To have both, make a new tree first, and restore it there.")}</p>}
      <p>{t("The whole tree becomes what it is in the file: people, facts, sources, settings and the history of changes. Photo files are not in it; those that are here stay.")}</p>
      <p>{t("The tree as it is now is backed up first, as “{restore}”. To change your mind, restore that one.", { restore: say(WHY.restore) })}</p>
    </Dialog>
  );
}

function RestoreDialog({ b, from, onClose }: { b: BackupRow; from: "here" | "folder"; onClose: () => void }) {
  const restore = async () => {
    const r = await api.restoreBackup(b.file, from);
    const photos = r.missing ? ` ${tn(r.missing, "{n} photo or document is missing.", "{n} photos and documents are missing.")}` : r.fetched ? ` ${tn(r.fetched, "{n} photo or document brought back.", "{n} photos and documents brought back.")}` : "";
    try { sessionStorage.setItem(AFTER, t("The tree is as it was on {date}.", { date: when(b.at) }) + photos); } catch { /* no message, then */ }
    location.reload();
    await new Promise(() => {}); // the dialog stays until the page is gone
  };
  return (
    <Dialog title={t("Go back to this backup?")} saveLabel={t("Restore")} saveDanger onClose={onClose} onSave={restore}>
      <p>{b.info ? richN(b.info.persons, "The tree becomes what it was on {date}, with {n} person: people, facts, sources, settings and the history of changes.", "The tree becomes what it was on {date}, with {n} people: people, facts, sources, settings and the history of changes.", { date: <strong>{when(b.at)}</strong> }) : rich("The tree becomes what it was on {date}: people, facts, sources, settings and the history of changes.", { date: <strong>{when(b.at)}</strong> })}</p>
      {!!b.changesSince && <p>{tn(b.changesSince, "{n} change made since then is taken away.", "{n} changes made since then are taken away.")}</p>}
      <p>{t("The tree as it is now is backed up first, as “{restore}”. To change your mind, restore that one.", { restore: say(WHY.restore) })}</p>
    </Dialog>
  );
}
