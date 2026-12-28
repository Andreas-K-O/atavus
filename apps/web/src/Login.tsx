// Before the app: signing in, the very first account, and invitations. And in
// the app: one's own account.

import { rich } from "./words";
import { t } from "@atavus/model";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { SIGNED_OUT } from "./api";
import { leaveMessage } from "./Backups";
import { Dialog, Field } from "./editors";
import { LanguageCorner } from "./LanguageChoice";
import { account, askWho, myRole, who, type LinkInfo } from "./me";
import { ToolPage } from "./Menus";
import { Brand } from "./Trees";

const Card = ({ children, over }: { children: ReactNode; over?: boolean }) => <div className={`tr-start${over ? " li-over" : ""}`}><div className="tr-card li-card">{!over && <Brand />}{children}{!over && <LanguageCorner />}</div></div>;

/** What the outside service had to say, sent back in the address. */
function ssoSaid(): string | undefined {
  const said = new URLSearchParams(location.hash.slice(1)).get("sso") ?? undefined;
  if (said) history.replaceState(null, "", location.pathname);
  return said;
}

/** Shows the app to who may see it, and to others the page they need first. */
export function Gate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"wait" | "failed" | "in" | "out" | "first" | "join" | "look">("wait"), [over, setOver] = useState(false), [said, setSaid] = useState<string>();
  useEffect(() => {
    if (location.pathname === "/join") { setState("join"); return; }
    if (location.pathname === "/look") { setState("look"); return; }
    askWho().then((w) => {
      const s = ssoSaid();
      if (s && w.user) leaveMessage(s === "connected" ? t("You can sign in with {sso} from now on.", { sso: w.sso ?? "" }) : s); else if (s) setSaid(s);
      setState(!w.login || w.user ? "in" : w.setUp ? "first" : "out");
    }, () => setState("failed"));
    // signed out while the page was open: sign in on top of it, so that nothing typed is lost
    const out = () => { if (who.user) setOver(true); };
    addEventListener(SIGNED_OUT, out);
    return () => removeEventListener(SIGNED_OUT, out);
  }, []);
  const load = () => location.reload();
  if (state === "wait") return <div className="splash"><div className="spinner" /></div>;
  if (state === "failed") return <Card><h1>{t("The server doesn't answer")}</h1><p>{t("Is it running?")}</p><div><button className="primary" onClick={load}>{t("Try again")}</button></div></Card>;
  if (state === "join") return <Join />;
  if (state === "look") return <Look />;
  if (state === "first") return <First said={said} />;
  if (state === "out") return <SignIn said={said} onDone={load} />;
  if (over && who.user?.guest) return <NoLink said={t("This link doesn't work any more. Ask whoever sent it for a new one.")} />;
  return <>{children}{over && <SignIn over said={t("You were signed out. Sign in to go on where you were.")} onDone={() => {
    const id = who.user?.id;
    void askWho().then((w) => (w.user?.id === id ? setOver(false) : load()), load);
  }} />}</>;
}

function Form({ save, onSave, children }: { save: string; onSave: () => Promise<unknown>; children: ReactNode }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(undefined);
    try { await onSave(); } catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  };
  return <form onSubmit={(e) => void submit(e)}>{children}{error && <p className="error" role="alert">{error}</p>}<div className="tr-acts"><button type="submit" className="primary" disabled={busy}>{save}</button></div></form>;
}
const Sso = () => (who.sso ? <div className="li-sso"><span className="muted small">{t("or")}</span><a className="bk-dl" href="/api/sso/start">{t("Sign in with {sso}", { sso: who.sso })}</a></div> : null);

function SignIn({ said, over, onDone }: { said?: string; over?: boolean; onDone: () => void }) {
  const [name, setName] = useState(over ? who.user?.username ?? "" : ""), [password, setPassword] = useState("");
  return (
    <Card over={over}>
      <h1>{t("Sign in")}</h1>
      {said && <p className={over ? "" : "warn"} role="status">{said}</p>}
      <Form save={t("Sign in")} onSave={async () => { await account.signIn(name, password); onDone(); }}>
        <Field label={t("User name")}><input autoFocus={!name} required autoComplete="username" autoCapitalize="none" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t("Password")}><input autoFocus={!!name} required type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      </Form>
      {!over && <Sso />}
      <p className="muted small">{!over ? t("Forgotten your password? An owner of the family tree can give you a link to choose a new one. If you got a link to look at a tree, open that again.") : t("Forgotten your password? An owner of the family tree can give you a link to choose a new one.")}</p>
    </Card>
  );
}

