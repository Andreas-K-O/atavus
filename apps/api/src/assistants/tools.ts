// What an assistant can ask of a tree, answered as text it can read: a line or
// a page about someone, and never the whole tree. One list, TOOLS, says what
// there is; mcp.ts hands it to the apps, so they always know the newest.

import {
  confidenceLabel, inEnglish, MISSING, readSuggestion, type SuggestedSource, dateText, EditError, FILTER_FIELDS, filterField, filterPeople, kinship, MEDIA_TYPES, nameMatcher, parseDateInput, placeDetail, placeSummaries, plainOf, readFilter,
  searchNotes, sourceDetail, sourceSummaries, suggestionNow, SUGGESTED_RELATIVES, treeCounts, type FilterField, type FilterRule, type Id, type ProfileEvent, type ProfileNote, type PersonRef, type SuggestionInput,
} from "@atavus/model";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import type { Who } from "../accounts/access";
import type { TreeState } from "../tree-state";
import { GUIDE } from "./guide";

const PAGE = 40, MOST_LINES = 300, LONG = 3000;
/** A picture on its longest side, as models take it in; more would be made smaller by them. */
const SIDE = 1568;

type Prop = { type: "string" | "integer" | "number" | "boolean"; description: string; enum?: string[]; minimum?: number; maximum?: number } | { type: "array"; items: { type: "string" }; description: string };
export type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type Args = Record<string, string | number | boolean | string[]>;
interface Ask { s: TreeState; who: Who; arg: Args }
interface Tool {
  title: string; what: string; in?: Record<string, Prop>; need?: string[];
  /** It leaves something: a suggestion. Not for a key that only looks. */ leaves?: true;
  /** Only for the extension on the same computer (true), or only for the others (false). */ local?: boolean;
  run(a: Ask): string | Content[] | Promise<string | Content[]>;
}

// ---------------------------------------------------------------- pieces of an answer

const no = (text: string): never => { throw new EditError(text); };
const said = (a: Ask, k: string) => { const v = a.arg[k]; return typeof v === "string" ? v : ""; };
const personId = (a: Ask, k = "person"): Id => {
  const w = said(a, k), id = w === "home" ? a.s.homePersonId() : w.replace(/^\[|\]$/g, "");
  return id && a.s.tree.persons.has(id) ? id : no(`Nobody here has the id “${w}”. Look them up with find_people.`);
};
const several = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const cut = (s: string, id?: Id) => { const x = s.trim(); return x.length <= LONG ? x : `${x.slice(0, LONG)}… (${several(x.length - LONG, "letter")} more${id ? `; all of it: the tool note, with ${id}` : ""})`; };
const indent = (s: string) => s.split("\n").map((l) => `    ${l}`).join("\n");
/** [id] Name, born …, died … */
function line(s: TreeState, id: Id): string {
  const r = s.summary(id), n = suggestionNow(s.tree, id);
  if (s.hidden.has(id)) return `[${id}] someone living (hidden)`;
  const at = (word: string, d?: string, p?: string) => (d || p ? `${word} ${[d, p].filter(Boolean).join(", ")}` : "");
  return [`[${id}] ${r?.name ?? "(no name)"}`, at("born", n.birthDate, n.birthPlace), at("died", n.deathDate, n.deathPlace)].filter(Boolean).join("; ");
}
const ref = (p?: PersonRef) => (p ? `[${p.id}] ${p.name}${p.years ? ` (${p.years})` : ""}` : "not known");
const notes = (s: TreeState, l: ProfileNote[]) => l.map((n) => { const x = s.tree.notes.get(n.id); return `  Note${n.type ? ` (${n.type})` : ""} ${n.id}:\n${indent(x ? cut(plainOf(x), n.id) : "")}`; });
const part = (title: string, rows: string[]) => (rows.length ? [`\n${title}`, ...rows] : []);
/** One page of many. */
function paged<T>(a: Ask, all: T[], what: string, more: string, row: (x: T) => string): string {
  const page = Math.max(1, Math.floor(Number(a.arg.page ?? 1)) || 1), from = (page - 1) * PAGE, rows = all.slice(from, from + PAGE);
  if (!all.length) return `No ${more} found.`;
  return [`${several(all.length, what, more)}${all.length > PAGE ? `, ${from + 1} to ${from + rows.length} here${from + PAGE < all.length ? `; the next with page=${page + 1}` : ""}` : ""}:`, ...rows.map(row)].join("\n");
}

