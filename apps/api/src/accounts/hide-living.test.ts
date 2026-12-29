// Someone who may not see the living is asked every question a viewer can
// ask, about everything there is; the answers may hold nothing of the living.
// All that is about them has "zq" in it. What is marked private has "xj" in
// it, and nobody who can only look gets any of that.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import sharp from "sharp";
import type { FastifyInstance } from "fastify";
import { CHARTS, SHOWN } from "@atavus/layout/charts";
import { COLLECTIONS, exampleTree, LEFT_OUT, parseDateInput, REPORTS, type Event, type Media, type Person, type Tree } from "@atavus/model";
import { closeTree, openTree, saveTree, ZipReader } from "@atavus/store";
import { buildServer } from "../server";
import { Trees } from "../trees";
import { VIEWER } from "./access";
import { Accounts } from "./accounts";

const root = mkdtempSync(join(tmpdir(), "atavus-living-")), PASSWORD = "a made-up password";
let trees: Trees, accounts: Accounts, server: FastifyInstance;
const cookies = {} as Record<"owner" | "sees" | "not" | "editor", string>;

/** The example family with something secret about the living in every corner of it. */
function secretTree(): Tree {
  const t = exampleTree(), rest = () => ({ noteIds: [] as string[], citationIds: [] as string[], mediaRefs: [] as { mediaId: string }[] });
  const note = (id: string, text: string) => { t.notes.set(id, { id, text, format: "plain" }); return id; };
  const cite = (id: string, sourceId: string, text: string) => { t.citations.set(id, { id, sourceId, page: `page of ${text}`, text, ...rest() }); return id; };
  const media = (id: string, title: string): Media => { const m: Media = { id, title, originalPath: `C:/${title}.png`, path: `aa/${id}.png`, mime: "image/png", ...rest() }; t.media.set(id, m); return m; };
  const event = (id: string, e: Partial<Event>): Event => { const x: Event = { id, type: "custom", ...rest(), ...e }; t.events.set(id, x); return x; };
  t.sources.set("s1", { id: "s1", title: "The parish book", repositoryRefs: [], ...rest() });
  t.sources.set("s2", { id: "s2", title: "zqdiary", repositoryRefs: [{ repositoryId: "r1" }], ...rest() });
  t.sources.set("s3", { id: "s3", title: "Papers of Zqnora Zqfield", author: "Zqnora Zqfield", repositoryRefs: [], ...rest() });
  t.repositories.set("r1", { id: "r1", name: "zqattic", ...rest() });
  t.places.set("home", { id: "home", name: "zqstreet 12", enclosedBy: [{ placeId: "york" }], ...rest() });
  t.media.clear();

  const living = ["p16", "p17", "p18", "p19", "p20", "p21"];
  for (const id of living) {
    const p = t.persons.get(id)!, name = p.names[0]!;
    name.given = `Zq${name.given.toLowerCase()} Zqmid`; name.surnames = [{ name: "Zqfield" }]; name.nickname = "zqnick"; name.title = "zqdr";
    p.names.push({ given: "zqother", surnames: [{ name: "zqmaiden" }], noteIds: [note(`nn-${id}`, "zqname")] });
    p.ref = `zqref-${id}`; p.uid = `zquid-${id}`; p.changed = "zqtime"; p.attributes = [{ type: "zqtype", value: "zqvalue", noteIds: [note(`na-${id}`, "zqattribute")] }];
    p.noteIds.push(note(`n-${id}`, "zqnote")); p.citationIds.push(cite(`c-${id}`, "s2", "zqwords"));
    p.mediaRefs.push({ mediaId: media(`m-${id}`, "zqphoto").id });
    event(`home-${id}`, { type: "residence", placeId: "home", description: "zqlives here", noteIds: [note(`ne-${id}`, "zqevent")] }); p.eventRefs.push({ eventId: `home-${id}`, role: "primary" });
    for (const r of p.eventRefs) { const e = t.events.get(r.eventId)!; if (e.type === "birth") e.date = parseDateInput("7 Jul 1977").value; }
  }
  t.families.get("f5")!.children[0]!.fatherRel = "adopted"; // p16
  const wedding = t.families.get("f6")!; wedding.noteIds.push(note("nf", "zqwedding")); wedding.type = "married";

  const dead = (id: string) => t.persons.get(id) as Person, rose = dead("p11");
  // what the dead share with the living, or what is written about the living with the dead
  media("both", "zqboth"); rose.mediaRefs.push({ mediaId: "both" }); dead("p18").mediaRefs.push({ mediaId: "both" });
  media("hers", "Rose in the garden"); rose.mediaRefs.push({ mediaId: "hers" });
  media("named", "Rose and Zqdavid Zqfield"); rose.mediaRefs.push({ mediaId: "named" });
  media("loose", "zqloose");
  rose.noteIds.push(note("bio", "Rose was a nurse in Bristol.\nHer son is Zqdavid Zqfield, born 7 Jul 1977.\nShe liked roses."), note("shared", "zqshared"));
  dead("p18").noteIds.push("shared");
  note("nobody", "zqnobody");
  rose.citationIds.push(cite("both-c", "s1", "zqboth words"), cite("own-c", "s1", "Rose, 9 Jan 1926"));
  t.citations.get("both-c")!.page = "page 7"; dead("p18").citationIds.push("both-c");
  rose.attributes = [{ type: "Told by", value: "Zqfield, Zqdavid" }];
  event("own", { description: "zqchristening", type: "christening", date: parseDateInput("7 Jul 1977").value });
  dead("p18").eventRefs.push({ eventId: "own", role: "primary" }); rose.eventRefs.push({ eventId: "own", role: "godparent" });
  event("heir", { type: "will", description: "All to Zqdavid Zqfield" }); rose.eventRefs.push({ eventId: "heir", role: "primary" });
  rose.eventRefs.push({ eventId: event("tea", { type: "custom", customType: "Tea party", placeId: "york" }).id, role: "primary" }); dead("p18").eventRefs.push({ eventId: "tea", role: "witness" });
  // marked private, though long dead
  const arthur = dead("p5"); arthur.private = true; arthur.names[0]!.given = "Xjarthur"; arthur.names[0]!.surnames = [{ name: "Xjfield" }]; for (const r of arthur.eventRefs) t.events.get(r.eventId)!.description = "xjprivate";
  rose.noteIds.push(note("priv", "xjprivate note")); t.notes.get("priv")!.private = true;
  rose.noteIds.push(note("about", "She knew Xjarthur Xjfield well."), note("partly", "One line.\nXjarthur Xjfield came by.\nAnother line."));
  event("xjev", { type: "custom", customType: "Xjtrial", description: "xjtrial", placeId: "xjplace", private: true }); t.places.set("xjplace", { id: "xjplace", name: "xjtown", enclosedBy: [], ...rest() });
  rose.eventRefs.push({ eventId: "xjev", role: "primary" });
  media("xjmedia", "xjletter").private = true; rose.mediaRefs.push({ mediaId: "xjmedia" });
  // at an open fact: a private address, a private source and a private detail
  t.places.set("xjhouse", { id: "xjhouse", name: "xjstreet 5", private: true, lat: 1, long: 2, enclosedBy: [{ placeId: "york" }], ...rest() }); t.places.set("yard", { id: "yard", name: "The yard", enclosedBy: [{ placeId: "xjhouse" }], ...rest() });
  event("lived", { type: "residence", placeId: "xjhouse", date: parseDateInput("1921").value }); event("work", { type: "occupation", description: "Smith", placeId: "yard" });
  t.events.get(rose.eventRefs.find((r) => t.events.get(r.eventId)!.type === "birth")!.eventId)!.placeId = "xjhouse";
  for (const id of ["lived", "work"]) rose.eventRefs.push({ eventId: id, role: "primary" });
  t.sources.set("xjsource", { id: "xjsource", title: "xjdiary", private: true, repositoryRefs: [], ...rest() }); t.events.get("lived")!.citationIds.push(cite("quiet", "xjsource", "nobody says"));
  rose.attributes.push({ type: "Illness", value: "xjillness", private: true });
  // private and alive, a child without a family of their own
  dead("p21").private = true; dead("p21").names[0]!.nickname = "xjnick";
  return t;
}

