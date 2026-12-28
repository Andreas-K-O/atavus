// Settings › People and access: who can sign in, what they may do, and
// invitations; and links to look at a tree without an account. For owners.

import { locale, rich } from "./words";
import { say, t, msg } from "@atavus/model";
import { useCallback, useEffect, useState } from "react";
import { errorText, trees, type TreeRow } from "./api";
import { CalendarAddress, calendarSays } from "./Calendars";
import { ToolPage } from "./Menus";
import { Dialog, Field } from "./editors";
import { here, TREE } from "./tree-address";
import { users, who, type Access, type CalendarLink, type GuestLink, type Link, type Person } from "./me";

const EVERY = "*", ROLE = { viewer: msg("Can look"), editor: msg("Can edit") };
/** A day as a date field has it, counted from today; and the last moment of one, here where the link is made. */
const dayAhead = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const endOfDay = (d: string) => new Date(`${d}T23:59:59`).toISOString();
const day = (at: string) => new Date(at).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });

interface Rights { owner: boolean; access: Access; living: boolean }
const FIRST: Rights = { owner: false, access: { [EVERY]: "viewer" }, living: false };
/** There is a tree they can only look at. */
const looks = (r: Rights) => !r.owner && r.access[EVERY] !== "editor" && Object.values(r.access).includes("viewer");
type Kind = "viewer" | "editor" | "some" | "owner";
const kindOf = (r: Rights): Kind => (r.owner ? "owner" : r.access[EVERY] && Object.keys(r.access).length === 1 ? r.access[EVERY] : "some");
const inWords = (r: Rights, all: TreeRow[]): string => {
  if (r.owner) return t("Owner: can do everything");
  const parts = Object.entries(r.access).flatMap(([tree, role]) => { const name = tree === EVERY ? t("all trees") : all.find((x) => x.id === tree)?.name; return name ? [`${say(ROLE[role])}: ${name}`] : []; });
  return parts.length ? parts.join(" · ") + (looks(r) ? ` · ${r.living ? t("sees living people") : t("living people hidden")}` : "") : t("No trees");
};

function RightsPicker({ value, all, onChange }: { value: Rights; all: TreeRow[]; onChange: (r: Rights) => void }) {
  const [kind, setKind] = useState<Kind>(kindOf(value));
  const pick = (k: Kind) => { setKind(k); onChange(k === "owner" ? { ...value, owner: true, access: {} } : { ...value, owner: false, access: k === "some" ? {} : { [EVERY]: k } }); };
  const kinds: [Kind, string, string][] = [
    ["viewer", t("Look at all trees"), t("Look around, make charts and reports, change nothing")],
    ["editor", t("Edit all trees"), t("Also add, change and remove people, photos and sources")],
    ["owner", t("Owner"), t("Everything: also backups, making and removing trees, and who may come in")],
    ["some", t("Choose for each tree"), ""],
  ];
  return (
    <fieldset className="pp-rights">
      <legend className="field-label">{t("What may they do?")}</legend>
      {kinds.map(([k, label, hint]) => (
        <label key={k} className="pp-right"><input type="radio" name="right" checked={kind === k} onChange={() => pick(k)} /><span>{label}{hint && <span className="muted small">{hint}</span>}</span></label>
      ))}
      {kind === "some" && (
        <ul className="tr-pick">{all.map((x) => (
          <li key={x.id}><span>{x.name}</span>
            <select aria-label={x.name} value={value.access[x.id] ?? ""} onChange={(e) => { const { [x.id]: _, ...rest } = value.access; onChange({ ...value, owner: false, access: e.target.value ? { ...rest, [x.id]: e.target.value as "viewer" } : rest }); }}>
              <option value="">{t("Can't see it")}</option><option value="viewer">{say(ROLE.viewer)}</option><option value="editor">{say(ROLE.editor)}</option>
            </select></li>
        ))}</ul>
      )}
      {looks(value) && <>
        <label className="pp-right pp-living"><input type="checkbox" checked={value.living} onChange={(e) => onChange({ ...value, living: e.target.checked })} /><span>{t("Sees living people")}
          <span className="muted small">{value.living ? t("Names, dates, photos and notes of everyone, as you see them.") : t("Off: someone living is only “Living” in the tree, without name, dates, photos or notes.")}{kind === "some" && Object.values(value.access).includes("editor") && ` ${t("In trees they can edit, they always see everyone.")}`}</span></span></label>
      </>}
    </fieldset>
  );
}

