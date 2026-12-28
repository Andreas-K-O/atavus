// Two interchangeable renderers: HTML cards + SVG lines (default), and Canvas 2D.
// Both get the same items (cards with their current, possibly animated, positions)
// and draw them in the theme's look: colours, fonts and sizes come from the
// theme's CSS tokens (readTheme), never from this file.
//
// A card is [photo or nametag | first names / surname / years]; names are cut
// with "…" when too long; the full name is shown by the app on selection.

import { sayYear, t, tn, years, type GraphPerson as Person, type GraphSex } from "@atavus/model";
import type { LayoutEdge, NodeRole } from "@atavus/layout";
import { edgeLines } from "@atavus/layout/lines";
export { edgeLines };
import type { Camera } from "./camera";
export type { Camera } from "./camera";

export const CARD_H = 64;

/** Photos switch to the large version once a card's photo is drawn taller than this (device pixels); back below 0.8×. */
const LARGE_PHOTO_PX = 150;
export function wantLarge(cam: Camera, was: boolean) {
  const px = CARD_H * cam.s * (window.devicePixelRatio || 1);
  return was ? px > LARGE_PHOTO_PX * 0.8 : px > LARGE_PHOTO_PX;
}
export const V_GAP = 56;

export interface Item {
  key: string;
  person: Person;
  role: NodeRole;
  duplicate: boolean;
  copies: number; // cards showing this person in the current view
  /** Which of those cards this is, from 1: the tag then says "2/5" instead of "×5". */
  place?: number;
  hiddenChildren: number;
  childrenShown: boolean;
  hiddenParents: boolean;
  parentsShown: boolean;
  treeElsewhere: boolean;
  compact: boolean;
  w: number;
  x: number;
  y: number;
  alpha: number;
  /** URL of the card photo (a small square thumbnail), if the person has one. */
  photo?: string;
  /** A larger version of the photo, used when the card is shown big (zoomed in). */
  photoLarge?: string;
  /** More than one set of parents (birth and adoptive, …), on a card whose parents the tree shows: the switch. */
  parentSets?: { label: string; title: string; other: boolean };
}

export type Action = "expand" | "collapse" | "up" | "collapseUp" | "jump" | "cycle" | "parents";

/** The "×N" tag, top right of a card, in world units relative to the card centre. */
export const REP = { w: 26, h: 18, dx: 7, dy: 9 };
export const repLabel = (it: Item) => (it.place ? `${it.place}/${it.copies}` : `×${it.copies}`);
export const repWidth = (it: Item) => Math.max(REP.w, 10 + repLabel(it).length * 6.5);
/** The "⇄" switch between sets of parents, top left of a card (width grows with the label). */
export const SETS = { h: 18, dx: 7, dy: 9 };
export const setsWidth = (label: string) => 12 + label.length * 6.5;
/** What the switch says: how many sets there are, or, when another one is chosen, which. kinds: "birth", "adopted"… of each set. */
export function setsLabel(kinds: readonly string[], shown: number): string {
  if (!shown) return `⇄ ${kinds.length}`;
  // two sets of birth parents: the kind says nothing
  return kinds.filter((k) => k === kinds[shown]).length > 1 ? `⇄ ${t("parents {n} of {all}", { n: shown + 1, all: kinds.length })}` : `⇄ ${kinds[shown]}`;
}
export interface Hit { item: Item; action?: Action }

export const BADGE_H = 20;
export interface Badge { action: Action; label: string; dy: number; w: number; hoverOnly: boolean; title: string }

/**
 * Below a card: "+N" opens hidden children, "−" (on hover) closes them.
 * Above a card: "▲" shows hidden parents, "−" (on hover) hides them,
 * "↗" means this person's ancestors are drawn at another copy (click: go there).
 */
