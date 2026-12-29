// The API on a small made-up tree (no real data in tests).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { ChartData } from "@atavus/layout/chart";
import { CHARTS, SHOWN } from "@atavus/layout/charts";
import { newBook, newChapter } from "@atavus/layout/book";
import { basename, join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { REPORTS, decodeGraph, patchGraph, type GraphPatch, emptyTree, worthTodo, type Family, type Person, type Tree, type WireGraph } from "@atavus/model";
import { closeTree, openTree, saveTree, ZipReader } from "@atavus/store";
import { buildApp } from "./app";
import { Backups } from "./backups";
import { TreeState } from "./tree-state";

const person = (t: Tree, id: string, given: string, sex: Person["sex"]): Person => {
  const p: Person = { id, sex, names: [{ given, surnames: [{ name: "Example" }] }], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] };
  t.persons.set(id, p);
  return p;
};

/** What is in a Word file. */
const unpack = (raw: Buffer) => {
  const at = join(dir, "x.docx"); writeFileSync(at, raw);
  const zip = new ZipReader(at), files = new Map([...zip.entries.keys()].map((n) => [n, zip.get(n)!]));
  zip.close();
  return { files, text: files.get("word/document.xml")!.toString() };
};

let dir: string;
let state: TreeState;
let app: FastifyInstance;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "atavus-api-"));
  const t = emptyTree("Made-up tree");
  person(t, "dad", "Arne", "M");
  person(t, "mum", "Berit", "F");
  const kid = person(t, "kid", "Cato", "M");
  const f: Family = { id: "f1", type: "married", fatherId: "dad", motherId: "mum", children: [{ personId: "kid" }], eventRefs: [], noteIds: [], citationIds: [], mediaRefs: [] };
  t.families.set(f.id, f);
  t.events.set("e1", { id: "e1", type: "birth", date: { mod: "exact", start: { y: 1990, m: 1, d: 1 }, text: "1 JAN 1990", sort: 19900101 }, noteIds: [], citationIds: [], mediaRefs: [] } as never);
  kid.eventRefs.push({ eventId: "e1", role: "primary" });
  // a 200×100 picture, half red (left) and half blue (right); the person's crop is the blue half
  mkdirSync(join(dir, "media", "m1"), { recursive: true });
  const half = (c: string) => sharp({ create: { width: 100, height: 100, channels: 3, background: c } }).png().toBuffer();
  await sharp({ create: { width: 200, height: 100, channels: 3, background: "#000" } })
    .composite([{ input: await half("#ff0000"), left: 0, top: 0 }, { input: await half("#0000ff"), left: 100, top: 0 }])
    .jpeg().toFile(join(dir, "media", "m1", "m1.jpg"));
  t.media.set("m1", { id: "m1", path: "m1/m1.jpg", originalPath: "x.jpg", mime: "image/jpeg", noteIds: [], citationIds: [] } as never);
  kid.mediaRefs.push({ mediaId: "m1", region: [50, 0, 100, 100] });
  t.meta.homePersonId = "kid";
  const s = openTree(dir);
  saveTree(s, t);
  closeTree(s);

  state = new TreeState(dir);
  app = await buildApp(state);
});

