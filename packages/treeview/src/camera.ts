// The camera of the tree, the charts and the map: how the view moves when one
// drags, turns the wheel, presses a button or goes to someone. One piece for all
// three, so they feel the same and are tuned in one place (FEEL).
//
// Whatever the user does takes over at once: a movement never has to end first.

export interface Camera { x: number; y: number; s: number } // screen = world * s + (x, y)

/** Times in milliseconds. Changed while trying it out (apps/web/src/Feel.tsx). */
export const FEEL_DEFAULT = {
  /** The glide after a notch of the mouse wheel, until it is nearly there. */ wheel: 120,
  /** How much a notch zooms, in percent. */ notch: 16,
  /** +, − and Fit. */ glide: 180,
  /** The longest slide after letting go in motion; 0: stops dead. */ slide: 400,
  /** Going to someone close by, and far away. */ near: 250, far: 450,
  /** Cards on their way to their places. */ cards: 250,
  /** Pixels a second while an arrow key is held. */ arrows: 1100,
};
export type Feel = typeof FEEL_DEFAULT;
export const FEEL: Feel = { ...FEEL_DEFAULT };

/** Less motion: as the app says on <html> (data-still, from Settings › Look), else as the computer asks. */
export const still = () => (document.documentElement.dataset.still ?? (matchMedia("(prefers-reduced-motion: reduce)").matches ? "yes" : "no")) === "yes";
/** Less motion, or nobody is looking: go there without moving. */
export const calm = () => typeof document !== "undefined" && (document.hidden || still());

type Motion =
  /** Towards a zoom around a point of the screen that stays put; each notch moves the end. */
  | { kind: "zoom"; px: number; py: number; s: number; tau: number }
  | { kind: "fly"; from: Camera; to: Camera; t: number; ms: number; dip?: number }
  | { kind: "slide"; from: Camera; dx: number; dy: number; t: number; ms: number }
  | { kind: "steer"; gone: number }
  | { kind: "pan"; dx: number; dy: number; tau: number };

/** The shortest way for a tap on an arrow key, in pixels. */
const TAP = 120;
const ARROWS: Record<string, readonly [number, number]> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

export interface MoverOptions {
  /** Width and height of the view. */ size: () => readonly [number, number];
  /** The furthest out and in one can zoom. */ range: () => readonly [number, number];
  /** How far out it goes on the way to someone far away; else as far as needed to see both. */ dip?: number;
  /** Keeps the view where there is something to see. */ keep?: (c: Camera) => Camera;
  changed: () => void;
  calm?: () => boolean;
}

/** The last movement (also by hand): pictures drawn, how long, and the longest wait for one. */
export const lastMove = { frames: 0, ms: 0, slowest: 0 };

export class Mover {
  private c: Camera = { x: 0, y: 0, s: 0 };
  private m?: Motion;
  private held = new Set<string>();
  /** The last picture: when, and where the view was. */
  private before = 0;
  private seen = this.c;
  private busy = false;
  private quiet = Infinity;
  private readonly calm: () => boolean;
  constructor(private readonly o: MoverOptions) { this.calm = o.calm ?? calm; }

  get cam() { return this.c; }
  get moving() { return !!this.m; }
  /** Where it is going, or where it is. */
  get goal(): Camera {
    const m = this.m;
    if (m?.kind === "fly") return m.to;
    if (m?.kind === "zoom") return this.zoomed(m.px, m.py, m.s);
    if (m?.kind === "slide") return this.keep({ ...m.from, x: m.from.x + m.dx, y: m.from.y + m.dy });
    if (m?.kind === "pan") return this.keep({ ...this.c, x: this.c.x + m.dx, y: this.c.y + m.dy });
    return this.c;
  }

  /** There at once, and nothing moves any more. */
  set(c: Camera) { this.stop(); this.put(c); }
  /** Stop where it is. True: something was moving. */
  stop(): boolean { const was = !!this.m; this.m = undefined; this.held.clear(); return was; }
  /** The window changed size: everything lies this much further, also what is on its way. */
  shift(x: number, y: number) {
    const by = (c: Camera): Camera => ({ ...c, x: c.x + x, y: c.y + y }), m = this.m;
    if (m?.kind === "fly") { m.from = by(m.from); m.to = by(m.to); }
    else if (m?.kind === "slide") m.from = by(m.from);
    else if (m?.kind === "zoom") { m.px += x; m.py += y; }
    this.put(by(this.c));
  }

