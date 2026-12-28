// The map to zoom around in: outlines, dots and moves on one canvas. What is
// shown is worked out by the page; the sums are in @atavus/geo (world.ts). The
// outlines come in three sizes and are fetched when first needed.

import { t } from "@atavus/model";
import { boxOf, dotsOf, project, readOutlines, unproject, WORLD, type Dot, type Line, type Move } from "@atavus/geo/world";
import farUrl from "./world-far.bin?url";
import midUrl from "./world-mid.bin?url";
import nearUrl from "./world-near.bin?url";

import { bindCamera, FEEL, Mover } from "@atavus/treeview";

/** Screen = map * s + (x, y). */
export interface MapSpot { x: number; y: number; s: number }
export interface MapPoint { /** Where, on the map. */ x: number; y: number; name: string; /** Facts there, whenever they were. */ all: number; /** Facts there in the years chosen. */ n: number; rough?: boolean }
export interface MapLook { land: string; sea: string; coast: string; border: string; inner: string; ink: string; soft: string; dot: string; dotInk: string; chosen: string; move: string; font: string; size: number }

interface Box { x0: number; y0: number; x1: number; y1: number }
interface Piece { box: Box; path: Path2D }
interface Detail { land: Piece[]; coasts: Piece[]; borders: Piece[]; inner: Piece[]; lakes: Piece[]; countries: { name: string; x: number; y: number; zoom: number }[] }

/** Pixels to a unit of the map from which each size of outlines is used. */
const SIZES = [{ url: farUrl, from: 0 }, { url: midUrl, from: 0.004 }, { url: nearUrl, from: 0.022 }];
const loaded: (Detail | undefined)[] = [], loading: (Promise<void> | undefined)[] = [];
const NEAREST = 1.2, GAP = 26;

const boxOfLine = (l: Line): Box => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (let i = 0; i < l.length; i += 2) { const x = l[i]!, y = l[i + 1]!; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return { x0, y0, x1, y1 }; };
const trace = (path: Path2D, l: Line, close: boolean) => { path.moveTo(l[0]!, l[1]!); for (let i = 2; i < l.length; i += 2) path.lineTo(l[i]!, l[i + 1]!); if (close) path.closePath(); };
/** Lines near each other are drawn as one, so that what is out of sight is quickly passed over. */
function pieces(lines: Line[], close: boolean, across: number): Piece[] {
  const by = new Map<number, Piece>(), side = WORLD / across;
  for (const l of lines) {
    const b = boxOfLine(l), k = Math.floor((b.x0 + b.x1) / 2 / side) * across + Math.floor((b.y0 + b.y1) / 2 / side), p = by.get(k) ?? by.set(k, { box: { ...b }, path: new Path2D() }).get(k)!;
    p.box = { x0: Math.min(p.box.x0, b.x0), y0: Math.min(p.box.y0, b.y0), x1: Math.max(p.box.x1, b.x1), y1: Math.max(p.box.y1, b.y1) };
    trace(p.path, l, close);
  }
  return [...by.values()];
}
function load(i: number): Promise<void> {
  return (loading[i] ??= fetch(SIZES[i]!.url).then(async (r) => {
    if (!r.ok) throw new Error(t("The outlines of the map could not be read."));
    const o = readOutlines(new Uint8Array(await r.arrayBuffer())), across = [8, 48, 160][i]!;
    // each ring by itself: holes are other countries, which are land too
    loaded[i] = { land: o.land.map((l) => { const path = new Path2D(); trace(path, l, true); return { box: boxOfLine(l), path }; }), coasts: pieces(o.coasts, false, across), borders: pieces(o.borders, false, across), inner: pieces(o.inner, false, across), lakes: pieces(o.lakes, true, across), countries: o.countries };
  }).catch((e: unknown) => { loading[i] = undefined; throw e; }));
}

