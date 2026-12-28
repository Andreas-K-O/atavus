// A chart as one web page: the viewer (apps/web/src/share), its fonts, the
// chart and the photos in a single file that opens without the app.

import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { packCode, t, writing, type Pack } from "@atavus/model";

const ENTRY = fileURLToPath(new URL("../../../web/src/share/page.ts", import.meta.url));
let viewer: Promise<{ js: string; css: string }> | undefined;
/** The viewer's code and styles, put together the first time they are needed. */
function parts() {
  viewer ??= build({ entryPoints: [ENTRY], bundle: true, minify: true, write: false, format: "esm", target: "es2022", outdir: "out", loader: { ".woff2": "dataurl" }, legalComments: "none", logLevel: "silent" }).then((r) => {
    const get = (ext: string) => r.outputFiles.find((f) => f.path.endsWith(ext))!.text;
    // nothing in them may end the tag they are put in
    return { js: get(".js").replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--"), css: get(".css").replace(/<\/(style)/gi, "<\\/$1") };
  });
  viewer.catch(() => (viewer = undefined));
  return viewer;
}

/** Of the reader's language, only the texts that are in this script. */
function used(js: string): Pack | undefined {
  const p = writing().pack;
  return p && { code: p.code, name: p.name, texts: Object.fromEntries(Object.entries(p.texts).filter(([k]) => js.includes(k.slice(k.indexOf("\u0004") + 1)))) };
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface PageData { title: string; about: string; chart: unknown; graph: unknown; home?: string; photos: Record<string, string>; /** The words it is in, those its script uses; none: English. */ pack?: Pack }

export async function chartPage(d: PageData): Promise<string> {
  const { js, css } = await parts();
  // the policy: the page may use what is in it, and may not contact anyone
  return `<!doctype html>
<html lang="${packCode()}" data-font="inter">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="generator" content="Atavus">
<title>${esc(d.title)}</title>
<style>${css}</style>
</head>
<body>
<header>
<div class="name"><h1>${esc(d.title)}</h1><span class="muted">${esc(d.about)}</span></div>
<div class="find"><input id="find" type="search" placeholder="${esc(t("Find a person"))}" aria-label="${esc(t("Find a person"))}" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="hits"><ul id="hits" role="listbox" aria-label="${esc(t("People found"))}" hidden></ul></div>
<div class="zoom"><button id="out" aria-label="${esc(t("Zoom out"))}" title="${esc(t("Zoom out (-)"))}">−</button><button id="in" aria-label="${esc(t("Zoom in"))}" title="${esc(t("Zoom in (+)"))}">+</button><button id="all" title="${esc(t("Show the whole chart (0)"))}">${esc(t("Show all"))}</button></div>
</header>
<main>
<div class="chart" id="chart" role="application" aria-label="${esc(t("Chart: drag to move, scroll or pinch to zoom"))}"></div>
<div class="chart-person" id="card" role="status" hidden><img class="face" id="face" alt="" hidden><span class="who"><strong id="who"></strong><span class="muted" id="when"></span></span><span class="acts"><button id="next" title="${esc(t("Go to the next place this person is shown in"))}">${esc(t("Next place"))}</button></span><button id="close" aria-label="${esc(t("Close"))}">×</button></div>
<noscript>${esc(t("This page needs JavaScript to draw the chart."))}</noscript>
</main>
<script type="application/json" id="data">${JSON.stringify({ ...d, pack: used(js) } satisfies PageData).replace(/</g, "\\u003c")}</script>
<script type="module">${js}</script>
</body>
</html>
`;
}