  private keep(c: Camera) { return this.o.keep ? this.o.keep(c) : c; }
  private put(c: Camera) { this.c = this.keep(c); this.o.changed(); }
  private zoomed(px: number, py: number, s: number): Camera {
    const c = this.c, k = s / c.s;
    return this.keep({ s, x: px - (px - c.x) * k, y: py - (py - c.y) * k });
  }
  private within(s: number) { const [lo, hi] = this.o.range(); return Math.min(hi, Math.max(lo, s)); }

  /** Zoom by `k` around a point of the view; ms 0: at once. What is still to come of the last zoom is added. */
  zoom(px: number, py: number, k: number, ms = 0) {
    if (!this.c.s) return; // nothing is shown yet
    const m = this.m?.kind === "zoom" ? this.m : undefined, s = this.within((m?.s ?? this.c.s) * k);
    if (!ms && !m || this.calm()) { this.stop(); this.put(this.zoomed(px, py, s)); return; }
    if (!m) this.stop();
    this.m = { kind: "zoom", px, py, s, tau: ms ? ms / 3 : m!.tau };
    this.o.changed();
  }
  zoomBy(k: number) { const [w, h] = this.o.size(); this.zoom(w / 2, h / 2, k, FEEL.glide); }
  /** A mouse sends notches, which become a glide; a touchpad sends many small steps, which are followed as they come. */
  wheel(e: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey"> & { wheelDeltaY?: number }, px: number, py: number) {
    if (!e.deltaY) return;
    const d = e.deltaY * (e.deltaMode === 1 ? 100 / 3 : e.deltaMode === 2 ? 400 : 1), turn = Math.abs(e.wheelDeltaY ?? 0);
    const notch = e.deltaMode !== 0 || (turn >= 120 && turn % 120 === 0) || Math.abs(d) >= 50;
    // a pinch on a touchpad comes as ctrl + wheel with small steps
    const k = e.ctrlKey && !notch ? Math.exp(-d * 0.01) : (1 + FEEL.notch / 100) ** (-d / 100);
    this.zoom(px, py, k, notch ? FEEL.wheel : 0);
  }

  /** Go there: 0.25 to 0.45 s by distance, and far away by zooming out on the way, so that one sees where it goes. */
  fly(to: Camera, ms?: number) {
    this.stop();
    to = this.keep(to);
    const from = this.c, [w, h] = this.o.size();
    if (!from.s || this.calm() || ms === 0) { this.put(to); return; }
    const [ax, ay] = this.middle(from), [bx, by] = this.middle(to), far = Math.hypot(ax - bx, ay - by);
    const screens = (far * to.s) / Math.hypot(w, h), steps = Math.abs(Math.log(to.s / from.s)) / Math.log(4);
    if (screens < 0.0005 && steps < 0.0005) { this.put(to); return; }
    const low = Math.max(this.o.dip ?? 0, w / (far * 1.4 || 1));
    this.m = {
      kind: "fly", from, to, t: 0, ms: ms ?? FEEL.near + (FEEL.far - FEEL.near) * Math.min(1, Math.max(screens / 2, steps)),
      ...(low < Math.min(from.s, to.s) && { dip: Math.log(low) }),
    };
    this.o.changed();
  }
  private middle(c: Camera) { const [w, h] = this.o.size(); return [(w / 2 - c.x) / c.s, (h / 2 - c.y) / c.s] as const; }

  /** Let go at this speed (pixels a millisecond): it slides on, and slows down until it stops. */
  slide(vx: number, vy: number) {
    const v = Math.hypot(vx, vy);
    if (v < 0.15 || !FEEL.slide || this.calm()) return;
    const ms = FEEL.slide * Math.min(1, 0.4 + v / 2), k = (Math.min(1, 5 / v) * ms) / 3; // slowing down as (1 - t)²
    this.m = { kind: "slide", from: this.c, dx: vx * k, dy: vy * k, t: 0, ms };
  }