afterAll(async () => {
  await app?.close();
  state?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("API", () => {
  it("makes every kind of chart, in the app and as a PDF", async () => {
    for (const k of CHARTS) {
      const r = await app.inject(`/api/charts/${k.id}?person=dad`), c = r.json() as ChartData;
      expect([k.id, r.statusCode, c.around, c.people]).toEqual([k.id, 200, k.person ? "dad" : "kid", k.id === "pedigree" || k.id === "fan" ? 1 : 3]);
      expect((await app.inject(`/api/charts/${k.id}?person=dad&${k.options[0]!.id}=nonsense`)).body).toBe(r.body);
      const pdf = await app.inject(`/api/charts/${k.id}.pdf?person=dad&photos=0&living=0`);
      expect([pdf.statusCode, pdf.headers["content-type"], pdf.rawPayload.subarray(0, 5).toString()]).toEqual([200, "application/pdf", "%PDF-"]);
    }
    expect((await app.inject("/api/charts/chart.pdf")).statusCode).toBe(200); // with photos
    expect((await app.inject("/api/charts/nothing")).statusCode).toBe(404);
    expect((await app.inject("/api/charts/pedigree?person=nobody")).statusCode).toBe(404);
  }, 30_000);

  it("makes every kind of report, with the photos in it", async () => {
    const cal = (await app.inject("/api/reports/calendar?person=kid&living=all")).json();
    expect([cal.html.includes("Cato Example"), cal.ics.includes("SUMMARY:Cato Example\\, born 1990")]).toEqual([true, true]);
    expect((await app.inject("/api/reports/calendar?person=kid")).json().ics).not.toContain("Cato");
    expect((await app.inject("/api/reports/statistics?person=nobody")).statusCode).toBe(404);
    expect((await app.inject("/api/reports/statistics")).json().html).toContain("The whole tree");
    const also = "&other=dad&surname=Example&who=1";
    for (const k of REPORTS.filter((x) => "make" in x && x.about !== "place")) {
      const r = await app.inject(`/api/reports/${k.id}?person=kid&living=all${also}`);
      expect([k.id, r.statusCode, r.json().hidden]).toEqual([k.id, 200, false]);
      expect(r.json().html).toMatch(/Cato Example|Example, Cato/);
      expect((await app.inject(`/api/reports/${k.id}?person=kid${also}`)).json().html).not.toMatch(/1990|<img/);
      expect((await app.inject(`/api/reports/${k.id}?person=nobody${also}`)).statusCode).toBe(404);
    }
    for (const [ask, error] of [["related?person=kid", "Choose the second person first."], ["related?person=kid&other=kid", "That is the same person twice."], ["related?person=kid&other=gone", "That person is no longer in the tree"],
      ["surname?surname=+", "Type a surname first."], ["source-report?source=gone", "That source is no longer in the tree"]]) {
      const r = await app.inject(`/api/reports/${ask}`);
      expect([ask, r.statusCode, r.json().error]).toEqual([ask, 404, error]);
    }
    const list = async (filter: object, more = "") => { const r = await app.inject(`/api/reports/people-list?filter=${encodeURIComponent(JSON.stringify(filter))}${more}`); return { code: r.statusCode, ...(r.json() as { title: string; html: string }) }; };
    const boys = await list({ rules: [{ field: "given", text: "Cato" }] }, "&title=Boys");
    expect([boys.code, boys.title, boys.html.includes("Cato"), boys.html.includes("1 person")]).toEqual([200, "List of people: Boys", true, true]);
    expect((await list({ rules: [{ field: "nonsense" }] })).code).toBe(400);
    expect((await app.inject("/api/reports/place")).json().error).toBe("Choose a place first.");
    expect((await app.inject("/api/reports/place?place=gone")).statusCode).toBe(404);
    expect((await app.inject("/api/reports/person-report?person=kid&living=all")).json().html.match(/<img src="data:image\/webp;base64,/g)).toHaveLength(2);
    expect((await app.inject("/api/reports/person-report?person=kid&living=none")).json().html).not.toContain("Cato");
    expect((await app.inject("/api/reports/nothing")).statusCode).toBe(404);
  }, 30_000);

  it("makes every kind of report as a Word file", async () => {
    for (const k of REPORTS.filter((x) => x.about !== "place")) {
      const r = await app.inject(`/api/reports/${k.id}/word?person=kid&living=all&other=dad&surname=Example&who=1`);
      expect([k.id, r.statusCode, r.headers["content-type"]]).toEqual([k.id, 200, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]);
      expect(r.headers["content-disposition"]).toMatch(/^attachment; filename\*=UTF-8''[\w%.-]+\.docx$/);
      if (k.id !== "statistics") expect(unpack(r.rawPayload).text).toMatch(/Cato Example|Example, Cato/);
      if ("make" in k) expect(unpack((await app.inject(`/api/reports/${k.id}/word?person=kid&other=dad&surname=Example&who=1`)).rawPayload).text).not.toMatch(/1990|<w:drawing/);
    }
    const { files } = unpack((await app.inject("/api/reports/person-report/word?person=kid&living=all")).rawPayload), photos = [...files].filter(([n]) => /^word\/media\/.*\.jpeg$/.test(n));
    expect(photos.length).toBeGreaterThan(0);
    expect((await sharp(photos[0]![1]).metadata()).format).toBe("jpeg");
    expect((await app.inject("/api/reports/person-report/word?person=nobody")).statusCode).toBe(404);
    expect((await app.inject("/api/reports/nothing/word")).statusCode).toBe(404);
  }, 30_000);

  it("draws a chart as an SVG", async () => {
    for (const k of CHARTS) {
      const r = await app.inject(`/api/charts/${k.id}.svg?person=kid&title=${encodeURIComponent("A & B <1>")}`);
      expect([k.id, r.statusCode, r.headers["content-type"]]).toEqual([k.id, 200, "image/svg+xml; charset=utf-8"]);
      expect(r.body).toContain("<title>A &amp; B &lt;1&gt;</title>");
      // the photo is in it, cut to its frame, and it opens as a picture
      expect(r.body.match(/<image /g)?.length).toBe(k.id === "timeline" ? undefined : 1); // bars have no photos
      if (k.id !== "timeline") expect(r.body).toMatch(/clip-path="url\(#c0\)"/);
      const m = await sharp(Buffer.from(r.body)).metadata();
      expect([m.format, m.width! > 100]).toEqual(["svg", true]);
    }
    const corner = async (q: string) => [...(await sharp(Buffer.from((await app.inject(`/api/charts/fan.svg?person=kid${q}`)).body)).ensureAlpha().extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer())];
    expect([(await corner(""))[3], (await corner("&background=0"))[3]]).toEqual([255, 0]);
    expect((await app.inject("/api/charts/fan.svg?person=kid&living=0")).body).not.toMatch(/Cato|1990|<image/);
  }, 30_000);

  it("puts a chart on sheets of paper", async () => {
    const get = (q: string) => app.inject(`/api/charts/${q}`), pages = (b: Buffer) => [...b.toString("latin1").matchAll(/\/MediaBox\[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
    for (const k of [...CHARTS, SHOWN]) expect([k.id, pages((await get(`${k.id}.pdf?person=kid&paper=a4&size=one`)).rawPayload).map(([w, h]) => Math.round(w! * h!))]).toEqual([k.id, [Math.round(595.28 * 841.89)]]);
    // no paper, or one nobody sells: a page as big as the chart
    expect(pages((await get("fan.pdf?person=kid&paper=a9")).rawPayload)).toEqual(pages((await get("fan.pdf?person=kid")).rawPayload));
  }, 30_000);

  it("draws the tree as it is open on the screen", async () => {
    const get = (o: object, type = "") => app.inject(`/api/charts/shown${type}?person=dad&open=${encodeURIComponent(JSON.stringify(o))}`);
    const all = (await get({ s: [4, 3, 1, 1, 40, 5] })).json() as ChartData, closed = (await get({ s: [4, 3, 1, 1, 40, 5], c: ["dad"] })).json() as ChartData;
    expect([all.people, closed.people, closed.ids]).toEqual([3, 2, ["dad", "mum"]]);
    expect((await get({ c: ["dad", "nobody"] }, ".pdf")).rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    expect((await get({ c: ["dad"] }, ".svg")).body).not.toBe((await get({}, ".svg")).body);
    for (const bad of ["", "nonsense", "[1]", '{"s":"x","p":[1,["kid"]]}']) expect((await app.inject(`/api/charts/shown?person=kid&open=${encodeURIComponent(bad)}`)).json().people).toBe(3);
  }, 30_000);

  it("saves a chart as one web page that needs nothing from outside", async () => {
    const get = async (q: string) => { const r = await app.inject(`/api/charts/${q}`); return { r, d: JSON.parse(/<script type="application\/json" id="data">(.*?)<\/script>/s.exec(r.body)![1]!) }; };
    for (const k of CHARTS) {
      const { r, d } = await get(`${k.id}.html?person=kid`);
      expect([k.id, r.statusCode, r.headers["content-type"], r.headers["content-disposition"]]).toEqual([k.id, 200, "text/html; charset=utf-8", `attachment; filename="${k.id}.html"`]);
      expect(Object.values(d.photos)).toEqual([expect.stringMatching(/^data:image\/webp;base64,/)]); // the one photo there is
      expect(d.graph.ids).toEqual(k.id === "descendant-chart" ? ["0"] : ["0", "1", "2"]);
    }
    const { r } = await get("fan.html?person=kid");
    expect(r.body).toContain("default-src 'none'");
    expect(r.body).not.toMatch(/(src|href)="|url\(["']?(?!data:)[a-z.\/]|@import|https?:\/\/(?!www\.w3\.org)/);
    expect(r.body.match(/<script/g)!.length).toBe(2);
    // the kid lives: no year, no photo, and no name either when asked
    const some = await get("fan.html?person=kid&living=names"), none = await get("fan.html?person=kid&living=0");
    expect(some.r.body).toContain("Cato");
    expect(some.r.body).not.toContain('"1990"');
    expect(some.d.photos).toEqual({});
    expect(none.r.body).not.toContain("Cato");
    expect(none.d.title).toBe("Fan chart: Living");
    // a title can't break out of the page
    const odd = await get(`fan.html?person=kid&title=${encodeURIComponent('</title><script>x()</script> & "co"')}`);
    expect(odd.r.body).not.toContain("<script>x()");
    expect(odd.d.title).toBe('</title><script>x()</script> & "co"');
    expect((await app.inject("/api/charts/nothing.html")).statusCode).toBe(404);
  }, 30_000);

  it("says how two people are related", async () => {
    expect((await app.inject("/api/kinship?a=kid&b=dad")).json()).toMatchObject({ ways: [{ kind: "blood", words: "father", said: "Cato's father", back: "son" }] });
    expect((await app.inject("/api/kinship?a=kid&b=nobody")).statusCode).toBe(404);
  });
  it("finds, checks and fills in, and keeps the tree's settings", async () => {
    const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload });
    expect((await post("/api/find", { find: "example", in: ["names"] })).json()).toMatchObject({ fields: 3 });
    expect((await post("/api/find", { find: " ", in: ["names"] })).statusCode).toBe(400);
    expect((await post("/api/find", { find: "x", in: ["constructor"] })).statusCode).toBe(400);
    expect((await app.inject("/api/data-check")).json()).toEqual([]);
    expect((await app.inject("/api/gaps")).json()).toMatchObject({ dates: [], places: { rows: [{ id: "e1", date: "1 Jan 1990" }] } });
    const before = (await app.inject("/api/tree")).json() as { name: string; options: object };
    expect(before.options).toEqual({ livingAge: 110, dateFormat: "short", country: "", months: "" });
    const put = (payload: object) => app.inject({ method: "PUT", url: "/api/tree-settings", payload });
    expect((await put({ name: " ", livingAge: 110, dateFormat: "iso" })).statusCode).toBe(400);
    expect((await put({ name: "x", livingAge: 10, dateFormat: "iso" })).statusCode).toBe(400);
    expect((await put({ name: "x", livingAge: 100, dateFormat: "iso", country: "XX" })).statusCode).toBe(400);
    expect((await put({ name: "x", livingAge: 100, dateFormat: "iso", months: "ja" })).statusCode).toBe(400); // numbers
    expect((await put({ name: "Other", livingAge: 100, dateFormat: "iso", country: "US", months: "fr" })).statusCode).toBe(200);
    expect(state.writing).toMatchObject({ country: "US", dates: "iso", language: "en", months: "fr" });
    expect((await app.inject("/api/tree")).json()).toMatchObject({ name: "Other", options: { livingAge: 100, dateFormat: "iso", country: "US", months: "fr" } });
    expect((await app.inject("/api/gaps")).json()).toMatchObject({ places: { rows: [{ date: "1990-01-01" }] } });
    expect((await app.inject("/api/tree-settings/living?age=100")).json()).toEqual({ living: 3 });
    await put({ name: before.name, ...before.options });
  });
  it("describes the tree", async () => {
    const r = await app.inject("/api/tree");
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ name: "Made-up tree", homePersonId: "kid", counts: { persons: 3, families: 1 } });
  });

  it("sends the layout graph, with the card photo key", async () => {
    const g = decodeGraph((await app.inject("/api/graph")).json() as WireGraph);
    expect(g.persons.size).toBe(3);
    expect(g.families.get("f1")).toMatchObject({ partners: ["dad", "mum"], children: ["kid"] });
    expect(g.persons.get("kid")).toMatchObject({ birth: "1990", photo: "m1-500.0.1000.1000" }); // the crop is part of the key
    expect(g.persons.get("dad")!.photo).toBeUndefined();
  });

  it("gives everything about a person", async () => {
    const p = (await app.inject("/api/persons/kid")).json();
    expect(p.person).toMatchObject({ name: "Cato Example", years: "1990", photo: "m1-500.0.1000.1000" });
    expect(p.media).toEqual([{ id: "m1", region: [50, 0, 100, 100], at: [50, 0, 100, 100], mime: "image/jpeg", people: [] }]);
    expect(p.events[0]).toMatchObject({ label: "Birth", date: "1 Jan 1990" });
    expect(p.parents[0].father.name).toBe("Arne Example");
    expect((await app.inject("/api/persons/nobody")).statusCode).toBe(404);
  });

  it("makes card photos from the chosen crop, and caches them", async () => {
    const r = await app.inject("/api/persons/kid/photo?size=64");
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toBe("image/webp");
    const { data, info } = await sharp(r.rawPayload).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([64, 64]);
    const [red, , blue] = [data[0]!, data[1]!, data[2]!];
    expect(blue).toBeGreaterThan(200); // the crop: blue half only
    expect(red).toBeLessThan(60);
    const again = await app.inject("/api/persons/kid/photo?size=64");
    expect(again.rawPayload.equals(r.rawPayload)).toBe(true);
    expect((await app.inject("/api/persons/dad/photo")).statusCode).toBe(404);
  });

  it("makes gallery thumbnails and viewer pictures of the whole photo", async () => {
    const thumb = await app.inject("/api/media/m1/thumb?size=64");
    expect(thumb.statusCode).toBe(200);
    const full = await sharp(thumb.rawPayload).raw().toBuffer({ resolveWithObject: true });
    expect([full.info.width, full.info.height]).toEqual([64, 64]);
    const view = await app.inject("/api/media/m1/thumb?view");
    const meta = await sharp(view.rawPayload).metadata();
    expect([meta.width, meta.height]).toEqual([200, 100]); // whole picture, not made bigger
  });

  it("serves media files by id only", async () => {
    expect((await app.inject("/api/media/m1/file")).statusCode).toBe(200);
    expect((await app.inject("/api/media/..%2Ftree.sqlite/file")).statusCode).toBe(404);
  });

  it("saves view settings and refuses bad ones", async () => {
    const view = { ancestorGens: 6, descendantGens: 2, siblingDescendantGens: 1, halfSiblingGens: 2, autoCollapse: 0, compactFromGen: 4 };
    expect((await app.inject({ method: "PUT", url: "/api/settings", payload: { view } })).statusCode).toBe(200);
    expect((await app.inject("/api/settings")).json()).toEqual({ view, stars: [] });
    expect((await app.inject({ method: "PUT", url: "/api/settings", payload: { view: { ancestorGens: -1 } } })).statusCode).toBe(400);
    expect((await app.inject({ method: "PUT", url: "/api/settings", payload: { view: { evil: 1 } } })).statusCode).toBe(400);
  });

  it("changes the home person", async () => {
    expect((await app.inject({ method: "PUT", url: "/api/home", payload: { personId: "dad" } })).statusCode).toBe(200);
    expect((await app.inject("/api/tree")).json().homePersonId).toBe("dad");
    expect((await app.inject({ method: "PUT", url: "/api/home", payload: { personId: "nobody" } })).statusCode).toBe(400);
  });

  it("edits, undoes and redoes, and keeps it all after a restart", async () => {
    const edit = (command: object) => app.inject({ method: "POST", url: "/api/edit", payload: { command } });
    const graphName = async () => decodeGraph((await app.inject("/api/graph")).json() as WireGraph).persons.get("kid")!.given;

    let r = await edit({ cmd: "person.update", personId: "kid", names: [{ index: 0, given: "Cato Emil", surnames: [{ name: "Example" }] }] });
    expect(r.json()).toMatchObject({ ok: true, changed: true, label: "Changed name of Cato Emil Example" });
    expect(await graphName()).toBe("Cato Emil");
    r = await edit({ cmd: "event.save", owner: { kind: "person", id: "kid" }, type: "occupation", description: "Baker", date: "ca 2015",
      place: { name: "Made-up town" } });
    expect(r.statusCode).toBe(200);
    const profile = (await app.inject("/api/persons/kid")).json();
    expect(profile.events.find((e: { type: string }) => e.type === "occupation")).toMatchObject({ description: "Baker", date: "abt. 2015", place: "Made-up town" });
    expect((await app.inject("/api/places?q=made")).json()).toEqual([{ id: expect.any(String), name: "Made-up town", chain: "Made-up town" }]);

    // the same edit again changes nothing and leaves no history entry
    r = await edit({ cmd: "person.update", personId: "kid", sex: "M" });
    expect(r.json()).toMatchObject({ changed: false });

    let h = (await app.inject("/api/history")).json();
    expect(h.entries.map((e: { label: string }) => e.label)).toEqual(["Added Occupation for Cato Emil Example", "Changed name of Cato Emil Example"]);
    expect(h).toMatchObject({ undo: expect.any(String) }); expect(h.redo).toBeUndefined();

    expect((await app.inject({ method: "POST", url: "/api/undo" })).json().label).toBe("Added Occupation for Cato Emil Example");
    await app.inject({ method: "POST", url: "/api/undo" });
    expect(await graphName()).toBe("Cato");
    expect((await app.inject({ method: "POST", url: "/api/undo" })).statusCode).toBe(409);
    await app.inject({ method: "POST", url: "/api/redo" });
    expect(await graphName()).toBe("Cato Emil");
    h = (await app.inject("/api/history")).json();
    expect(h).toMatchObject({ undo: expect.any(String), redo: expect.any(String) });

    // a backup was made before the first change
    expect(readdirSync(join(dir, "backups")).filter((f) => f.endsWith(".sqlite")).length).toBe(1);

    // reopened from disk, the tree is as the edits left it
    const again = new TreeState(dir);
    expect(again.graph.persons.get("kid")!.given).toBe("Cato Emil");
    expect(again.history().redo).toBeTruthy();
    again.close();
  });

  it("adds a relative into the tree's graph, and removes them again", async () => {
    const edit = (command: object) => app.inject({ method: "POST", url: "/api/edit", payload: { command } });
    const graph = async () => decodeGraph((await app.inject("/api/graph")).json() as WireGraph);
    const r = await edit({ cmd: "person.add", person: { given: "Dora", surname: "Example", sex: "F", birthDate: "2001" }, relative: { personId: "kid", as: "sibling" } });
    expect(r.json()).toMatchObject({ changed: true, label: "Added Dora Example as sister of Cato Emil Example" });
    let g = await graph();
    const dora = [...g.persons.values()].find((p) => p.given === "Dora")!;
    expect(dora).toMatchObject({ birth: "2001", childOf: ["f1"] });
    expect(g.families.get("f1")!.children).toEqual(["kid", dora.id]);
    expect((await edit({ cmd: "relation.add", personId: "dad", as: "child", relativeId: "dad" })).statusCode).toBe(400);
    await edit({ cmd: "person.remove", personId: dora.id });
    g = await graph();
    expect(g.persons.has(dora.id)).toBe(false);
    expect(g.families.get("f1")!.children).toEqual(["kid"]);
  });

  it("refuses bad edits with a message", async () => {
    const bad = async (command: unknown) => {
      const r = await app.inject({ method: "POST", url: "/api/edit", payload: { command } });
      return [r.statusCode, r.json().error];
    };
    expect(await bad({ cmd: "person.update", personId: "nobody", sex: "M" })).toEqual([400, "That person no longer exists."]);
    expect(await bad({ cmd: "event.save", owner: { kind: "person", id: "kid" }, type: "party" })).toEqual([400, "Unknown kind of event."]);
    expect(await bad({ cmd: "nonsense" })).toEqual([400, "Unknown command."]);
    expect(await bad(undefined)).toEqual([400, "No command"]);
  });

  it("exports, checks the file, and serves it for download", async () => {
    for (const format of ["gedcom551", "gedcom7", "gramps", "atavus"]) {
      const r = await app.inject({ method: "POST", url: "/api/export", payload: { format, photos: "files" } });
      expect(r.statusCode).toBe(200);
      const j = r.json();
      expect(j).toMatchObject({ format, counts: { persons: 3 }, verify: { ok: true, media: { expected: 1, found: 1 } } });
      expect(j.file).toBeUndefined(); // no server paths to the browser
      const d = await app.inject({ url: j.url, headers: { "accept-encoding": "gzip, deflate, br, zstd" } }); // as a browser does
      expect(d.statusCode).toBe(200);
      expect(d.headers["content-encoding"], format).toBeUndefined();
      expect(d.headers["content-disposition"]).toMatch(/^attachment/);
      expect(d.rawPayload.length).toBe(j.bytes);
    }
    expect((await app.inject("/api/exports")).json().length).toBeLessThanOrEqual(5);
    // the parents have no dates: worked out from their child (born 1990), they count as living too
    const branch = await app.inject({ method: "POST", url: "/api/export", payload: { format: "gedcom7", photos: "none", living: "name", scope: { kind: "ancestors", personId: "kid" } } });
    expect(branch.json()).toMatchObject({ counts: { persons: 3, events: 0 }, living: 3, reduced: 3, verify: { ok: true } });
    const none = await app.inject({ method: "POST", url: "/api/export", payload: { format: "gedcom7", living: "exclude" } });
    expect(none.json()).toMatchObject({ counts: { persons: 0, families: 0 }, leftOut: { persons: 3 } });
  });

  it("refuses bad export options and unknown files", async () => {
    expect((await app.inject({ method: "POST", url: "/api/export", payload: { format: "pdf" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/export", payload: { scope: { kind: "ancestors", personId: "nobody" } } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/export", payload: { notes: "yes" } })).statusCode).toBe(400);
    expect((await app.inject("/api/exports/..%2Ftree.sqlite")).statusCode).toBe(404);
  });

  it("adds a source to a fact, finds it, shows it, and removes it", async () => {
    const edit = (command: unknown) => app.inject({ method: "POST", url: "/api/edit", payload: { command } });
    const r = await edit({ cmd: "citation.save", target: { kind: "event", id: "e1" }, source: { title: "Made-up birth register" }, page: "no. 7" });
    expect(r.json()).toMatchObject({ changed: true, label: "Added “Made-up birth register” as a source for Birth of Cato Emil Example" });
    const hits = (await app.inject("/api/sources?q=birth reg")).json() as { id: string; citations: number; uses: number }[];
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ citations: 1, uses: 1 });
    expect((await app.inject("/api/sources?q=nothing")).json()).toEqual([]);
    const d = (await app.inject(`/api/sources/${hits[0]!.id}`)).json();
    expect(d.citations[0]).toMatchObject({ page: "no. 7", usedBy: [{ label: "Birth of Cato Emil Example", personId: "kid" }] });
    expect((await app.inject("/api/persons/kid")).json().sources[0]).toMatchObject({ title: "Made-up birth register", on: [{ label: "Birth" }] });
    expect((await app.inject("/api/sources/nope")).statusCode).toBe(404);
    expect((await edit({ cmd: "source.remove", sourceId: hits[0]!.id })).json().label).toBe("Removed source “Made-up birth register” and 1 citation");
    expect((await app.inject("/api/sources")).json()).toEqual([]);
    expect((await app.inject("/api/repositories")).json()).toEqual([]);
  });

  it("lists places, shows one, and edits it", async () => {
    const edit = (command: unknown) => app.inject({ method: "POST", url: "/api/edit", payload: { command } });
    await edit({ cmd: "event.save", owner: { kind: "person", id: "kid" }, eventId: "e1", type: "birth", place: { name: "Made-up town" } });
    const list = (await app.inject("/api/place-list")).json() as { id: string; name: string; events: number }[];
    const town = list.find((p) => p.name === "Made-up town")!;
    expect(town.events).toBe(1);
    expect((await edit({ cmd: "place.save", placeId: town.id, name: "Made-up city", lat: 1, long: 2 })).json().label).toBe("Renamed place “Made-up town” to “Made-up city”");
    const map = (await app.inject("/api/map")).json();
    expect(map.places).toContainEqual({ id: town.id, chain: "Made-up city", lat: 1, long: 2 });
    expect(map.facts.some((f: { p: number; who: number[] }) => map.places[f.p].id === town.id && map.people[f.who[0]!] === "kid")).toBe(true);
    expect((await app.inject(`/api/places/${town.id}`)).json()).toMatchObject({ name: "Made-up city", lat: 1, long: 2, eventCount: 1, events: [{ personId: "kid" }] });
    expect((await app.inject("/api/places/nope")).statusCode).toBe(404);
    expect((await edit({ cmd: "place.remove", placeId: town.id })).statusCode).toBe(400);
  });

  it("adds an uploaded photo to a person, lists it, tags and crops, and refuses bad files", async () => {
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#0a0" } }).png().toBuffer();
    const up = (q: string, body: Buffer) => app.inject({ method: "POST", url: `/api/media/upload?${q}`, headers: { "content-type": "application/octet-stream" }, payload: body });
    const r = await up("name=garden.png&owner=person:dad&title=In%20the%20garden&date=1975", png);
    expect(r.statusCode).toBe(200);
    const { mediaId, label } = r.json();
    expect(label).toBe("Added “In the garden” to Arne Example");
    expect(readdirSync(join(dir, "media", mediaId.slice(0, 2)))).toContain(`${mediaId}.png`);
    expect((await app.inject(`/api/media/${mediaId}/thumb?size=64`)).statusCode).toBe(200);
    const list = (await app.inject("/api/media-list")).json() as { id: string; people: number }[];
    expect(list.find((m) => m.id === mediaId)).toMatchObject({ people: 1 });
    // tag the mother, with a crop; make it the father's card photo
    const edit = (command: unknown) => app.inject({ method: "POST", url: "/api/edit", payload: { command } });
    expect((await edit({ cmd: "media.link", mediaId, owner: { kind: "person", id: "mum" }, region: [50, 0, 100, 100] })).statusCode).toBe(200);
    expect((await app.inject(`/api/media/${mediaId}`)).json().uses.map((u: { label: string }) => u.label)).toEqual(["Arne Example", "Berit Example"]);
    const g = decodeGraph((await app.inject("/api/graph")).json() as WireGraph);
    expect(g.persons.get("mum")!.photo).toBe(`${mediaId.slice(0, 8)}-500.0.1000.1000`);
    // refused: unknown kind, not a picture, no owner, empty
    expect((await up("name=x.exe&owner=person:dad", png)).json().error).toContain("can't be added");
    expect((await up("name=x.jpg&owner=person:dad", Buffer.from("not a picture"))).json().error).toBe("This file is not a picture that can be read.");
    expect((await up("name=x.png&owner=person:nobody", png)).json().error).toBe("That person no longer exists.");
    expect((await up("name=x.png", png)).statusCode).toBe(400);
    expect((await app.inject("/api/media/nope")).statusCode).toBe(404);
  });

  it("sends only what changed in the graph to whoever has the one before", async () => {
    const edit = (command: unknown) => app.inject({ method: "POST", url: "/api/edit", payload: { command } });
    const first = await app.inject("/api/graph"), tag = first.headers["x-graph"] as string, start = decodeGraph(first.json() as WireGraph);
    expect((await app.inject(`/api/graph?since=${tag}`)).json()).toEqual({ patch: { gone: { persons: [], families: [] }, persons: [], families: [] } });
    await edit({ cmd: "person.update", personId: "kid", living: false });
    await edit({ cmd: "person.add", person: { given: "Dina", surname: "Example", sex: "F" }, relative: { personId: "dad", as: "child", familyId: "f1" } });
    const now = await app.inject(`/api/graph?since=${tag}`), { patch } = now.json() as { patch: GraphPatch };
    expect(patch.families.map((f) => f.id)).toEqual(["f1"]);
    const got = patchGraph(start, patch), all = decodeGraph((await app.inject("/api/graph")).json() as WireGraph);
    expect([...got.persons.values()]).toEqual([...all.persons.values()]);
    expect([...got.families.values()]).toEqual([...all.families.values()]);
    expect(start.persons.size).toBe(all.persons.size - 1); // the old one is left alone
    // both undone: the new one is gone again
    await app.inject({ method: "POST", url: "/api/undo" }); await app.inject({ method: "POST", url: "/api/undo" });
    const back = (await app.inject(`/api/graph?since=${now.headers["x-graph"]}`)).json() as { patch: GraphPatch };
    expect([...patchGraph(got, back.patch).persons.values()]).toEqual([...start.persons.values()]);
    // another tree, another start of the server, nonsense, or later than now: all of it
    for (const since of [`other.${tag.split(".")[1]}`, "x", `${tag.split(".")[0]}.1`, `${tag.split(".")[0]}.99999999999999`]) expect((await app.inject(`/api/graph?since=${since}`)).json().v, since).toBe(1);
    // read anew from the database: what was sent before is no use any more
    state.reload();
    expect((await app.inject(`/api/graph?since=${now.headers["x-graph"]}`)).json().v).toBe(1);
  });

  it("goes on answering while duplicates are looked for, also when the tree is changed meanwhile", async () => {
    const looking = state.duplicates(), same = state.duplicates();
    state.edit({ cmd: "person.update", personId: "mum", living: false });
    expect(await looking).toEqual([]); expect(await same).toEqual([]);
    state.undo();
  });

  it("lists likely duplicates and merges two people", async () => {
    expect((await app.inject("/api/duplicates")).json()).toEqual({ pairs: [], notSame: [] });
    const edit = (command: unknown) => app.inject({ method: "POST", url: "/api/edit", payload: { command } });
    // refused: the parents are a couple
    expect((await edit({ cmd: "person.merge", keepId: "dad", mergeId: "mum" })).json().error).toContain("partners of each other");
    const r = await edit({ cmd: "person.merge", keepId: "dad", mergeId: "kid" });
    expect(r.json().error).toContain("parent");
  });

  it("lists what is worth looking for, and puts someone aside", async () => {
    const get = async (q = "") => (await app.inject(`/api/worth${q}`)).json();
    const put = (url: string, payload: object) => app.inject({ method: "PUT", url, payload });
    expect((await app.inject({ method: "POST", url: "/api/edit", payload: { command: { cmd: "person.add", person: { sex: "M", given: "Tor", surname: "Lie", living: false } } } })).statusCode).toBe(200);
    const before = await get("?old=1"), [first] = before.rows;
    expect(before.total).toBeGreaterThan(0);
    expect((await put("/api/marks", { list: "notWorth", key: `parents:${first.id}`, value: "" })).statusCode).toBe(200);
    expect((await get("?old=1")).total).toBe(before.total - 1);
    expect((await get("?view=aside")).rows.map((r: { id: string }) => r.id)).toEqual([first.id]);
    await put("/api/marks", { list: "notWorth", key: `parents:${first.id}`, value: null });
    expect((await get("?old=1")).total).toBe(before.total);
    await app.inject({ method: "POST", url: "/api/undo" });
    expect((await get("/lines")).lines.map((l: { line: string }) => l.line)).toEqual(["", "ff", "fm", "mf", "mm"]);
    expect((await get("?old=1&line=&gen=1")).rows.every((r: { group: string }) => r.group === "line")).toBe(true);
    for (const bad of ["?line=x", "?line=&gen=0", "?kind=toString", "?view=x", "?group=x", "?count=0", "?count=x"]) expect((await app.inject(`/api/worth${bad}`)).statusCode).toBe(400);
  });
  it("lists to-dos, and says which of what to look for is one already", async () => {
    const get = async (q: string) => (await app.inject(q)).json(), edit = (command: object) => app.inject({ method: "POST", url: "/api/edit", payload: { command } });
    await edit({ cmd: "person.add", person: { sex: "M", given: "Tor", surname: "Lie", living: false } });
    const [w] = (await get("/api/worth?old=1")).rows;
    expect(w.listed).toBeUndefined();
    expect((await edit({ cmd: "todo.save", personId: w.id, text: worthTodo(w) })).statusCode).toBe(200);
    expect((await get("/api/worth?old=1")).rows[0]).toMatchObject({ id: w.id, listed: true });
    expect(await get("/api/todos")).toMatchObject({ open: [{ personId: w.id, text: worthTodo(w) }], done: [] });
    for (let i = 0; i < 2; i++) await app.inject({ method: "POST", url: "/api/undo" });
    expect(await get("/api/todos")).toEqual({ open: [], done: [] });
  });
  it("keeps the stars of whoever looks, beside the view", async () => {
    const put = (payload: object) => app.inject({ method: "PUT", url: "/api/settings", payload }), stars = async () => (await app.inject("/api/settings")).json().stars;
    expect((await put({ stars: ["dad", "kid"] })).statusCode).toBe(200);
    expect(await stars()).toEqual(["dad", "kid"]);
    for (const bad of ["dad", ["nobody"], [3], Array(600).fill("dad")]) expect((await put({ stars: bad })).statusCode).toBe(400);
    await put({ stars: [] });
    expect(await stars()).toEqual([]);
  });
  it("checks consistency, with limits and marks kept in the tree", async () => {
    const get = async () => (await app.inject("/api/consistency")).json();
    const put = (url: string, payload: object) => app.inject({ method: "PUT", url, payload });
    const c = await get();
    expect(c.limits.maxAge).toBe(110);
    expect(Array.isArray(c.findings)).toBe(true);
    expect((await put("/api/consistency/limits", { maxAge: 100 })).statusCode).toBe(200);
    expect((await get()).limits).toMatchObject({ maxAge: 100, minParentAge: 13 });
    expect((await put("/api/consistency/limits", { maxAge: "x" })).statusCode).toBe(400);
    expect((await put("/api/marks", { list: "right", key: "very-old:dad", value: "Born 1800" })).statusCode).toBe(200);
    expect((await get()).marks).toEqual({ "very-old:dad": "Born 1800" });
    await put("/api/marks", { list: "right", key: "very-old:dad", value: null });
    expect((await get()).marks).toEqual({});
    await put("/api/marks", { list: "notSame", key: "a+b", value: "" });
    expect((await app.inject("/api/duplicates")).json().notSame).toEqual(["a+b"]);
    expect((await put("/api/marks", { list: "view", key: "a", value: "" })).statusCode).toBe(400);
  });

  it("previews a bulk removal without changing anything, then does it as one undoable change", async () => {
    const post = (url: string, payload?: object) => app.inject({ method: "POST", url, payload });
    const people = async () => decodeGraph((await app.inject("/api/graph")).json() as WireGraph).persons.size;
    const before = await people();
    const command = { cmd: "bulk.remove", people: ["kid", "mum"] };
    expect((await post("/api/edit/preview", { command })).json()).toMatchObject({ label: "Removed 2 people", removed: { persons: 2, families: 1 } });
    expect(await people()).toBe(before);
    expect((await post("/api/edit", { command })).statusCode).toBe(200);
    expect(await people()).toBe(before - 2);
    await post("/api/undo");
    expect(await people()).toBe(before);
    expect((await post("/api/edit/preview", { command: { cmd: "bulk.remove", people: ["nobody"] } })).statusCode).toBe(400);
    expect((await post("/api/edit/preview", {})).statusCode).toBe(400);
    expect((await app.inject("/api/same-places")).json()).toEqual([]);
  });

  it("gives the lists, and exports chosen people", async () => {
    const get = async (u: string) => (await app.inject(u)).json();
    const people = await get("/api/lists/people");
    expect(people.rows.map((r: { id: string }) => r.id).sort()).toEqual([...state.tree.persons.keys()].sort());
    expect(people.rows.find((r: { id: string }) => r.id === "kid")).toMatchObject({ born: { sort: 19900101 }, photos: 1 });
    expect((await get("/api/lists/events")).rows.find((r: { id: string }) => r.id === "e1")).toMatchObject({ kind: "Birth", who: ["kid"] });
    expect((await app.inject("/api/lists/nope")).statusCode).toBe(404);
    expect((await app.inject("/api/notes/nope")).statusCode).toBe(404);
    const ex = (scope: object) => app.inject({ method: "POST", url: "/api/export", payload: { format: "atavus", photos: "none", scope } });
    expect((await ex({ kind: "people", ids: ["dad", "kid"] })).json()).toMatchObject({ counts: { persons: 2, families: 1 }, verify: { ok: true } });
    expect((await ex({ kind: "people", ids: ["dad", "gone"] })).statusCode).toBe(400);
    expect((await ex({ kind: "people", ids: [] })).statusCode).toBe(400);
  });

  it("makes, copies and restores backups", async () => {
    const send = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) => { const r = await app.inject({ method, url, ...(payload ? { payload } : {}) }); return { code: r.statusCode, body: r.json() }; };
    const second = join(dir, "..", `${basename(dir)}-second`);
    const name = () => state.summary("dad")!.name;
    const rename = (given: string) => send("POST", "/api/edit", { command: { cmd: "person.update", personId: "dad", names: [{ index: 0, given }] } });
    try {
      const was = name();
      const made = (await send("POST", "/api/backups", { note: "Mine" })).body;
      expect((await send("GET", "/api/backups")).body.backups[0]).toMatchObject({ file: made.file, current: true, changesSince: 0, info: { note: "Mine", reason: "manual" } });
      expect((await app.inject(`/api/backups/${made.file}/download`)).rawPayload.length).toBe(made.bytes);
      expect((await send("GET", "/api/backups/..%2Ftree.sqlite/download")).code).toBe(404);

      expect((await send("POST", "/api/backups/copy")).body.error).toBe("Choose a folder first.");
      expect((await send("PUT", "/api/backups/settings", { folder: join(dir, "x") })).body.error).toMatch(/outside/);
      expect((await send("PUT", "/api/backups/settings", { keep: "all" })).code).toBe(400);
      // backed up some other way, until a folder is chosen
      await send("PUT", "/api/backups/settings", { elsewhere: true });
      expect((await send("GET", "/api/backups")).body).toMatchObject({ elsewhere: true, sameDisk: false, folder: null });
      expect((await send("PUT", "/api/backups/settings", { folder: second, every: "hour" })).code).toBe(200);
      // beside the tree: on the same disk
      expect((await send("GET", "/api/backups")).body).toMatchObject({ elsewhere: false, sameDisk: true, folder: second });
      expect((await send("GET", `/api/backups/look?path=${encodeURIComponent(second)}`)).body).toMatchObject({ docker: false, path: second, use: second, sameDisk: true });
      await send("POST", "/api/backups/copy");
      const copied = await vi.waitFor(async () => { const s = (await send("GET", "/api/backups")).body; expect(s.copy.running).toBe(false); return s; }, 5000);
      expect(copied).toMatchObject({ folder: second, every: "hour", worry: null, copy: { upToDate: true, failed: null, last: { file: made.file } } });
      expect((await send("GET", "/api/backups/folder")).body.map((b: { file: string }) => b.file)).toEqual([made.file]);

      // the schedule: an hour after the last copy, when something changed and the tree has been left alone a while
      await rename("Arnold");
      const b = new Backups(state), min = 60_000;
      expect([b.due(), b.due(Date.now() + 30 * min), b.due(Date.now() + 61 * min)]).toEqual([false, false, true]);

      const version = state.version;
      const photo = join(state.store.mediaDir, "m1", "m1.jpg");
      rmSync(photo); // lost here: comes back from the second folder
      const r = (await send("POST", "/api/backups/restore", { file: made.file, from: "folder" })).body;
      expect(r).toMatchObject({ missing: 0, fetched: 1 });
      expect([name(), state.version > version, existsSync(photo)]).toEqual([was, true, true]);
      expect((await send("POST", "/api/backups/restore", { file: r.safety, from: "here" })).code).toBe(200);
      expect(name()).toMatch(/^Arnold/);
      expect((await send("POST", "/api/undo")).code).toBe(200);
      expect(name()).toBe(was);

      // tried as if the tree had to be brought back from them, here and there
      expect((await send("POST", "/api/backups/test")).body).toMatchObject({ here: { persons: state.tree.persons.size }, folder: { file: made.file, persons: state.tree.persons.size } });
      const there = join(second, "backups", made.file), whole = readFileSync(there);
      writeFileSync(there, whole.subarray(0, 5000));
      expect((await send("POST", "/api/backups/test")).body.folder.error).toMatch(/damaged/);
      expect((await send("GET", "/api/backups/worry")).body.worry).toMatch(/^The newest second copy can't be used/);
      writeFileSync(there, whole);
      await send("POST", "/api/backups/test");
      expect((await send("GET", "/api/backups/worry")).body.worry).toBeNull();
      const quiet = Date.now() + 11 * min;
      expect([new Backups(state).testDue(quiet), new Backups(state).testDue(quiet + 7 * 24 * 60 * min)]).toEqual([false, true]);

      // a downloaded one is sent in, looked at, and only then gone back to
      const post = async (payload: Buffer) => { const x = await app.inject({ method: "POST", url: "/api/backups/upload", headers: { "content-type": "application/vnd.sqlite3" }, payload }); return { code: x.statusCode, body: x.json() }; };
      await rename("Arnfinn");
      const file = (await app.inject(`/api/backups/${made.file}/download`)).rawPayload;
      expect((await post(Buffer.from("a letter, not a tree"))).body.error).toMatch(/not a family tree backup/);
      expect((await send("POST", "/api/backups/restore", { file: "", from: "upload" })).body.error).toMatch(/Choose it again/);
      expect((await post(file)).body).toMatchObject({ persons: state.tree.persons.size, common: state.tree.persons.size, current: false });
      expect(name()).toMatch(/^Arnfinn/);
      expect((await send("POST", "/api/backups/restore", { file: "", from: "upload" })).code).toBe(200);
      expect([name(), existsSync(join(dir, "uploaded.sqlite"))]).toEqual([was, false]);

      expect((await send("DELETE", `/api/backups/${made.file}`)).code).toBe(200);
      expect((await send("POST", "/api/backups/restore", { file: made.file, from: "here" })).body.error).toMatch(/no longer there/);
    } finally { rmSync(second, { recursive: true, force: true }); }
  });
});

describe("the timeline", () => {
  it("is made in every form, with the history that was chosen", async () => {
    const get = (q: string) => app.inject(`/api/charts/timeline${q}`), own = { sets: { world: "off" }, own: [{ from: 1960, text: "The barn burns" }] };
    const texts = async () => ((await get("?person=kid")).json() as ChartData).time!.history.map((h) => h.text).join();
    expect(await texts()).toMatch(/Moon/);
    expect((await app.inject({ method: "PUT", url: "/api/timeline-history", payload: { ...own, junk: 1 } })).json()).toEqual(own);
    expect((await app.inject("/api/timeline-history")).json()).toEqual(own);
    expect(await texts()).toBe("1960  The barn burns"); // made again at once
    expect((await get(".svg?person=kid")).body).toContain("The barn burns");
    expect((await get(".pdf?person=kid&paper=a4&size=medium")).rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    await app.inject({ method: "PUT", url: "/api/timeline-history", payload: {} });
    const some = (await get("?person=kid&who=3&people=dad,nobody")).json() as ChartData;
    expect(some.ids).toEqual(["dad"]);
  });
  it("does not say when someone living was born, in any form", async () => {
    const open = (await app.inject("/api/charts/timeline?person=kid")).json() as ChartData, kid = open.time!.rows.find((r) => open.ids[r.i] === "kid")!;
    expect(kid.bar![0]).toBeGreaterThanOrEqual(1990);
    for (const living of ["names", "0"]) {
      const svg = (await app.inject(`/api/charts/timeline.svg?person=kid&living=${living}`)).body, page = (await app.inject(`/api/charts/timeline.html?person=kid&living=${living}`)).body;
      const d = JSON.parse(/<script type="application\/json" id="data">(.*?)<\/script>/s.exec(page)![1]!) as { chart: ChartData };
      expect(svg).toMatch(living === "names" ? /Cato/ : /Living/);
      expect(d.chart.time!.rows.filter((r) => r.closed).length).toBeGreaterThan(0);
      expect(d.chart.time!.rows.flatMap((r) => r.bar ?? []).some((y) => y >= 1990 && y < 1991)).toBe(false);
      expect(d.chart.time!.rows.flatMap((r) => r.marks).some((m) => m.y >= 1990 && m.y < 1991)).toBe(false);
    }
  });
});

describe("family books", () => {
  it("keeps books with the tree, and makes their pages", async () => {
    const b = newBook("ancestors", "kid", "Cato Example"), put = (x: unknown, id = b.id) => app.inject({ method: "PUT", url: `/api/books/${id}`, payload: x as object });
    b.photo = "m1";
    b.chapters.push(newChapter("person-report", "nobody"));
    expect((await put(b)).statusCode).toBe(200);
    expect((await put(b, "other")).statusCode).toBe(400);
    expect((await put({ id: b.id })).statusCode).toBe(400);
    expect((await app.inject("/api/books")).json()).toEqual([b]);
    const again = new TreeState(dir); // as after a restart
    expect(again.getSetting<Record<string, unknown>>("books")).toHaveProperty(b.id);
    again.close();
    const page = async () => (await app.inject(`/api/books/${b.id}/page`)).json();
    let r = await page();
    expect(r.html).toMatch(/<img src="data:image\/svg\+xml;base64,/);
    expect(r.titles[b.chapters[3]!.id]).toMatch(/^Ancestors of Cato /);
    expect(r.notes[b.chapters.at(-1)!.id]).toMatch(/no longer in the tree/);
    // the kid is living: named, but no dates, in the chart either; the cover is the user's own choice
    const chart = () => Buffer.from(/svg\+xml;base64,([^"]+)/.exec(r.html)![1]!, "base64").toString();
    expect([r.coverLiving, /1990/.test(r.html.replace(/base64,[^"]+/g, "")), /1990/.test(chart())]).toEqual([true, false, false]);
    // the same as a Word file, with the chart as a picture
    const word = async () => unpack((await app.inject(`/api/books/${b.id}/word`)).rawPayload);
    let w = await word();
    const charts = [...w.files].filter(([n]) => n.endsWith(".png"));
    expect([charts.length, /1990/.test(w.text), /Cato/.test(w.text)]).toEqual([1, false, true]);
    expect((await sharp(charts[0]![1]).stats()).entropy).toBeGreaterThan(0.1);
    b.living = "none"; b.title = "Ours"; await put(b); r = await page(); w = await word();
    expect(/Cato/.test(w.text)).toBe(false);
    expect([/Cato/.test(r.html.replace(/base64,[^"]+/g, "")), /Cato/.test(chart()), JSON.stringify(r.titles).includes("Cato")]).toEqual([false, false, false]);
    b.living = "all"; await put(b); r = await page();
    expect([/1990/.test(r.html), r.coverLiving]).toEqual([true, false]);
    // who is only on a chart is in the index too, with the page of the chart
    b.chapters = [newChapter("pedigree", "kid"), newChapter("index")]; await put(b); r = await page();
    expect(r.html).toMatch(/Cato[^<]*(<span class="soft">[^<]*<\/span>)?, <span class="pg" data-to="c0">/);
    expect((await app.inject({ method: "DELETE", url: `/api/books/${b.id}` })).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `/api/books/${b.id}` })).statusCode).toBe(404);
    expect((await app.inject(`/api/books/${b.id}/page`)).statusCode).toBe(404);
    expect((await app.inject(`/api/books/${b.id}/word`)).statusCode).toBe(404);
  });

  it("prints texts, photos and portraits, and says what is missing", async () => {
    const b = newBook("empty"), text = newChapter("text"), photos = newChapter("photos"), people = newChapter("portraits", "kid");
    const put = () => app.inject({ method: "PUT", url: `/api/books/${b.id}`, payload: b }), page = async () => (await app.inject(`/api/books/${b.id}/page`)).json();
    b.chapters.push(text, photos, people);
    await put(); let r = await page();
    expect([r.notes[text.id], r.notes[photos.id]]).toEqual(["Nothing is written yet.", "Pick some photos."]);
    expect(r.notes[people.id]).toMatch(/counts as living/i);
    text.html = "<p><br></p>"; await put(); expect((await page()).notes[text.id]).toBe("Nothing is written yet."); // emptied again
    text.html = "<p>Our own words.</p>"; photos.photos = [{ id: "m1", caption: "Typed here" }, { id: "gone" }]; people.people = ["kid", "gone"];
    await put(); r = await page();
    expect(r.html).toContain("Our own words.");
    expect(r.html).toContain("Typed here");
    expect(r.html).toMatch(/<figure id="c3-f0"><img src="data:image\//);
    expect([r.notes[text.id], r.notes[photos.id], r.notes[people.id]]).toEqual([undefined, "One photo is no longer in the tree and left out.", "One person is no longer in the tree and left out."]);
    // the kid is in the photo: with nobody living named, the title in the tree is left out, what was typed is not
    const title = (await app.inject("/api/media/m1")).json().title as string;
    photos.photos = [{ id: "m1" }]; await put(); expect((await page()).html.includes(`<figcaption>${title}`)).toBe(!!title);
    b.living = "none"; await put(); expect((await page()).html).not.toContain("<figcaption>");
    b.living = "names";
    // a long text gets through, a much too long one is refused with a reason, and what was saved stays
    text.html = `<p>${"long ".repeat(60_000)}</p>`; expect((await put()).statusCode).toBe(200);
    text.html = "x".repeat(1_000_001); const no = await put();
    expect([no.statusCode, no.json().error]).toEqual([400, "This text is too long for one chapter. Put part of it in a new chapter."]);
    expect((await app.inject("/api/books")).json()[0].chapters[2].html).toMatch(/^<p>long /);
    await app.inject({ method: "DELETE", url: `/api/books/${b.id}` });
  });
});