beforeAll(async () => {
  const dir = join(root, "trees", "fam"), t = secretTree();
  mkdirSync(join(dir, "media", "aa"), { recursive: true });
  const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#aa7755" } }).png().toBuffer();
  for (const m of t.media.values()) writeFileSync(join(dir, "media", m.path!), png);
  const store = openTree(dir); saveTree(store, t); closeTree(store);
  trees = new Trees({ folder: join(root, "trees") }); accounts = new Accounts(join(root, "accounts.sqlite")); server = await buildServer(trees, { accounts });
  await accounts.setUp({ name: "Ada", username: "owner", password: PASSWORD });
  const make = async (name: string, access: object, living: boolean) => { const { token } = accounts.invite(name, "Ada", false, access as never, living); await accounts.accept(token, { name, username: name, password: PASSWORD }); };
  await make("sees", { fam: "viewer" }, true); await make("not", { "*": "viewer" }, false); await make("editor", { fam: "editor" }, false);
  for (const k of ["owner", "sees", "not", "editor"] as const) cookies[k] = `atavus_session=${accounts.signIn(accounts.byUsername(k)!.id)}`;
}, 30_000);
afterAll(async () => { await server.close(); await trees.close(); accounts.close(); rmSync(root, { recursive: true, force: true }); });

const get = async (as: keyof typeof cookies, url: string, language = "") => { const r = await server.inject({ method: "GET", url: `/t/fam${url}`, headers: { cookie: `${cookies[as]}${language && `; atavus-language=${language}`}` } }); return { code: r.statusCode, body: url.includes("/word?") && r.statusCode === 200 ? inside(r.rawPayload) : r.body, json: () => r.json(), raw: r.rawPayload }; };