export function badgesOf(it: Item): Badge[] {
  const out: Badge[] = [];
  if (it.role === "partner") return out;
  const w = it.compact ? 34 : 40;
  const below = CARD_H / 2, above = -CARD_H / 2;
  if (it.hiddenChildren > 0) out.push({ action: "expand", label: `+${it.hiddenChildren}`, dy: below, w, hoverOnly: false, title: tn(it.hiddenChildren, "Show {n} hidden child", "Show {n} hidden children") });
  else if (it.childrenShown && it.role !== "ancestor") out.push({ action: "collapse", label: "−", dy: below, w, hoverOnly: true, title: t("Hide children") });
  if (it.treeElsewhere) out.push({ action: "jump", label: "↗", dy: above, w, hoverOnly: false, title: t("Ancestors are shown at the other copy of this person: go there") });
  else if (it.hiddenParents) out.push({ action: "up", label: "▲", dy: above, w, hoverOnly: false, title: t("Show parents") });
  else if (it.parentsShown) out.push({ action: "collapseUp", label: "−", dy: above, w, hoverOnly: true, title: t("Hide this line of ancestors") });
  return out;
}

export type Lod = "full" | "mid" | "low";
export const lodFor = (s: number): Lod => (s >= 0.55 ? "full" : s >= 0.28 ? "mid" : "low");

export interface Renderer {
  setItems(items: Item[]): void; // the set of cards changed
  setSelected(personId: string | undefined): void;
  /** People picked to act on together. */
  setPicked(ids: ReadonlySet<string>): void;
  /** People just added or brought back: lit up while they are in here. */
  setFresh?(ids: ReadonlySet<string>): void;
  /** under: draws below the cards, in world units (canvas only). */
  frame(items: Item[], edges: LayoutEdge[], cam: Camera, cull: boolean, under?: (ctx: CanvasRenderingContext2D) => void): { drawn: number };
  pick(sx: number, sy: number, items: Item[], cam: Camera): Hit | undefined;
  destroy(): void;
}

// ---------------------------------------------------------------- theme

export interface PersonColours { card: string; edge: string; tag: string; /** Initials on the tag. */ ink: string }
/** The theme's tokens, as the code needs them (see the theme CSS for what each is). */
export interface Theme {
  paper: string; surface: string; rule: string; ink: string; inkSoft: string; line: string;
  accent: string; accentInk: string; selected: string; repeat: string;
  people: Record<GraphSex, PersonColours>;
  /** Fonts by role: headings and initials, UI text, names and years on cards; type scale multiplies every text size. */
  head: string; text: string; card: string; scale: number;
  cardWidth: number; cardWidthCompact: number; cardRadius: number; photoShare: number;
  lineWidth: number; lineRadius: number; photoFilter: string;
}

/** Read the theme tokens that apply to an element (fallbacks keep it drawable without a theme). */
export function readTheme(el: Element): Theme {
  const cs = getComputedStyle(el);
  const str = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const num = (name: string, fallback: number) => {
    const v = parseFloat(cs.getPropertyValue(name));
    return Number.isFinite(v) ? v : fallback;
  };
  const person = (sex: string, card: string, edge: string, tag: string): PersonColours =>
    ({ card: str(`--${sex}-card`, card), edge: str(`--${sex}-edge`, edge), tag: str(`--${sex}-tag`, tag), ink: str(`--${sex}-ink`, edge) });
  return {
    paper: str("--paper", "#f3f4f6"), surface: str("--surface", "#ffffff"), rule: str("--rule", "#d8dbe0"),
    ink: str("--ink", "#111a22"), inkSoft: str("--ink-soft", "#4b5563"), line: str("--line", "#5f6b78"),
    accent: str("--accent", "#2463d6"), accentInk: str("--accent-ink", "#ffffff"), selected: str("--selected", "#e8a317"), repeat: str("--repeat", "#333333"),
    people: {
      M: person("male", "#dfe7ee", "#4c6a8a", "#c9d6e2"),
      F: person("female", "#f3e0d7", "#a2563f", "#e8c9bb"),
      U: person("unknown", "#ebe5da", "#8a8172", "#dcd3c4"),
    },
    head: str("--font-head", "Georgia, serif"), text: str("--font-text", "system-ui, sans-serif"), card: str("--font-card", "system-ui, sans-serif"), scale: num("--type-scale", 1) || 1,
    cardWidth: num("--card-width", 186), cardWidthCompact: num("--card-width-compact", 124),
    cardRadius: num("--card-radius", 9), photoShare: num("--photo-share", 0.34),
    lineWidth: num("--line-width", 1.6), lineRadius: num("--line-radius", 12), photoFilter: str("--photo-filter", "none"),
  };
}