interface New { name: string; username: string; password: string; again: string }
const NEW: New = { name: "", username: "", password: "", again: "" };
const same = (p: { password: string; again: string }) => {
  if (!p.password) throw new Error(t("Choose a password."));
  if (p.password !== p.again) throw new Error(t("The two passwords are not the same."));
};
function Passwords({ value: p, onChange, label = t("Password") }: { value: { password: string; again: string }; onChange: (p: { password: string; again: string }) => void; label?: string }) {
  return (
    <>
      <Field label={label} hint={t("Longer is safer. A few words in a row are easy to remember.")}><input required type="password" autoComplete="new-password" value={p.password} onChange={(e) => onChange({ ...p, password: e.target.value })} /></Field>
      <Field label={t("The same again")}><input required type="password" autoComplete="new-password" value={p.again} onChange={(e) => onChange({ ...p, again: e.target.value })} /></Field>
    </>
  );
}
const NewAccount = ({ value: p, onChange }: { value: New; onChange: (p: New) => void }) => (
  <>
    <Field label={t("Your name")} hint={t("Shown beside the changes you make")}><input autoFocus required maxLength={80} autoComplete="name" value={p.name} onChange={(e) => onChange({ ...p, name: e.target.value })} /></Field>
    <Field label={t("User name")} hint={t("To sign in with")}><input required maxLength={60} autoComplete="username" autoCapitalize="none" spellCheck={false} value={p.username} onChange={(e) => onChange({ ...p, username: e.target.value })} /></Field>
    <Passwords value={p} onChange={(x) => onChange({ ...p, ...x })} />
  </>
);

function First({ said }: { said?: string }) {
  const [p, setP] = useState(NEW);
  return (
    <Card>
      <h1>{t("Welcome")}</h1>
      <p>{t("Nobody has an account here yet. Yours is the first, and makes you the owner: you decide who else may come in, and what they may do.")}</p>
      {said && <p className="warn">{said}</p>}
      <Form save={t("Make my account")} onSave={async () => { same(p); await account.setUp(p); location.reload(); }}><NewAccount value={p} onChange={setP} /></Form>
      <Sso />
    </Card>
  );
}

const NoLink = ({ said }: { said: string }) => <Card><h1>{t("This link can't be opened")}</h1><p>{said}</p></Card>;
/** A link to look at a tree: opens it at once, without an account. */
function Look() {
  const [error, setError] = useState<string>(), [as, setAs] = useState<string>(), asked = useRef(false);
  const open = () => void account.open(location.hash.slice(1)).then((r) => { if (r.as !== undefined && !r.sees) setAs(r.as); else location.replace(`/t/${encodeURIComponent(r.tree)}/`); }, (e: Error) => setError(e.message));
  useEffect(() => { if (!asked.current) { asked.current = true; open(); } }, []);
  if (error) return <NoLink said={error} />;
  if (as !== undefined) return <Card><h1>{t("You are signed in as {as}", { as })}</h1><p>{t("That account can't see this tree. To look at it with the link, sign out first.")}</p><div className="tr-acts"><button className="primary" onClick={() => void account.signOut().then(open, (e: Error) => setError(e.message))}>{t("Sign out and open the tree")}</button></div></Card>;
  return <div className="splash"><div className="spinner" />{t("Opening the tree…")}</div>;
}

