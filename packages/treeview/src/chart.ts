// The whole-tree chart: thousands of cards on one sheet, drawn with the tree
// view's own canvas renderer so it always has the same look. Far out it shows
// a picture made once; closer in only the families in sight are drawn.

import { cardWidth, CHART_CARD, type ChartData } from "@atavus/layout/chart";
import { drawFan, fanAt, fanCell, type FanPen } from "@atavus/layout/fan";
import { drawTime, rowEnds, timeAt, TIME_ROW } from "@atavus/layout/timeline";
import type { FamilyGraph, GraphPerson } from "@atavus/model";
import { bindCamera, FEEL, Mover, type Camera } from "./camera";
import { canvasRenderer, CARD_H, lodFor, readTheme, type Hit, type Item, type Renderer, type Theme } from "./render";

const HUES = [32, 205, 130, 325, 265, 52, 175, 10, 225, 95, 295, 155];
const PAD = 11, CORNER = 16;
interface Picture { canvas: HTMLCanvasElement; s: number }
/** A place on the chart and how close: the middle of the screen. */
export interface ChartSpot { x: number; y: number; s: number }
interface Box { x0: number; y0: number; x1: number; y1: number }

export class ChartView {
  private renderer!: Renderer;
  private theme!: Theme;
  private dark = false;
  private chart?: ChartData;
  private graph?: FamilyGraph;
  private homeId?: string;
  private boxes: Box[] = [];
  private items: Item[][] = [];
  /** Where people live on the chart, and where else they are drawn. */
  private at = new Map<string, Item>();
  private elsewhere = new Map<string, Item[]>();
  private pictures: Picture[] = [];
  /** A fan or a timeline: one item per cell or row, the photos asked for so far, and how wide texts are. */
  private cells: Item[] = [];
  private faces = new Map<string, HTMLImageElement>();
  private widths = new Map<string, number>();
  /** Where the fan was drawn last, and the timer for drawing it sharp once it is still. */
  private last?: Camera;
  private still?: ReturnType<typeof setTimeout>;
  private selected?: string;
  private lit = new Set<number>();
  private turn = { id: "", n: 0 };
  private dirty = true;
  private raf = 0;
  private readonly mover = new Mover({
    size: () => [this.el.clientWidth, this.el.clientHeight],
    range: () => [Math.min(this.chart ? Math.min(this.el.clientWidth / this.chart.w, this.el.clientHeight / this.chart.h) * 0.6 : 0.01, 1), this.chart?.fan ? 8 : 3],
    changed: () => (this.dirty = true),
  });
  private get cam() { return this.mover.cam; }
  private cleanup: (() => void)[] = [];
  private small: HTMLCanvasElement;
  readonly events: { select?: (id: string | undefined) => void; open?: (id: string) => void } = {};

  constructor(readonly el: HTMLElement, private photoUrl: (p: GraphPerson, size: number) => string | undefined) {
    this.small = document.createElement("canvas");
    this.small.className = "chart-small";
    this.makeRenderer();
    el.appendChild(this.small);
    this.bind();
    const loop = (t: number) => { this.raf = requestAnimationFrame(loop); this.step(t); };
    this.raf = requestAnimationFrame(loop);
  }

  destroy() { cancelAnimationFrame(this.raf); clearTimeout(this.still); this.renderer.destroy(); this.small.remove(); this.cleanup.forEach((f) => f()); }

  private makeRenderer() {
    this.theme = readTheme(this.el);
    this.dark = lightness(this.theme.paper) < 0.5;
    this.renderer = canvasRenderer(this.el, () => (this.dirty = true), this.theme);
  }

  refreshTheme() {
    this.renderer.destroy();
    this.makeRenderer();
    this.renderer.setSelected(this.selected);
    this.pictures = [];
    this.dirty = true;
  }