/** A Word file is a zip: the texts in it, where a leak would be. */
const inside = (raw: Buffer) => { const at = join(root, "x.docx"); writeFileSync(at, raw); const z = new ZipReader(at), s = [...z.entries.keys()].filter((n) => /\.(xml|rels)$/.test(n)).map((n) => z.get(n)!.toString()).join("\n"); z.close(); return s; };

/** Every address of a viewer, with everything it can be asked about. */
function questions(t: Tree, suggested: string[]): Map<string, string[]> {
  const each = (c: (typeof COLLECTIONS)[number], url: (id: string) => string) => [...t[c].keys()].map((id) => url(encodeURIComponent(id)));
  const people = [...t.persons.keys()], words = ["", "zq", "zqfield", "Rose", "york", "Living"];
  const options = (kinds: readonly { id: string }[], url: string) => kinds.flatMap((k) => people.map((p) => `${url}/${k.id}?person=${p}&living=all`));
  return new Map(Object.entries({
    "GET /api/tree": ["/api/tree"], "GET /api/graph": ["/api/graph"], "GET /api/settings": ["/api/settings"], "PUT /api/settings": [],
    "GET /api/persons/:id": each("persons", (id) => `/api/persons/${id}`), "GET /api/persons/:id/photo": each("persons", (id) => `/api/persons/${id}/photo`),
    "GET /api/persons/:id/search": each("persons", (id) => `/api/persons/${id}/search`), "GET /api/search-sites": ["/api/search-sites"],
    "GET /api/kinship": people.flatMap((a) => people.map((b) => `/api/kinship?a=${a}&b=${b}`)),
    "GET /api/lists/:name": ["people", "families", "events", "notes"].map((n) => `/api/lists/${n}`),
    "GET /api/filters": ["/api/filters"], "POST /api/filter": [],
    "GET /api/person-places": ["/api/person-places"],
    "GET /api/notes": words.map((q) => `/api/notes?q=${q}`), "GET /api/notes/:id": each("notes", (id) => `/api/notes/${id}`),
    "GET /api/places": words.map((q) => `/api/places?q=${q}`), "GET /api/place-list": ["/api/place-list"], "GET /api/places/:id": each("places", (id) => `/api/places/${id}`), "GET /api/map": ["/api/map"],
    "GET /api/sources": words.map((q) => `/api/sources?q=${q}`), "GET /api/sources/:id": each("sources", (id) => `/api/sources/${id}`), "GET /api/repositories": ["/api/repositories"],
    "GET /api/media-list": ["/api/media-list"], "GET /api/media/:id": each("media", (id) => `/api/media/${id}`), "GET /api/media/:id/thumb": each("media", (id) => `/api/media/${id}/thumb`), "GET /api/media/:id/file": each("media", (id) => `/api/media/${id}/file`),
    "GET /api/charts/:file": [...options(CHARTS, "/api/charts"), ...["p20", "p11"].map((p) => `/api/charts/shown?person=${p}`), ...[...CHARTS, SHOWN].flatMap((k) => [`/api/charts/${k.id}.svg?person=p20&living=all`, `/api/charts/${k.id}.html?person=p11&living=all`])],
    "GET /api/timeline-history": ["/api/timeline-history"], "GET /api/suggestions": ["/api/suggestions"], "POST /api/suggestions": [], "DELETE /api/suggestions/:id": [], "POST /api/suggestions/photo": [], "GET /api/suggestions/:id/photo": suggested.flatMap((id) => [`/api/suggestions/${id}/photo`, `/api/suggestions/${id}/photo?file`]), "GET /api/reports/:id": [...options(REPORTS, "/api/reports"), ...each("places", (id) => `/api/reports/place?place=${id}&living=all`), ...each("sources", (id) => `/api/reports/source-report?source=${id}&living=all&texts=1&notes=1`), ...people.flatMap((a) => people.map((b) => `/api/reports/related?person=${a}&other=${b}&living=all`)), ...["Rose", "Living"].flatMap((n) => [0, 1].map((by) => `/api/reports/surname?surname=${n}&by=${by}&living=all`)), ...["", "&by=1&inside=0"].map((x) => `/api/reports/place?place=york${x}`), `/api/reports/people-list?living=all&children=1&work=1&filter=${encodeURIComponent('{"rules":[{"field":"blood","person":"p16"}]}')}`],
    "GET /api/reports/:id/word": REPORTS.flatMap((k) => people.map((p) => `/api/reports/${k.id}/word?person=${p}&living=all`)),
  }));
}
/** Without the fonts and pictures in a page: in so many letters there is always a "zq" somewhere. */
// not the program a saved chart brings along, which is the same for everyone and has words like "adopted"; what is in the chart is beside it, and stays
// and not the time something was changed, in milliseconds, nor a made-up id: there is a 1977 in some of those
const readable = (body: string) => body.replace(/<script type="module">[^]*?<\/script>/g, "").replace(/\b1[78]\d{11}\b|\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g, "").replace(/[A-Za-z0-9+/]{200,}={0,2}/g, "");
const SECRET = /zq|1977|adopted|xj/i, PRIVATE = /xj|"private"/i;