// ---------------------------------------------------------------- connectors

/** The polylines as an SVG path, corners rounded with radius r (0: square). */
export function linesPath(lines: number[][], r: number): string {
  let d = "";
  for (const l of lines) {
    d += `M${l[0]} ${l[1]}`;
    for (let i = 2; i < l.length - 2; i += 2) {
      // corner at (l[i], l[i+1]) between the previous and next point
      const [px, py, cx, cy, nx, ny] = [l[i - 2]!, l[i - 1]!, l[i]!, l[i + 1]!, l[i + 2]!, l[i + 3]!];
      const rr = Math.min(r, Math.hypot(cx - px, cy - py) / 2, Math.hypot(nx - cx, ny - cy) / 2);
      if (rr < 0.5) { d += `L${cx} ${cy}`; continue; }
      const ax = cx - Math.sign(cx - px) * rr, ay = cy - Math.sign(cy - py) * rr;
      const bx = cx + Math.sign(nx - cx) * rr, by = cy + Math.sign(ny - cy) * rr;
      d += `L${ax} ${ay}Q${cx} ${cy} ${bx} ${by}`;
    }
    d += `L${l[l.length - 2]} ${l[l.length - 1]}`;
  }
  return d;
}

const initials = (p: Person) => ((p.given[0] ?? "") + (p.surname[0] ?? "")).toUpperCase() || "?";
const givenOf = (p: Person) => p.given || (p.surname ? "" : "(no name)");

const visible = (it: Item, cam: Camera, w: number, h: number) => {
  const sx = it.x * cam.s + cam.x, sy = it.y * cam.s + cam.y;
  const hw = (it.w / 2) * cam.s, hh = (CARD_H / 2 + BADGE_H) * cam.s;
  return sx + hw > 0 && sx - hw < w && sy + hh > 0 && sy - hh < h;
};

// ---------------------------------------------------------------- DOM

