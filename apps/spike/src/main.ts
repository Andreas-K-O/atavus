// Speed spike. Measures loading, layout and drawing on a real or
// synthetic tree. Throwaway code: the packages it uses are what we keep.

import "./style.css";
import { buildSearchIndex, displayName, search, stats, years, type FamilyGraph, type SearchIndex } from "@atavus/model";
import { parseGedcom, syntheticGedcom } from "@atavus/gedcom";
import { DEFAULT_LAYOUT, layoutFamily, type Layout, type LayoutOptions } from "@atavus/layout";
import { canvasRenderer, domRenderer, type Action, type Camera, type Item, type Renderer } from "@atavus/treeview";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const view = $("view");

let graph: FamilyGraph | undefined;
let index: SearchIndex | undefined;
let homeId = "";
let focusId = "";
let layout: Layout | undefined;
let items: Item[] = [];
let cam: Camera = { x: 0, y: 0, s: 0.8 };
let renderer: Renderer = domRenderer(view);
let cull = true;
const expanded = new Set<string>();
const collapsed = new Set<string>();
const expandedUp = new Set<string>();
const collapsedUp = new Set<string>();
const opts: LayoutOptions = { ...DEFAULT_LAYOUT, expanded, collapsed, expandedUp, collapsedUp };
let selected: string | undefined; // person id

const timings: Record<string, number> = {};
const live = { layoutMs: 0, frameMs: 0, fps: 0, drawn: 0 };

// ---------------------------------------------------------------- animation

interface Anim { from: Item[]; to: Item[]; start: number; dur: number; camFrom: Camera; camTo: Camera }
let anim: Anim | undefined;
let dirty = true;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function itemsOf(l: Layout): Item[] {
  return l.nodes.map((n) => ({
    key: n.key, person: graph!.persons.get(n.personId)!, role: n.role, duplicate: n.duplicate, copies: n.copies,
    hiddenChildren: n.hiddenChildren, childrenShown: n.childrenShown, hiddenParents: n.hiddenParents,
    parentsShown: n.parentsShown, treeElsewhere: n.treeElsewhere, compact: n.compact, w: n.w,
    x: n.x, y: n.y, alpha: 1,
  }));
}

/** Camera that puts the focus card in the middle of the view (a little below centre: more ancestors fit). */
function centred(s = cam.s): Camera {
  const f = layout?.nodes.find((n) => n.role === "focus");
  return { x: view.clientWidth / 2 - (f?.x ?? 0) * s, y: view.clientHeight / 2 + 60 * s - (f?.y ?? 0) * s, s };
}

/** Expand or collapse a branch, keeping the clicked card where it is on screen. */
function toggle(personId: string, action: Action) {
  if (action === "jump") return jumpToTree(personId);
  if (action === "expand") { collapsed.delete(personId); expanded.add(personId); }
  else if (action === "collapse") { expanded.delete(personId); collapsed.add(personId); }
  else if (action === "up") { collapsedUp.delete(personId); expandedUp.add(personId); }
  else { expandedUp.delete(personId); collapsedUp.add(personId); }
  relayout(focusId, true, personId);
  if (selected) fillPopup(selected); // copy counts may have changed
}

/** Make a person the focus and start the tree afresh from them (all opened/closed branches reset). */
function focusOn(personId: string) {
  expanded.clear(); collapsed.clear(); expandedUp.clear(); collapsedUp.clear();
  select(undefined);
  relayout(personId, true);
}

/** Glide to the copy of a repeated person that carries their ancestors, and select it. */
function jumpToTree(personId: string) {
  const target = layout?.nodes.find((n) => n.personId === personId && n.parentsShown)
    ?? layout?.nodes.find((n) => n.personId === personId && !n.treeElsewhere);
  if (!target) return;
  const s = Math.max(cam.s, 0.55);
  anim = {
    from: items.map((i) => ({ ...i })), to: items.map((i) => ({ ...i })), start: performance.now(), dur: 450,
    camFrom: cam, camTo: { s, x: view.clientWidth / 2 - target.x * s, y: view.clientHeight / 2 - target.y * s },
  };
  select(personId);
}