describe("someone who may not see the living", () => {
  it("gets nothing about them, whatever is asked", async () => {
    const { tree, done } = await trees.use("fam");
    tree.state.setSetting("history", { sets: {}, own: [{ from: 1990, text: "zqborn" }, { from: 1920, text: "Xjarthur Xjfield left" }] });
    // what others suggest is not for them, and neither is the name of someone hidden since
    const ids = { sees: accounts.byUsername("sees")!, not: accounts.byUsername("not")! };
    tree.state.suggest({ personId: "p16", kind: "name", given: "Zqtheir" }, ids.sees); tree.state.suggest({ personId: "p16", kind: "other", text: "mine, from before" }, ids.not);
    tree.state.suggest({ personId: "p11", kind: "photo", title: "Zqphoto" }, ids.sees, { body: Buffer.from("%PDF-zqphoto"), name: "zq.pdf", ext: "pdf", mime: "application/pdf" });
    const all = questions(tree.state.tree, tree.state.suggestions().map((s) => s.id));
    done();
    expect([...all.keys()].sort()).toEqual([...VIEWER].sort()); // a new address must be asked here too
    let shown = 0, asked = 0;
    const leaks: string[] = [];
    for (const urls of all.values()) for (const url of urls) {
      const r = await get("not", url);
      asked++;
      expect(r.code, url).not.toBe(500); expect(r.code, url).not.toBe(403);
      // what was asked comes back in an answer sometimes; that is not a leak
      const leak = (body: string, m: RegExpExecArray | null, who: string) => { if (m) leaks.push(`${who} ${url}: …${body.slice(Math.max(0, m.index - 60), m.index + 40)}…`); };
      if (r.code === 200) leak(readable(r.body), SECRET.exec(readable(r.body)), "not");
      const s = await get("sees", url);
      expect(s.code, url).not.toBe(500);
      if (s.code === 200) leak(readable(s.body), PRIVATE.exec(readable(s.body)), "sees");
      if (r.code === 200) shown++;
    }
    expect(leaks).toEqual([]);
    expect(shown).toBeGreaterThan(asked / 2);
  }, 120_000);

  it("gets nothing about them in another language either", async () => {
    const { tree, done } = await trees.use("fam"), all = questions(tree.state.tree, tree.state.suggestions().map((s) => s.id)); done();
    const leaks: string[] = [];
    // charts and reports are asked above: they are the same in every language
    for (const url of [...all.values()].flat().filter((u) => !/^\/api\/(charts|reports)\//.test(u))) {
      const r = await get("not", url, "nb"), m = r.code === 200 && /zq|1977|adopt|xj/i.exec(readable(r.body));
      expect(r.code, url).not.toBe(500);
      if (m) leaks.push(`${url}: …${readable(r.body).slice(Math.max(0, m.index - 60), m.index + 40)}…`);
    }
    expect(leaks).toEqual([]);
    expect((await get("not", "/api/persons/p11", "nb")).body).toContain("Fødsel"); // it was asked in Norwegian
  }, 60_000);

  it("is the only one it is hidden from", async () => {
    for (const as of ["owner", "sees", "editor"] as const) {
      expect((await get(as, "/api/tree")).json().hidesLiving, as).toBe(false);
      expect((await get(as, "/api/graph")).body, as).toMatch(/zqfield/i);
      expect((await get(as, "/api/persons/p16")).body, as).toMatch(/1977/);
    }
    // the test above would see it in these as well
    for (const url of ["/api/charts/chart.html?person=p11&living=all", "/api/charts/chart.svg?person=p11&living=all", "/api/reports/person-report?person=p16&living=all", "/api/reports/person-report/word?person=p16&living=all", "/api/map", "/api/sources", "/api/media-list", "/api/notes?q=zq", "/api/lists/events", "/api/place-list", "/api/timeline-history"]) expect(readable((await get("sees", url)).body), url).toMatch(SECRET);
    expect((await get("not", "/api/tree")).json()).toMatchObject({ role: "viewer", hidesLiving: true });
  });

  it("doesn't get the list of what is marked private", async () => {
    const rows = (await get("editor", "/api/private")).json() as { what: string }[], all = rows.map((r) => r.what).join("\n");
    for (const x of ["xjstreet 5", "xjdiary", "xjillness", "Xjtrial"]) expect(all).toContain(x);
    for (const as of ["sees", "not"] as const) expect((await get(as, "/api/private")).code, as).toBe(403);
  });

  it("still sees the dead, and how everyone belongs together", async () => {
    const p = (await get("not", "/api/persons/p11")).body, note = (await get("not", "/api/notes/bio")).json();
    expect(p).toContain("Averill"); expect(p).toContain("1926"); expect(p).toContain("Tea party"); expect(p).toContain("page 7");
    expect(note.html).toContain(LEFT_OUT); expect(note.html).toContain("nurse in Bristol"); expect(note.html).toContain("liked roses");
    const media = (await get("not", "/api/media-list")).json() as { id: string }[];
    expect(media.map((m) => m.id).sort()).toEqual(["hers"]);
    for (const url of ["/api/media/both/file", "/api/media/m-p16/file", "/api/media/loose/thumb", "/api/persons/p16/photo", "/api/notes/shared", "/api/places/home"]) expect((await get("not", url)).code, url).toBe(404);
    expect((await get("not", "/api/media/hers/file")).code).toBe(200);
    expect((await get("not", "/api/kinship?a=p20&b=p1")).body).toMatch(/great-grand/i);
    expect((await get("not", "/api/tree")).json().homePersonId).not.toBe("p20"); // the closest one to see
    const numbers = (await get("not", "/api/reports/statistics?person=p11")).json().html as string;
    expect(numbers).toContain("Rose"); expect(numbers.replace(/Living people|Counted as living/g, "")).not.toContain("Living"); // not a first name
    const people = (await get("not", "/api/lists/people")).json().rows.map((r: { id: string }) => r.id);
    expect(people).toContain("p11"); expect(people).not.toContain("p16");
  });

  it("can filter, among what there is for them to see", async () => {
    const ask = async (as: keyof typeof cookies, ...rules: object[]) => { const r = await server.inject({ method: "POST", url: "/t/fam/api/filter", headers: { cookie: cookies[as] }, payload: { rules } }); return { code: r.statusCode, ids: r.json().ids as string[] }; };
    expect((await ask("not", { field: "name", text: "Zqfield" })).ids).toEqual([]);
    expect((await ask("not", { field: "birth", from: 1977, to: 1977 })).ids).toEqual([]);
    expect((await ask("sees", { field: "birth", from: 1977, to: 1977 })).ids).toContain("p16");
    expect((await ask("not", { field: "given", text: "Rose" })).ids).toEqual(["p11"]);
    // what those who edit note for themselves can't be asked for, nor found in what is sent
    const { tree, done } = await trees.use("fam");
    tree.state.edit({ cmd: "tags.change", personIds: ["p11"], add: ["xjtag"] });
    const put = (as: keyof typeof cookies, id: string, f: object) => server.inject({ method: "PUT", url: `/t/fam/api/filters/${id}`, headers: { cookie: cookies[as] }, payload: f });
    const f = { id: "one", name: "xjfilter", rules: [{ field: "tag", value: "xjtag" }] };
    expect((await put("sees", "one", f)).statusCode).toBe(403);
    expect((await put("editor", "one", f)).statusCode).toBe(200);
    expect((await put("editor", "two", { ...f, id: "two" })).statusCode).toBe(400); // the same name
    for (const as of ["not", "sees"] as const) {
      for (const field of ["tag", "private", "todo", "filter"]) expect((await ask(as, { field, value: "xjtag" })).code, `${as} ${field}`).toBe(400);
      // the name typed comes back as the title, but there is no one with it
      expect((await get(as, "/api/reports/surname?surname=Xjfield&living=all")).body).toContain("No one with that name can be shown.");
      expect((await get(as, "/api/reports/look-for?person=p16")).code).toBe(404); // what there is to look for is for those who may change the tree
      expect((await get(as, `/api/reports/people-list?filter=${encodeURIComponent('{"rules":[{"field":"tag","value":"xjtag"}]}')}`)).code).toBe(400);
      for (const url of ["/api/filters", "/api/persons/p11", "/api/lists/people"]) expect((await get(as, url)).body, `${as} ${url}`).not.toMatch(/xj/);
    }
    expect((await get("editor", "/api/filters")).json()).toMatchObject({ saved: [f], tags: [{ name: "xjtag", people: 1 }] });
    expect((await ask("editor", { field: "filter", value: "one" })).ids).toEqual(["p11"]);
    expect((await server.inject({ method: "DELETE", url: "/t/fam/api/filters/one", headers: { cookie: cookies.editor } })).statusCode).toBe(200);
    expect((await get("editor", "/api/filters")).json().saved).toEqual([]);
    tree.state.undo(); done();
  });

  it("calls them what they are called in the language of who looks", async () => {
    const as = async (code: string) => (await server.inject({ url: "/t/fam/api/persons/p19", headers: { cookie: `${cookies.not}; atavus-language=${code}` } })).body;
    const [nb, en, again] = [await as("nb"), await as("en"), await as("nb")];
    expect(nb).toContain('"Levende"'); expect(nb).not.toContain('"Living"');
    expect(en).toContain('"Living"'); expect(en).not.toContain("Levende");
    expect(again).toBe(nb);
    for (const x of [nb, en]) expect(x).not.toMatch(/zqleo/i);
  });
  it("follows the tree, and the choice of the owner, at once", async () => {
    const { tree, done } = await trees.use("fam");
    const given = async () => JSON.stringify((await get("not", "/api/persons/p19")).json());
    expect(await given()).toContain("Living");
    tree.state.edit({ cmd: "person.update", personId: "p19", living: false });
    expect(await given()).toMatch(/zqleo/i);
    tree.state.undo();
    expect(await given()).not.toMatch(/zqleo/i);
    done();
    const u = accounts.byUsername("not")!;
    accounts.setAccess(u.id, false, u.access, true);
    expect(await given()).toMatch(/zqleo/i);
    accounts.setAccess(u.id, false, u.access, false);
    expect(await given()).not.toMatch(/zqleo/i);
  });

  it("suggests for those they see, and only sees their own suggestions", async () => {
    const suggest = (as: keyof typeof cookies, payload: object) => server.inject({ method: "POST", url: "/t/fam/api/suggestions", headers: { cookie: cookies[as] }, payload });
    const own = (await get("not", "/api/suggestions")).json();
    expect(own.map((s: { text: string }) => s.text)).toEqual(["mine, from before"]);
    expect((await suggest("not", { personId: "p16", kind: "birth", birthDate: "1950" })).statusCode).toBe(400);
    expect((await suggest("not", { personId: "p11", kind: "birth", birthDate: "1899" })).statusCode).toBe(200);
    expect((await get("editor", "/api/suggestions")).json()).toHaveLength(4);
  });

  it("can't be changed through the copy", async () => {
    const r = await server.inject({ method: "POST", url: "/t/fam/api/edit", headers: { cookie: cookies.not }, payload: { command: { cmd: "person.update", personId: "p1", living: true } } });
    expect(r.statusCode).toBe(403);
  });
});

describe("what is marked private", () => {
  it("leaves no trace for who can only look, and is all there for who can edit", async () => {
    for (const as of ["not", "sees"] as const) {
      for (const url of ["/api/notes/priv", "/api/media/xjmedia/file", "/api/media/xjmedia/thumb", "/api/places/xjplace", "/api/places/xjhouse", "/api/sources/xjsource"]) expect((await get(as, url)).code, `${as} ${url}`).toBe(404);
      expect((await get(as, "/api/notes/about")).code, as).toBe(404); // nothing else was in it
      const partly = (await get(as, "/api/notes/partly")).json().html as string;
      expect(partly, as).toMatch(/One line[^]*Another line/); expect(partly, as).not.toMatch(/left out/i);
    }
    // someone the family hangs together by stays, as someone unknown; a child without a family is not there
    const p5 = (await get("sees", "/api/persons/p5")).json();
    expect(p5.person.name).toBe("(no name)"); expect(p5.events.filter((e: { kind: string }) => e.kind !== "relative")).toEqual([]);
    expect((await get("sees", "/api/persons/p21")).code).toBe(404);
    expect((await get("not", "/api/persons/p21")).body).toContain("Living");
    for (const as of ["owner", "editor"] as const) {
      const rose = (await get(as, "/api/persons/p11")).json();
      expect(rose.events.find((e: { id: string }) => e.id === "xjev").private, as).toBe(true);
      expect(rose.notes.find((n: { id: string }) => n.id === "priv").private, as).toBe(true);
      expect(rose.media.find((m: { id: string }) => m.id === "xjmedia").private, as).toBe(true);
      expect((await get(as, "/api/persons/p5")).json(), as).toMatchObject({ private: true });
    }
  });
  it("shows a private address as the place around it, and says nothing of a private source", async () => {
    const home = async (as: keyof typeof cookies) => { const p = (await get(as, "/api/persons/p11")).json(); return { p, home: p.events.find((e: { id: string }) => e.id === "lived") }; };
    for (const as of ["not", "sees"] as const) {
      const { p, home: h } = await home(as);
      expect(h, as).toMatchObject({ place: expect.stringMatching(/^York/), cites: [] }); expect(h.geo?.[0], as).not.toBe(1);
      expect(p.events.find((e: { id: string }) => e.id === "work").place, as).toMatch(/^The yard, York/);
      expect(JSON.stringify(p), as).not.toMatch(/nobody says|Illness/);
    }
    const { p, home: h } = await home("editor");
    expect(h.place).toMatch(/^xjstreet 5, York/); expect(h.cites).toHaveLength(1); expect(p.attributes.find((a: { type: string }) => a.type === "Illness").private).toBe(true);
  });
  it("is not in the charts and reports an editor makes for others", async () => {
    for (const { id } of [...CHARTS, SHOWN]) for (const as of ["svg", "html"]) { const r = await get("owner", `/api/charts/${id}.${as}?person=p11&living=names`); expect(r.code, id).toBe(200); expect(r.body, id).not.toMatch(/xjstreet/); }
    for (const { id } of REPORTS) { const r = await get("owner", `/api/reports/${id}?person=p11&place=york&source=s1&living=names`); expect(r.body, id).not.toMatch(/xjstreet|xjdiary|xjillness/); }
    const all = (await get("owner", "/api/reports/person-report?person=p11&living=all")).body;
    for (const x of ["xjstreet 5", "xjdiary", "xjillness"]) expect(all).toContain(x);
  });
  it("is seen again as soon as the mark is taken off, and gone again after an undo", async () => {
    const { tree, done } = await trees.use("fam");
    tree.state.edit({ cmd: "person.update", personId: "p5", private: false });
    expect((await get("sees", "/api/persons/p5")).body).toMatch(/xjarthur/i);
    tree.state.undo();
    expect((await get("sees", "/api/persons/p5")).body).not.toMatch(/xjarthur/i);
    done();
  });
  it("can hide the home person: the tree opens at someone else", async () => {
    const { tree, done } = await trees.use("fam"), home = tree.state.homePersonId()!;
    tree.state.edit({ cmd: "person.update", personId: home, private: true });
    const at = (await get("sees", "/api/tree")).json().homePersonId;
    expect(at).toBeTruthy(); expect(at).not.toBe(home);
    expect((await get("sees", `/api/persons/${at}`)).code).toBe(200);
    tree.state.undo(); done();
  });
});

describe("accounts from before there was a choice", () => {
  it("keep what they had", async () => {
    const { DatabaseSync } = await import("node:sqlite"), file = join(root, "old.sqlite");
    const now = new Accounts(file); await now.setUp({ name: "Ada", username: "ada", password: PASSWORD });
    const { token } = now.invite("Bo", "Ada", false, { "*": "viewer" }); await now.accept(token, { name: "Bo", username: "bo", password: PASSWORD });
    now.invite("Cy", "Ada", false, { "*": "viewer" }); now.close();
    const db = new DatabaseSync(file); db.exec("ALTER TABLE users DROP COLUMN living; ALTER TABLE users DROP COLUMN email; ALTER TABLE users DROP COLUMN notices; ALTER TABLE links DROP COLUMN living; UPDATE meta SET value = '1' WHERE key = 'schema'"); db.close();
    for (let i = 0; i < 2; i++) {
      const again = new Accounts(file);
      expect(again.users().map((u) => [u.username, u.owner, u.living])).toEqual([["ada", true, true], ["bo", false, true]]);
      expect(again.links()[0]).toMatchObject({ name: "Cy", living: true });
      expect((await again.check("ada", PASSWORD))?.owner).toBe(true);
      again.close();
    }
  });
});