export class MapView {
  readonly events: { /** A dot was clicked, or (undefined) the empty map. */ dot?: (places: number[] | undefined) => void; /** The map was clicked, when picking a spot. */ spot?: (at: { lat: number; long: number }) => void; error?: (e: unknown) => void } = {};
  /** Clicks pick a spot instead of a dot. */ picking = false;
  /** The spot picked. */ pin?: { x: number; y: number };
  private canvas = document.createElement("canvas");
  private points: MapPoint[] = [];
  private moves: Move[] = [];
  private grouped?: { step: number; dots: Dot[]; of: Map<number, Dot>; /** Facts in the largest dot. */ most: number };
  /** Moves from dot to dot, for the dots and moves they were counted for. */
  private ways?: { of: unknown; moves: Move[]; list: { a: Dot; b: Dot; n: number }[] };
  private chosen?: number[];
  private readonly mover = new Mover({ size: () => [this.el.clientWidth, this.el.clientHeight], range: () => [Math.min(NEAREST, this.least), NEAREST], keep: (c) => this.kept(c), changed: () => (this.dirty = true) });
  private get cam(): MapSpot { return this.mover.cam; }
  private dirty = true;
  private frame = 0;
  private gone = false;
  private cleanup: (() => void)[] = [];
  private ground?: { canvas: HTMLCanvasElement; cam: MapSpot; size: number; key: string };