  /** homeId: whose card is marked. fresh: another chart than before, so it is shown from the start. */
  setData(chart: ChartData, graph: FamilyGraph, homeId: string | undefined, fresh: boolean) {
    this.chart = chart; this.graph = graph; this.homeId = homeId;
    this.at.clear(); this.elsewhere.clear();
    this.cells = [];
    for (let i = 0, f = chart.fan; f && i < f.cells.length; i += 4) {
      const person = graph.persons.get(chart.ids[f.cells[i]!]!), c = fanCell(f, f.cells[i + 1]!, f.cells[i + 2]!);
      if (!person) continue;
      const it: Item = {
        key: `${person.id}@${i}`, person, role: "ancestor", duplicate: false, copies: 1, hiddenChildren: 0, childrenShown: false, hiddenParents: false, parentsShown: false,
        treeElsewhere: false, compact: false, w: CHART_CARD.w, x: c.x, y: c.y, alpha: 1,
      };
      if (this.at.has(person.id)) (this.elsewhere.get(person.id) ?? this.elsewhere.set(person.id, []).get(person.id)!).push(it); else this.at.set(person.id, it);
      this.cells[i / 4] = it;
    }
    chart.time?.rows.forEach((r, n) => {
      const person = graph.persons.get(chart.ids[r.i]!), [a, b] = rowEnds(chart.time!, n);
      if (!person) return;
      const it: Item = {
        key: person.id, person, role: "ancestor", duplicate: false, copies: 1, hiddenChildren: 0, childrenShown: false, hiddenParents: false, parentsShown: false,
        treeElsewhere: false, compact: false, w: CHART_CARD.w, x: (a + b) / 2, y: chart.time!.tops[n]! + TIME_ROW / 2, alpha: 1,
      };
      this.at.set(person.id, it);
      this.cells[n] = it;
    });
    this.items = chart.blocks.map((b, n) => {
      const out: Item[] = [], w = cardWidth(b);
      for (let i = 0; i < b.c.length; i += 4) {
        const person = graph.persons.get(chart.ids[b.c[i]!]!);
        if (!person) continue; // removed since: the chart is being made again
        const away = b.c[i + 3] === 1;
        const it: Item = {
          key: away ? `${person.id}@${n}.${i}` : person.id, person, role: person.id === homeId && !away ? "focus" : "ancestor", duplicate: away, copies: 1,
          hiddenChildren: 0, childrenShown: false, hiddenParents: false, parentsShown: false, treeElsewhere: false, compact: !!b.narrow,
          w, x: b.c[i + 1]! + w / 2, y: b.c[i + 2]! + CARD_H / 2, alpha: away ? 0.5 : 1,
          photo: this.photoUrl(person, 128), photoLarge: this.photoUrl(person, 512),
        };
        if (away) (this.elsewhere.get(person.id) ?? this.elsewhere.set(person.id, []).get(person.id)!).push(it); else this.at.set(person.id, it);
        out.push(it);
      }
      return out;
    });
    for (const id of this.elsewhere.keys()) this.places(id).forEach((it, i, all) => { it.copies = all.length; it.place = i + 1; });
    this.boxes = chart.blocks.map((b) => {
      const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (let i = 0; i < b.r.length; i += 4) { box.x0 = Math.min(box.x0, b.r[i]! - 20); box.y0 = Math.min(box.y0, b.r[i + 1]! - 20); box.x1 = Math.max(box.x1, b.r[i + 2]! + 20); box.y1 = Math.max(box.y1, b.r[i + 3]! + 20); }
      // charts without grounds: their cards and lines
      if (!b.r.length) {
        const add = (x0: number, y0: number, x1: number, y1: number) => { box.x0 = Math.min(box.x0, x0 - 20); box.y0 = Math.min(box.y0, y0 - 20); box.x1 = Math.max(box.x1, x1 + 20); box.y1 = Math.max(box.y1, y1 + 20); };
        for (let i = 0; i < b.c.length; i += 4) add(b.c[i + 1]!, b.c[i + 2]!, b.c[i + 1]! + cardWidth(b), b.c[i + 2]! + CHART_CARD.h);
        for (const l of [...b.l, ...(b.d ?? [])]) for (let i = 0; i < l.length; i += 2) add(l[i]!, l[i + 1]!, l[i]!, l[i + 1]!);
      }
      return box;
    });
    this.renderer.setItems([]);
    this.pictures = [];
    this.select(this.selected && this.at.has(this.selected) ? this.selected : undefined);
    if (fresh) this.fit();
    this.dirty = true;
  }

