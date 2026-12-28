// Looking for a person on other sites: the app fills in the search, the user
// opens it. Nothing is sent before a link is clicked, and then only what the
// boxes show. How it went is kept in a note on the person.

import { countryName, lower, rich } from "./words";
import { useEffect, useMemo, useState } from "react";
import { siteAbout, packCode, say, type Marked, t, msg, allSites, badSiteUrl, confidenceLabel, countryCodes, dateText, hasRecord, parseDateInput, recordUrl, SEARCH_SITES, siteName, sitesFor, siteTakes, siteUrl, type Confidence, type Looked, type ProfileSource, type PersonSearch, type SearchFor, type SearchOutcome, type SearchSite, type SiteChoice } from "@atavus/model";
import { api, errorText, onTreeChange } from "./api";
import { DateField, Dialog, Field } from "./editors";
import { may } from "./me";
import { ToolPage } from "./Menus";
import { day, today } from "./Todo";
import { CONFIDENCES, confidenceHint, sourceInput, SourcePicker, type CiteChoice, type SourcePick } from "./Sources";

const NEEDS = { account: msg("Free account to see all"), subscription: msg("Details need a subscription") } as const;
const OUTCOME: Record<SearchOutcome, Marked> = { found: msg("Found something"), nothing: msg("Nothing there") };
const year = (s: string) => (/^\d{3,4}$/.test(s.trim()) ? Number(s) : undefined);

export function OtherSites({ personId, choices, sources, onSites }: {
  personId: string; /** What a record can be a source for. */ choices: CiteChoice[]; /** The sources they have. */ sources: ProfileSource[]; /** Open the settings page of the sites. */ onSites?: () => void }) {
  const [about, setAbout] = useState<PersonSearch>(), [choice, setChoice] = useState<SiteChoice>(), [error, setError] = useState<string>();
  const [sure, setSure] = useState(false), [bringing, setBringing] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => api.personSearch(personId).then((a) => { if (live) setAbout(a); }, (e) => { if (live) setError(errorText(e)); });
    void load();
    api.searchSites().then((c) => { if (live) setChoice(c); }, (e) => { if (live) setError(errorText(e)); });
    const off = onTreeChange(() => void load());
    return () => { live = false; off(); };
  }, [personId]);
  return (
    <div className="os-page">
      {error && <p className="error" role="alert">{error}</p>}
      {!error && (!about || !choice) && <div className="spinner" />}
      {choice && may.edit && (
        <div className="os-bring">
          <button type="button" className="primary" onClick={() => setBringing(true)}>{t("+ Bring back a record")}</button>
          <span className="small muted">{t("Found something? Paste its address, and it becomes a source here.")}</span>
        </div>
      )}
      {choice && bringing && <BringBack personId={personId} choices={choices} sources={sources} sites={allSites(choice)} onClose={() => setBringing(false)} />}
      {about && (may.edit || about.looked.length > 0) && <Log personId={personId} looked={about.looked} />}
      {about && choice && (about.living && !sure ? (
        <div className="os-living">
          <p><strong>{t("This person may be living.")}</strong>{" "}{t("A search sends their name, and what else you leave in the boxes, to the site you open.")}</p>
          <button type="button" onClick={() => setSure(true)}>{t("Search anyway")}</button>
        </div>
      ) : <Searches personId={personId} about={about} choice={choice} onSites={onSites} onFound={() => setBringing(true)} />)}
    </div>
  );
}

