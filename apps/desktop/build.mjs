// Makes the program without installing: a folder with Electron, which gives it a
// window of its own, and the program in resources/app. Everything of the user's
// is in a folder they choose (src/home.ts).
//   pnpm portable        (the web app is built first; for the kind of system it is made on)
// How the server is put together is in apps/api/portable/pack.mjs.

import { execFileSync, spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pack } from "../api/portable/pack.mjs";

const NAME = "Atavus", here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "../.."), web = join(root, "apps/web");
const api = createRequire(join(root, "apps/api/package.json")), sharp = api("sharp"), { build } = api("esbuild");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const electron = dirname(createRequire(import.meta.url).resolve("electron")), from = join(electron, "dist"), out = join(root, "release", NAME), app = join(out, "resources/app"), windows = process.platform === "win32";
if (process.platform === "darwin") throw new Error("Not made for a Mac yet: there it has to become an .app.");
if (!existsSync(join(web, "dist/index.html"))) throw new Error("Build the web app first: pnpm build");
if (!existsSync(from)) execFileSync(process.execPath, [join(electron, "install.js")], { stdio: "inherit" }); // fetched once, and compared with the checksums in the package
if (existsSync(join(out, "data"))) throw new Error(`There are trees in ${join(out, "data")}, from an earlier version. Move them first.`);

rmSync(out, { recursive: true, force: true });
cpSync(from, out, { recursive: true });
rmSync(join(out, "resources/default_app.asar"), { force: true });
// the words of Chromium itself, only in the languages of the program
const keep = new Set(["en-US", "en-GB", ...readdirSync(join(root, "languages")).map((f) => f.replace(/\.po$/, ""))]);
for (const f of readdirSync(join(out, "locales"))) if (!keep.has(f.replace(/\.pak$/, ""))) rmSync(join(out, "locales", f));

const { packages, missing } = await pack(join(app, "server"));
const common = { bundle: true, platform: "node", target: "node24", external: ["electron"], legalComments: "none", logLevel: "warning" };
await build({ ...common, entryPoints: [join(here, "src/main.ts")], outfile: join(app, "main.mjs"), format: "esm" });
await build({ ...common, entryPoints: [join(here, "src/preload.ts")], outfile: join(app, "preload.cjs"), format: "cjs" });
writeFileSync(join(app, "package.json"), JSON.stringify({ name: "atavus", productName: NAME, version, type: "module", main: "main.mjs" }));
const png = (s) => sharp(join(web, "public/icon.svg"), { density: 300 }).resize(s, s).png().toBuffer();
writeFileSync(join(app, "icon.png"), await png(256));
mkdirSync(join(out, "licenses"));
renameSync(join(out, "LICENSE"), join(out, "licenses/electron.txt")); renameSync(join(out, "LICENSES.chromium.html"), join(out, "licenses/chromium.html"));
cpSync(join(app, "server/licenses"), join(out, "licenses"), { recursive: true }); rmSync(join(app, "server/licenses"), { recursive: true });
writeFileSync(join(out, "Read me.txt"), readFileSync(join(here, "Read me.txt"), "utf8").replaceAll(/\r?\n/g, windows ? "\r\n" : "\n"));

const exe = join(out, windows ? `${NAME}.exe` : "atavus");
renameSync(join(out, windows ? "electron.exe" : "electron"), exe);
if (windows) {
  // by the compiler every Windows has
  const work = mkdtempSync(join(tmpdir(), "atavus-dress-")), tool = join(work, "dress.exe");
  try {
    const sizes = [256, 48, 32, 16], pngs = await Promise.all(sizes.map(png)), head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
    let at = head.length;
    sizes.forEach((s, i) => { const o = 6 + 16 * i; head[o] = head[o + 1] = s & 255; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(pngs[i].length, o + 8); head.writeUInt32LE(at, o + 12); at += pngs[i].length; });
    writeFileSync(join(work, "icon.ico"), Buffer.concat([head, ...pngs]));
    writeFileSync(join(work, "version.bin"), versionOf({ FileDescription: NAME, ProductName: NAME, InternalName: NAME, OriginalFilename: `${NAME}.exe`, FileVersion: version, ProductVersion: version, Comments: "Your family tree, on your own computer" }));
    execFileSync(join(process.env.WINDIR ?? "C:\\Windows", "Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe"), ["/nologo", "/platform:x64", `/out:${tool}`, join(here, "dress.cs")], { stdio: "inherit" });
    execFileSync(tool, [exe, join(work, "icon.ico"), join(work, "version.bin")], { stdio: "inherit" });
  } finally { rmSync(work, { recursive: true, force: true }); }
} else chmodSync(exe, 0o755);