  constructor(readonly el: HTMLElement, private look: () => MapLook) {
    el.append(this.canvas);
    this.bind();
    this.want(0);
    const tick = (t: number) => {
      if (this.gone) return;
      this.mover.step(t);
      if (this.dirty) { this.dirty = false; this.draw(); }
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }
  destroy() { this.gone = true; cancelAnimationFrame(this.frame); for (const f of this.cleanup) f(); this.canvas.remove(); }
  redraw() { this.ground = undefined; this.dirty = true; }

  private want(i: number) { if (!loaded[i]) load(i).then(() => this.redraw(), (e) => this.events.error?.(e)); }

  setPoints(points: MapPoint[]) { this.points = points; this.grouped = undefined; this.dirty = true; }
  /** The same places with other numbers: the dots stay where they are. */
  setCounts(n: readonly number[]) { this.points.forEach((p, i) => (p.n = n[i] ?? 0)); this.dirty = true; }
  setMoves(moves: Move[]) { this.moves = moves; this.dirty = true; }
  choose(places: number[] | undefined) { this.chosen = places; this.dirty = true; }

  // ---------------------------------------------------------------- where we look

  get spot(): MapSpot { return this.mover.goal; }
  set spot(s: MapSpot) { this.mover.set(s); }
  private get least() { return Math.min(this.el.clientWidth, this.el.clientHeight * 1.3) / WORLD * 0.9 || 0.0005; }
  /** Not further out than the whole world, and never away from it. */
  private kept({ x, y, s }: MapSpot): MapSpot {
    const w = this.el.clientWidth, h = this.el.clientHeight, k = Math.min(NEAREST, Math.max(this.least, s)), side = WORLD * k;
    if (k !== s) { x = w / 2 - ((w / 2 - x) / s) * k; y = h / 2 - ((h / 2 - y) / s) * k; }
    const hold = (v: number, len: number) => (side <= len ? (len - side) / 2 : Math.min(len / 3, Math.max(len * (2 / 3) - side, v)));
    return { s: k, x: hold(x, w), y: hold(y, h) };
  }
  zoomBy(k: number) { this.mover.zoomBy(k); }
  /** An arrow key went down: moves for as long as it is held. True: it was an arrow key. */
  steer(key: string) { return this.mover.steer(key); }
  /** Show these places; without them, the part where nearly everything is. share: how many of them must be in sight. */
  fit(animate = false, only?: number[], share = only ? 1 : 0.96) {
    const pts = only ? only.map((i) => ({ ...this.points[i]!, n: 1 })) : this.points.map((p) => ({ ...p, n: p.all })), b = boxOf(pts, share) ?? { x0: WORLD * 0.2, x1: WORLD * 0.8, y0: WORLD * 0.2, y1: WORLD * 0.65 };
    const w = this.el.clientWidth, h = this.el.clientHeight, s = Math.min((w - 120) / Math.max(1, b.x1 - b.x0), (h - 120) / Math.max(1, b.y1 - b.y0), 0.12);
    this.mover.fly({ s, x: w / 2 - ((b.x0 + b.x1) / 2) * s, y: h / 2 - ((b.y0 + b.y1) / 2) * s }, animate ? undefined : 0);
  }
  /** Go to a spot; s: how near. */
  go(x: number, y: number, s = this.spot.s, animate = true) { this.mover.fly({ s, x: this.el.clientWidth / 2 - x * s, y: this.el.clientHeight / 2 - y * s }, animate ? undefined : 0); }
  /** Zoom in until these places come apart, if they can. */
  apart(places: number[]): boolean {
    const p = places.map((i) => this.points[i]!), b = boxOf(p.map((q) => ({ ...q, n: 1 })), 1);
    if (!b || Math.max(b.x1 - b.x0, b.y1 - b.y0) * NEAREST < GAP) return false;
    this.fit(true, places);
    return true;
  }

  // ---------------------------------------------------------------- drawing

  /** Dots for this zoom, a step at a time, so they stay still while zooming. */
  private dots() {
    const step = Math.floor(Math.log2(this.cam.s) * 2);
    if (this.grouped?.step !== step) {
      const dots = dotsOf(this.points.map((p) => ({ x: p.x, y: p.y, n: p.all })), GAP / 2 ** (step / 2 + 0.25)), of = new Map<number, Dot>();
      for (const d of dots) for (const i of d.places) of.set(i, d);
      this.grouped = { step, dots, of, most: Math.max(1, ...dots.map((d) => d.n)) };
    }
    return this.grouped;
  }
  private count(d: Dot) { let n = 0; for (const i of d.places) n += this.points[i]!.n; return n; }
  /** The largest dot is always as large; with few facts, small ones are not blown up. */
  private radius(n: number) { return 3.5 + 18 * Math.sqrt(n / Math.max(80, this.dots().most)); }

  /** Land, lakes and borders for what is in sight. */
  private drawGround(ctx: CanvasRenderingContext2D, cam: MapSpot, w: number, h: number, L: MapLook, dpr: number) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = L.sea; ctx.fillRect(0, 0, w, h);
    let i = SIZES.length - 1;
    while (i && cam.s < SIZES[i]!.from) i--;
    this.want(i);
    while (i && !loaded[i]) i--;
    const d = loaded[i];
    if (!d) return;
    const v: Box = { x0: -cam.x / cam.s, y0: -cam.y / cam.s, x1: (w - cam.x) / cam.s, y1: (h - cam.y) / cam.s }, tiny = 0.4 / cam.s;
    const seen = (p: Piece) => p.box.x0 < v.x1 && p.box.x1 > v.x0 && p.box.y0 < v.y1 && p.box.y1 > v.y0 && Math.max(p.box.x1 - p.box.x0, p.box.y1 - p.box.y0) > tiny;
    ctx.setTransform(cam.s * dpr, 0, 0, cam.s * dpr, cam.x * dpr, cam.y * dpr);
    ctx.lineJoin = "round";
    const stroke = (ps: Piece[], colour: string, width: number) => { ctx.strokeStyle = colour; ctx.lineWidth = width / cam.s; for (const p of ps) if (seen(p)) ctx.stroke(p.path); };
    ctx.fillStyle = L.land; for (const p of d.land) if (seen(p)) ctx.fill(p.path);
    stroke(d.borders, L.land, 1.5); // closes the hairlines between countries
    if (cam.s > 0.006) stroke(d.inner, L.inner, 0.8);
    ctx.fillStyle = L.sea; for (const p of d.lakes) if (seen(p)) ctx.fill(p.path);
    stroke(d.lakes, L.coast, 0.6);
    stroke(d.coasts, L.coast, 0.8);
    stroke(d.borders, L.border, 1.2);
  }

  draw() {
    const w = this.el.clientWidth, h = this.el.clientHeight, dpr = window.devicePixelRatio || 1, c = this.canvas;
    if (!w || !h) return;
    if (!this.cam.s) this.fit();
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = `${w}px`; c.style.height = `${h}px`; }
    const ctx = c.getContext("2d")!, L = this.look(), cam = this.cam;
    // the ground changes only when we move: dots and moves are drawn on a picture of it
    const key = `${cam.x},${cam.y},${cam.s},${w},${h},${dpr},${L.land},${L.sea}`;
    if (this.ground?.key !== key) {
      const g = this.ground?.canvas ?? document.createElement("canvas");
      if (g.width !== c.width || g.height !== c.height) { g.width = c.width; g.height = c.height; }
      this.drawGround(g.getContext("2d")!, cam, w, h, L, dpr);
      this.ground = { canvas: g, cam, size: dpr, key };
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.ground.canvas, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawOver(ctx, w, h, L);
  }