  has(id: string) { return this.at.has(id); }
  get scale() { return this.cam.s; }
  /** The middle of someone's card. */
  where(id: string) { const i = this.at.get(id); return i && { x: i.x, y: i.y }; }
  /** A chart about one person that is too big to read when shown whole starts at the person. */
  begin(id: string) {
    const c = this.chart, i = this.at.get(id);
    if (!c || !i || c.fan || this.cam.s >= (c.time ? (c.time.groups.length > 1 ? 0.6 : 0.35) : 0.28)) return; // picked people: rather everyone
    if (!c.time) { this.spot = { x: i.x, y: i.y, s: 0.6 }; return; }
    // a timeline: with its first years and names in sight, as far as the person allows
    const s = 0.8, w = this.el.clientWidth / 2 / s, h = this.el.clientHeight / 2 / s;
    this.spot = { s, x: Math.max(w - 10, Math.min(i.x, c.w - w + 10)), y: i.y < 2 * h - 60 ? h - 10 : i.y };
  }
  get selectedId() { return this.selected; }
  get spot(): ChartSpot { const c = this.mover.goal; return { s: c.s, x: (this.el.clientWidth / 2 - c.x) / c.s, y: (this.el.clientHeight / 2 - c.y) / c.s }; }
  set spot(p: ChartSpot) { this.mover.set(this.centred(p.x, p.y, p.s)); }
  /** In how many other places someone is drawn too. */
  placesOf(id: string) { return this.elsewhere.get(id)?.length ?? 0; }
  /** Everywhere someone is drawn: where they live first. */
  private places(id: string) { return [this.at.get(id), ...(this.elsewhere.get(id) ?? [])].filter((i): i is Item => !!i); }
  /** Fly to the next place someone is drawn in, after this card or the one gone to last; after the last comes the first. */
  nextPlace(id: string, after?: Item) {
    const all = this.places(id), n = after ? all.indexOf(after) : this.turn.id === id ? this.turn.n : 0;
    if (!all.length) return;
    this.turn = { id, n: (n + 1) % all.length };
    this.go(id, all[this.turn.n]);
  }
  /** An arrow key went down: moves for as long as it is held. True: it was an arrow key. */
  steer(key: string) { return this.mover.steer(key); }

  select(id: string | undefined) {
    this.selected = id;
    this.renderer.setSelected(id);
    // their line up to the parents, and the lines down to children in other families
    this.lit.clear();
    if (id && this.chart && this.graph) {
      const mine = new Set([id, ...(this.graph.persons.get(id)?.partnerIn ?? []).flatMap((f) => this.graph!.families.get(f)?.children ?? [])]);
      this.chart.links.forEach((l, i) => { if (mine.has(this.chart!.ids[l.c]!)) this.lit.add(i); });
    }
    this.dirty = true;
    this.events.select?.(id);
  }

  /** Fly to someone's card. */
  go(id: string, item = this.at.get(id)) {
    if (!item) return;
    const f = this.chart?.fan, i = f ? this.cells.indexOf(item) : -1;
    // the outer rings are written small: close enough to read them
    const read = f && i >= 0 ? 12 / fanCell(f, f.cells[i * 4 + 1]!, f.cells[i * 4 + 2]!).size : 0;
    this.mover.fly(this.centred(item.x, item.y, Math.max(read, Math.min(1.2, Math.max(0.75, this.mover.goal.s)))));
  }
  fit(fly = false) {
    if (!this.chart) return;
    const { clientWidth: w, clientHeight: h } = this.el, s = Math.min(w / this.chart.w, h / this.chart.h, 1);
    const to = this.centred(this.chart.w / 2, this.chart.h / 2, s || 0.02);
    if (fly) this.mover.fly(to, FEEL.glide); else this.mover.set(to);
  }
  zoomBy(f: number) { this.mover.zoomBy(f); }