await tried();
console.log(`Made ${out}  (${version}; licences of ${packages} packages${missing.length ? `; without a text: ${missing.join(", ")}` : ""})`);

/** What Windows shows as the properties of a file (VS_VERSIONINFO). */
function versionOf(texts) {
  const wide = (s) => Buffer.from(`${s}\0`, "utf16le"), even = (b) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]) : b);
  const block = (key, value, text, inside = []) => {
    const v = typeof value === "string" ? wide(value) : value, body = Buffer.concat([even(Buffer.concat([Buffer.alloc(6), wide(key)])), ...(inside.length ? [even(v), ...inside.map((b, i) => (i < inside.length - 1 ? even(b) : b))] : [v])]);
    body.writeUInt16LE(body.length, 0); body.writeUInt16LE(text ? v.length / 2 : v.length, 2); body.writeUInt16LE(text ? 1 : 0, 4);
    return body;
  };
  const n = version.split("-")[0].split(".").map(Number), fixed = Buffer.alloc(52), none = Buffer.alloc(0);
  [0xfeef04bd, 0x10000, (n[0] << 16) | n[1], n[2] << 16, (n[0] << 16) | n[1], n[2] << 16, 0x3f, 0, 0x40004, 1].forEach((x, i) => fixed.writeUInt32LE(x >>> 0, 4 * i));
  return block("VS_VERSION_INFO", fixed, false, [
    block("StringFileInfo", none, true, [block("040904b0", none, true, Object.entries(texts).map(([k, v]) => block(k, v, true)))]),
    block("VarFileInfo", none, true, [block("Translation", Buffer.from([0x09, 0x04, 0xb0, 0x04]), false)]),
  ]);
}

/** That the server runs in it, with its database, a thread and a picture: a new Electron can break any of them. */
async function tried() {
  const dir = mkdtempSync(join(tmpdir(), "atavus-built-")), port = 20000 + Math.floor(Math.random() * 20000), url = `http://127.0.0.1:${port}`;
  let log = "";
  const p = spawn(exe, ["--disable-warning=ExperimentalWarning", "server.mjs"], { cwd: join(app, "server"), windowsHide: true, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: dir, TMPDIR: dir, ELECTRON_RUN_AS_NODE: "1", HOST: "127.0.0.1", PORT: String(port), ATAVUS_TREES: join(dir, "trees"), ATAVUS_WEB: join(app, "server/web"), ATAVUS_LOGIN: "off", ATAVUS_STOP_WITH_PARENT: "1" } });
  p.stdout.on("data", (d) => { log += d; }); p.stderr.on("data", (d) => { log += d; });
  try {
    for (let i = 0; !(await fetch(`${url}/api/health`).then((r) => r.ok, () => false)); i++) { if (i > 300 || p.exitCode !== null) throw new Error("it does not start"); await new Promise((ok) => setTimeout(ok, 50)); }
    const { id } = await (await fetch(`${url}/api/trees`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"example":true}' })).json(), at = `${url}/t/${id}/api`;
    if (!(await (await fetch(`${at}/charts/chart.pdf?person=p20`)).text()).startsWith("%PDF")) throw new Error("no chart");
    const { mediaId } = await (await fetch(`${at}/media/upload?name=a.png&owner=person:p20`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: await png(400) })).json();
    if (!(await fetch(`${at}/media/${mediaId}/thumb`)).ok || /"level":[56]0/.test(log)) throw new Error("no picture, or an error in the log");
  } catch (e) { throw new Error(`The program was made, but the server doesn't work in it: ${e.message}\n${log.slice(-2000)}`); } finally {
    if (p.exitCode === null) { const gone = new Promise((ok) => p.once("exit", ok)); p.stdin.end(); await gone; }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