function Join() {
  const token = useRef(location.hash.slice(1)), [link, setLink] = useState<LinkInfo>(), [error, setError] = useState<string>(), [p, setP] = useState(NEW);
  useEffect(() => { account.look(token.current).then((l) => { setLink(l); setP((x) => ({ ...x, name: l.name })); }, (e: Error) => setError(e.message)); }, []);
  if (error) return <Card><h1>{t("This link doesn't work")}</h1><p>{error}</p><div><a href="/">{t("To the start page")}</a></div></Card>;
  if (!link) return <Card><div className="spinner" /></Card>;
  const go = async () => { same(p); await account.accept(token.current, p); location.replace("/"); };
  if (link.kind === "reset") return (
    <Card>
      <h1>{t("A new password")}</h1>
      <p>{rich("For {name}. Your user name is {username}.", { name: link.name, username: <strong>{link.username}</strong> })}</p>
      <Form save={t("Save and sign in")} onSave={go}><Passwords value={p} onChange={(x) => setP({ ...p, ...x })} /></Form>
    </Card>
  );
  return (
    <Card>
      <h1>{t("Welcome, {name}", { name: link.name })}</h1>
      <p>{t("{by} has invited you to", { by: link.by })}{" "}{link.trees.length === 1 ? <>{rich("the family tree {trees}", { trees: <strong>{link.trees[0]}</strong> })}</> : link.trees.length ? <>{t("{n} family trees", { n: link.trees.length })}</> : t("the family trees here")}{t(". Choose how you want to sign in.")}</p>
      <Form save={t("Make my account")} onSave={go}><NewAccount value={p} onChange={setP} /></Form>
    </Card>
  );
}

// ---------------------------------------------------------------- one's own account

/** What one can do with one's own account, and the dialogs for it. */
function useAccount() {
  const [asking, setAsking] = useState<"name" | "password" | "others" | "mail">(), [mail, setMail] = useState({ email: "", notices: true }), [tested, setTested] = useState(""), [name, setName] = useState(""), [p, setP] = useState({ current: "", password: "", again: "" });
  const u = who.user, close = () => setAsking(undefined);
  const ask = (what: "name" | "password" | "others" | "mail") => { setMail({ email: u?.email ?? "", notices: u?.notices ?? true }); setTested(""); setName(u?.name ?? ""); setP({ current: "", password: "", again: "" }); setAsking(what); };
  const signOut = () => void account.signOut().finally(() => { location.href = "/"; });
  const connect = () => { location.href = "/api/sso/start?connect"; };
  const dialogs = u && <>
    {asking === "name" && <Dialog title={t("Your name")} onClose={close} onSave={async () => { await account.rename(name); await askWho(); }}><Field label={t("Name")} hint={t("Shown beside the changes you make from now on")}><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field></Dialog>}
    {asking === "mail" && (
      <Dialog title={t("E-mail")} onClose={close} onSave={async () => { await account.mail(mail.email, mail.notices); await askWho(); }}>
        <Field label={t("Your e-mail address")} hint={t("Only used to send you messages. The owners of this server can read it; leave it empty to take it away.")}>
          <input type="email" autoComplete="email" maxLength={200} value={mail.email} onChange={(e) => setMail({ ...mail, email: e.target.value })} />
        </Field>
        <label className="check"><input type="checkbox" checked={mail.notices} onChange={(e) => setMail({ ...mail, notices: e.target.checked })} />{" "}{t("Tell me about suggestions: new ones in trees I edit, and answers to mine")}</label>
        <div className="li-test">
          <button type="button" disabled={!mail.email.trim() || tested === "…"} onClick={() => { setTested("…"); void account.mail(mail.email, mail.notices).then(askWho).then(() => account.testMail()).then(() => setTested(t("Sent to {email}. Look in the junk mail too.", { email: mail.email.trim() })), (e: Error) => setTested(e.message)); }}>{t("Save and send a test")}</button>
          <span className="muted small" role="status">{tested}</span>
        </div>
      </Dialog>
    )}
    {asking === "password" && (
      <Dialog title={t("Password")} onClose={close} onSave={async () => { same(p); await account.password(p.current, p.password); u.password = true; }}>
        {u.password && <Field label={t("The password you have now")}><input type="password" autoComplete="current-password" value={p.current} onChange={(e) => setP({ ...p, current: e.target.value })} /></Field>}
        <p className="muted small">{t("Your user name is {username}. Other devices are signed out.", { username: u.username })}</p>
        <Passwords label={t("New password")} value={p} onChange={(x) => setP({ ...p, ...x })} />
      </Dialog>
    )}
    {asking === "others" && <Dialog title={t("Sign out on other devices?")} saveLabel={t("Sign out there")} onClose={close} onSave={async () => { await account.signOutOthers(); }}><p>{t("You stay signed in here. Everywhere else you will be asked for your password again.")}</p></Dialog>}
  </>;
  return { u, ask, signOut, connect, dialogs };
}

