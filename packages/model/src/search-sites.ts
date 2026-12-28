import { t as t_, msg, inEnglish, say, type Marked } from "./words";
// Other sites to search for a person on. Nothing is asked of them from here:
// each is an address with the person's details in it, opened by the user.
//
// To add a site, add it to the list. In the address, {given}, {surname},
// {from} and {to} (years of birth), {year} (the middle of them), {first} and
// {last} (years they may have lived), {place}, {parish} and {country} are filled in. What
// stands between [ and ] is left out when something in it is not known, and so
// is a whole "name=value" with nothing in it. Try the address before adding it.

export interface SearchSite {
  id: string; label: string; about: string;
  /** Two-letter codes of the countries it is about; none: the whole world. */
  countries: string[];
  url: string;
  /** What it takes to see everything. */ needs?: "account" | "subscription";
  /** The years its records are from. */ years?: [number, number];
}

export const SEARCH_SITES: SearchSite[] = [
  { id: "familysearch", label: "FamilySearch", about: inEnglish(msg("Church books, censuses and more from most countries")) /* not shown */, countries: [], needs: "account",
    url: "https://www.familysearch.org/en/search/record/results?q.givenName={given}&q.surname={surname}&q.birthLikeDate.from={from}&q.birthLikeDate.to={to}&q.birthLikePlace={place}" },
  { id: "geni", label: "Geni", about: inEnglish(msg("One large family tree made by many")) /* not shown */, countries: [], url: "https://www.geni.com/search?names={given} {surname}&search_type=people" },
  { id: "myheritage", label: "MyHeritage", about: inEnglish(msg("Family trees and records")) /* not shown */, countries: [], needs: "subscription",
    url: "https://www.myheritage.com/research?s=1&formId=master&formMode=1&action=query&qname=Name[+fn.{given}][+ln.{surname}]&qevents-event1=Event+et.birth[+ey.{year}]" },
  { id: "ancestry", label: "Ancestry", about: inEnglish(msg("Records and family trees")) /* not shown */, countries: [], needs: "subscription", url: "https://www.ancestry.com/search/?name={given}_{surname}&birth={year}" },
  { id: "findagrave", label: "Find a Grave", about: inEnglish(msg("Graves, often with a photo")) /* not shown */, countries: [], url: "https://www.findagrave.com/memorial/search?firstname={given}&lastname={surname}&birthyear={year}&birthyearfilter=5" },
  { id: "geneanet", label: "Geneanet", about: inEnglish(msg("Family trees and records, most of them from France and its neighbours")) /* not shown */, countries: [], url: "https://en.geneanet.org/fonds/individus/?nom={surname}&prenom={given}&from={from}&to={to}" },
  { id: "wikitree", label: "WikiTree", about: inEnglish(msg("One free family tree made by many, with sources")) /* not shown */, countries: [], url: "https://www.wikitree.com/index.php?title=Special:SearchPerson&wpFirst={given}&wpLast={surname}" },
  { id: "digitalarkivet", label: "Digitalarkivet", about: inEnglish(msg("Church books, censuses and emigrants from the National Archives of Norway")) /* not shown */, countries: ["NO"],
    url: "https://www.digitalarkivet.no/en/search/persons/advanced?firstname={given}&lastname={surname}&birth_year_from={from}&birth_year_to={to}&birth_place={parish}" },
  { id: "riksarkivet-census", label: "Riksarkivet: censuses", about: inEnglish(msg("The censuses of Sweden")) /* not shown */, countries: ["SE"], years: [1860, 1930],
    url: "https://sok.riksarkivet.se/folkrakningar?Fornamn={given}&Efternamn={surname}&DatumFran={from}&DatumTill={to}&AvanceradSok=False" },
  { id: "link-lives", label: "Link-Lives", about: inEnglish(msg("Censuses, church books and burials of Denmark, linked to whole lives")) /* not shown */, countries: ["DK"], years: [1787, 1923],
    url: "https://link-lives.dk/#/results?firstName={given}&lastName={surname}&birthYear={year}&birthPlace={parish}&index=pas,lifecourses" },
  { id: "hiski", label: "HisKi", about: inEnglish(msg("Church books of Finland. Choose the parish there, and type the name in")) /* not shown */, countries: ["FI"], url: "https://hiski.genealogia.fi/hiski?en" },
  { id: "gedbas", label: "GEDBAS", about: inEnglish(msg("Family trees of the German genealogy society")) /* not shown */, countries: ["DE", "AT", "CH", "PL"], url: "https://gedbas.genealogy.net/search/simple?lastname={surname}&firstname={given}&placename={parish}" },
  { id: "openarchives", label: "Open Archives", about: inEnglish(msg("Records from Dutch and Belgian archives")) /* not shown */, countries: ["NL", "BE"], url: "https://www.openarchieven.nl/search.php?lang=en&name={given} {surname}[ {first}-{last}]" },
  { id: "antenati", label: "Antenati", about: inEnglish(msg("Births, marriages and deaths from the State Archives of Italy")) /* not shown */, countries: ["IT"], url: "https://antenati.cultura.gov.it/search-nominative/?lang=en&nome={given}&cognome={surname}" },
  { id: "geneteka", label: "Geneteka", about: inEnglish(msg("Indexes of Polish church books. Choose the province there")) /* not shown */, countries: ["PL"],
    url: "https://geneteka.genealodzy.pl/index.php?op=gt&lang=eng&search_lastname={surname}&search_name={given}&from_date={from}&to_date={last}" },
];

