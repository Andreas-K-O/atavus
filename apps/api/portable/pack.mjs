// Puts the server together into a few files that node runs by itself, in a
// folder with all it needs: for Docker (Dockerfile) and apps/desktop (build.mjs).
//   node apps/api/portable/pack.mjs <folder>       (the web app is built first)
// Only sharp, which has parts of its own for each system, stays a package
// beside them. So the folder is for the kind of system it was made on.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url)), api = resolve(here, ".."), root = resolve(api, "../.."), web = join(root, "apps/web");

/** Into an empty folder. accounts: also what an owner runs on the server itself; site: false leaves the web app out (tests). */
export async function pack(app, { accounts = false, site = true } = {}) {
  if (site && !existsSync(join(web, "dist/index.html"))) throw new Error("Build the web app first: pnpm build");
  mkdirSync(app, { recursive: true });

  // ---- the page of a shared chart: put together now, because esbuild stays behind
  const viewer = await build({ entryPoints: [join(web, "src/share/page.ts")], bundle: true, minify: true, write: false, format: "esm", target: "es2022", outdir: "out", loader: { ".woff2": "dataurl" }, legalComments: "none", metafile: true });
  writeFileSync(join(app, "viewer.json"), JSON.stringify(viewer.outputFiles.map((f) => ({ path: basename(f.path), text: f.text }))));

  // ---- the server and its threads. Without keepNames: it makes much of the work 10 to 40% slower, and nothing here asks for the name of a function
  const WORKERS = ["charts", "faces", "imports", "places"];
  const server = await build({
    metafile: true,
    entryPoints: { server: join(api, "src/index.ts"), ...(accounts && { reset: join(api, "src/accounts/reset.ts"), restore: join(api, "src/accounts/restore.ts") }), ...Object.fromEntries(WORKERS.map((w) => [`worker-${w}`, join(api, "src", w, "work.ts")])) },
    outdir: app, outExtension: { ".js": ".mjs" }, bundle: true, splitting: true, chunkNames: "part-[hash]", platform: "node", format: "esm", target: "node22", external: ["sharp"], legalComments: "linked",
    banner: { js: 'import { createRequire as __cr } from "node:module"; import { fileURLToPath as __fp } from "node:url"; import { dirname as __dn } from "node:path"; const require = __cr(import.meta.url), __filename = __fp(import.meta.url), __dirname = __dn(__filename);' },
    plugins: [{
      name: "portable",
      setup(b) {
        b.onResolve({ filter: /^esbuild$/ }, () => ({ path: "viewer", namespace: "made" }));
        b.onLoad({ filter: /.*/, namespace: "made" }, () => ({ loader: "js", contents: 'import { readFileSync } from "node:fs"; export const build = async () => ({ outputFiles: JSON.parse(readFileSync(new URL("./viewer.json", import.meta.url), "utf8")) });' }));
        b.onLoad({ filter: /[\\/]api[\\/]src[\\/](charts|faces|imports|places)[\\/][a-z]+\.ts$/ }, ({ path }) => ({ loader: "ts", contents: readFileSync(path, "utf8").replaceAll('"./worker.mjs"', `"./worker-${basename(dirname(path))}.mjs"`) }));
      },
    }],
  });

  // ---- sharp, with what it needs, as real folders (pnpm's are links)
  const copied = new Set(), copy = (name, from) => {
    if (copied.has(name)) return;
    let dir;
    for (let d = from; ; d = dirname(d)) { if (existsSync(join(d, "node_modules", name, "package.json"))) { dir = realpathSync(join(d, "node_modules", name)); break; } if (d === dirname(d)) return; } // for another system
    copied.add(name);
    cpSync(dir, join(app, "node_modules", name), { recursive: true, dereference: true, filter: (p) => basename(p) !== "node_modules" || p === dir });
    const p = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    for (const n of Object.keys({ ...p.dependencies, ...p.optionalDependencies })) copy(n, dir);
  };
  copy("sharp", api);
  // what finds faces: the network, and the part that runs it
  cpSync(join(api, "src/faces/yunet.onnx"), join(app, "yunet.onnx"));
  for (const f of ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"]) cpSync(join(api, "node_modules/onnxruntime-web/dist", f), join(app, f));
  if (site) cpSync(join(web, "dist"), join(app, "web"), { recursive: true });
  for (const f of readdirSync(join(root, "languages"))) if (/\.pot?$/.test(f)) { mkdirSync(join(app, "languages"), { recursive: true }); cpSync(join(root, "languages", f), join(app, "languages", f)); }
  // letters of other languages, for the PDFs (charts/letters.ts)
  const plex = join(web, "node_modules/@fontsource/ibm-plex-sans/files");
  mkdirSync(join(app, "letters"));
  for (const f of readdirSync(plex)) if (/^ibm-plex-sans-[a-z-]+-(400-normal|600-normal|400-italic)\.woff$/.test(f)) cpSync(join(plex, f), join(app, "letters", f));
  // ---- the licences of everything by others that is in it
  const texts = join(app, "licenses"), parts = new Map(), missing = [];
  const add = (dir) => {
    const p = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")), id = `${p.name} ${p.version}`;
    if (!p.name || p.name.startsWith("@atavus/") || parts.has(id)) return;
    const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f)), licence = typeof p.license === "string" ? p.license : p.license?.type;
    if (!file) missing.push(id);
    parts.set(id, `${id}\nLicence: ${licence ?? "see below"}\n\n${file ? readFileSync(join(dir, file), "utf8").replaceAll("\r\n", "\n").trim() : `From ${p.repository?.url ?? p.repository ?? p.homepage ?? "npm"}`}\n`);
  };
  for (const m of [viewer, server]) for (const f of Object.keys(m.metafile.inputs)) { const dir = /^(?:.*[\\/])?node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+(?=[\\/])/.exec(f)?.[0]; if (dir) add(resolve(dir)); }
  for (const n of copied) add(join(app, "node_modules", n));
  const uses = JSON.parse(readFileSync(join(web, "package.json"), "utf8")).dependencies, inWeb = (n) => realpathSync(join(web, "node_modules", n));
  for (const n of Object.keys(uses)) if (!n.startsWith("@atavus/")) add(inWeb(n));
  add(realpathSync(join(inWeb("react-dom"), "../scheduler")));
  mkdirSync(texts);
  cpSync(join(here, "licenses"), texts, { recursive: true });
  cpSync(join(root, "LICENSE"), join(texts, "atavus-license.txt")); cpSync(join(root, "NOTICE"), join(texts, "atavus-notice.txt"));
  // where the libraries are is in a package of its own on some systems
  const libraries = [...copied].filter((n) => n.startsWith("@img/sharp-")).sort((a, b) => Number(b.includes("libvips")) - Number(a.includes("libvips"))).map((n) => join(app, "node_modules", n, "README.md")).find((f) => existsSync(f));
  if (!libraries) throw new Error("The licences of the libraries for pictures are not where they were.");
  cpSync(libraries, join(texts, "pictures-libvips.txt"));
  writeFileSync(join(texts, "packages.txt"), `The parts of this program that others have made, and their licences.\nNode.js, which runs it: node.txt. The libraries that read pictures: pictures-libvips.txt, with lgpl-3.0.txt and gpl-3.0.txt;\ntheir source is at https://github.com/lovell/sharp-libvips and they are files of their own in node_modules, which can be replaced.\nMap: Natural Earth (public domain). Place names: GeoNames (CC BY 4.0).\n\n${[...parts].sort(([a], [b]) => a.localeCompare(b)).map(([, t]) => t).join(`\n${"-".repeat(78)}\n\n`)}`);
  return { packages: parts.size, missing };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error("Which folder?");
  const app = resolve(process.argv[2]), { packages } = await pack(app, { accounts: true });
  console.log(`Made ${app}  (licences of ${packages} packages)`);
}