// ---------------------------------------------------------------- selection popup

const popup = document.createElement("div");
popup.id = "popup";
popup.hidden = true;
document.body.appendChild(popup);

function select(personId: string | undefined) {
  selected = personId;
  renderer.setSelected(personId);
  popup.hidden = !personId;
  if (personId) fillPopup(personId);
  dirty = true;
}

function fillPopup(personId: string) {
  const p = graph!.persons.get(personId)!;
  const copies = layout?.nodes.filter((n) => n.personId === personId) ?? [];
  const el = (tag: string, cls: string, text: string) => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };
  const life = [p.birth && `born ${p.birth}`, p.death ? `died ${p.death}` : p.deceased ? "deceased" : ""].filter(Boolean).join(", ");
  popup.replaceChildren(el("div", "full", displayName(p)), el("div", "meta", life || "No dates"));
  if (copies.length > 1) {
    popup.append(el("div", "note", `Shown ${copies.length} times in this view (reached through more than one line). Their ancestors are drawn once.`));
  }
  const acts = el("div", "acts", "");
  if (personId !== focusId) {
    const b = el("button", "primary", "Focus on this person") as HTMLButtonElement;
    b.onclick = () => focusOn(personId);
    acts.append(b);
  }
  if (copies.length > 1) {
    const b = el("button", "", "Go to the copy with ancestors") as HTMLButtonElement;
    b.onclick = () => jumpToTree(personId);
    acts.append(b);
  }
  const close = el("button", "", "Close") as HTMLButtonElement;
  close.onclick = () => select(undefined);
  acts.append(close);
  popup.append(acts);
}

/** Keep the popup next to the selected card (the copy nearest the middle of the view). */
function placePopup() {
  if (!selected || popup.hidden) return;
  const r = view.getBoundingClientRect();
  const cx = r.width / 2, cy = r.height / 2;
  let best: Item | undefined, bd = Infinity;
  for (const it of items) {
    if (it.person.id !== selected) continue;
    const d = Math.hypot(it.x * cam.s + cam.x - cx, it.y * cam.s + cam.y - cy);
    if (d < bd) { bd = d; best = it; }
  }
  if (!best) return;
  const sx = r.left + best.x * cam.s + cam.x, top = r.top + (best.y - 32) * cam.s + cam.y;
  const ph = popup.offsetHeight, pw = popup.offsetWidth;
  let y = top - ph - 14;
  if (y < r.top + 4) y = r.top + (best.y + 32) * cam.s + cam.y + 14; // no room above: go below
  const x = Math.min(Math.max(sx - pw / 2, r.left + 4), r.right - pw - 4);
  popup.style.left = `${x}px`;
  popup.style.top = `${y}px`;
}

/**
 * Lay out around `newFocus`. With animation, every card moves from where it is to
 * where it goes. The `anchor` person stays put on screen; when the focus changes,
 * the camera then glides to centre the new focus.
 */
function relayout(newFocus: string, animate: boolean, anchor = newFocus) {
  if (!graph) return;
  const t0 = performance.now();
  const next = layoutFamily(graph, newFocus, opts);
  live.layoutMs = performance.now() - t0;

  if (!animate || !layout) {
    layout = next; focusId = newFocus;
    items = itemsOf(next);
    renderer.setItems(items);
    dirty = true;
    return;
  }
  // move the new layout so the anchor's card lands exactly where it is now
  const pick = (list: { personId?: string; person?: { id: string }; role: string; x: number; y: number }[]) =>
    list.find((i) => (i.personId ?? i.person!.id) === anchor && i.role !== "partner") ?? list.find((i) => (i.personId ?? i.person!.id) === anchor);
  const was = pick(items), now = pick(next.nodes);
  const sx = was && now ? was.x - now.x : 0, sy = was && now ? was.y - now.y : 0;
  for (const n of next.nodes) { n.x += sx; n.y += sy; }
  const to = itemsOf(next);

  const oldByPerson = new Map<string, Item>();
  for (const i of items) if (!oldByPerson.has(i.person.id)) oldByPerson.set(i.person.id, i);
  const from = to.map((n) => {
    const o = oldByPerson.get(n.person.id);
    oldByPerson.delete(n.person.id);
    return o ? { ...n, x: o.x, y: o.y, alpha: o.alpha } : { ...n, alpha: 0 };
  });
  const leaving = [...oldByPerson.values()];
  const focusChanged = newFocus !== focusId;
  layout = next; focusId = newFocus;
  anim = {
    from: [...from, ...leaving], to: [...to, ...leaving.map((l) => ({ ...l, alpha: 0 }))],
    start: performance.now(), dur: 380, camFrom: cam, camTo: focusChanged ? centred() : cam,
  };
  items = anim.from.map((i) => ({ ...i }));
  renderer.setItems(items);
  dirty = true;
}