type Asking = { do: "invite" } | { do: "rights"; u: Person } | { do: "guest" } | { do: "copy"; g: GuestLink } | { do: "take"; g: GuestLink } | { do: "calendar"; c: CalendarLink } | { do: "no-calendar"; c: CalendarLink } | { do: "remove"; u: Person } | { do: "reset"; u: Person } | { do: "link"; url: string; name: string; reset?: boolean };

export function PeoplePage({ onClose, onCalendar }: { onClose: () => void; /** Where one is made: the report. */ onCalendar: () => void }) {
  const [list, setList] = useState<{ users: Person[]; links: Link[]; guests: GuestLink[]; calendars: CalendarLink[]; url?: string; backupAt: string | null }>(), [all, setAll] = useState<TreeRow[]>([]), [error, setError] = useState<string>(), [asking, setAsking] = useState<Asking>();
  const [name, setName] = useState(""), [rights, setRights] = useState<Rights>(FIRST), [copied, setCopied] = useState(false);
  const [guest, setGuest] = useState({ name: "", tree: "", living: false, until: "" });
  const load = useCallback(async () => { try { const [l, t] = await Promise.all([users.all(), trees.list()]); setList(l); setAll(t); setError(undefined); } catch (e) { setError(errorText(e)); } }, []);
  useEffect(() => { if (who.login) void load(); }, [load]);
  const close = () => setAsking(undefined);
  const showLink = (token: string, n: string, reset?: boolean) => { setCopied(false); setAsking({ do: "link", url: `${list?.url ?? location.origin}/join#${token}`, name: n, reset }); void load(); }; // not shown
  const lookAt = (g: GuestLink) => `${list?.url ?? location.origin}/look#${g.token}`, treeName = (id: string) => all.find((t) => t.id === id)?.name ?? id; // not shown
  const copy = async (url: string) => {
    // the clipboard is only there over https; the old way works everywhere
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { document.querySelector<HTMLInputElement>(".pp-link")?.select(); setCopied(document.execCommand("copy")); }
  };
  if (!who.login) return (
    <ToolPage name="pp-page" label={t("People and access")} onClose={onClose}>
      <p>{t("This program runs without signing in, so whoever can open this address can do everything. That is fine on your own computer.")}</p>
      <p>{rich("To let others in, run it on a server. There everyone gets an account of their own: some can only look, others can edit. It is turned on by itself there, or with the setting <a>ATAVUS_LOGIN=on</a>.", { a: (s) => <code>{s}</code> })}</p>
    </ToolPage>
  );
  return (
    <ToolPage name="pp-page" label={t("People and access")} onClose={onClose}>
      <div className="ck-top"><p>{t("Who can sign in here, and what they may do. For those who can only look, you choose whether they see living people.")}</p>
        <button className="primary" onClick={() => { setName(""); setRights(FIRST); setAsking({ do: "invite" }); }}>{t("Invite someone…")}</button></div>
      {error && <p className="error" role="alert">{error}</p>}
      {!list ? !error && <div className="spinner" /> : <>
        <ul className="ck-list">{list.users.map((u) => (
          <li key={u.id}>
            <div className="ck-main"><div><strong>{u.name}</strong> <span className="muted small">{u.username}{u.id === who.user?.id && ` · ${t("you")}`}</span></div>
              <div className="small">{inWords(u, all)}</div>
              <div className="small muted">{u.seenAt ? t("Last here {date}", { date: day(u.seenAt) }) : t("Not been here yet")}{u.outside && who.sso && ` · ${t("signs in with {service}", { service: who.sso })}`}</div></div>
            <div className="dp-acts">
              <button onClick={() => { setRights({ owner: u.owner, access: u.access, living: u.living }); setAsking({ do: "rights", u }); }}>{t("What they may do…")}</button>
              {u.id !== who.user?.id && <><button onClick={() => setAsking({ do: "reset", u })}>{t("New password…")}</button><button className="danger-quiet" onClick={() => setAsking({ do: "remove", u })}>{t("Remove…")}</button></>}
            </div>
          </li>
        ))}</ul>
        {list.links.length > 0 && <>
          <h3 className="bk-head">{t("Links not used yet")}</h3>
          <ul className="ck-list">{list.links.map((l) => (
            <li key={l.id}><div className="ck-main"><div><strong>{l.name}</strong> <span className="muted small">{l.kind === "reset" ? t("new password") : t("invitation")}</span></div>{l.kind === "invite" && <div className="small">{inWords(l, all)}</div>}<div className="small muted">{t("Works until {date}", { date: day(l.expiresAt) })}</div></div>
              <div className="dp-acts"><button className="danger-quiet" onClick={() => void users.removeLink(l.id).then(load, (e) => setError(errorText(e)))}>{t("Take back")}</button></div></li>
          ))}</ul>
        </>}
        <div className="ck-top pp-look"><div><h3 className="bk-head">{t("Links to look at a tree")}</h3><p>{t("For relatives who only want to look: they open the link and see the tree, without an account. They can't change or suggest anything.")}</p></div>
          <button disabled={!all.length} onClick={() => { setGuest({ name: "", tree: all.find((t) => TREE && t.id === here())?.id ?? all[0]!.id, living: false, until: "" }); setAsking({ do: "guest" }); }}>{t("Make a link…")}</button></div>
        {list.guests.length > 0 && <ul className="ck-list">{list.guests.map((g) => (
          <li key={g.id}><div className="ck-main"><div><strong>{g.name}</strong> <span className="muted small">{treeName(g.tree)}</span></div>
            <div className="small">{g.living ? t("Shows living people") : t("Living people hidden")} · {g.expiresAt ? t("works until {date}", { date: day(g.expiresAt) }) : t("works until you take it back")}</div>
            <div className="small muted">{g.seenAt ? t("Last used {date}", { date: day(g.seenAt) }) : t("Not used yet")}</div></div>
            <div className="dp-acts"><button onClick={() => { setCopied(false); setAsking({ do: "copy", g }); }}>{t("Show the link…")}</button><button className="danger-quiet" onClick={() => setAsking({ do: "take", g })}>{t("Take back…")}</button></div></li>
        ))}</ul>}
        <div className="ck-top pp-look"><div><h3 className="bk-head">{t("Calendars to follow")}</h3><p>{t("Birthdays and anniversaries in the calendar apps of relatives, always up to date. They are made from the report Birthdays and anniversaries.")}</p></div>
          {TREE && <button onClick={onCalendar}>{t("Make a calendar…")}</button>}</div>
        {list.calendars.length > 0 && <ul className="ck-list">{list.calendars.map((c) => (
          <li key={c.id}><div className="ck-main"><div><strong>{c.name}</strong> <span className="muted small">{treeName(c.tree)}</span></div>
            <div className="small">{calendarSays(c)}</div>
            <div className="small muted">{c.seenAt ? t("Last fetched {date}", { date: day(c.seenAt) }) : t("Not used yet")}</div></div>
            <div className="dp-acts"><button onClick={() => setAsking({ do: "calendar", c })}>{t("Show the address…")}</button><button className="danger-quiet" onClick={() => setAsking({ do: "no-calendar", c })}>{t("Take back…")}</button></div></li>
        ))}</ul>}
        <p className="muted small">{list.backupAt ? t("The accounts are backed up when something changes, last on {date}: here, and with the second copy of each tree. How to bring them back is in the guide, docs/DOCKER.md.", { date: day(list.backupAt) }) : t("The accounts are backed up within an hour: here, and with the second copy of each tree. How to bring them back is in the guide, docs/DOCKER.md.")}</p>
      </>}
      {asking?.do === "invite" && (
        <Dialog title={t("Invite someone")} saveLabel={t("Make a link")} onClose={close} onSave={async () => { const r = await users.invite(name, rights.owner, rights.access, rights.living); showLink(r.token, name.trim()); return false as const; }}>
          <Field label={t("Their name")}><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
          <RightsPicker value={rights} all={all} onChange={setRights} />
          <p className="muted small">{t("You get a link to send them. They choose their own user name and password.")}</p>
        </Dialog>
      )}
      {asking?.do === "guest" && (
        <Dialog title={t("A link to look at a tree")} saveLabel={t("Make the link")} onClose={close} onSave={async () => { const g = await users.addGuest({ ...guest, until: guest.until ? endOfDay(guest.until) : null }); setCopied(false); setAsking({ do: "copy", g }); void load(); return false as const; }}>
          <Field label={t("Who is it for?")} hint={t("Only you see this")}><input value={guest.name} maxLength={80} placeholder={t("e.g. The cousins")} onChange={(e) => setGuest({ ...guest, name: e.target.value })} /></Field>
          <div className="grid2">
            <Field label={t("Tree")}><select value={guest.tree} onChange={(e) => setGuest({ ...guest, tree: e.target.value })}>{all.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
            <Field label={t("It works")}><select value={guest.until ? "date" : ""} onChange={(e) => setGuest({ ...guest, until: e.target.value && dayAhead(30) })}><option value="">{t("Until I take it back")}</option><option value="date">{t("Until a date")}</option></select></Field>
            {guest.until && <Field label={t("Last day")} hint={t("It works all of that day")}><input type="date" required value={guest.until} min={dayAhead(0)} onChange={(e) => { if (e.target.value) setGuest({ ...guest, until: e.target.value }); }} /></Field>}
          </div>
          <label className="pp-right pp-living"><input type="checkbox" checked={guest.living} onChange={(e) => setGuest({ ...guest, living: e.target.checked })} /><span>{t("Show living people")}
            <span className="muted small">{guest.living ? t("Names, dates, photos and notes of everyone. Whoever gets hold of the link sees them too.") : t("Off: someone living is only “Living” in the tree, without name, dates, photos or notes.")}</span></span></label>
        </Dialog>
      )}
      {asking?.do === "copy" && (
        <Dialog title={t("The link for {name}", { name: asking.g.name })} readOnly onClose={close} onSave={() => {}}>
          <p>{asking.g.expiresAt ? t("Whoever has this link can look at {name}, also if it is passed on. It works on a phone too, as often as they like, until {date}.", { name: treeName(asking.g.tree), date: day(asking.g.expiresAt) }) : t("Whoever has this link can look at {name}, also if it is passed on. It works on a phone too, as often as they like, until you take it back.", { name: treeName(asking.g.tree) })}</p>
          <div className="pp-copy"><input className="pp-link" readOnly value={lookAt(asking.g)} aria-label={t("Link")} onFocus={(e) => e.target.select()} /><button type="button" className="primary" onClick={() => void copy(lookAt(asking.g))}>{copied ? t("Copied ✓") : t("Copy")}</button></div>
          <p className="muted small">{t("They must be able to reach {host} from where they are. To see what they see, open the link in a private window: here you stay signed in as yourself.", { host: new URL(lookAt(asking.g)).host })}</p>
        </Dialog>
      )}
      {asking?.do === "take" && <Dialog title={t("Take back the link for {name}?", { name: asking.g.name })} saveLabel={t("Take back")} saveDanger onClose={close} onSave={async () => { await users.remove(asking.g.id); void load(); }}><p>{t("It stops working at once, also for those who have the tree open. You can make a new one, but this one can't be brought back.")}</p></Dialog>}
      {asking?.do === "calendar" && <CalendarAddress c={asking.c} base={list?.url} onClose={close} />}
      {asking?.do === "no-calendar" && <Dialog title={t("Take back the calendar for {name}?", { name: asking.c.name })} saveLabel={t("Take back")} saveDanger onClose={close} onSave={async () => { await users.removeCalendar(asking.c.id); void load(); }}><p>{t("The address stops working at once. Some apps keep showing the days they have until the calendar is removed there.")}</p></Dialog>}
      {asking?.do === "rights" && <Dialog title={asking.u.name} onClose={close} onSave={async () => { await users.setAccess(asking.u.id, rights.owner, rights.access, rights.living); if (asking.u.id === who.user?.id) location.reload(); void load(); }}><RightsPicker value={rights} all={all} onChange={setRights} /></Dialog>}
      {asking?.do === "remove" && <Dialog title={t("Remove {name}?", { name: asking.u.name })} saveLabel={t("Remove")} saveDanger onClose={close} onSave={async () => { await users.remove(asking.u.id); void load(); }}><p>{t("They are signed out at once and can't come in any more. What they changed in the trees stays, with their name in the history.")}</p></Dialog>}
      {asking?.do === "reset" && <Dialog title={t("A new password for {name}?", { name: asking.u.name })} saveLabel={t("Make a link")} onClose={close} onSave={async () => { const r = await users.reset(asking.u.id); showLink(r.token, asking.u.name, true); return false as const; }}><p>{t("You get a link to send them, to choose a new password with. The old one works until they do.")}</p></Dialog>}
      {asking?.do === "link" && (
        <Dialog title={t("The link for {name}", { name: asking.name })} readOnly onClose={close} onSave={() => {}}>
          <p>{asking.reset ? t("Send this to {name}, and to nobody else: whoever opens it first can use it. It works once, for two days, and is shown only now.", { name: asking.name }) : t("Send this to {name}, and to nobody else: whoever opens it first can use it. It works once, for seven days, and is shown only now.", { name: asking.name })}</p>
          <div className="pp-copy"><input className="pp-link" readOnly value={asking.url} aria-label={t("Link")} onFocus={(e) => e.target.select()} /><button type="button" className="primary" onClick={() => void copy(asking.url)}>{copied ? t("Copied ✓") : t("Copy")}</button></div>
        </Dialog>
      )}
    </ToolPage>
  );
}