  private drawOver(ctx: CanvasRenderingContext2D, w: number, h: number, L: MapLook) {
    const { dots, of } = this.dots(), cam = this.cam, sx = (x: number) => x * cam.s + cam.x, sy = (y: number) => y * cam.s + cam.y, taken: Box[] = [];
    const free = (b: Box) => !taken.some((t) => t.x0 < b.x1 && t.x1 > b.x0 && t.y0 < b.y1 && t.y1 > b.y0);
    const words = (t: string, x: number, y: number, colour: string) => { ctx.lineJoin = "round"; ctx.strokeStyle = L.land; ctx.lineWidth = 3; ctx.globalAlpha = 0.85; ctx.strokeText(t, x, y); ctx.globalAlpha = 1; ctx.fillStyle = colour; ctx.fillText(t, x, y); };
    const chosen = this.chosen && of.get(this.chosen[0]!);

    // ---- moves, as arcs from dot to dot; the same way by many is a thicker one
    if (this.ways?.of !== of || this.ways.moves !== this.moves) {
      const ways = new Map<string, { a: Dot; b: Dot; n: number }>();
      for (const m of this.moves) {
        const a = of.get(m.from), b = of.get(m.to);
        if (!a || !b || a === b) continue;
        const k = `${a.x},${a.y}>${b.x},${b.y}`, had = ways.get(k);
        if (had) had.n++; else ways.set(k, { a, b, n: 1 });
      }
      this.ways = { of, moves: this.moves, list: [...ways.values()] };
    }
    const list = this.ways.list.filter(({ a, b }) => { const x0 = Math.min(sx(a.x), sx(b.x)), x1 = Math.max(sx(a.x), sx(b.x)), y0 = Math.min(sy(a.y), sy(b.y)), y1 = Math.max(sy(a.y), sy(b.y)); return x1 > -200 && x0 < w + 200 && y1 > -200 && y0 < h + 200; }).sort((a, b) => b.n - a.n).slice(0, 1500);
    const few = list.length <= 150, most = list[0]?.n ?? 1;
    ctx.strokeStyle = ctx.fillStyle = L.move; ctx.lineCap = "round";
    for (const { a, b, n } of list.reverse()) {
      const x0 = sx(a.x), y0 = sy(a.y), x1 = sx(b.x), y1 = sy(b.y), len = Math.hypot(x1 - x0, y1 - y0), bend = Math.min(60, len * 0.18);
      const cx = (x0 + x1) / 2 + ((y1 - y0) / len) * bend, cy = (y0 + y1) / 2 - ((x1 - x0) / len) * bend;
      const own = !chosen || a === chosen || b === chosen;
      ctx.globalAlpha = (few ? 0.8 : 0.18 + 0.6 * Math.sqrt(n / most)) * (own ? 1 : 0.15);
      ctx.lineWidth = few ? 1.6 + Math.min(4, Math.log2(n)) : 0.8 + Math.min(5, Math.sqrt(n) * 0.6);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(cx, cy, x1, y1); ctx.stroke();
      if (len > 40 && (few || ctx.lineWidth > 2)) {
        // the arrow is a little past the middle, clear of the dots
        const t = 0.6, u = 1 - t, px = u * u * x0 + 2 * u * t * cx + t * t * x1, py = u * u * y0 + 2 * u * t * cy + t * t * y1, turn = Math.atan2(u * (cy - y0) + t * (y1 - cy), u * (cx - x0) + t * (x1 - cx)), z = 4 + ctx.lineWidth;
        ctx.save(); ctx.translate(px, py); ctx.rotate(turn); ctx.beginPath(); ctx.moveTo(z, 0); ctx.lineTo(-z * 0.7, -z * 0.75); ctx.lineTo(-z * 0.7, z * 0.75); ctx.fill(); ctx.restore();
      }
    }
    ctx.globalAlpha = 1;

    // ---- dots, the small ones on top
    const shown = dots.flatMap((d) => { const n = this.count(d), x = sx(d.x), y = sy(d.y), r = this.radius(n); return n && x > -30 && x < w + 30 && y > -30 && y < h + 30 ? [{ d, n, x, y, r }] : []; }).sort((a, b) => b.n - a.n);
    for (const { d, x, y, r } of shown) {
      const on = d === chosen, rough = d.places.every((i) => this.points[i]!.rough);
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7);
      ctx.fillStyle = on ? L.chosen : L.dot; ctx.globalAlpha = on ? 1 : rough ? 0.35 : 0.8; ctx.fill(); ctx.globalAlpha = 1;
      ctx.lineWidth = 1.3; ctx.strokeStyle = rough && !on ? L.dot : L.land; ctx.stroke();
      taken.push({ x0: x - r, x1: x + r, y0: y - r, y1: y + r });
    }