  private centred(x: number, y: number, s: number): Camera { return { s, x: this.el.clientWidth / 2 - x * s, y: this.el.clientHeight / 2 - y * s }; }
  private step(now: number) {
    this.mover.step(now);
    if (this.dirty && this.chart && this.el.clientWidth) { this.dirty = false; this.draw(); }
  }

  // ---------------------------------------------------------------- drawing

  private ground(a: number): string {
    const dark = this.dark, hue = a === 0 ? 45 : HUES[(a - 1) % HUES.length]!;
    if (a < 0) return dark ? "#2a2722" : "#e6e1d7";
    return `hsl(${hue} ${a === 0 ? (dark ? 45 : 85) : dark ? 30 : 45}% ${a === 0 ? (dark ? 20 : 91) : dark ? 17 : 86}%)`;
  }

  /** The grounds and lines of these families, in world units. */
  private under(ctx: CanvasRenderingContext2D, blocks: number[], links: number[], width: number, square = false) {
    const chart = this.chart!, T = this.theme;
    for (const n of blocks) {
      const { r, a } = chart.blocks[n]!;
      ctx.fillStyle = this.ground(a);
      for (let i = 0; i < r.length; i += 4) {
        const [l, t, rr, b] = [r[i]!, r[i + 1]!, r[i + 2]!, r[i + 3]!], up = i >= 4, down = i + 4 < r.length;
        // a corner is round where the row sticks out from its neighbour
        ctx.beginPath();
        ctx.roundRect(l - PAD, t - PAD, rr - l + 2 * PAD, b - t + 2 * PAD, [
          !up || l < r[i - 4]! - 1 ? CORNER : 0, !up || rr > r[i - 2]! + 1 ? CORNER : 0, !down || rr > r[i + 6]! + 1 ? CORNER : 0, !down || l < r[i + 4]! - 1 ? CORNER : 0]);
        ctx.fill();
      }
    }
    ctx.lineCap = "round"; ctx.setLineDash([]);
    ctx.strokeStyle = T.line; ctx.lineWidth = width;
    // one stroke per family: a single path with thousands of lines is slow
    for (const n of blocks) {
      ctx.beginPath();
      for (const l of chart.blocks[n]!.l) this.trace(ctx, l, square);
      ctx.stroke();
      const half = chart.blocks[n]!.d;
      if (!half) continue;
      ctx.setLineDash([5, 4]); ctx.lineCap = "butt";
      ctx.beginPath();
      for (const l of half) this.trace(ctx, l, square);
      ctx.stroke();
      ctx.setLineDash([]); ctx.lineCap = "round";
    }
    // a line that only crosses a family's own lines breaks them: it has nothing to do with them
    for (const i of links) {
      const l = chart.links[i]!, x = l.p.at(-2)!, y = l.p.at(-1)!;
      if (y - l.gate > 30) { ctx.fillStyle = this.ground(chart.blocks[l.to]!.a); ctx.fillRect(x - 5, l.gate, 10, y - l.gate); }
    }
    for (const i of links) { ctx.beginPath(); this.trace(ctx, chart.links[i]!.p, square); ctx.stroke(); }
    if (this.lit.size) {
      ctx.strokeStyle = T.selected; ctx.lineWidth = width * 2.4;
      ctx.beginPath();
      for (const i of this.lit) this.trace(ctx, chart.links[i]!.p);
      ctx.stroke();
    }
  }
  private trace(ctx: CanvasRenderingContext2D, l: number[], square = false) {
    ctx.moveTo(l[0]!, l[1]!);
    if (square) { for (let i = 2; i < l.length; i += 2) ctx.lineTo(l[i]!, l[i + 1]!); return; }
    for (let i = 2; i < l.length - 2; i += 2) {
      const r = Math.min(this.theme.lineRadius, Math.hypot(l[i]! - l[i - 2]!, l[i + 1]! - l[i - 1]!) / 2, Math.hypot(l[i + 2]! - l[i]!, l[i + 3]! - l[i + 1]!) / 2);
      if (r < 0.5) ctx.lineTo(l[i]!, l[i + 1]!); else ctx.arcTo(l[i]!, l[i + 1]!, l[i + 2]!, l[i + 3]!, r);
    }
    ctx.lineTo(l.at(-2)!, l.at(-1)!);
  }

