// The saved web page of a chart: the app's own chart view, a search box and
// zoom buttons. Everything it shows is inside the file; it asks nobody anything.

import "./page.css";
import type { ChartData } from "@atavus/layout/chart";
import { t, tn, setPack, type Pack, buildSearchIndex, decodeGraph, displayName, searchNames, years, type WireGraph } from "@atavus/model";
import { ChartView } from "@atavus/treeview";

export interface PageData {
  title: string;
  about: string;
  chart: ChartData;
  graph: WireGraph;
  /** Whose card is marked. */
  home?: string;
  /** Person → photo, as a data: address. */
  photos: Record<string, string>;
  /** The words it is in; none: English. */
  pack?: Pack;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const data = JSON.parse($("data").textContent!) as PageData;
$("data").remove();
setPack(data.pack);
const graph = decodeGraph(data.graph), names = buildSearchIndex(graph);

const dark = matchMedia("(prefers-color-scheme: dark)"), theme = () => { document.documentElement.dataset.theme = dark.matches ? "night" : "archive"; };
theme();
// the chart measures its text, so its font has to be there first
await Promise.all(["400 16px", "600 16px"].map((f) => document.fonts.load(`${f} "Inter Variable"`).catch(() => []))).catch(() => {}); // not shown

const view = new ChartView($("chart"), (p) => data.photos[p.id]);
view.setData(data.chart, graph, data.home, true);
dark.addEventListener("change", () => { theme(); view.refreshTheme(); });
if (data.home) view.begin(data.home);
Object.assign(window, { __atavusChart: view });

// ---- the chosen person
const showCard = (id: string | undefined) => {
  const p = id ? graph.persons.get(id) : undefined, face = $<HTMLImageElement>("face");
  $("card").hidden = !p;
  if (!p) return;
  const more = view.placesOf(p.id);
  $("who").textContent = displayName(p);
  $("when").textContent = [years(p), more ? tn(more + 1, "shown in {n} place", "shown in {n} places") : ""].filter(Boolean).join(" · ");
  $("next").hidden = !more;
  face.hidden = !data.photos[p.id];
  if (data.photos[p.id]) face.src = data.photos[p.id]!;
};
view.events.select = showCard;
$("next").onclick = () => view.selectedId && view.nextPlace(view.selectedId);
$("close").onclick = () => view.select(undefined);
$("in").onclick = () => view.zoomBy(1.4);
$("out").onclick = () => view.zoomBy(1 / 1.4);
$("all").onclick = () => view.fit(true);

// ---- search
const box = $<HTMLInputElement>("find"), list = $("hits");
let hits: string[] = [], at = 0;
const pick = (id: string | undefined) => {
  if (!id) return;
  box.value = "";
  find();
  box.blur();
  view.select(id);
  view.go(id);
};
const mark = () => [...list.children].forEach((li, i) => { li.setAttribute("aria-selected", String(i === at && hits.length > 0)); if (i === at) { li.scrollIntoView({ block: "nearest" }); box.setAttribute("aria-activedescendant", li.id); } });
function find() {
  hits = searchNames(names, box.value, 30).map((h) => h.id);
  at = 0;
  list.hidden = !box.value.trim();
  box.setAttribute("aria-expanded", String(!list.hidden));
  list.replaceChildren(...(hits.length ? hits.map((id, i) => {
    const li = document.createElement("li"), p = graph.persons.get(id)!, when = document.createElement("span");
    li.id = `hit${i}`;
    li.role = "option";
    when.className = "muted"; when.textContent = years(p);
    li.append(displayName(p), when);
    li.onpointerdown = (e) => { e.preventDefault(); };
    li.onclick = () => pick(id);
    return li;
  }) : [Object.assign(document.createElement("li"), { className: "none", textContent: t("Nobody by that name") })]));
  mark();
}
box.oninput = find;
box.onfocus = find;
box.onblur = () => { list.hidden = true; box.setAttribute("aria-expanded", "false"); };
box.onkeydown = (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (hits.length) at = (at + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length; mark(); }
  else if (e.key === "Enter") pick(hits[at]);
  else if (e.key === "Escape") { box.value = ""; box.blur(); }
  e.stopPropagation();
};
addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (view.steer(e.key)) { /* moves while it is held */ }
  else if (e.key === "+" || e.key === "=") view.zoomBy(1.25);
  else if (e.key === "-") view.zoomBy(0.8);
  else if (e.key === "0") view.fit(true);
  else if (e.key === "/") box.focus();
  else if (e.key === "Escape") view.select(undefined);
  else return;
  e.preventDefault();
});