    // ---- names: first of the places with most facts, then of countries, where there is room
    ctx.textBaseline = "middle"; ctx.textAlign = "left";
    let left = 60;
    taken.push({ x0: 0, x1: 190, y0: h - 28, y1: h }); // the scale
    const names: Box[] = [taken.at(-1)!], hits = (t: Box, b: Box) => t.x0 < b.x1 && t.x1 > b.x0 && t.y0 < b.y1 && t.y1 > b.y0;
    for (const [i, { d, n, x, y, r }] of shown.entries()) {
      if (!left) break;
      const big = i < 12 && n > 60, t = this.points[d.places.find((i) => this.points[i]!.n) ?? d.places[0]!]!.name;
      ctx.font = `${big || d === chosen ? 600 : 400} ${(big ? 13 : 12) * L.size}px ${L.font}`;
      const tw = ctx.measureText(t).width;
      const spots = [[x + r + 4, y], [x - r - 4 - tw, y], [x - tw / 2, y + r + 9], [x - tw / 2, y - r - 9]].map(([bx, by]) => ({ bx: bx!, by: by!, b: { x0: bx! - 2, x1: bx! + tw + 2, y0: by! - 7 * L.size, y1: by! + 7 * L.size } }));
      // the largest get their name even when it lies over other dots
      const best = spots.find(({ b }) => free(b)) ?? (i < 8 || d === chosen ? spots.find(({ b }) => !names.some((t) => hits(t, b))) : undefined);
      if (best) { taken.push(best.b); names.push(best.b); words(t, best.bx, best.by, L.ink); left--; }
    }
    const zoom = Math.log2((cam.s * WORLD) / 256) + 0.6;
    ctx.textAlign = "center"; ctx.font = `600 ${12 * L.size}px ${L.font}`; ctx.letterSpacing = "1.5px";
    for (const p of loaded[0]?.countries ?? []) {
      const x = sx(p.x), y = sy(p.y);
      if (p.zoom > zoom || x < 0 || x > w || y < 0 || y > h) continue;
      const t = p.name.toUpperCase(), tw = ctx.measureText(t).width, b = { x0: x - tw / 2, x1: x + tw / 2, y0: y - 7 * L.size, y1: y + 7 * L.size };
      if (free(b)) { taken.push(b); words(t, x, y, L.soft); }
    }
    ctx.letterSpacing = "0px";