// ---------------------------------------------------------------- conditions: field=value, from the list of the filters

const FIELDS = FILTER_FIELDS.filter((f) => !f.edits);
const RANGE = /^(?:(\d{0,4})\.\.(\d{0,4})|(\d{1,4}))$/;
/** "1850..1860 Dale", "home 1..4", "emigration 1880.. Boston": what comes first is what the field asks for first. */
function ruleFrom(a: Ask, f: FilterField, value: string): FilterRule {
  const r: FilterRule = { field: f.id }, has = (p: string) => f.parts.includes(p as never);
  let rest = value.trim();
  const take = () => { const [w = ""] = rest.split(/\s+/); rest = rest.slice(w.length).trim(); return w; };
  if (has("kind")) {
    const kinds = a.s.factKinds().flatMap((k) => [[k.id, k.id], [k.label, k.id]] as const).sort((x, y) => y[0].length - x[0].length), l = rest.toLowerCase();
    const k = kinds.find(([w]) => l === w.toLowerCase() || l.startsWith(`${w.toLowerCase()} `));
    if (k) { r.kind = k[1]; rest = rest.slice(k[0].length).trim(); } else if (rest && !RANGE.test(rest.split(/\s+/)[0]!)) no(`There are no facts of the kind “${rest}”. The kinds here: ${a.s.factKinds().map((x) => x.id).join(", ")}.`);
  }
  if (has("choice")) { r.value = take(); if (!f.choices?.some((c) => c.value === r.value)) no(`${f.id} is one of: ${f.choices!.map((c) => c.value).join(", ")}.`); }
  if (has("person")) { const w = take(); if (w && w !== "home") r.person = a.s.tree.persons.has(w) ? w : no(`Nobody here has the id “${w}”.`); }
  if (has("years") || has("number")) {
    const m = RANGE.exec(rest.split(/\s+/)[0] ?? "");
    if (m) { take(); if (m[3]) r.from = r.to = Number(m[3]); else { if (m[1]) r.from = Number(m[1]); if (m[2]) r.to = Number(m[2]); } }
  }
  if (rest) { if (has("place")) r.place = rest; else if (has("text")) r.text = rest; else no(`“${rest}” means nothing after ${f.id}=. See search_conditions.`); }
  return r;
}
function find(a: Ask): string {
  const rules: FilterRule[] = [], name = said(a, "name");
  if (name) rules.push({ field: "name", text: name });
  for (const c of (a.arg.conditions as string[] | undefined) ?? []) {
    const m = /^((?:not:)?[a-z]+)\s*=\s*([\s\S]*)$/.exec(c.trim()) ?? no(`“${c}” is not a condition. They look like birth=1850..1860. See search_conditions.`), f = filterField(m[1]!.replace(/^not:/, ""));
    if (!f || f.edits) no(`There is nothing called “${m[1]!}” to look for. There is: ${FIELDS.map((x) => x.id).join(", ")}.`);
    rules.push({ ...ruleFrom(a, f!, m[2]!), ...(m[1]!.startsWith("not:") && { not: true as const }) });
  }
  if (!rules.length) no("Give a name, or conditions such as birth=1850..1860.");
  const filter = readFilter({ rules, any: a.arg.any === true }) ?? no("This can't be looked for. See search_conditions.");
  const fits = name ? nameMatcher(name) : undefined, s = a.s;
  const ids = filterPeople(s.tree, s.index, filter, { home: s.homePersonId(), alive: s.alive }).filter((id) => !s.hidden.has(id));
  // names written just so come first
  const near = new Map(fits ? ids.map((id) => [id, Math.min(9, ...s.tree.persons.get(id)!.names.map((n) => fits([n.given, ...n.surnames.map((x) => x.name)].join(" ")) ?? 9))]) : []);
  if (fits) ids.sort((x, y) => near.get(x)! - near.get(y)!);
  return paged(a, ids, "person", "people", (id) => line(s, id));
}

// ---------------------------------------------------------------- someone