/** What to search for, as it is in the boxes; anything may be empty. */
export interface SearchFor { given: string; surname: string; from?: number; to?: number; first?: number; last?: number; /** The place, without the country. */ parish?: string; country?: string }

const PART = /\{(given|surname|from|to|year|first|last|place|parish|country)\}/g;
const words = (s: SearchFor): Record<string, string> => {
  const num = (n: number | undefined) => (n === undefined ? "" : String(n)), a = s.from ?? s.to, b = s.to ?? s.from;
  return {
    given: s.given.trim(), surname: s.surname.trim(), from: num(s.from), to: num(s.to), year: a === undefined ? "" : String(Math.round((a + b!) / 2)), first: num(s.first), last: num(s.last),
    parish: s.parish?.trim() ?? "", country: s.country?.trim() ?? "", place: [s.parish?.trim(), s.country?.trim()].filter(Boolean).join(", "),
  };
};

/** The address of a site with what is looked for in it. */
export function siteUrl(url: string, s: SearchFor): string {
  const w = words(s), fill = (t: string) => t.replace(PART, (_, k: string) => encodeURIComponent(w[k]!));
  const has = (t: string) => [...t.matchAll(PART)].some((m) => w[m[1]!]);
  const part = (t: string) => fill(t).replace(/ /g, "%20");
  // what is only there when it is known: before anything is split, as it may hold a "&" of its own
  const whole = url.replace(/\[([^\][]*)\]/g, (_, x: string) => ([...x.matchAll(PART)].every((m) => w[m[1]!]) ? x : ""));
  // the pieces of "?a=1&b=2", each with the sign before it
  const [start, ...pairs] = whole.split(/(?=[?&])/), kept = pairs.filter((p) => p.search(PART) < 0 || has(p)).map((p) => part(p).replace(/=(%20)+/, "=").replace(/(%20)+$/, ""));
  return part(start!) + kept.map((p, i) => (i ? "&" : "?") + p.slice(1)).join("");
}

const SAID: [RegExp, Marked][] = [[/\{(given|surname)\}/, msg("name")], [/\{(from|to|year)\}/, msg("years of birth")], [/\{(first|last)\}/, msg("years of life")], [/\{(place|parish|country)\}/, msg("place of birth")]];
/** Which of a person's details a site is sent, in words. */
export const siteTakes = (url: string, s: SearchFor): string[] => {
  const w = words(s), used = [...url.matchAll(PART)].filter((m) => w[m[1]!]).map((m) => m[0]).join(" ");
  return SAID.filter(([re]) => re.test(used)).map(([, x]) => say(x));
};

