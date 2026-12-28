// Calendars of birthdays that relatives' phones and calendar apps fetch by
// themselves: making one from the report, its address, and the list under
// People and access. For owners, on a server where people sign in.

import { t, type ReportValues } from "@atavus/model";
import { useState } from "react";
import { rich } from "./words";
import { Dialog, Field } from "./editors";
import { here } from "./tree-address";
import { may, users, who, type CalendarLink } from "./me";

export const canCalendar = () => who.login && !!who.user?.owner && may.own;
const urlOf = (c: CalendarLink, base?: string) => `${base ?? location.origin}/api/calendar/${c.token}.ics`; // not shown

/** What is in it, in words. */
export function calendarSays(c: Pick<CalendarLink, "values" | "living">): string {
  const v = c.values;
  return [v.births && t("Birthdays"), v.weddings && t("Weddings"), v.deaths && t("Days of death"), v.who ? t("only the closest family") : t("The whole tree"), v.everyone && t("Also of those who have died"), !c.living && t("Living people hidden")].filter(Boolean).join(" · ");
}

export function CalendarAddress({ c, base, onClose }: { c: CalendarLink; base?: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false), url = urlOf(c, base);
  const copy = async () => {
    // the clipboard is only there over https; the old way works everywhere
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { document.querySelector<HTMLInputElement>(".pp-link")?.select(); setCopied(document.execCommand("copy")); }
  };
  return (
    <Dialog title={t("The calendar for {name}", { name: c.name })} readOnly onClose={onClose} onSave={() => {}}>
      <p>{t("Add this address in a calendar app. New birthdays come by themselves, usually within a day.")}</p>
      <div className="pp-copy"><input className="pp-link" readOnly value={url} aria-label={t("Address")} onFocus={(e) => e.target.select()} /><button type="button" className="primary" onClick={() => void copy()}>{copied ? t("Copied ✓") : t("Copy")}</button></div>
      <ul className="cal-how">
        <li>{rich("<b>iPhone and iPad:</b> Calendar › Calendars › Add Calendar › Add Subscription Calendar", { b: (s) => <strong>{s}</strong> })}</li>
        <li>{rich("<b>Mac:</b> Calendar › File › New Calendar Subscription", { b: (s) => <strong>{s}</strong> })}</li>
        <li>{rich("<b>Android:</b> with an app such as ICSx⁵, which shows it in the phone's own calendar", { b: (s) => <strong>{s}</strong> })}</li>
        <li>{rich("<b>Thunderbird:</b> New Calendar › On the Network", { b: (s) => <strong>{s}</strong> })}</li>
      </ul>
      <p className="muted small">{t("The phone or computer must be able to reach {host}, at least now and then. Google Calendar and Outlook on the web fetch calendars over the internet, so they can't use a server that is only at home. For them, save the report for a calendar app and send the file.", { host: new URL(url).host })}</p>
      <p className="muted small">{t("Whoever has the address sees what is in the calendar, also if it is passed on. Take it back under Settings › People and access.")}</p>
    </Dialog>
  );
}

/** Make one with the choices of the report. */
export function MakeCalendar({ values, person, living: shown, onClose }: { values: ReportValues; person?: string; living: boolean; onClose: () => void }) {
  const [name, setName] = useState(""), [living, setLiving] = useState(shown), [made, setMade] = useState<{ c: CalendarLink; base?: string }>();
  if (made) return <CalendarAddress {...made} onClose={onClose} />;
  return (
    <Dialog title={t("A calendar to follow")} saveLabel={t("Make the address")} onClose={onClose} onSave={async () => {
      const c = await users.addCalendar({ name, tree: here(), ...(person && { person }), living, values }), base = await users.all().then((l) => l.url, () => undefined);
      setMade({ c, base });
      return false as const;
    }}>
      <p>{t("Relatives add an address to their calendar app, and get the birthdays with the age, also of those you add later. They need no account.")}</p>
      <Field label={t("Who is it for?")} hint={t("Only you see this")}><input value={name} maxLength={80} placeholder={t("e.g. The cousins")} onChange={(e) => setName(e.target.value)} /></Field>
      <p className="small">{t("In it: {what}. This is what is chosen in the report, for the whole year.", { what: calendarSays({ values, living: true }) })}</p>
      <label className="pp-right pp-living"><input type="checkbox" checked={living} onChange={(e) => setLiving(e.target.checked)} /><span>{t("Show living people")}
        <span className="muted small">{living ? t("Names and birth dates of living people. Whoever gets hold of the address sees them too. Those marked private are left out.") : t("Off: only those who have died are in it.")}</span></span></label>
    </Dialog>
  );
}