function fact(s: TreeState, e: ProfileEvent): string[] {
  const at = [e.date, e.place].filter(Boolean).join(", ");
  return [
    `  ${e.label}${e.role ? ` (${e.role})` : ""}: ${[at || "no date or place", e.age && `age ${e.age}`, e.description, e.cause && `cause: ${e.cause}`, e.agency].filter(Boolean).join("; ")}${e.relative && e.kind === "family" ? `; with ${ref(e.relative.person)}` : ""}${e.whose ? `; of ${e.whose.map(ref).join(" and ")}` : ""}${e.cites.length ? ` {${e.cites.join(", ")}}` : " {no source}"} (fact ${e.id})`,
    ...(e.people ?? []).map((p) => `    ${p.label}: ${p.person ? ref(p.person) : p.name}`), ...e.attributes.map((x) => `    ${x.type}: ${x.value}`), ...notes(s, e.notes).map((n) => `  ${n}`),
  ];
}
const extOf = (mime?: string) => Object.entries(MEDIA_TYPES).find(([, m]) => m === mime)?.[0] ?? "bin";
function person(a: Ask): string {
  const { s } = a, id = personId(a), home = s.homePersonId();
  if (s.hidden.has(id)) return `${line(s, id)}\nThis person may be living, so nothing is shown about them. Leave them out of what you do.`;
  const p = s.person(id)!, kin = home && home !== id ? kinship(s.tree, s.index, home, id).ways[0]?.said : undefined;
  return [
    line(s, id),
    `Sex: ${{ M: "male", F: "female", X: "other", U: "not known" }[p.sex]}${home === id ? "\nThis is the home person of the tree." : kin ? `\nTo the home person: ${kin}` : ""}`,
    ...part("Names", p.names.map((n) => `  ${n.full}${n.type ? ` (${n.type})` : ""}${n.nickname ? `, called ${n.nickname}` : ""}${n.cites.length ? ` {${n.cites.join(", ")}}` : ""}`)),
    ...part("Facts", p.events.filter((e) => e.kind !== "relative").flatMap((e) => fact(s, e))),
    ...part("Details", p.attributes.map((x) => `  ${x.type}: ${x.value}${x.cites.length ? ` {${x.cites.join(", ")}}` : ""}`)),
    ...part("Parents", p.parents.length ? p.parents.flatMap((f) => [`  Father: ${ref(f.father)}`, `  Mother: ${ref(f.mother)}`, ...(f.relation ? [`  Relation: ${f.relation}`] : []), ...f.siblings.map((x) => `  Brother or sister: ${ref(x)}`), ...(f.halfSiblings ?? []).map((x) => `  Half brother or sister, by ${x.via.name}: ${ref(x)}`)]) : ["  not known"]),
    ...part("Partners and children", p.families.flatMap((f) => [`  ${f.type ?? "Partner"}: ${ref(f.partner)}`, ...f.children.map((c) => `    Child: ${ref(c)}${c.relation ? `, ${c.relation}` : ""}`)])),
    ...part("Others they knew", p.links.map((l) => `  ${l.of ? `${l.relation} of` : `${l.relation}:`} ${ref(l.person)}`)),
    ...part("Notes", notes(s, [...(p.biography ? [p.biography] : []), ...p.notes])),
    ...part("Photos and documents (look at one with view_file)", p.media.map((m) => `  file ${m.id} (${extOf(m.mime)})  ${[m.title, m.date].filter(Boolean).join(", ") || "no title"}`)),
    ...part("Sources, by the numbers in {}", p.sources.map((x) => `  {${x.n}} ${[x.title, x.author, x.page, x.date, x.repository, x.confidence && `reliability: ${x.confidence.toLowerCase()}`].filter(Boolean).join("; ")}${x.sourceId ? ` (source ${x.sourceId})` : ""}${x.text ? `\n${indent(cut(x.text))}` : ""}`)),
    ...(p.stats.missing.length ? [`\nNot known yet: ${p.stats.missing.map((m) => inEnglish(MISSING[m])).join(", ")}`] : []),
  ].join("\n");
}

function lines(up: boolean) {
  return (a: Ask): string => {
    const { s } = a, id = personId(a), most = Math.min(30, Math.max(1, Math.floor(Number(a.arg.generations ?? 4)) || 4)), out: string[] = [], seen = new Set<Id>();
    let left = 0;
    const next = (x: Id): Id[] => (up
      ? (s.index.parentFamilies.get(x) ?? []).flatMap((f) => { const y = s.tree.families.get(f)!; return [y.fatherId, y.motherId].filter((q): q is Id => !!q); })
      : (s.index.partnerFamilies.get(x) ?? []).flatMap((f) => s.tree.families.get(f)!.children.map((c) => c.personId)));
    const go = (x: Id, gen: number) => {
      if (out.length >= MOST_LINES) { left++; return; }
      out.push(`${"  ".repeat(gen)}${gen}  ${line(s, x)}${seen.has(x) ? " (see above)" : ""}`);
      if (seen.has(x)) return;
      seen.add(x);
      if (gen < most) for (const y of new Set(next(x))) go(y, gen + 1);
    };
    go(id, 0);
    return [`${up ? "Ancestors" : "Descendants"}, ${several(most, "generation")}. The number is the generation; those further in are the ${up ? "parents" : "children"} of the one above.`, ...out, ...(left ? ["… there are more. Ask from someone further along, or for fewer generations."] : [])].join("\n");
  };
}