// ---------------------------------------------------------------- the user's own choices

/** What was changed in the list: kept for all trees. */
export interface SiteChoice { off: string[]; urls: Record<string, string>; own: SearchSite[] }
export const MOST_SITES = 100;

/** Why an address can't be used, or undefined. */
export function badSiteUrl(url: unknown): string | undefined {
  if (typeof url !== "string" || !url.trim()) return t_("Give the address of the search.");
  if (url.length > 1000) return t_("The address is too long.");
  const unknown = /\{([^}]*)\}/g;
  for (const m of url.matchAll(unknown)) if (m[0].search(PART) < 0) return `{${m[1]}} is not something that can be filled in.`;
  let u: URL;
  try { u = new URL(siteUrl(url.trim(), { given: "a", surname: "b", from: 1, to: 1, first: 1, last: 1, parish: "c", country: "d" })); } catch { return t_("This is not a web address."); }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return t_("The address must start with https:// or http://.");
  if (/^[^/]*\/\/[^/?#]*[{[]/.test(url)) return t_("Only what comes after the name of the site can be filled in.");
  return undefined;
}

/** What was saved or sent, with only what belongs in it. */
export function readSiteChoice(x: unknown): SiteChoice {
  const c = (x && typeof x === "object" ? x : {}) as { off?: unknown; urls?: unknown; own?: unknown }, known = new Set(SEARCH_SITES.map((s) => s.id));
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : ""), seen = new Set<string>();
  const own = (Array.isArray(c.own) ? c.own : []).slice(0, MOST_SITES).flatMap((s: Partial<SearchSite> | null): SearchSite[] => {
    const id = text(s?.id, 60), label = text(s?.label, 60), url = text(s?.url, 1001);
    if (!/^own-[\w-]+$/.test(id) || seen.has(id) || !label || badSiteUrl(url)) return [];
    seen.add(id);
    return [{ id, label, about: text(s?.about, 200), url, countries: [...new Set((Array.isArray(s?.countries) ? s.countries : []).filter((k) => typeof k === "string" && /^[A-Z]{2}$/.test(k)))].slice(0, 30) }];
  });
  const urls = Object.fromEntries(Object.entries((c.urls && typeof c.urls === "object" ? c.urls : {}) as Record<string, unknown>).filter((e): e is [string, string] => known.has(e[0]) && !badSiteUrl(e[1])).map(([k, v]) => [k, v.trim()]));
  return { off: [...new Set((Array.isArray(c.off) ? c.off : []).filter((k): k is string => typeof k === "string" && (known.has(k) || seen.has(k))))], urls, own };
}
/** Every site, the user's own too, with the addresses as they are now. */
export const allSites = (c: SiteChoice): SearchSite[] => [...SEARCH_SITES.map((s) => (c.urls[s.id] ? { ...s, url: c.urls[s.id]! } : s)), ...c.own];

/** Those turned on, in two groups: what fits the countries and years of the person, and the rest. Sites for their countries come first. */
export function sitesFor(c: SiteChoice, countries: string[], lived?: [number, number]): { fit: SearchSite[]; other: SearchSite[] } {
  const on = allSites(c).filter((s) => !c.off.includes(s.id)), near = (s: SearchSite) => s.countries.some((k) => countries.includes(k));
  const inTime = (s: SearchSite) => !s.years || !lived || (lived[0] <= s.years[1] && lived[1] >= s.years[0]);
  const fits = (s: SearchSite) => (!s.countries.length || near(s)) && inTime(s);
  return { fit: on.filter(fits).sort((a, b) => Number(near(b)) - Number(near(a))), other: on.filter((s) => !fits(s)) };
}


/** What a site is about, in the reader's language when it is one of those that come with the program. */
export const siteAbout = (about: string): string => (about && SEARCH_SITES.some((s) => s.about === about) ? say(about as unknown as Marked) : about);