  /** An arrow key was pressed: moves evenly for as long as it is held. True: it was an arrow key. */
  steer(key: string): boolean {
    if (!ARROWS[key]) return false;
    if (this.held.has(key)) return true; // the keyboard repeats it
    if (this.m?.kind !== "steer") { this.stop(); this.m = { kind: "steer", gone: 0 }; }
    this.held.add(key);
    if (typeof window !== "undefined") {
      const up = (e: Event) => { if (e.type === "keyup" && (e as KeyboardEvent).key !== key) return; removeEventListener("keyup", up, true); removeEventListener("blur", up); this.release(key); };
      addEventListener("keyup", up, true); addEventListener("blur", up);
    }
    this.o.changed();
    return true;
  }
  release(key: string) {
    if (!this.held.has(key) || this.m?.kind !== "steer") return;
    if (this.held.size > 1) { this.held.delete(key); return; }
    // a tap still goes a good step
    const [dx, dy] = ARROWS[key]!, rest = TAP - this.m.gone;
    this.stop();
    if (rest <= 0) return;
    if (this.calm()) this.put({ ...this.c, x: this.c.x + dx * rest, y: this.c.y + dy * rest });
    else this.m = { kind: "pan", dx: dx * rest, dy: dy * rest, tau: FEEL.glide / 3 };
  }

  /** Once for each picture, also when nothing moves: then the first picture of a movement is already on its way. */
  step(t: number) {
    const d = this.before ? Math.max(0, t - this.before) : 0, dt = Math.min(100, d); // after a hiccup it does not leap
    this.before = t;
    this.move(dt);
    const busy = this.c !== this.seen;
    this.seen = this.c;
    if (busy && this.busy) { lastMove.frames++; lastMove.ms += d; lastMove.slowest = Math.max(lastMove.slowest, d); }
    else if (busy && this.quiet > 400) Object.assign(lastMove, { frames: 0, ms: 0, slowest: 0 });
    this.quiet = busy ? 0 : this.quiet + d;
    this.busy = busy;
  }
  private move(dt: number) {
    const m = this.m;
    if (!m) return;
    if (m.kind === "zoom") {
      const left = Math.log(m.s / this.c.s) * Math.exp(-dt / m.tau);
      if (Math.abs(left) < 0.002) { this.m = undefined; this.put(this.zoomed(m.px, m.py, m.s)); }
      else this.put(this.zoomed(m.px, m.py, m.s / Math.exp(left)));
    } else if (m.kind === "pan") {
      const k = 1 - Math.exp(-dt / m.tau), done = Math.hypot(m.dx, m.dy) * (1 - k) < 0.5, [x, y] = done ? [m.dx, m.dy] : [m.dx * k, m.dy * k];
      m.dx -= x; m.dy -= y;
      if (done) this.m = undefined;
      this.put({ ...this.c, x: this.c.x + x, y: this.c.y + y });
    } else if (m.kind === "steer") {
      let dx = 0, dy = 0;
      for (const key of this.held) { dx += ARROWS[key]![0]; dy += ARROWS[key]![1]; }
      const far = (dt * FEEL.arrows) / 1000 / (Math.hypot(dx, dy) || 1);
      m.gone += far;
      this.put({ ...this.c, x: this.c.x + dx * far, y: this.c.y + dy * far });
    } else {
      m.t += dt;
      const p = Math.min(1, m.t / m.ms);
      if (p === 1) this.m = undefined;
      if (m.kind === "slide") { const e = 1 - (1 - p) ** 3; this.put({ ...m.from, x: m.from.x + m.dx * e, y: m.from.y + m.dy * e }); }
      else this.put(p === 1 ? m.to : this.onTheWay(m, p * p * (3 - 2 * p)));
    }
  }
  private onTheWay({ from, to, dip }: Extract<Motion, { kind: "fly" }>, e: number): Camera {
    const [w, h] = this.o.size(), [ax, ay] = this.middle(from), [bx, by] = this.middle(to), a = Math.log(from.s), b = Math.log(to.s);
    const straight = a + (b - a) * e, s = Math.exp(dip === undefined ? straight : straight + (Math.min(dip, straight) - straight) * 4 * e * (1 - e));
    // zooming in or out on the way: the point one goes to moves in a straight line on the screen
    const mix = dip !== undefined || Math.abs(b - a) < 1e-6 ? e : (1 / s - 1 / from.s) / (1 / to.s - 1 / from.s);
    return { s, x: w / 2 - (ax + (bx - ax) * mix) * s, y: h / 2 - (ay + (by - ay) * mix) * s };
  }
}