function Searches({ personId, about, choice, onSites, onFound }: { personId: string; about: PersonSearch; choice: SiteChoice; onSites?: () => void; onFound: () => void }) {
  const [given, setGiven] = useState(about.names[0]?.given ?? ""), [surname, setSurname] = useState(about.names[0]?.surname ?? "");
  const [from, setFrom] = useState(String(about.born?.[0] ?? "")), [to, setTo] = useState(String(about.born?.[1] ?? ""));
  const [place, setPlace] = useState("country"); // "", "country", or the number of a place
  const [opened, setOpened] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const f = year(from), until = year(to), wrong = [from, to].some((s) => s.trim() && year(s) === undefined) || (f !== undefined && until !== undefined && f > until);
  const ask: SearchFor = {
    given, surname, ...(!wrong && { from: f, to: until }), ...(about.lived && { first: about.lived[0], last: about.lived[1] }),
    ...(place && { country: about.country }), ...(/^\d+$/.test(place) && { parish: about.places[Number(place)] }),
  };
  const { fit, other } = useMemo(() => sitesFor(choice, about.countries, about.lived), [choice, about]);
  const words = [[given, surname].map((s) => s.trim()).filter(Boolean).join(" "), (ask.from ?? ask.to) !== undefined && t("born {date}", { date: String(ask.from === ask.to || ask.to === undefined ? ask.from : ask.from === undefined ? ask.to : `${ask.from}–${ask.to}`) })].filter(Boolean).join(", ");
  const note = async (s: SearchSite, outcome: SearchOutcome) => {
    setBusy(true); setError(undefined);
    try {
      await api.edit({ cmd: "search.log", personId, site: s.label, outcome, what: opened[s.id], on: today() });
      done(s);
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const done = (s: SearchSite) => setOpened(({ [s.id]: _, ...rest }) => rest);
  const row = (s: SearchSite) => {
    const takes = siteTakes(s.url, ask), had = about.looked.find((l) => l.site === s.label);
    return (
      <li key={s.id}>
        <div className="ck-main">
          <span><strong>{s.label}</strong> {s.needs && <span className="tag-quiet">{say(NEEDS[s.needs])}</span>}</span>
          <span className="small muted">{[siteAbout(s.about), s.countries.length && s.id.startsWith("own-") && s.countries.map(countryName).join(", "), s.years && t("from {from} to {to}", { from: String(s.years[0]), to: String(s.years[1]) })].filter(Boolean).join(" · ")}</span>
          <span className="small muted">{takes.length ? t("Sends {list}", { list: takes.join(", ") }) : t("Sends nothing: you type it in there")}</span>
          {had && <span className={`small os-had ${had.outcome}`}>{say(OUTCOME[had.outcome])}, {day(had.on)}{had.what && had.what !== words && <span className="muted"> · {had.what}</span>}</span>}
          {opened[s.id] !== undefined && may.edit && !(had?.on === today() && had.outcome === "found") && (
            <span className="os-how" role="group" aria-label={t("How it went on {label}", { label: s.label })}>
              {rich("How did it go?<a>Bring it back…</a><b>Found something</b><c>Nothing there</c><d>Don't note it</d>", { a: (s) => <button type="button" disabled={busy} title={t("Make what you found a source here")} onClick={onFound}>{s}</button>, b: (x) => <button type="button" disabled={busy} onClick={() => void note(s, "found")}>{x}</button>, c: (x) => <button type="button" disabled={busy} onClick={() => void note(s, "nothing")}>{x}</button>, d: (x) => <button type="button" className="link" disabled={busy} onClick={() => done(s)}>{x}</button> })}
            </span>
          )}
        </div>
        <a className="os-go" href={siteUrl(s.url, ask)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label={t("Search on {label}", { label: s.label })}
          onClick={() => setOpened({ ...opened, [s.id]: words })} onAuxClick={(e) => { if (e.button === 1) setOpened({ ...opened, [s.id]: words }); }}>{t("Search ↗")}</a>
      </li>
    );
  };
  return (
    <>
      {about.names.length > 1 && (
        <div className="os-names" role="group" aria-label={t("Which name")}>
          {about.names.map((n, i) => (
            <button type="button" key={i} title={n.label} className={`chip-link${n.given === given && n.surname === surname ? " on" : ""}`} onClick={() => { setGiven(n.given); setSurname(n.surname); }}>
              {[n.given, n.surname].filter(Boolean).join(" ")} <span className="muted">{n.label.toLowerCase()}</span>
            </button>
          ))}
        </div>
      )}
      <div className="os-form">
        <Field label={t("First names")}><input value={given} onChange={(e) => setGiven(e.target.value)} /></Field>
        <Field label={t("Last name")}><input value={surname} onChange={(e) => setSurname(e.target.value)} /></Field>
        <div className="field"><span className="field-label">{t("Born")}</span>
          <span className="os-years"><input value={from} inputMode="numeric" aria-label={t("Born from")} onChange={(e) => setFrom(e.target.value)} />{" "}{t("to")}{" "}<input value={to} inputMode="numeric" aria-label={t("Born to")} onChange={(e) => setTo(e.target.value)} /></span>
        </div>
        {(about.country || about.places.length > 0) && (
          <Field label={t("Place of birth")}>
            <select value={place} onChange={(e) => setPlace(e.target.value)}>
              {about.places.map((p, i) => <option key={i} value={i}>{p}</option>)}
              {about.country ? <><option value="country">{about.country}</option><option value="">{t("Leave it out")}</option></> : <option value="country">{t("Leave it out")}</option>}
            </select>
          </Field>
        )}
      </div>
      {wrong && <p className="error" role="alert">{t("Give the years with numbers, the first one first. They are left out until then.")}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="small muted">{t("Nothing is sent until you open a site, and then only what stands above. Few finds? Try fewer first names, or another way of writing the last name.")}</p>
      <ul className="ck-list os-list">{fit.map(row)}</ul>
      {!fit.length && !other.length && <p className="muted">{t("All sites are turned off.")}</p>}
      {other.length > 0 && <details className="os-other"><summary>{t("Other countries and times ({n})", { n: other.length })}</summary><ul className="ck-list os-list">{other.map(row)}</ul></details>}
      {may.own && onSites && <p className="small"><button type="button" className="link" onClick={onSites}>{t("Choose which sites are listed…")}</button></p>}
    </>
  );
}

/** Everything that was searched, on sites and elsewhere, with a way to add what was done outside the program. */
function Log({ personId, looked }: { personId: string; looked: Looked[] }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="os-before">
      <div className="os-bring">
        {may.edit && <button type="button" onClick={() => setAdding(true)}>{t("+ Note a search")}</button>}
        {may.edit && !looked.length && <span className="small muted">{t("Looked in an archive, a book or a church record yourself? Note it, so nobody has to look there again.")}</span>}
      </div>
      {looked.length > 0 && <details className="os-other" open={looked.length <= 5}><summary>{t("Searched before ({n})", { n: looked.length })}</summary>
        <ul className="os-log">{looked.map((l, i) => <li key={i}><span className="muted">{day(l.on)}</span> {l.site}: {lower(say(OUTCOME[l.outcome]))}{l.what && <span className="muted"> · {l.what}</span>}</li>)}</ul>
      </details>}
      {adding && <NoteSearch personId={personId} onClose={() => setAdding(false)} />}
    </div>
  );
}
function NoteSearch({ personId, onClose }: { personId: string; onClose: () => void }) {
  const [site, setSite] = useState(""), [what, setWhat] = useState(""), [on, setOn] = useState(today()), [outcome, setOutcome] = useState<SearchOutcome>("nothing");
  return (
    <Dialog title={t("Note a search")} onClose={onClose} onSave={async () => { if (!on || on > today()) throw new Error(t("Give the day you looked, today or earlier.")); await api.edit({ cmd: "search.log", personId, site, outcome, what, on }); }}>
      <Field label={t("Where you looked")} wide><input value={site} data-autofocus maxLength={120} placeholder={t("e.g. State archive, or a parish history")} onChange={(e) => setSite(e.target.value)} /></Field>
      <Field label={t("What you looked for (optional)")} wide><input value={what} maxLength={300} placeholder={t("e.g. Baptism, parish of Example, 1840–1850")} onChange={(e) => setWhat(e.target.value)} /></Field>
      <div className="grid2">
        <Field label={t("How did it go?")}><select value={outcome} onChange={(e) => setOutcome(e.target.value as SearchOutcome)}>{Object.entries(OUTCOME).map(([k, l]) => <option key={k} value={k}>{say(l)}</option>)}</select></Field>
        <Field label={t("Day")}><input type="date" value={on} max={today()} onChange={(e) => setOn(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- bring back what was found

function BringBack({ personId, choices, sources, sites, onClose }: { personId: string; choices: CiteChoice[]; sources: ProfileSource[]; sites: SearchSite[]; onClose: () => void }) {
  const [address, setAddress] = useState(""), url = recordUrl(address), site = url && siteName(url, sites);
  const [source, setSource] = useState<SourcePick>(null), [own, setOwn] = useState(false); // own: chosen by the user, not from the address
  const [what, setWhat] = useState(""), [date, setDate] = useState(""), [text, setText] = useState(""), [confidence, setConfidence] = useState<number>();
  const [on, setOn] = useState<number[]>([]);
  useEffect(() => {
    if (!site || own) return;
    let live = true;
    // the site's own source when there is one, else a new one
    const none = { title: site, author: "" };
    api.sources(site).then((all) => { const s = all.find((x) => x.title.toLowerCase() === site.toLowerCase()); if (live) setSource(s ? { id: s.id, title: s.title } : none); }, () => { if (live) setSource(none); });
    return () => { live = false; };
  }, [site, own]);
  const save = async () => {
    if (!url || !site) throw new Error(t("Paste the web address of the record. It begins with https://"));
    if (!source || (!("id" in source) && !source.title.trim())) throw new Error(t("Choose a source, or type the title of a new one."));
    if (!on.length) throw new Error(t("Tick what the record is a source for."));
    await api.edit({
      cmd: "record.add", personId, targets: on.map((i) => choices[i]!.target), url, site, source: sourceInput(source),
      what, date, text, confidence: (confidence ?? null) as Confidence | null, on: today(),
    });
  };
  return (
    <Dialog title={t("Bring back a record")} wide saveLabel={t("Add as a source")} onClose={onClose} onSave={save}>
      <Field label={t("Address of the record")} wide hint={url ? undefined : address.trim() ? t("There is no web address in this. It begins with https://") : t("Copy it from the top of the browser, on the record's own page")}>
        <input value={address} data-autofocus spellCheck={false} placeholder="https://" onChange={(e) => setAddress(e.target.value)} />
      </Field>
      {url && <p className="small">{rich("On {site}.", { site: <strong>{site}</strong> })}{" "}{hasRecord(sources, url) && <span className="error" role="alert">{t("They have a source with this address already.")}</span>}</p>}
      <Field label={t("What the record says")} hint={t("Mark the text on the site, copy it, and paste it here. It stays readable if the site goes away")} wide>
        <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="grid2">
        <Field label={t("Which record")} hint={t("So that others can find it again")}><input value={what} maxLength={500} onChange={(e) => setWhat(e.target.value)} placeholder={t("e.g. Census 1900, Example parish, no. 12")} /></Field>
        <DateField label={t("Date of the record")} value={date} onChange={setDate} />
      </div>
      {(site || own) && <SourcePicker key={own ? "own" : source && "id" in source ? source.id : site} value={source} onChange={(s) => { setOwn(true); setSource(s); }} />}
      <div className="field wide"><span className="field-label">{t("It is a source for")}</span>
        <div className="os-for">{choices.map((c, i) => <label key={i}><input type="checkbox" checked={on.includes(i)} onChange={(e) => setOn(e.target.checked ? [...on, i] : on.filter((x) => x !== i))} /> {c.label}</label>)}</div>
      </div>
      <Field label={t("Confidence")} hint={confidenceHint(confidence)}>
        <select value={confidence ?? ""} onChange={(e) => setConfidence(e.target.value === "" ? undefined : Number(e.target.value))}>
          <option value="">{t("Normal (not set)")}</option>
          {CONFIDENCES.map((c) => <option key={c} value={c}>{confidenceLabel(c)}</option>)}
        </select>
      </Field>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Settings › Search sites

const blank = (): SearchSite => ({ id: `own-${Math.random().toString(36).slice(2, 10)}`, label: "", about: "", countries: [], url: "https://" });
export function SearchSitesPage({ onClose }: { onClose: () => void }) {
  const [c, setC] = useState<SiteChoice>(), [error, setError] = useState<string>(), [editing, setEditing] = useState<SearchSite>();
  useEffect(() => { api.searchSites().then(setC, (e) => setError(errorText(e))); }, []);
  const save = async (next: SiteChoice) => { setC(await api.saveSearchSites(next)); setError(undefined); };
  const turn = (id: string, on: boolean) => { if (c) save({ ...c, off: on ? c.off.filter((x) => x !== id) : [...c.off, id] }).catch((e) => setError(errorText(e))); };
  return (
    <ToolPage name="sites-page" label={t("Search sites")} onClose={onClose}>
      <p className="muted">{t("Where you can search for someone, under \"Search on other sites\" on their profile. The same for all trees.")}</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!c ? !error && <div className="spinner" /> : <>
        <p><button onClick={() => setEditing(blank())}>{t("+ Add a site")}</button></p>
        <ul className="ck-list os-list">
          {allSites(c).map((s) => (
            <li key={s.id}>
              <input type="checkbox" checked={!c.off.includes(s.id)} aria-label={t("List {label}", { label: s.label })} onChange={(e) => turn(s.id, e.target.checked)} />
              <div className="ck-main">
                <strong>{s.label}</strong>
                <span className="small muted">{[siteAbout(s.about), s.countries.length ? s.countries.map(countryName).join(", ") : t("Any country"), c.urls[s.id] && t("address changed by you")].filter(Boolean).join(" · ")}</span>
              </div>
              <button onClick={() => setEditing(s)}>{s.id.startsWith("own-") ? t("Edit…") : t("Address…")}</button>
            </li>
          ))}
        </ul>
      </>}
      {c && editing && <SiteDialog key={editing.id} site={editing} choice={c} onSave={save} onClose={() => setEditing(undefined)} />}
    </ToolPage>
  );
}

const TRY: SearchFor = { given: "Anna", surname: "Berg", from: 1848, to: 1852, first: 1848, last: 1920, country: "Norway" };
function SiteDialog({ site, choice, onSave, onClose }: { site: SearchSite; choice: SiteChoice; onSave: (c: SiteChoice) => Promise<void>; onClose: () => void }) {
  const own = site.id.startsWith("own-"), here = choice.own.some((s) => s.id === site.id), first = SEARCH_SITES.find((s) => s.id === site.id);
  const [label, setLabel] = useState(site.label), [about, setAbout] = useState(siteAbout(site.about)), [url, setUrl] = useState(site.url), [countries, setCountries] = useState(site.countries);
  const bad = badSiteUrl(url), rest = useMemo(() => countryCodes().map((k) => [k, countryName(k)] as const).sort((a, b) => a[1].localeCompare(b[1], packCode())), []);
  const save = async () => {
    if (bad) throw new Error(bad);
    if (own) {
      if (!label.trim()) throw new Error(t("Give the site a name."));
      const s: SearchSite = { id: site.id, label: label.trim(), about: about.trim() === siteAbout(site.about) ? site.about : about.trim(), url: url.trim(), countries };
      return onSave({ ...choice, own: here ? choice.own.map((x) => (x.id === s.id ? s : x)) : [...choice.own, s] });
    }
    const { [site.id]: _, ...urls } = choice.urls;
    return onSave({ ...choice, urls: url.trim() === first?.url ? urls : { ...urls, [site.id]: url.trim() } });
  };
  return (
    <Dialog title={own ? (here ? t("Edit {label}", { label: site.label }) : t("Add a site")) : t("The address of {label}", { label: site.label })} wide onClose={onClose} onSave={save}
      danger={own && here ? { label: t("Remove"), confirm: t("Remove it from the list?"), run: () => onSave({ ...choice, own: choice.own.filter((x) => x.id !== site.id), off: choice.off.filter((x) => x !== site.id) }) } : undefined}>
      {own && <>
        <Field label={t("Name")}><input value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} /></Field>
        <Field label={t("What is there (optional)")}><input value={about} maxLength={200} onChange={(e) => setAbout(e.target.value)} /></Field>
        <div className="field"><span className="field-label">{t("Countries it is about: none means any")}</span>
          <div className="os-names">
            {countries.map((k) => <button type="button" key={k} className="chip-link" title={t("Take away")} onClick={() => setCountries(countries.filter((x) => x !== k))}>{countryName(k)} ×</button>)}
            <select value="" aria-label={t("Add a country")} onChange={(e) => setCountries([...countries, e.target.value])}><option value="">{t("Add a country…")}</option>{rest.filter(([k]) => !countries.includes(k)).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
          </div>
        </div>
      </>}
      <Field label={t("Address of the search")}><textarea rows={4} value={url} spellCheck={false} onChange={(e) => setUrl(e.target.value)} /></Field>
      <p className="small muted">{t("Search on the site for Anna Berg, copy the address from the top of the browser, and put {given} and {surname} where the name stands. Also: {from} and {to} for the years of birth, {year} for the middle one, {first} and {last} for the years they may have lived, {parish}, {country}, or {place} for both.",
        Object.fromEntries(["given", "surname", "from", "to", "year", "first", "last", "parish", "country", "place"].map((k) => [k, `{${k}}`])))}</p>
      {url.trim() !== "https://" && (bad ? <p className="error" role="alert">{bad}</p> : <p className="small">{rich("For Anna Berg, born 1848 to 1852 in Norway: <a>try it ↗</a>", { a: (s) => <a className="os-long" href={siteUrl(url.trim(), TRY)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{s}</a> })}</p>)}
      {!own && first && url.trim() !== first.url && <p><button type="button" className="link" onClick={() => setUrl(first.url)}>{t("Put back the first address")}</button></p>}
    </Dialog>
  );
}