// ---------------------------------------------------------------- suggesting

/** What a suggestion holds, by kind, and what it is called there. */
const SAY: Record<string, Record<string, keyof SuggestionInput>> = {
  birth: { date: "birthDate", place: "birthPlace" }, death: { date: "deathDate", place: "deathPlace" }, name: { given: "given", surname: "surname" },
  relative: { as: "as", sex: "sex", given: "given", surname: "surname", birth_date: "birthDate", birth_place: "birthPlace", death_date: "deathDate", death_place: "deathPlace", dead: "dead" },
  source: { fact: "fact" }, photo: { title: "title", date: "date" }, other: {},
};
/** The record a suggestion is from; with every kind but "other". */
const FROM: Record<string, keyof SuggestedSource> = { source: "title", author: "author", page: "page", url: "url", recorded: "date", says: "text", sure: "confidence" };
const SURE = [0, 1, 2, 3, 4].map((c) => confidenceLabel(c).toLowerCase());
export const ONLY_LOOKS = "This key is only for looking. Tell the user what you found instead.";
function suggest(a: Ask): string {
  const { s, who } = a, id = personId(a), kind = said(a, "kind"), say = SAY[kind]!, about = kind === "other" ? {} : FROM;
  const input: Record<string, unknown> = { personId: id, kind }, from: Record<string, unknown> = {};
  let file: string | undefined;
  for (const [k, v] of Object.entries(a.arg)) {
    if (k === "person" || k === "kind") continue;
    if (k === "text") input.text = v;
    else if (k === "file" && kind !== "other") file = String(v);
    else if (Object.hasOwn(about, k)) {
      if (k === "source" && s.tree.sources.has(String(v))) from.id = v;
      else from[about[k]!] = k === "sure" ? SURE.indexOf(String(v)) : v;
    }
    else if (Object.hasOwn(say, k)) input[say[k]!] = v;
    else no(`“${k}” is not part of a suggestion about ${kind}. There is: ${[...Object.keys(say), ...Object.keys(about), ...(kind === "other" ? [] : ["file"]), "text"].join(", ")}.`);
  }
  if (Object.keys(from).length) {
    if (!from.id && !from.title) no("Name the source: its title, or the id of one that is in the tree.");
    input.source = from;
  }
  if (kind === "photo" && !file) no("A photo needs its file: the id of one that was sent, or of one in the tree.");
  if (!input.source && !String(input.text ?? "").trim()) no("Say where this is from, with source and page, or in your own words with text.");
  // a date that can't be read is taken as text by the program; better to say it now
  for (const d of [input.birthDate, input.deathDate, input.date, from.date]) if (d && !parseDateInput(String(d)).understood) no(`The date “${String(d)}” can't be read. Write it like “3 May 1850”, “about 1850”, “before 1850” or “between 1850 and 1855”.`);
  const same = (x: Record<string, unknown>) => Object.keys(input).filter((k) => k !== "text").every((k) => JSON.stringify(x[k]) === JSON.stringify(k === "source" ? readSuggestion(input).source : input[k]));
  if (kind !== "other" && s.suggestions(who.id).some((x) => x.state === "open" && x.kind === kind && same(x as unknown as Record<string, unknown>))) no("You have suggested this already, and it is waiting.");
  const made = s.suggest(input, who, undefined, file), read = [made.birthDate, made.deathDate, made.date, made.source?.date].filter((d): d is string => !!d).map((d) => dateText(parseDateInput(d).value));
  return `Suggested (${made.id}). It is not in the tree: the user finds it under Suggestions and decides.${made.source ? ` The source${made.file ? " and the file go" : " goes"} along when they approve.` : ""}${read.length ? ` Dates read as: ${read.join("; ")}.` : ""}`;
}

// ---------------------------------------------------------------- pictures