// ---------------------------------------------------------------- frame loop

let frames = 0, fpsStart = performance.now(), lastFrame = performance.now();
const frameTimes: number[] = [];
let recording = false;

function loop(now: number) {
  const dt = now - lastFrame;
  lastFrame = now;
  if (recording) frameTimes.push(dt);
  if (anim) {
    const t = Math.min(1, (now - anim.start) / anim.dur);
    const e = ease(t);
    for (let i = 0; i < items.length; i++) {
      const a = anim.from[i]!, b = anim.to[i]!, it = items[i]!;
      it.x = a.x + (b.x - a.x) * e; it.y = a.y + (b.y - a.y) * e; it.alpha = a.alpha + (b.alpha - a.alpha) * e;
    }
    cam = { s: cam.s, x: anim.camFrom.x + (anim.camTo.x - anim.camFrom.x) * e, y: anim.camFrom.y + (anim.camTo.y - anim.camFrom.y) * e };
    if (t >= 1) {
      items = itemsOf(layout!);
      renderer.setItems(items);
      anim = undefined;
    }
    dirty = true;
  }
  if (dirty && layout) {
    const t0 = performance.now();
    live.drawn = renderer.frame(items, layout.edges, cam, cull).drawn;
    live.frameMs = performance.now() - t0;
    placePopup();
    dirty = false;
  }
  frames++;
  if (now - fpsStart > 500) { live.fps = (frames * 1000) / (now - fpsStart); frames = 0; fpsStart = now; showStats(); }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------------------------------------------------------------- input

let drag: { x: number; y: number; cx: number; cy: number; moved: boolean } | undefined;
view.addEventListener("pointerdown", (e) => {
  drag = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false };
  view.setPointerCapture(e.pointerId);
});
view.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  drag.moved = true;
  view.classList.add("dragging");
  cam = { ...cam, x: drag.cx + dx, y: drag.cy + dy };
  dirty = true;
});
view.addEventListener("pointerup", (e) => {
  const wasClick = drag && !drag.moved;
  drag = undefined;
  view.classList.remove("dragging");
  if (!wasClick || anim) return;
  const r = view.getBoundingClientRect();
  let hit = renderer.pick(e.clientX - r.left, e.clientY - r.top, items, cam);
  if (!hit) {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const card = el?.closest(".card") as HTMLElement | null;
    const item = items.find((i) => i.key === card?.dataset.key);
    if (item) hit = { item, action: (el?.closest(".badge") as HTMLElement | null)?.dataset.action as Action | undefined };
  }
  if (!hit) { select(undefined); return; }
  const id = hit.item.person.id;
  if (hit.action) { toggle(id, hit.action); return; }
  // click: select (full name + actions); double-click: focus on the person
  const now = performance.now();
  if (lastClick && lastClick.id === id && now - lastClick.t < 350 && id !== focusId) { lastClick = undefined; focusOn(id); return; }
  lastClick = { id, t: now };
  select(selected === id ? undefined : id);
});
let lastClick: { id: string; t: number } | undefined;
window.addEventListener("keydown", (e) => { if (e.key === "Escape") select(undefined); });
view.addEventListener("wheel", (e) => {
  e.preventDefault();
  const r = view.getBoundingClientRect();
  const mx = e.clientX - r.left, my = e.clientY - r.top;
  const s = Math.min(2.5, Math.max(0.05, cam.s * Math.exp(-e.deltaY * 0.0015)));
  cam = { s, x: mx - ((mx - cam.x) / cam.s) * s, y: my - ((my - cam.y) / cam.s) * s };
  dirty = true;
}, { passive: false });
window.addEventListener("resize", () => (dirty = true));