  /** Cards as plain coloured shapes: too small to read anyway. */
  private plainCards(ctx: CanvasRenderingContext2D, blocks: number[]) {
    for (const sex of ["M", "F", "U"] as const) for (const away of [false, true]) for (const [colour, alpha] of [[this.theme.people[sex].card, 1], [this.theme.people[sex].edge, 0.55]] as const) {
      ctx.fillStyle = colour;
      ctx.globalAlpha = away ? alpha / 2 : alpha;
      for (const n of blocks) for (const it of this.items[n]!) if (it.person.sex === sex && it.duplicate === away) ctx.fillRect(it.x - it.w / 2, it.y - CARD_H / 2, it.w, CARD_H);
    }
    ctx.globalAlpha = 1;
  }

  /** The whole chart as pictures of two sizes, for looking from afar. */
  private picture(): Picture[] {
    if (this.pictures.length) return this.pictures;
    const chart = this.chart!, T = this.theme, lit = this.lit;
    const s = Math.min(chart.fan || chart.time ? 2 : 0.5, Math.sqrt(14e6 / (chart.w * chart.h)), 8000 / Math.max(chart.w, chart.h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(chart.w * s); canvas.height = Math.ceil(chart.h * s);
    const ctx = canvas.getContext("2d")!;
    ctx.scale(s, s);
    if (chart.fan || chart.time) this.pens(ctx, s, { x0: 0, y0: 0, x1: chart.w, y1: chart.h }, "without");
    else {
      this.lit = new Set();
      this.under(ctx, chart.blocks.map((_, i) => i), chart.links.map((_, i) => i), Math.max(T.lineWidth, 0.5 / s), true);
      this.lit = lit;
      this.plainCards(ctx, chart.blocks.map((_, i) => i));
    }
    const quarter = document.createElement("canvas");
    quarter.width = Math.ceil(canvas.width / 4); quarter.height = Math.ceil(canvas.height / 4);
    const q = quarter.getContext("2d")!;
    q.imageSmoothingQuality = "high";
    q.drawImage(canvas, 0, 0, quarter.width, quarter.height);
    return (this.pictures = [{ canvas: quarter, s: s / 4 }, { canvas, s }]);
  }

  /** A fan, or the part of it in sight, in world units; px: screen pixels per unit. */
  private pens(ctx: CanvasRenderingContext2D, px: number, view: Box, marks: "with" | "without" | "only" = "with") {
    const T = this.theme, font = (size: number, bold: boolean) => `${bold ? 600 : 400} ${size}px ${T.card}`;
    const width = (t: string, size: number, bold: boolean) => {
      const key = `${bold ? 1 : 0}${t}`;
      let w = this.widths.get(key);
      if (w === undefined) { ctx.font = font(100, bold); w = ctx.measureText(t).width / 100; if (document.fonts.status === "loaded") this.widths.set(key, w); }
      return w * size;
    };
    const pen: FanPen = {
      width,
      fit: (t, size, room, bold) => {
        if (size * px < 3.5 || width(t, size, bold) <= room) return t;
        let s = t;
        while (s && width(`${s}…`, size, bold) > room) s = s.slice(0, -1);
        return `${s.trimEnd()}…`;
      },
      shape: (p, fill) => { ctx.fillStyle = fill; ctx.beginPath(); for (let i = 0; i < p.length; i += 2) ctx.lineTo(p[i]!, p[i + 1]!); ctx.fill(); },
      disc: (x, y, r, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); },
      text: (x, y, turn, t, size, colour, bold) => {
        if (size * px < 3.5) return; // too small to read
        ctx.save(); ctx.translate(x, y); ctx.rotate(turn);
        ctx.font = font(size, bold); ctx.fillStyle = colour; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
        ctx.fillText(t, 0, 0); ctx.restore();
      },
      photo: (p, x, y, r) => {
        const url = this.photoUrl(p, r * px > 64 ? 512 : 128);
        if (!url) return false;
        let img = this.faces.get(url);
        if (!img) { img = new Image(); img.onload = () => { this.pictures = []; this.dirty = true; }; img.src = url; this.faces.set(url, img); }
        const small = this.faces.get(this.photoUrl(p, 128) ?? ""), pic = img.naturalWidth ? img : small?.naturalWidth ? small : undefined;
        if (!pic) return false;
        const side = Math.min(pic.naturalWidth, pic.naturalHeight);
        ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.clip();
        if (T.photoFilter !== "none") ctx.filter = T.photoFilter;
        ctx.drawImage(pic, (pic.naturalWidth - side) / 2, 0, side, side, x - r, y - r, r * 2, r * 2);
        ctx.restore();
        return true;
      },
      sees: (x0, y0, x1, y1) => x0 < view.x1 && x1 > view.x0 && y0 < view.y1 && y1 > view.y0,
    };
    const look = {
      dark: this.dark, ink: T.ink, soft: T.inkSoft, faint: this.dark ? "rgb(255 255 255 / 0.05)" : "rgb(0 0 0 / 0.045)", people: T.people,
      marksOnly: marks === "only", marks: marks !== "without" ? [{ id: this.selected, colour: T.selected }, { id: this.homeId, colour: T.accent }] : [],
    };
    if (this.chart!.time) drawTime(pen, this.chart!, this.graph!, { ...look, paper: T.paper, line: this.dark ? "rgb(255 255 255 / 0.07)" : "rgb(0 0 0 / 0.07)", pin: marks === "without" ? null : { x: view.x0, y: view.y0, scale: px / (window.devicePixelRatio || 1) } });
    else drawFan(pen, this.chart!, this.graph!, look);
  }

  private draw() {
    const chart = this.chart!, cam = this.cam, dpr = window.devicePixelRatio || 1, pics = this.picture(), big = pics[1]!;
    const w = this.el.clientWidth, h = this.el.clientHeight;
    const view: Box = { x0: -cam.x / cam.s, y0: -cam.y / cam.s, x1: (w - cam.x) / cam.s, y1: (h - cam.y) / cam.s };
    if (chart.fan || chart.time) {
      // hundreds of turned names take too long for every frame: while the fan moves, a picture of it does
      const moving = !!this.last && (this.last.x !== cam.x || this.last.y !== cam.y || this.last.s !== cam.s) && cam.s * dpr <= big.s * 1.6;
      this.last = cam;
      clearTimeout(this.still);
      if (moving) this.still = setTimeout(() => (this.dirty = true), 120);
      this.renderer.frame([], [], cam, false, (ctx) => {
        if (!moving) return this.pens(ctx, cam.s * dpr, view);
        const pic = cam.s * dpr <= pics[0]!.s * 1.1 ? pics[0]! : big;
        ctx.imageSmoothingQuality = "low"; // quick; it is drawn properly once still
        ctx.drawImage(pic.canvas, 0, 0, pic.canvas.width / pic.s, pic.canvas.height / pic.s);
        this.pens(ctx, cam.s * dpr, view, "only");
      });
    } else if (cam.s * dpr <= big.s * 1.1 && lodFor(cam.s) === "low") {
      const pic = cam.s * dpr <= pics[0]!.s * 1.1 ? pics[0]! : big;
      this.renderer.frame([], [], cam, false, (ctx) => {
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(pic.canvas, 0, 0, pic.canvas.width / pic.s, pic.canvas.height / pic.s);
        if (this.lit.size) {
          ctx.strokeStyle = this.theme.selected; ctx.lineWidth = 2.5 / cam.s; ctx.lineJoin = "round";
          ctx.beginPath();
          for (const i of this.lit) this.trace(ctx, chart.links[i]!.p);
          ctx.stroke();
        }
        // the home person and the chosen one can be found from afar
        for (const [id, colour] of [[this.homeId, this.theme.accent], [this.selected, this.theme.selected]] as const) {
          const it = id ? this.at.get(id) : undefined;
          if (!it) continue;
          ctx.beginPath(); ctx.arc(it.x, it.y, 7 / cam.s, 0, 7); ctx.fillStyle = colour; ctx.fill();
          ctx.lineWidth = 2 / cam.s; ctx.strokeStyle = this.theme.surface; ctx.stroke();
        }
      });
    } else {
      const meets = (b: Box) => b.x0 < view.x1 && b.x1 > view.x0 && b.y0 < view.y1 && b.y1 > view.y0;
      const blocks: number[] = [], links: number[] = [];
      this.boxes.forEach((b, i) => { if (meets(b)) blocks.push(i); });
      chart.links.forEach((l, i) => {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let k = 0; k < l.p.length; k += 2) { x0 = Math.min(x0, l.p[k]!); x1 = Math.max(x1, l.p[k]!); y0 = Math.min(y0, l.p[k + 1]!); y1 = Math.max(y1, l.p[k + 1]!); }
        if (meets({ x0, y0, x1, y1 })) links.push(i);
      });
      const width = Math.max(this.theme.lineWidth, 0.9 / cam.s);
      if (lodFor(cam.s) === "low") {
        this.renderer.frame([], [], cam, false, (ctx) => {
          this.under(ctx, blocks, links, width, true);
          this.plainCards(ctx, blocks);
          for (const [id, colour] of [[this.homeId, this.theme.accent], [this.selected, this.theme.selected]] as const) {
            const it = id ? this.at.get(id) : undefined;
            if (it) { ctx.strokeStyle = colour; ctx.lineWidth = 3 / cam.s; ctx.strokeRect(it.x - it.w / 2 - 8, it.y - CARD_H / 2 - 8, it.w + 16, CARD_H + 16); }
          }
        });
      } else this.renderer.frame(blocks.flatMap((n) => this.items[n]!), [], cam, true, (ctx) => this.under(ctx, blocks, links, width));
    }
    this.drawSmall(pics[0]!, view);
  }