export function domRenderer(view: HTMLElement, theme: Theme = readTheme(view)): Renderer {
  const layer = document.createElement("div");
  layer.className = "layer";
  layer.ariaHidden = "true"; // a drawing: whoever shows it says it in words
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  const halfPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
  halfPath.classList.add("half");
  svg.append(path, halfPath);
  layer.appendChild(svg);
  view.appendChild(layer);
  /** moved: the card went to (x, y) since it was drawn. */
  type Rec = { el: HTMLElement; x: number; y: number; moved: boolean; op: string; shown: boolean; sig: string; big: boolean };
  const els = new Map<string, Rec>();
  let lastTransform = "", moving = false, settle: ReturnType<typeof setTimeout> | undefined;
  let bigPhotos = false, photoSize = false;
  // the lines are only worked out again when cards moved, not when the view does
  let drawnEdges: LayoutEdge[] | undefined, lineWidth = 0;
  // swap a card's photo between the small and the large version (only once the large one has loaded)
  const setPhoto = (rec: Rec, it: Item) => {
    rec.big = bigPhotos;
    const img = rec.el.querySelector<HTMLImageElement>(".third img");
    if (!img || !it.photo) return;
    const url = bigPhotos && it.photoLarge ? it.photoLarge : it.photo;
    if (img.getAttribute("src") === url) return;
    if (url === it.photo) { img.src = url; return; }
    const pre = new Image();
    pre.onload = () => { if (rec.big) img.src = url; };
    pre.src = url;
  };
  // what a card element shows besides its position; a change means rebuilding it
  const sigOf = (it: Item) =>
    `${it.person.given}|${it.person.surname}|${it.person.sex}|${it.person.birth}|${it.person.death}|${it.person.deceased}|${it.role}|${it.copies}|${it.hiddenChildren}|${it.childrenShown}|${it.hiddenParents}|${it.parentsShown}|${it.treeElsewhere}|${it.compact}|${it.w}|${it.photo ?? ""}|${it.parentSets?.label ?? ""}|${it.parentSets?.title ?? ""}`;
  let lod: Lod | undefined;
  let selected: string | undefined;

  let picked: ReadonlySet<string> = new Set();
  let fresh: ReadonlySet<string> = new Set();
  const mark = (personId: string | undefined, cls: string) => {
    for (const el of layer.querySelectorAll(`.card.${cls}`)) el.classList.remove(cls);
    if (personId) for (const el of layer.querySelectorAll(`.card[data-person="${CSS.escape(personId)}"]`)) el.classList.add(cls);
  };
  // hovering a repeated person lights up their other copies
  const onOver = (e: Event) => {
    const card = (e.target as HTMLElement).closest(".card.dup") as HTMLElement | null;
    mark(card?.dataset.person, "linked");
  };
  layer.addEventListener("pointerover", onOver);
  const div = (cls: string, text?: string) => {
    const d = document.createElement("div");
    d.className = cls;
    if (text !== undefined) d.textContent = text;
    return d;
  };

  return {
    setItems(items) {
      const keep = new Map(items.map((i) => [i.key, sigOf(i)]));
      for (const [k, v] of els) if (keep.get(k) !== v.sig) { v.el.remove(); els.delete(k); }
      const frag = document.createDocumentFragment();
      for (const it of items) {
        if (els.has(it.key)) continue;
        const p = it.person;
        const el = div(`card ${p.sex}${p.deceased ? " deceased" : ""}${it.role === "focus" ? " focus" : ""}${it.duplicate ? " dup" : ""}${it.compact ? " compact" : ""}`);
        el.dataset.key = it.key;
        el.dataset.person = p.id;
        el.style.width = `${it.w}px`;
        el.style.marginLeft = `${-it.w / 2}px`;
        // photo or nametag
        const third = div("third");
        const tag = () => third.replaceChildren(div("tag", initials(p)));
        if (it.photo) {
          const img = document.createElement("img");
          img.loading = "lazy";
          img.decoding = "async";
          img.alt = "";
          img.draggable = false;
          img.src = it.photo;
          img.onerror = tag;
          third.appendChild(img);
        } else tag();
        const tx = div("tx");
        tx.append(div("gv", givenOf(p)), div("sn", p.surname), div("yr", years(p)));
        el.append(third, tx);
        for (const b of badgesOf(it)) {
          const bd = div(`badge ${b.action}${b.hoverOnly ? " hover" : ""}${b.dy < 0 ? " top" : " bottom"}`, b.label);
          bd.dataset.action = b.action;
          bd.title = b.title;
          el.appendChild(bd);
        }
        if (p.deceased) { const dc = div("dec", "†"); dc.title = t("Deceased"); el.appendChild(dc); }
        if (it.copies > 1) { const rep = div("rep", `×${it.copies}`); rep.title = tn(it.copies, "Shown {n} time in this view: click to go to the next one", "Shown {n} times in this view: click to go to the next one"); rep.dataset.action = "cycle"; el.appendChild(rep); }
        if (it.parentSets) {
          const ps = div(`sets${it.parentSets.other ? " other" : ""}`, it.parentSets.label);
          ps.title = it.parentSets.title; ps.dataset.action = "parents"; el.appendChild(ps);
        }
        if (p.id === selected) el.classList.add("selected");
        if (picked.has(p.id)) el.classList.add("picked");
        if (fresh.has(p.id)) el.classList.add("fresh");
        el.style.display = "none"; // until it is known to be in sight: laying out hundreds takes long
        els.set(it.key, { el, x: NaN, y: NaN, moved: true, op: "", shown: false, sig: sigOf(it), big: false });
        frag.appendChild(el);
      }
      layer.appendChild(frag);
      drawnEdges = undefined;
    },
    setSelected(personId) {
      selected = personId;
      mark(personId, "selected");
    },
    setPicked(ids) {
      picked = ids;
      for (const v of els.values()) v.el.classList.toggle("picked", ids.has(v.el.dataset.person!));
    },
    setFresh(ids) {
      fresh = ids;
      for (const v of els.values()) v.el.classList.toggle("fresh", ids.has(v.el.dataset.person!));
    },
    frame(items, edges, cam, cull) {
      const transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.s})`;
      if (transform !== lastTransform) {
        // While the view moves, the layer is one GPU bitmap that is only
        // transformed (fast). Once it has been still for a moment, drop the
        // hint, so the browser draws the cards again at the new zoom (sharp).
        lastTransform = transform;
        layer.style.transform = transform;
        if (!moving) { layer.style.willChange = "transform"; moving = true; }
        clearTimeout(settle);
        settle = setTimeout(() => { layer.style.willChange = "auto"; moving = false; }, 160);
      }
      const large = wantLarge(cam, bigPhotos);
      if (large !== bigPhotos) { bigPhotos = large; photoSize = true; }
      const l = lodFor(cam.s);
      if (l !== lod) { layer.className = `layer lod-${l}`; lod = l; }
      const w = view.clientWidth, h = view.clientHeight;
      let drawn = 0;
      let lines = drawnEdges !== edges;
      for (const it of items) {
        const rec = els.get(it.key);
        if (!rec) continue;
        if (rec.x !== it.x || rec.y !== it.y) { rec.x = it.x; rec.y = it.y; rec.moved = lines = true; }
        const show = !cull || visible(it, cam, w, h);
        if (show !== rec.shown) { rec.el.style.display = show ? "" : "none"; rec.shown = show; }
        if (!show) continue;
        drawn++;
        if (rec.moved) { rec.el.style.transform = `translate(${it.x}px, ${it.y}px)`; rec.moved = false; }
        const op = it.alpha >= 1 ? "" : String(it.alpha);
        if (op !== rec.op) { rec.el.style.opacity = op; rec.el.style.zIndex = op && "-1"; rec.op = op; } // comes out from behind its family
        if (photoSize || rec.big !== bigPhotos) setPhoto(rec, it);
      }
      photoSize = false;
      if (lines) {
        const pos = new Map(items.map((it) => [it.key, it]));
        path.setAttribute("d", linesPath(edgeLines(edges, pos), theme.lineRadius));
        halfPath.setAttribute("d", linesPath(edgeLines(edges, pos, true), theme.lineRadius));
        drawnEdges = edges;
      }
      // keep lines visible when zoomed far out
      const lw = cam.s < 0.28 ? theme.lineWidth * 1.6 : theme.lineWidth;
      if (lw !== lineWidth) { lineWidth = lw; path.style.strokeWidth = halfPath.style.strokeWidth = `${lw}px`; }
      return { drawn };
    },
    pick() { return undefined; }, // DOM uses click events on the cards
    destroy() { clearTimeout(settle); layer.removeEventListener("pointerover", onOver); layer.remove(); },
  };
}

// ---------------------------------------------------------------- Canvas

/** onAsset: called when a photo finishes loading, so the view can redraw. */
export function canvasRenderer(view: HTMLElement, onAsset: () => void = () => {}, theme: Theme = readTheme(view)): Renderer {
  const canvas = document.createElement("canvas");
  canvas.ariaHidden = "true";
  view.appendChild(canvas);
  const ctx = canvas.getContext("2d")!;
  const fit = () => {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = view.clientWidth * dpr;
    canvas.height = view.clientHeight * dpr;
    canvas.style.width = `${view.clientWidth}px`;
    canvas.style.height = `${view.clientHeight}px`;
  };
  fit();
  const ro = new ResizeObserver(fit);
  ro.observe(view);
  let picked: ReadonlySet<string> = new Set();
  let selected: string | undefined;
  const textCache = new Map<string, string[]>();
  let bigPhotos = false;
  const images = new Map<string, HTMLImageElement | null>(); // null = failed
  const imageFor = (url: string) => {
    let img = images.get(url);
    if (img === undefined) {
      img = new Image();
      img.decoding = "async";
      img.onload = onAsset;
      img.onerror = () => images.set(url, null);
      img.src = url;
      images.set(url, img);
    }
    return img && img.complete && img.naturalWidth ? img : undefined;
  };
  const T = theme;
  const R = T.cardRadius;

  /** Cut text with "…" to fit maxW in the current font. */
  const clip = (text: string, maxW: number) => {
    if (ctx.measureText(text).width <= maxW) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
    return t.trimEnd() + "…";
  };
  /** Polylines with rounded corners (arcTo). */
  const strokeLines = (lines: number[][]) => {
    ctx.beginPath();
    for (const l of lines) {
      ctx.moveTo(l[0]!, l[1]!);
      for (let i = 2; i < l.length - 2; i += 2) {
        const rr = Math.min(T.lineRadius, Math.hypot(l[i]! - l[i - 2]!, l[i + 1]! - l[i - 1]!) / 2, Math.hypot(l[i + 2]! - l[i]!, l[i + 3]! - l[i + 1]!) / 2);
        if (rr < 0.5) ctx.lineTo(l[i]!, l[i + 1]!);
        else ctx.arcTo(l[i]!, l[i + 1]!, l[i + 2]!, l[i + 3]!, rr);
      }
      ctx.lineTo(l[l.length - 2]!, l[l.length - 1]!);
    }
    ctx.stroke();
  };
  /** Draw an image like CSS object-fit: cover, object-position 50% 25%. */
  const cover = (img: HTMLImageElement, x: number, y: number, w: number, h: number) => {
    const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const sw = w / s, sh = h / s;
    ctx.drawImage(img, (img.naturalWidth - sw) * 0.5, (img.naturalHeight - sh) * 0.25, sw, sh, x, y, w, h);
  };
  const tagBox = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  };

  return {
    setItems() { textCache.clear(); },
    setSelected(personId) { selected = personId; },
    setPicked(ids) { picked = ids; },
    frame(items, edges, cam, cull, under) {
      const dpr = window.devicePixelRatio || 1;
      const w = view.clientWidth, h = view.clientHeight;
      bigPhotos = wantLarge(cam, bigPhotos);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, dpr * cam.x, dpr * cam.y);
      under?.(ctx);
      const pos = new Map<string, Item>();
      for (const it of items) pos.set(it.key, it);
      ctx.strokeStyle = T.line;
      ctx.lineCap = "round";
      ctx.lineWidth = (cam.s < 0.28 ? T.lineWidth * 1.6 : T.lineWidth) / cam.s;
      strokeLines(edgeLines(edges, pos));
      ctx.setLineDash([5 / cam.s, 4 / cam.s]);
      strokeLines(edgeLines(edges, pos, true));
      ctx.setLineDash([]);

      const lod = lodFor(cam.s);
      let drawn = 0;
      for (const it of items) {
        if (cull && !visible(it, cam, w, h)) continue;
        drawn++;
        const p = it.person;
        const c = T.people[p.sex];
        const W = it.w, x = it.x - W / 2, y = it.y - CARD_H / 2;
        const third = Math.round(W * T.photoShare);
        const isSel = p.id === selected;
        ctx.globalAlpha = it.alpha;
        ctx.setLineDash([]);

        // card
        ctx.beginPath();
        ctx.roundRect(x, y, W, CARD_H, R);
        ctx.fillStyle = c.card;
        ctx.fill();
        if (lod === "low") { // far out: stronger colour, as in the DOM renderer
          ctx.globalAlpha = it.alpha * 0.55;
          ctx.fillStyle = c.edge;
          ctx.fill();
          ctx.globalAlpha = it.alpha;
        }
        // photo or nametag (photos only when big enough to see)
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, y, third, CARD_H, [R, 0, 0, R]);
        ctx.clip();
        const img = !it.photo || lod === "low" ? undefined
          : (bigPhotos && it.photoLarge ? imageFor(it.photoLarge) : undefined) ?? imageFor(it.photo);
        if (img) {
          if (T.photoFilter !== "none") ctx.filter = T.photoFilter;
          cover(img, x, y, third, CARD_H);
          ctx.filter = "none";
        } else {
          ctx.fillStyle = c.tag;
          ctx.fillRect(x, y, third, CARD_H);
          if (lod !== "low" && !it.photo) {
            ctx.fillStyle = c.ink;
            ctx.font = `${Math.max(12, (it.compact ? 15 : 19) * T.scale)}px ${T.head}`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(initials(p), x + third / 2, it.y + 1);
          }
        }
        ctx.restore();
        // outline, and the state rings
        ctx.beginPath();
        ctx.roundRect(x + 0.5, y + 0.5, W - 1, CARD_H - 1, R);
        ctx.lineWidth = 1;
        ctx.strokeStyle = c.edge;
        ctx.stroke();
        const ring = picked.has(p.id) ? T.repeat : isSel ? T.selected : it.role === "focus" ? T.accent : undefined;
        if (ring) {
          ctx.beginPath();
          ctx.roundRect(x - 2, y - 2, W + 4, CARD_H + 4, R + 2);
          ctx.lineWidth = 2;
          ctx.strokeStyle = ring;
          ctx.stroke();
        }
        if (lod === "low") continue;

        if (p.deceased) {
          ctx.fillStyle = T.inkSoft;
          ctx.font = `${Math.max(12, (lod === "mid" ? 15 : 13) * T.scale)}px ${T.card}`;
          ctx.textAlign = "right";
          ctx.textBaseline = "alphabetic";
          ctx.fillText("†", x + W - 8, y + CARD_H - 6);
        }
        if (it.copies > 1) {
          if (it.place) ctx.globalAlpha = 1; // on the chart the tag is a button on faded cards too
          const rw = repWidth(it), rh = REP.h, rx = x + W - rw + REP.dx, ry = y - REP.dy;
          tagBox(rx, ry, rw, rh, 4);
          ctx.fillStyle = T.repeat;
          ctx.fill();
          ctx.fillStyle = T.surface;
          ctx.font = `600 ${Math.max(12, 11 * T.scale)}px ${T.card}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(repLabel(it), rx + rw / 2, ry + rh / 2 + 1);
        }
        if (it.parentSets) {
          const sw = setsWidth(it.parentSets.label), sx = x - SETS.dx, sy = y - SETS.dy;
          tagBox(sx, sy, sw, SETS.h, 4);
          ctx.fillStyle = it.parentSets.other ? T.accent : T.surface;
          ctx.fill();
          ctx.strokeStyle = it.parentSets.other ? T.accent : T.line;
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = it.parentSets.other ? T.accentInk : T.ink;
          ctx.font = `600 ${Math.max(12, 11 * T.scale)}px ${T.card}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(it.parentSets.label, sx + sw / 2, sy + SETS.h / 2 + 1);
        }
        // badges (hover-only ones are shown on the selected card instead)
        for (const bd of badgesOf(it)) {
          if (bd.hoverOnly && !isSel) continue;
          const jump = bd.action === "jump";
          // 17 px tall, 6 px over the card's edge, like the DOM badges
          const by = bd.dy > 0 ? it.y + bd.dy - 6 : it.y + bd.dy - 11;
          tagBox(it.x - bd.w / 2, by, bd.w, 17, 5);
          ctx.fillStyle = jump ? T.repeat : T.surface;
          ctx.fill();
          ctx.lineWidth = 1;
          ctx.strokeStyle = jump ? T.repeat : T.accent;
          ctx.stroke();
          ctx.fillStyle = jump ? T.surface : T.accent;
          ctx.font = `600 ${Math.max(12, 12 * T.scale)}px ${T.card}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(bd.label, it.x, by + 9.5);
        }

        // names and years
        const pad = it.compact ? 6 : 9;
        const tx = x + third + pad;
        const maxW = x + W - pad - tx - (p.deceased ? 8 : 0);
        const big = lod === "mid";
        const gvFont = `600 ${Math.max(12, (big ? 16 : it.compact ? 12.5 : 14) * T.scale)}px ${T.card}`;
        const snFont = `${Math.max(12, (big ? 16 : it.compact ? 12.5 : 13.5) * T.scale)}px ${T.card}`;
        const yrFont = `${Math.max(12, (big ? 14 : it.compact ? 11 : 12) * T.scale)}px ${T.card}`;
        let lines = textCache.get(it.key + lod);
        if (!lines) {
          ctx.font = gvFont; const gv = clip(givenOf(p), maxW);
          ctx.font = snFont; const sn = p.surname ? clip(p.surname, maxW) : "";
          ctx.font = yrFont; const yr = years(p) ? clip(years(p), maxW) : "";
          lines = [gv, sn, yr];
          textCache.set(it.key + lod, lines);
        }
        const rows = ([[lines[0], gvFont, T.ink], [lines[1], snFont, T.ink], [lines[2], yrFont, T.inkSoft]] as const).filter(([t]) => t);
        const lh = big ? 18 : it.compact ? 14 : 16;
        let ty = it.y - (rows.length * lh) / 2 + lh - 4;
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        for (const [t, font, colour] of rows) {
          ctx.font = font;
          ctx.fillStyle = colour;
          ctx.fillText(t!, tx, ty);
          ty += lh;
        }
      }
      ctx.globalAlpha = 1;
      return { drawn };
    },
    pick(sx, sy, items, cam) {
      const wx = (sx - cam.x) / cam.s, wy = (sy - cam.y) / cam.s;
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i]!;
        if (it.copies > 1 && lodFor(cam.s) !== "low") {
          const rw = repWidth(it), rx = it.x + it.w / 2 - rw + REP.dx, ry = it.y - CARD_H / 2 - REP.dy;
          if (wx >= rx - 2 && wx <= rx + rw + 2 && wy >= ry - 2 && wy <= ry + REP.h + 2) return { item: it, action: "cycle" };
        }
        if (it.parentSets && lodFor(cam.s) !== "low") {
          const sx = it.x - it.w / 2 - SETS.dx, sy = it.y - CARD_H / 2 - SETS.dy, sw = setsWidth(it.parentSets.label);
          if (wx >= sx - 2 && wx <= sx + sw + 2 && wy >= sy - 2 && wy <= sy + SETS.h + 2) return { item: it, action: "parents" };
        }
        for (const b of badgesOf(it)) {
          if (b.hoverOnly && it.person.id !== selected) continue;
          if (Math.abs(wx - it.x) <= b.w / 2 && Math.abs(wy - (it.y + b.dy)) <= BADGE_H / 2) return { item: it, action: b.action };
        }
      }
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i]!;
        if (Math.abs(wx - it.x) <= it.w / 2 && Math.abs(wy - it.y) <= CARD_H / 2) return { item: it };
      }
      return undefined;
    },
    destroy() { ro.disconnect(); canvas.remove(); },
  };
}