/** A photo or scan, or a part of it made larger: old handwriting needs that. */
async function view(a: Ask): Promise<Content[]> {
  const m = a.s.tree.media.get(said(a, "file")), n = (k: string, d: number) => Number(a.arg[k] ?? d);
  if (!m?.path) no("There is no such file. The ids are under person.");
  if (!m!.mime?.startsWith("image/")) return no(`This is a ${extOf(m!.mime)} file, which can't be shown here. If you have the tool file_commands and can run commands, it tells how to save it. If not, ask the user to open it.`);
  let png: ReturnType<typeof sharp>, W: number, H: number;
  try {
    const { data, info } = await sharp(readFileSync(join(a.s.store.mediaDir, m!.path!)), { failOn: "none" }).rotate().toBuffer({ resolveWithObject: true });
    png = sharp(data); W = info.width; H = info.height;
  } catch { return no("This picture can't be read."); }
  const left = Math.floor(W * n("left", 0) / 100), top = Math.floor(H * n("top", 0) / 100), width = Math.min(W - left, Math.round(W * n("width", 100) / 100)), height = Math.min(H - top, Math.round(H * n("height", 100) / 100));
  if (width < 8 || height < 8) no("There is nothing in that part. The numbers are percent of the picture, from its upper left corner.");
  const { data, info } = await png.extract({ left, top, width, height }).resize(SIDE, SIDE, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 85 }).toBuffer({ resolveWithObject: true });
  const smaller = info.width < width;
  return [{ type: "text", text: `${[m!.title, m!.date && dateText(m!.date)].filter(Boolean).join(", ") || "No title"}. ${smaller ? `Shown at ${Math.round(info.width / width * 100)}% of its size. To read small writing, ask for a part with left, top, width and height.` : "Shown at full size."}` }, { type: "image", data: data.toString("base64"), mimeType: "image/jpeg" }];
}

/** For assistants that run commands: a key for a quarter of an hour, and only for files, so that the real one stays out of what they write. */
function commands(a: Ask): string {
  const { address, ticket } = a.who.files!(), h = `-H "x-atavus-key: ${ticket}"`;
  return [
    "Only for you, for 15 minutes, and only for files. On Windows write curl.exe.", "",
    "Save a photo or document of the tree as it is (put its id for ID):", `  curl -sS --fail-with-body ${h} -o "NAME" "${address}/api/media/ID/file"`,
    ...(a.who.guest ? [] : ["", "Send a scan or photo, a picture or PDF up to 30 MB (put its path for PATH and its name for NAME, with only a-z, 0-9, dots and dashes). It answers with an id, to use as file in suggest:",
      `  curl -sS ${h} -H "Content-Type: application/octet-stream" --data-binary "@PATH" "${address}/api/mcp/file?name=NAME"`]),
  ].join("\n");
}

// ---------------------------------------------------------------- the list

const str = (description: string): Prop => ({ type: "string", description }), PAGED: Prop = { type: "integer", description: "The next ones, when there are many", minimum: 1 };
const WHO = str("The id of the person, as in [brackets]; “home” is the home person"), GENS: Prop = { type: "integer", description: "How many generations; 4 when not given", minimum: 1, maximum: 30 };
const percent = (description: string): Prop => ({ type: "number", description, minimum: 0, maximum: 100 });