    if (this.pin) {
      const x = sx(this.pin.x), y = sy(this.pin.y);
      ctx.beginPath(); ctx.moveTo(x, y); ctx.bezierCurveTo(x - 4, y - 10, x - 10, y - 13, x - 10, y - 20); ctx.arc(x, y - 20, 10, Math.PI, 0); ctx.bezierCurveTo(x + 10, y - 13, x + 4, y - 10, x, y);
      ctx.fillStyle = L.chosen; ctx.fill(); ctx.strokeStyle = L.land; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y - 20, 3.5, 0, 7); ctx.fillStyle = L.land; ctx.fill();
    }

    // ---- how far is how far, at the middle of the map
    const perPx = (40075 / WORLD / cam.s) * Math.cos((unproject(0, (h / 2 - cam.y) / cam.s).lat * Math.PI) / 180), max = perPx * 110, ten = 10 ** Math.floor(Math.log10(max)), len = ([5, 2, 1].find((k) => k * ten <= max) ?? 1) * ten, px = len / perPx;
    ctx.font = `${12 * L.size}px ${L.font}`; ctx.textAlign = "left"; ctx.strokeStyle = L.soft; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(14, h - 18); ctx.lineTo(14, h - 13); ctx.lineTo(14 + px, h - 13); ctx.lineTo(14 + px, h - 18); ctx.stroke();
    words(len >= 1 ? t("{len} km", { len }) : `${Math.round(len * 1000)} m`, 20 + px, h - 15, L.soft);
  }

  /** What is on the screen now, as an image. */
  image(): Promise<Blob> {
    this.draw();
    return new Promise((ok, no) => this.canvas.toBlob((b) => (b ? ok(b) : no(new Error(t("The image could not be made.")))), "image/png"));
  }
  /** Milliseconds to draw one frame here with the ground, for checks. */
  measure(n = 10): number {
    const one = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!, settle = () => { one.drawImage(this.canvas, 0, 0, 1, 1); one.getImageData(0, 0, 1, 1); };
    this.draw(); settle();
    const t = performance.now();
    for (let i = 0; i < n; i++) { this.ground = undefined; this.draw(); settle(); }
    return Math.round(((performance.now() - t) / n) * 10) / 10;
  }

  // ---------------------------------------------------------------- mouse, touch

  private hit(x: number, y: number): Dot | undefined {
    let best: Dot | undefined, near = Infinity;
    for (const d of this.dots().dots) {
      const n = this.count(d), far = Math.hypot(d.x * this.cam.s + this.cam.x - x, d.y * this.cam.s + this.cam.y - y) - this.radius(n);
      if (n && far < 6 && far < near) { near = far; best = d; }
    }
    return best;
  }
  private bind() {
    const on = <K extends keyof HTMLElementEventMap>(type: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => { this.el.addEventListener(type, f, o); this.cleanup.push(() => this.el.removeEventListener(type, f, o)); };
    const el = this.el;
    const at = (e: MouseEvent) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
    const click = (e: PointerEvent, stopped: boolean) => {
      const [x, y] = at(e);
      if (this.picking) { this.pin = { x: (x - this.cam.x) / this.cam.s, y: (y - this.cam.y) / this.cam.s }; this.dirty = true; this.events.spot?.(unproject(this.pin.x, this.pin.y)); return; }
      const d = this.hit(x, y), places = d?.places.filter((i) => this.points[i]!.n);
      if (!d && stopped) return; // the click only stopped the map
      this.choose(places);
      this.events.dot?.(places);
    };
    this.cleanup.push(bindCamera(el, this.mover, { click, hover: (e) => { if (e.pointerType === "mouse") el.classList.toggle("over", !this.picking && !!this.hit(...at(e))); } }).off);
    on("dblclick", (e) => { if (this.picking) return; const [x, y] = at(e), d = this.hit(x, y); if (!d || !this.apart(d.places)) this.mover.zoom(x, y, 2, FEEL.glide); });
    // what is in the middle stays there
    let w = el.clientWidth, h = el.clientHeight;
    const ro = new ResizeObserver(() => { if (this.cam.s && w && h && el.clientWidth) this.mover.shift((el.clientWidth - w) / 2, (el.clientHeight - h) / 2); w = el.clientWidth; h = el.clientHeight; this.dirty = true; });
    ro.observe(el);
    this.cleanup.push(() => ro.disconnect());
  }
}
export const spotOf = project;

/** Colours of the map, from the theme. */
export function lookOf(el: Element): MapLook {
  const css = getComputedStyle(el), v = (n: string) => css.getPropertyValue(n).trim(), c = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const rgb = (colour: string) => { c.fillStyle = "#000"; c.fillStyle = colour; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)]; };
  const mix = (a: string, b: string, k: number) => { const p = rgb(a), q = rgb(b); return `rgb(${p.map((x, i) => Math.round(x * k + q[i]! * (1 - k))).join(" ")})`; };
  const land = v("--surface"), ink = v("--ink"), dark = rgb(land).reduce((a, b) => a + b) < 330;
  return {
    land, sea: mix(v("--paper"), dark ? "#1d3a4d" : "#8fb4c4", dark ? 0.6 : 0.62), ink, soft: v("--ink-soft"), coast: mix(ink, land, 0.42), border: mix(ink, land, 0.34), inner: mix(ink, land, 0.13),
    dot: v("--accent"), dotInk: v("--accent-ink"), chosen: v("--selected") || v("--accent"), move: dark ? "#e2985e" : "#b4531f", font: css.fontFamily, size: parseFloat(v("--text-size")) || 1,
  };
}