/** Settings › My account. */
export function AccountPage({ onClose }: { onClose: () => void }) {
  const { u, ask, signOut, connect, dialogs } = useAccount();
  if (!u) return null;
  const role = myRole();
  const row = (label: string, hint: ReactNode, button: ReactNode) => <div className="set-row"><div><strong>{label}</strong><span className="muted small">{hint}</span></div>{button}</div>;
  return (
    <ToolPage name="account-page" label={t("My account")} onClose={onClose}>
      <p className="muted">{role === "owner" ? t("You are an owner: you can do everything.") : role === "editor" ? t("You can edit this tree.") : t("You can look at this tree.")}</p>
      <div>
        {row(t("Name"), <>{t("{name}. Shown beside the changes you make", { name: u.name })}</>, <button onClick={() => ask("name")}>{t("Change…")}</button>)}
        {row(t("Password"), <>{t("Your user name is {username}", { username: u.username })}</>, <button onClick={() => ask("password")}>{u.password ? t("Change…") : t("Choose one…")}</button>)}
        {who.sso && row(t("Sign in with {sso}", { sso: who.sso }), u.outside ? t("Connected") : t("Instead of typing your password"), !u.outside && <button onClick={connect}>{t("Connect…")}</button>)}
        {who.mail && row("E-mail", !u.email ? t("To be told about suggestions") : u.notices ? <>{t("Suggestions are sent to {email}", { email: u.email })}</> : <>{t("{email}. Nothing is sent", { email: u.email })}</>, <button onClick={() => ask("mail")}>{u.email ? t("Change…") : t("Add…")}</button>)}
        {row(t("Other devices"), t("Sign out everywhere but here"), <button onClick={() => ask("others")}>{t("Sign out there…")}</button>)}
        {row(t("Sign out"), t("On this device"), <button onClick={signOut}>{t("Sign out")}</button>)}
      </div>
      {dialogs}
    </ToolPage>
  );
}

/** The same as a menu, for the pages where there is no tree and so no settings. */
export function AccountMenu() {
  const [open, setOpen] = useState(false), box = useRef<HTMLSpanElement>(null), { u, ask, signOut, connect, dialogs } = useAccount();
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); setOpen(false); } };
    addEventListener("mousedown", down); addEventListener("keydown", key, true);
    return () => { removeEventListener("mousedown", down); removeEventListener("keydown", key, true); };
  }, [open]);
  if (!u) return null;
  const item = (label: string, act: () => void) => <button role="menuitem" className="menu-item" onClick={() => { setOpen(false); act(); }}><span className="menu-label">{label}</span></button>;
  return (
    <span className="menu-wrap" ref={box}>
      <button className={`li-me${open ? " on" : ""}`} aria-haspopup="menu" aria-expanded={open} aria-label={t("Your account: {name}", { name: u.name })} title={t("Signed in as {name}", { name: u.name })} onClick={() => setOpen(!open)}>{[...u.name][0]!.toUpperCase()}</button>
      {open && (
        <div className="menu-panel li-panel" role="menu" aria-label={t("Your account")}>
          <div className="li-who"><strong>{u.name}</strong></div>
          <div className="menu-group">
            {item(t("Change name…"), () => ask("name"))}
            {item(u.password ? t("Change password…") : t("Choose a password…"), () => ask("password"))}
            {who.mail && item("E-mail…", () => ask("mail"))}
            {who.sso && !u.outside && item(t("Sign in with {sso} too…", { sso: who.sso }), connect)}
            {item(t("Sign out on other devices…"), () => ask("others"))}
          </div>
          <div className="menu-group">{item(t("Sign out"), signOut)}</div>
        </div>
      )}
      {dialogs}
    </span>
  );
}