export const TOOLS: Record<string, Tool> = {
  guide: { title: "How to work with this tree", what: "How to research and suggest in this tree. Read it once before you research, conclude or suggest anything.", run: () => GUIDE },
  tree_info: { title: "About the tree", what: "What is in the tree, who it is about, and what you may do. Begin here.", run: ({ s, who }) => {
    const c = treeCounts(s.tree), home = s.homePersonId();
    return [`Tree: ${s.tree.meta.name}`, ...Object.entries(c).map(([k, n]) => `${k}: ${String(n)}`), home ? `Home person: ${line(s, home)}${s.of && s.of.homePersonId() !== home ? " (the nearest one to the real home person, who is hidden)" : ""}` : "No home person.", s.hidesLiving ? "Living people are hidden from you." : "You can see living people. Never send anything about them anywhere.", who.guest ? "You can only look." : "You can look and suggest. The user approves.", "Read the guide before you research or suggest."].join("\n");
  } },
  find_people: { title: "Find people", what: "People by name (also other spellings), by conditions, or both. Conditions are written field=value, such as birth=1850..1860, birth=1880..1900 York, ancestor=home, missing=parents, fact=emigration ..1900; not: in front turns one round. search_conditions lists them all.",
    in: { name: str("A name or part of one"), conditions: { type: "array", items: { type: "string" }, description: "Each like birth=1850..1860" }, any: { type: "boolean", description: "One of the conditions is enough" }, page: PAGED }, run: find },
  search_conditions: { title: "What can be searched for", what: "All conditions for find_people, and the kinds of facts in this tree.", run: conditions },
  person: { title: "Someone in the tree", what: "Everything about someone: facts, family, notes, sources, photos and documents.", in: { person: WHO }, need: ["person"], run: person },
  ancestors: { title: "Ancestors", what: "Parents, grandparents and so on.", in: { person: WHO, generations: GENS }, need: ["person"], run: lines(true) },
  descendants: { title: "Descendants", what: "Children, grandchildren and so on.", in: { person: WHO, generations: GENS }, need: ["person"], run: lines(false) },
  related: { title: "How two are related", what: "How two people are related.", in: { person: WHO, other: str("The id of the other one") }, need: ["person", "other"], run: (a) => {
    const x = personId(a), y = personId(a, "other"), { ways, more } = kinship(a.s.tree, a.s.index, x, y);
    return ways.length ? [...ways.slice(0, 5).map((w) => `${w.said}\n  ${w.steps.map((st) => (a.s.hidden.has(st.id) ? "someone living" : a.s.summary(st.id)?.name ?? "?")).join(" > ")}`), ...(more || ways.length > 5 ? ["There are more ways."] : [])].join("\n") : "They are not related, as far as the tree knows.";
  } },
  sources: { title: "Find sources", what: "Sources of the tree by title, author or archive.", in: { words: str("Words to look for; without them, all"), page: PAGED }, run: (a) => {
    const w = said(a, "words").toLowerCase().split(/\s+/).filter(Boolean);
    return paged(a, sourceSummaries(a.s.tree, a.s.index).filter((x) => { const l = `${x.title} ${x.author ?? ""} ${x.repository ?? ""}`.toLowerCase(); return w.every((y) => l.includes(y)); }), "source", "sources", (x) => `source ${x.id}  ${[x.title, x.author, x.repository].filter(Boolean).join("; ")} (used ${several(x.uses, "time")})`);
  } },
  source: { title: "One source", what: "One source, and what it is used for.", in: { source: str("Its id"), page: PAGED }, need: ["source"], run: (a) => {
    const d = sourceDetail(a.s.tree, a.s.index, said(a, "source")) ?? no("There is no such source.");
    return [[d.title, d.author, d.pubInfo, d.repository?.name].filter(Boolean).join("; "), ...(d.text ? [cut(d.text)] : []), ...notes(a.s, d.notes), "", paged(a, d.citations, "citation", "citations", (c) => `- ${[c.page, c.date, c.confidence !== undefined && `reliability: ${confidenceLabel(c.confidence).toLowerCase()}`].filter(Boolean).join("; ") || "no page"}: ${c.usedBy.slice(0, 8).map((u) => `${u.label}${u.personId ? ` [${u.personId}]` : ""}`).join("; ")}${c.text ? `\n${indent(cut(c.text))}` : ""}`)].join("\n");
  } },
  notes: { title: "Search the notes", what: "Notes in the tree with these words.", in: { words: str("Words to look for"), page: PAGED }, need: ["words"], run: (a) => paged(a, searchNotes(a.s.tree, said(a, "words")), "note", "notes", (n) => `note ${n.id}  ${n.hit}`) },
  note: { title: "One note", what: "All of one note.", in: { note: str("Its id") }, need: ["note"], run: (a) => { const n = a.s.tree.notes.get(said(a, "note")); return n ? plainOf(n) : no("There is no such note."); } },
  places: { title: "Find places", what: "Places of the tree by name, written in full as the tree has them.", in: { words: str("The name, or part of it"), page: PAGED }, need: ["words"], run: (a) => {
    const w = said(a, "words").toLowerCase();
    return paged(a, placeSummaries(a.s.tree, a.s.index).filter((p) => p.name.toLowerCase().includes(w)).sort((x, y) => y.events - x.events), "place", "places", (p) => `place ${p.id}  ${placeDetail(a.s.tree, a.s.index, p.id)!.chain} (${several(p.events, "fact")})`);
  } },
  place: { title: "One place", what: "One place, and what happened there.", in: { place: str("Its id"), page: PAGED }, need: ["place"], run: (a) => {
    const d = placeDetail(a.s.tree, a.s.index, said(a, "place")) ?? no("There is no such place.");
    return [d.chain, ...d.altNames.map((n) => `Also called ${n.name}${n.date ? ` (${n.date})` : ""}`), ...(d.lat !== undefined ? [`Position: ${d.lat}, ${d.long}`] : []), ...notes(a.s, d.notes), "", paged(a, d.events, "fact", "facts", (e) => `- ${e.date || "no date"}: ${e.label}${e.personId ? ` [${e.personId}]` : ""}`)].join("\n");
  } },
  view_file: { title: "Look at a photo or scan", what: "Shows a photo or a scanned document of the tree. To read old handwriting, first look at all of it, then ask for a part at a time: left, top, width and height are percent of the picture.",
    in: { file: str("Its id, as under person"), left: percent("Where the part begins, from the left"), top: percent("Where the part begins, from the top"), width: percent("How wide the part is"), height: percent("How high the part is") }, need: ["file"], run: view },
  file_commands: { title: "Commands for files", what: "Only for assistants that can run commands on the user's computer: how to save a document of the tree (such as a PDF), and how to send a scan to go with a suggestion.", local: false, run: commands },
  send_file: { title: "Send a scan or photo", what: "Sends a picture or PDF from the user's computer, up to 30 MB, to go with suggestions; it answers with its id. Only files the user gave you or asked for.", leaves: true, local: true, in: { path: str("The whole path of the file") }, need: ["path"], run: () => no("Only the extension on the user's computer can do this.") },
  suggest: { title: "Suggest a change", what: "Suggests a change to one person, with the record it is from. Nothing is in the tree until the user approves it. One suggestion for each thing. Read the guide first.", leaves: true,
    in: {
      person: WHO, kind: { type: "string", enum: Object.keys(SAY), description: "What it is about. relative adds someone who is missing; source is for a fact that is there already; other is changed by hand" },
      date: str("birth, death, photo: the date, like “3 May 1850”, “about 1850”, “before 1850”, “between 1850 and 1855”"), place: str("birth, death: the place in full, written as the tree has it"),
      given: str("name, relative: given names"), surname: str("name, relative: surname"),
      as: { type: "string", enum: Object.keys(SUGGESTED_RELATIVES), description: "relative: what they are to the person" }, sex: { type: "string", enum: ["M", "F", "X", "U"], description: "relative: U when not known" },
      birth_date: str("relative"), birth_place: str("relative"), death_date: str("relative"), death_place: str("relative"), dead: { type: "boolean", description: "relative: has died, not known when" },
      title: str("photo: its title"), fact: str("source: the id of the fact it is for, as under person, or “name”; without it, the person as a whole"),
      source: str("The title of the record or book, or the id of a source in the tree"), author: str("Of the source"), page: str("Where in the source"), url: str("Its web address"), recorded: str("The date of the record"), says: str("The words in the record that say it"),
      sure: { type: "string", enum: SURE, description: "How reliable it is" }, file: str("A scan of it: the id of one that was sent, or of a photo in the tree"), text: str("What you conclude, and what speaks against it; for other, what should be different"),
    }, need: ["person", "kind"], run: suggest },
  suggestions: { title: "Your suggestions", what: "What you have suggested, and what came of it.", leaves: true, in: { page: PAGED }, run: (a) => paged(a, a.s.suggestions(a.who.id), "suggestion", "suggestions", (x) => `${x.id}  ${x.state === "open" ? "waiting" : x.state === "yes" ? "approved" : "not used"}${x.answer?.text ? ` (“${x.answer.text}”)` : ""}: ${x.kind} for [${x.personId}] ${x.person?.name ?? ""}: ${[x.as && SUGGESTED_RELATIVES[x.as], x.given, x.surname, x.birthDate, x.birthPlace, x.deathDate, x.deathPlace, x.title, x.date, x.factLabel && `for ${x.factLabel.toLowerCase()}`, x.source && `source: ${[x.sourceTitle ?? x.source.title, x.source.page].filter(Boolean).join(", ")}`, x.file && "with a file", x.text?.slice(0, 200)].filter(Boolean).join("; ")}`) },
  take_back: { title: "Take back a suggestion", what: "Takes back one of your suggestions that is still waiting.", leaves: true, in: { suggestion: str("Its id") }, need: ["suggestion"], run: (a) => { a.s.unsuggest(said(a, "suggestion"), a.who.id); return "Taken back."; } },
};
/** Those of `leaves` that change nothing themselves. */
const ONLY_READS = ["suggestions"];