// ---------------------------------------------------------------- loading

async function load(name: string, getInput: () => Promise<string | Uint8Array>) {
  const t0 = performance.now();
  const input = await getInput();
  const t1 = performance.now();
  const { graph: g, report } = parseGedcom(input);
  const t2 = performance.now();
  graph = g;
  index = buildSearchIndex(g);
  const t3 = performance.now();
  homeId = pickHome(g);
  const t4 = performance.now();
  layout = undefined;
  expanded.clear(); collapsed.clear(); expandedUp.clear(); collapsedUp.clear();
  select(undefined);
  relayout(homeId, false);
  cam = centred(0.8);
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  const t5 = performance.now();
  Object.assign(timings, { read: t1 - t0, parse: t2 - t1, index: t3 - t2, pickHome: t4 - t3, firstDraw: t5 - t4, total: t5 - t0 });
  const s = stats(g);
  $("bench-out").textContent =
    `${name}\nsource: ${report.source || "?"}, ${report.encoding}, ${report.lines.toLocaleString()} lines\n` +
    `records: ${Object.entries(report.recordTags).map(([k, v]) => `${k} ${v}`).join(", ")}\n` +
    `photos linked: ${s.withPhoto}, no name: ${s.noName}` +
    (report.warnings.length ? `\nwarnings (${report.warnings.length}): ${report.warnings.slice(0, 5).join("; ")}` : "");
  showStats();
}

/** The person with the biggest neighbourhood among a sample: a good showcase and a fair stress test. */
function pickHome(g: FamilyGraph): string {
  let best = "", bestN = -1, n = 0;
  for (const p of g.persons.values()) {
    if (!p.childOf.length || !p.partnerIn.length) continue;
    if (n++ > 400) break;
    const c = layoutFamily(g, p.id, opts).nodes.length;
    if (c > bestN) { bestN = c; best = p.id; }
  }
  return best || g.persons.keys().next().value || "";
}

$<HTMLInputElement>("file").addEventListener("change", (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) load(f.name, async () => new Uint8Array(await f.arrayBuffer()));
});
$("synth").addEventListener("click", () => load("Synthetic tree (made-up people)", async () => syntheticGedcom({ persons: 16000 })));

// ---------------------------------------------------------------- controls

$("home").addEventListener("click", () => homeId && focusOn(homeId));
const searchBox = $<HTMLInputElement>("search");
searchBox.addEventListener("input", () => {
  if (!index || !graph) return;
  const t0 = performance.now();
  const ids = search(index, searchBox.value, 30);
  timings.search = performance.now() - t0;
  $("results").replaceChildren(...ids.map((id) => {
    const p = graph!.persons.get(id)!;
    const li = document.createElement("li");
    li.textContent = displayName(p) + " ";
    const sm = document.createElement("small");
    sm.textContent = years(p);
    li.appendChild(sm);
    li.onclick = () => focusOn(id);
    return li;
  }));
  showStats();
});

const sliders: [string, keyof LayoutOptions][] = [["anc", "ancestorGens"], ["desc", "descendantGens"], ["sib", "siblingDescendantGens"], ["auto", "autoCollapse"], ["compact", "compactFromGen"]];
const syncSliders = () => {
  for (const [id, k] of sliders) {
    $<HTMLInputElement>(id).value = String(opts[k]);
    $(`${id}Out`).textContent = (k === "autoCollapse" || k === "compactFromGen") && !opts[k] ? "off" : String(opts[k]);
  }
};
for (const [id, k] of sliders) {
  $<HTMLInputElement>(id).addEventListener("input", (e) => {
    (opts[k] as number) = Number((e.target as HTMLInputElement).value);
    syncSliders();
    if (focusId) relayout(focusId, true);
  });
}
syncSliders();

