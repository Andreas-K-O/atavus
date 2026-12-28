// Bringing back a record found on another site: its address and what it says
// become a source with a citation. The app does not read the site itself (they
// ask programs not to): the user pastes what they see.

import { t as t_, did } from "./words";
import { dateText } from "./dates";
import { parseDateInput } from "./date-input";
import { dateOf, EditError, str, type Tx } from "./edit";
import { lookedFor, searchLog } from "./person-search";
import type { SearchSite } from "./search-sites";
import { holderOf, sourceFrom, type CiteTarget, type SourceInput } from "./sources";
import { newId, type Citation, type Confidence, type Id, type Person, type Repository } from "./tree";

export type RecordCommand = {
  cmd: "record.add"; personId: Id;
  /** What the record is a source for: one citation, shared by all of them. */ targets: CiteTarget[];
  url: string; /** The site it is on. */ site: string; source: SourceInput;
  /** Which record: "Census 1900, no. 12". */ what?: string;
  date?: string; confidence?: Confidence | null; text?: string;
  /** The user's own date, yyyy-mm-dd: when it was seen. */ on: string;
};

/** The web address in what was pasted, without what only follows people around; undefined when there is none. */
export function recordUrl(pasted: string): string | undefined {
  const found = /https?:\/\/[^\s<>"]+/i.exec(pasted)?.[0];
  if (!found) return undefined;
  try {
    const u = new URL(found);
    if (!u.hostname.includes(".") || u.username || u.password) return undefined;
    // taken out of the text as it is: writing the address anew could change what the site makes of it
    const [, before, query, hash] = /^([^?#]*)(?:\?([^#]*))?(#.*)?$/s.exec(found)!;
    const kept = query?.split("&").filter((p) => p && !/^(utm_\w+|fbclid|gclid|msclkid)=/i.test(p));
    return `${before}${kept?.length ? `?${kept.join("&")}` : ""}${hash ?? ""}`;
  } catch { return undefined; }
}

const hostOf = (url: string) => { try { return new URL(url.replace(/[{[].*$/s, "")).hostname.toLowerCase(); } catch { return ""; } };
/** The last parts that make up a site: en.geneanet.org and gw.geneanet.org are one, a.co.uk and b.co.uk are not. */
const siteOf = (host: string) => { const p = host.split("."); return p.slice(p.length > 2 && p.at(-1)!.length === 2 && p.at(-2)!.length <= 3 ? -3 : -2).join("."); };
/** What to call the site an address is on: as in the list of sites, or its own address. */
export function siteName(url: string, sites: SearchSite[]): string {
  const host = hostOf(url), same = sites.filter((s) => siteOf(hostOf(s.url)) === siteOf(host));
  return (same.find((s) => hostOf(s.url) === host) ?? same[0])?.label ?? host.replace(/^www\./, "");
}

export function recordAdd(tx: Tx, c: RecordCommand): string {
  const p = tx.get<Person>("persons", c.personId, "person");
  const url = recordUrl(str(c.url, t_("Address"), 2000) ?? ""), site = str(c.site, t_("Site"), 60);
  if (!url) throw new EditError(t_("Paste the web address of the record. It begins with https://"));
  if (!site) throw new EditError(t_("Say which site it is on."));
  if (!Array.isArray(c.targets) || !c.targets.length || c.targets.length > 50) throw new EditError(t_("Choose what the record is a source for."));
  if (!c.source || typeof c.source !== "object") throw new EditError(t_("Choose a source."));
  const holders = c.targets.map((t) => holderOf(tx, t));
  // the name of a source that is there already means that one
  const title = "id" in c.source ? undefined : str(c.source.title, t_("Title"), 1000)?.toLowerCase();
  const there = title && [...tx.t.sources.values()].find((s) => s.title.toLowerCase() === title);
  const src = sourceFrom(tx, there ? { id: there.id } : c.source);
  if (!("id" in c.source) && !there) {
    const home = new URL(url).origin, had = [...tx.t.repositories.values()].find((r) => r.name.toLowerCase() === site.toLowerCase() || r.urls?.some((u) => hostOf(u) === hostOf(url)));
    const repo = had ?? tx.create<Repository>("repositories", { id: newId(), name: site, type: t_("Website"), urls: [home], noteIds: [], citationIds: [], mediaRefs: [] });
    src.repositoryRefs = [{ repositoryId: repo.id }];
  }
  const what = str(c.what, t_("Which record"), 500), text = str(c.text, t_("What it says"), 200_000), date = dateOf(c.date, t_("Date of the record"));
  if (c.confidence !== undefined && c.confidence !== null && ![0, 1, 2, 3, 4].includes(c.confidence)) throw new EditError(t_("Unknown confidence."));
  const label = searchLogOnce(tx, p, c, site, what); // checks the day too
  const cit = tx.create<Citation>("citations", {
    id: newId(), sourceId: src.id, page: (what ? t_("{what}, {url} (seen {date})", { what, url, date: dateText(parseDateInput(c.on).value) }) : t_("{url} (seen {date})", { url, date: dateText(parseDateInput(c.on).value) })),
    ...(date && { date }), ...(typeof c.confidence === "number" && { confidence: c.confidence }), ...(text && { text }),
    noteIds: [], citationIds: [], mediaRefs: [],
  });
  for (const { holder } of new Map(holders.map((h) => [h.holder, h])).values()) (holder.citationIds ??= []).push(cit.id);
  return did("Added a record on {site} as a source for {whose}", { site, whose: holders.length === 1 ? holders[0]!.label : label });
}

/** The log of searches says that something was found, once a day for each site. Gives the person's name. */
function searchLogOnce(tx: Tx, p: Person, c: RecordCommand, site: string, what?: string): string {
  if (!lookedFor(tx.t, p).some((l) => l.on === c.on && l.site === site && l.outcome === "found")) searchLog(tx, { cmd: "search.log", personId: p.id, site, outcome: "found", what: what?.slice(0, 300), on: c.on });
  return holderOf(tx, { kind: "person", id: p.id }).label;
}

/** Whether this address stands in a citation of theirs already: its number is not needed, only that it is there. */
export const hasRecord = (sources: { page?: string }[], url: string) => sources.some((s) => recordUrl(s.page ?? "") === url);