const PARTS: Record<string, string> = { text: "words", years: "years", place: "place", number: "number", kind: "kind of fact", person: "person id or home" };
function conditions(a: Ask): string {
  return [
    "Conditions for find_people, each written field=value. Years and numbers are 1850, 1850..1860, 1850.. or ..1850. not: in front turns one round.",
    ...FIELDS.map((f) => `  ${f.id}=${f.parts.map((p) => (p === "choice" ? f.choices!.map((c) => c.value).join("|") : `<${PARTS[p] ?? p}>`)).join(" ")}   ${inEnglish(f.label)}${f.hint ? ` (${inEnglish(f.hint)})` : ""}`),
    `  Kinds of facts here: ${a.s.factKinds().slice(0, 40).map((k) => k.id).join(", ")}`,
    "", "Examples: birth=1880..1900 York; not:living=yes; ancestor=home; missing=parents; fact=emigration ..1900",
  ].join("\n");
}

/** Which tools there are for a key; `local`: for the extension. */
const has = (t: Tool, looks: boolean, local: boolean) => !(looks && t.leaves) && (t.local === undefined || t.local === local);
/** The list as the apps want it. */
export const toolList = (looks: boolean, local: boolean) => Object.entries(TOOLS).filter(([, t]) => has(t, looks, local)).map(([name, t]) => ({
  name, title: t.title, description: t.what, inputSchema: { type: "object", properties: t.in ?? {}, ...(t.need && { required: t.need }), additionalProperties: false },
  annotations: { title: t.title, readOnlyHint: !t.leaves || ONLY_READS.includes(name), destructiveHint: false, idempotentHint: !t.leaves, openWorldHint: false },
}));