$<HTMLSelectElement>("renderer").addEventListener("change", (e) => setRenderer((e.target as HTMLSelectElement).value as "dom" | "canvas"));
function setRenderer(kind: "dom" | "canvas") {
  renderer.destroy();
  renderer = kind === "dom" ? domRenderer(view) : canvasRenderer(view);
  $<HTMLSelectElement>("renderer").value = kind;
  renderer.setItems(items);
  renderer.setSelected(selected);
  dirty = true;
}
$<HTMLInputElement>("cull").addEventListener("change", (e) => { cull = (e.target as HTMLInputElement).checked; dirty = true; });

$("stress").addEventListener("click", () => {
  Object.assign(opts, { ancestorGens: 8, descendantGens: 6, siblingDescendantGens: 2, autoCollapse: 0 });
  syncSliders();
  if (focusId) relayout(focusId, true);
});

// ---------------------------------------------------------------- benchmark

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const summary = (ts: number[]) => {
  const s = [...ts].sort((a, b) => a - b);
  const avg = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
  return { fps: Math.round(1000 / avg), p95ms: +(s[Math.floor(s.length * 0.95)] ?? 0).toFixed(1), worstMs: +(s.at(-1) ?? 0).toFixed(1) };
};

async function record(ms: number, step: (t: number) => void) {
  frameTimes.length = 0;
  recording = true;
  const start = performance.now();
  await new Promise<void>((done) => {
    const tick = (now: number) => {
      const t = (now - start) / ms;
      if (t >= 1) return done();
      step(t);
      dirty = true;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  recording = false;
  return summary(frameTimes.slice(1));
}

async function benchmark() {
  if (!graph || !layout) return {};
  relayout(focusId, false);
  cam = centred(0.8);
  await wait(200);
  const cards = layout.nodes.length;
  const base = { ...cam };
  const pan = await record(2500, (t) => { cam = { ...base, x: base.x + Math.sin(t * Math.PI * 2) * 600, y: base.y + Math.sin(t * Math.PI * 4) * 250 }; });
  const zoomOut = await record(2500, (t) => {
    const s = 0.8 * Math.exp(-Math.sin(t * Math.PI) * 2.6); // 0.8 → ~0.06 → 0.8
    const cx = view.clientWidth / 2, cy = view.clientHeight / 2;
    cam = { s, x: cx - ((cx - base.x) / base.s) * s, y: cy - ((cy - base.y) / base.s) * s };
  });
  cam = base;
  // recentering: click through 6 different people
  const layoutTimes: number[] = [];
  const recenterFrames: number[] = [];
  for (let i = 0; i < 6; i++) {
    const cand = items.filter((it) => it.person.id !== focusId && it.role !== "partner");
    const pick = cand[(i * 7919) % cand.length];
    if (!pick) break;
    frameTimes.length = 0; recording = true;
    relayout(pick.person.id, true);
    layoutTimes.push(live.layoutMs);
    await wait(500);
    recording = false;
    recenterFrames.push(...frameTimes.slice(1));
  }
  const result = {
    renderer: $<HTMLSelectElement>("renderer").value, cull, cards,
    generations: `${opts.ancestorGens} up / ${opts.descendantGens} down / siblings ${opts.siblingDescendantGens}`,
    pan, zoomOut, recenter: summary(recenterFrames),
    layoutMs: +(layoutTimes.reduce((a, b) => a + b, 0) / Math.max(1, layoutTimes.length)).toFixed(2),
  };
  $("bench-out").textContent = JSON.stringify(result, null, 1);
  (window as unknown as { __benchResults: unknown[] }).__benchResults.push(result);
  return result;
}
$("bench").addEventListener("click", () => void benchmark());

/**
 * Frame cost without relying on requestAnimationFrame (which a hidden or
 * background tab throttles): draws n frames synchronously while panning or
 * zooming, forcing style and layout after each one. Paint/compositing is not
 * included, so real frames cost somewhat more.
 */
function frameCost(kind: "pan" | "zoom", n = 120) {
  if (!layout) return {};
  const base = centred(0.8);
  const ts: number[] = [];
  const w = view.clientWidth, h = view.clientHeight;
  let drawn = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    let c: Camera;
    if (kind === "pan") c = { ...base, x: base.x + Math.sin(t * Math.PI * 2) * 3000, y: base.y + Math.sin(t * Math.PI * 4) * 300 };
    else {
      const s = 0.8 * Math.exp(-Math.sin(t * Math.PI) * 2.6);
      c = { s, x: w / 2 - ((w / 2 - base.x) / base.s) * s, y: h / 2 - ((h / 2 - base.y) / base.s) * s };
    }
    const t0 = performance.now();
    drawn = Math.max(drawn, renderer.frame(items, layout.edges, c, cull).drawn);
    void view.getBoundingClientRect(); // force style + layout
    for (const el of view.querySelectorAll(".card")) { void (el as HTMLElement).offsetTop; break; }
    ts.push(performance.now() - t0);
  }
  cam = base; dirty = true;
  const s = [...ts].sort((a, b) => a - b);
  return { kind, maxCardsDrawn: drawn, avgMs: +(s.reduce((a, b) => a + b, 0) / n).toFixed(2), p95ms: +s[Math.floor(n * 0.95)]!.toFixed(2), worstMs: +s.at(-1)!.toFixed(2) };
}

function showStats() {
  const rows: [string, string][] = graph
    ? [
        ["People", graph.persons.size.toLocaleString()], ["Families", graph.families.size.toLocaleString()],
        ["Cards in layout", String(layout?.nodes.length ?? 0)], ["Cards drawn", String(live.drawn)],
        ["Zoom", cam.s.toFixed(2)], ["FPS", live.fps.toFixed(0)],
        ["Last layout", `${live.layoutMs.toFixed(2)} ms`], ["Last draw", `${live.frameMs.toFixed(2)} ms`],
        ...Object.entries(timings).map(([k, v]) => [`Load: ${k}`, `${v.toFixed(1)} ms`] as [string, string]),
      ]
    : [["", "Open a GEDCOM or make the synthetic tree."]];
  $("stats").replaceChildren(...rows.flatMap(([k, v]) => {
    const dt = document.createElement("dt"); dt.textContent = k;
    const dd = document.createElement("dd"); dd.textContent = v;
    return [dt, dd];
  }));
}
showStats();

// handles for automated measuring
Object.assign(window, {
  __benchResults: [] as unknown[],
  __spike: {
    benchmark, frameCost, setRenderer, timings, live,
    layoutCost: (n = 200) => {
      if (!graph) return {};
      const ids = [...graph.persons.keys()].slice(0, n);
      const t0 = performance.now();
      let cards = 0;
      for (const id of ids) cards += layoutFamily(graph, id, opts).nodes.length;
      return { avgMs: +((performance.now() - t0) / n).toFixed(3), avgCards: Math.round(cards / n) };
    },
    /** Load a GEDCOM the dev server can serve (e.g. /@fs/…/private-test/x.ged). Local only. */
    loadUrl: (url: string) => load(url.split("/").pop()!, async () => new Uint8Array(await (await fetch(url)).arrayBuffer())),
    loadSynthetic: () => load("Synthetic tree (made-up people)", async () => syntheticGedcom({ persons: 16000 })),
    setGens: (a: number, d: number, s: number, auto = 0) => { Object.assign(opts, { ancestorGens: a, descendantGens: d, siblingDescendantGens: s, autoCollapse: auto }); syncSliders(); relayout(focusId, false); return layout?.nodes.length; },
    toggle, focusOn, select, layout: () => layout, items: () => items, cam: () => cam, view,
    centre: (s = 0.8) => { cam = centred(s); dirty = true; },
    lookAt: (x: number, y: number, s = 0.8) => { cam = { s, x: view.clientWidth / 2 - x * s, y: view.clientHeight / 2 - y * s }; dirty = true; },
    setCull: (c: boolean) => { cull = c; $<HTMLInputElement>("cull").checked = c; dirty = true; },
  },
});