  /** The little chart in the corner, with what is in sight marked. */
  private drawSmall(pic: Picture, view: Box) {
    const chart = this.chart!, dpr = window.devicePixelRatio || 1, W = 190, k = Math.min(W / chart.w, 150 / chart.h), c = this.small;
    const shown = view.x0 > 0 || view.y0 > 0 || view.x1 < chart.w || view.y1 < chart.h;
    c.style.display = shown && this.el.clientWidth > 560 ? "" : "none";
    if (!shown) return;
    c.width = chart.w * k * dpr; c.height = chart.h * k * dpr;
    c.style.width = `${chart.w * k}px`; c.style.height = `${chart.h * k}px`;
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(pic.canvas, 0, 0, chart.w * k, chart.h * k);
    const x = Math.max(0, view.x0 * k), y = Math.max(0, view.y0 * k), w = Math.max(4, Math.min(chart.w * k, view.x1 * k) - x), h = Math.max(4, Math.min(chart.h * k, view.y1 * k) - y);
    ctx.strokeStyle = this.theme.accent; ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
  }

  // ---------------------------------------------------------------- mouse, touch, keys

  private bind() {
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement, type: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => {
      el.addEventListener(type, f, o);
      this.cleanup.push(() => el.removeEventListener(type, f, o));
    };
    const el = this.el;
    let last: { id: string; t: number } | undefined;
    const click = (e: PointerEvent, stopped: boolean) => {
      const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, hit = this.hit(x, y);
      if (!hit) { const id = this.lineAt(x, y); if (id || !stopped) this.select(id); return; } // a click that only stops the view leaves the choice alone
      const id = hit.item.person.id;
      // the 2/5 tag goes round the places; elsewhere on a card that stands in for someone: to where they live
      if (hit.action === "cycle") { last = undefined; this.select(id); this.nextPlace(id, hit.item); return; }
      this.turn = { id, n: Math.max(0, this.places(id).indexOf(hit.item)) };
      if (hit.item.duplicate) { last = undefined; this.select(id); this.go(id); return; }
      const now = performance.now();
      if (last?.id === id && now - last.t < 350) { last = undefined; this.events.open?.(id); return; }
      last = { id, t: now };
      this.select(id);
    };
    this.cleanup.push(bindCamera(el, this.mover, { click }).off);
    // the little chart: click or drag to move there
    const jump = (e: PointerEvent) => {
      const r = this.small.getBoundingClientRect(), k = this.chart!.w / r.width;
      this.mover.set(this.centred((e.clientX - r.left) * k, (e.clientY - r.top) * k, this.cam.s));
    };
    on(this.small, "pointerdown", (e) => { e.stopPropagation(); this.small.setPointerCapture(e.pointerId); jump(e); });
    on(this.small, "pointermove", (e) => { e.stopPropagation(); if (e.buttons) jump(e); });
    on(this.small, "pointerup", (e) => e.stopPropagation());
    const ro = new ResizeObserver(() => (this.dirty = true));
    ro.observe(el);
    this.cleanup.push(() => ro.disconnect());
  }