/** What was sent, checked: models get names and kinds wrong now and then, and can do better when told. */
function read(t: Tool, sent: unknown): Args {
  const arg: Args = {}, props = t.in ?? {};
  if (sent !== undefined && (typeof sent !== "object" || sent === null || Array.isArray(sent))) no("The arguments must be an object.");
  for (const [k, v] of Object.entries(sent ?? {})) {
    const p = Object.hasOwn(props, k) ? props[k]! : no(`There is no “${k}” here. There is: ${Object.keys(props).join(", ") || "nothing to give"}.`);
    if (v === null || v === "") continue; // left out, as some write it
    if (p.type === "array") { const l = typeof v === "string" ? [v] : v; if (!Array.isArray(l) || !l.every((x) => typeof x === "string")) return no(`${k} is a list of texts.`); arg[k] = (l as string[]).map((x) => x.normalize("NFC")); }
    else if (p.type === "boolean") arg[k] = v === true || v === "true" ? true : v === false || v === "false" ? false : no(`${k} is true or false.`);
    else if (p.type === "string") {
      const x = typeof v === "string" ? v.normalize("NFC").trim() : typeof v === "number" ? String(v) : no(`${k} is a text.`);
      if (p.enum && !p.enum.includes(x)) no(`${k} is one of: ${p.enum.join(", ")}.`);
      if (x) arg[k] = x;
    } else {
      const n = typeof v === "string" ? Number(v) : v;
      if (typeof n !== "number" || !Number.isFinite(n) || n < (p.minimum ?? -Infinity) || n > (p.maximum ?? Infinity)) return no(`${k} is a number${p.minimum !== undefined ? ` from ${p.minimum}${p.maximum !== undefined ? ` to ${p.maximum}` : ""}` : ""}.`);
      arg[k] = n;
    }
  }
  for (const k of t.need ?? []) if (arg[k] === undefined) no(`${k} is missing: ${props[k]!.description}.`);
  return arg;
}

/** undefined: there is no such tool. What the assistant can do better is thrown as an EditError. */
export async function callTool(s: TreeState, who: Who, name: string, sent: unknown, local: boolean): Promise<Content[] | undefined> {
  const t = Object.hasOwn(TOOLS, name) ? TOOLS[name]! : undefined;
  if (t?.leaves && who.guest) no(ONLY_LOOKS);
  if (!t || !has(t, !!who.guest, local)) return undefined;
  const got = await t.run({ s, who, arg: read(t, sent) });
  return typeof got === "string" ? [{ type: "text", text: got }] : got;
}
