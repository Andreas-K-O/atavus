import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exampleTree, type PersonSearch, type SiteChoice } from "@atavus/model";
import { closeTree, openTree, saveTree } from "@atavus/store";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { mayDo } from "./accounts/access";
import { buildApp } from "./app";
import { TreeState } from "./tree-state";

let root: string, state: TreeState, app: FastifyInstance;
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "atavus-sites-"));
  const s = openTree(join(root, "tree")); saveTree(s, exampleTree()); closeTree(s);
  state = new TreeState(join(root, "tree")); app = await buildApp(state);
});
afterAll(async () => { await app.close(); state.close(); rmSync(root, { recursive: true, force: true }); });
const call = async <T>(method: "GET" | "PUT" | "POST", url: string, payload?: object) => { const r = await app.inject({ method, url, ...(payload && { payload }) }); return { code: r.statusCode, body: r.json() as T }; };

it("says what to search for, and remembers what was looked for", async () => {
  const first = await call<PersonSearch>("GET", "/api/persons/p5/search");
  expect(first.body).toMatchObject({ name: "Arthur Hartwell", living: false, born: [1894, 1898], lived: [1894, 1975], places: ["Whitby"], looked: [] });
  expect(first.body.countries).toEqual(expect.arrayContaining(["GB", "FR"]));
  expect((await call("GET", "/api/persons/nobody/search")).code).toBe(404);
  const cmd = { cmd: "search.log", personId: "p5", site: "Geni", outcome: "found", what: "Arthur Hartwell", on: "2026-01-02" };
  expect((await call("POST", "/api/edit", { command: cmd })).code).toBe(200);
  expect((await call<PersonSearch>("GET", "/api/persons/p5/search")).body.looked).toEqual([{ on: "2026-01-02", site: "Geni", outcome: "found", what: "Arthur Hartwell" }]);
  await call("POST", "/api/undo");
  expect((await call<PersonSearch>("GET", "/api/persons/p5/search")).body.looked).toEqual([]);
});

it("keeps the owner's sites beside the place lists", async () => {
  const own = { id: "own-a", label: "Village", about: "", countries: ["GB"], url: "https://village.example/?n={surname}" };
  expect((await call<SiteChoice>("PUT", "/api/search-sites", { off: ["geni"], urls: {}, own: [own] })).body).toEqual({ off: ["geni"], urls: {}, own: [own] });
  expect((await call<SiteChoice>("GET", "/api/search-sites")).body.own).toEqual([own]);
  for (const bad of [{ own: [{ ...own, url: "javascript:alert(1)" }] }, { own: [{ ...own, label: "" }] }, { urls: { geni: "x" } }]) expect((await call("PUT", "/api/search-sites", bad)).code).toBe(400);
  expect((await call<SiteChoice>("GET", "/api/search-sites")).body.off).toEqual(["geni"]);
  expect(existsSync(join(root, "geonames", "search-sites.json"))).toBe(true);
  writeFileSync(join(root, "geonames", "search-sites.json"), "{ broken");
  expect((await call<SiteChoice>("GET", "/api/search-sites")).body).toEqual({ off: [], urls: {}, own: [] });
  expect([mayDo("viewer", "GET", "/api/search-sites"), mayDo("editor", "PUT", "/api/search-sites"), mayDo("owner", "PUT", "/api/search-sites")]).toEqual([true, false, true]);
});