/** How fast the hand was when it let go, in pixels a millisecond; held still first: not at all. */
export function speed(track: readonly { t: number; x: number; y: number }[], up: number): [number, number] {
  const last = track.at(-1), first = track.find((p) => up - p.t <= 120);
  if (!last || !first || up - last.t > 80 || last.t - first.t < 8) return [0, 0];
  return [(last.x - first.x) / (up - first.t), (last.y - first.y) / (up - first.t)];
}

/** Mouse, touch and wheel on an element. `cancel`: what is pressed now is neither a drag nor a click. */
export function bindCamera(el: HTMLElement, mover: Mover, on: { /** stopped: the press stopped a movement. */ click: (e: PointerEvent, stopped: boolean) => void; hover?: (e: PointerEvent) => void }): { cancel: () => void; off: () => void } {
  const pointers = new Map<number, { x: number; y: number }>();
  let drag: { x: number; y: number; cam: Camera; moved: boolean; stopped: boolean; track: { t: number; x: number; y: number }[] } | undefined;
  /** Two fingers: how far apart, the zoom then, and the point of the world between them. */
  let pinch: { d: number; s: number; wx: number; wy: number } | undefined;
  const fingers = () => {
    const [a, b] = [...pointers.values()], r = el.getBoundingClientRect();
    return { d: Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1, x: (a!.x + b!.x) / 2 - r.left, y: (a!.y + b!.y) / 2 - r.top };
  };
  const down = (e: PointerEvent) => {
    if (e.button) return; // the other buttons neither drag nor choose
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    el.setPointerCapture(e.pointerId);
    const stopped = mover.stop(), cam = mover.cam;
    if (pointers.size === 2) { const f = fingers(); pinch = { d: f.d, s: cam.s, wx: (f.x - cam.x) / cam.s, wy: (f.y - cam.y) / cam.s }; drag = undefined; }
    else if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, cam, moved: false, stopped, track: [] };
  };
  const move = (e: PointerEvent) => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const f = fingers();
      mover.zoom(f.x, f.y, (pinch.s * f.d) / pinch.d / mover.cam.s);
      const { s } = mover.cam;
      mover.set({ s, x: f.x - pinch.wx * s, y: f.y - pinch.wy * s });
      return;
    }
    if (!drag) { on.hover?.(e); return; }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    drag.track.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
    if (drag.track.length > 40) drag.track.splice(0, 20);
    el.classList.add("dragging");
    mover.set({ ...drag.cam, x: drag.cam.x + dx, y: drag.cam.y + dy });
  };
  const end = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    const d = drag;
    drag = undefined;
    el.classList.remove("dragging");
    if (pinch) {
      if (pointers.size > 1) return;
      pinch = undefined;
      // the finger that is left goes on dragging
      for (const p of pointers.values()) drag = { ...p, cam: mover.cam, moved: true, stopped: true, track: [] };
      return;
    }
    if (!d || e.type !== "pointerup") return;
    if (d.moved) mover.slide(...speed(d.track, e.timeStamp)); else on.click(e, d.stopped);
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    if (drag?.moved) return; // the hand has it
    const r = el.getBoundingClientRect();
    mover.wheel(e, e.clientX - r.left, e.clientY - r.top);
  };
  el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
  el.addEventListener("wheel", wheel, { passive: false });
  return {
    cancel: () => { drag = pinch = undefined; pointers.clear(); el.classList.remove("dragging"); },
    off: () => {
      mover.stop();
      el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end);
      el.removeEventListener("wheel", wheel);
    },
  };
}