  private hit(sx: number, sy: number): Hit | undefined {
    const x = (sx - this.cam.x) / this.cam.s, y = (sy - this.cam.y) / this.cam.s;
    if (this.chart?.time) { const item = this.cells[timeAt(this.chart.time, x, y)]; return item && { item }; }
    if (this.chart?.fan) { const item = this.cells[fanAt(this.chart.fan, x, y)]; return item && { item }; }
    const near = this.boxes.flatMap((b, i) => (x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1 ? this.items[i]! : []));
    return this.renderer.pick(sx, sy, near, this.cam);
  }
  /** The child at the end of a line between families, when one is clicked. */
  private lineAt(sx: number, sy: number): string | undefined {
    const { x: cx, y: cy, s } = this.cam, x = (sx - cx) / s, y = (sy - cy) / s, near = 6 / s;
    if (s < 0.08) return undefined;
    for (const l of this.chart?.links ?? []) for (let i = 0; i + 3 < l.p.length; i += 2) {
      const [x0, y0, x1, y1] = [l.p[i]!, l.p[i + 1]!, l.p[i + 2]!, l.p[i + 3]!];
      if (x > Math.min(x0, x1) - near && x < Math.max(x0, x1) + near && y > Math.min(y0, y1) - near && y < Math.max(y0, y1) + near) return this.chart!.ids[l.c];
    }
    return undefined;
  }

  /** Milliseconds to draw one frame at a scale, for checks (a hidden tab has no frames of its own). */
  measure(s: number, n = 20): number {
    const was = this.cam;
    const main = this.el.querySelector("canvas")!, one = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const settle = () => { one.drawImage(main, 0, 0, 1, 1); one.getImageData(0, 0, 1, 1); }; // waits for the drawing
    this.draw(); settle();
    const t = performance.now();
    for (let i = 0; i < n; i++) { this.mover.set(this.centred(this.chart!.w * (0.3 + (0.4 * i) / n), this.chart!.h * 0.6, s)); this.draw(); settle(); }
    const ms = (performance.now() - t) / n;
    this.mover.set(was);
    return Math.round(ms * 10) / 10;
  }
}

function lightness(colour: string): number {
  const c = document.createElement("canvas").getContext("2d")!;
  c.fillStyle = colour;
  c.fillRect(0, 0, 1, 1);
  const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
  return (0.3 * r! + 0.59 * g! + 0.11 * b!) / 255;
}
