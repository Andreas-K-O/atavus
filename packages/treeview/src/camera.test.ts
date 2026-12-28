import { beforeEach, describe, expect, it } from "vitest";
import { bindCamera, FEEL, FEEL_DEFAULT, Mover, speed, type Camera } from "./camera";

const W = 1000, H = 800;
const make = (more: Partial<ConstructorParameters<typeof Mover>[0]> = {}) => {
  const m = new Mover({ size: () => [W, H], range: () => [0.05, 2.5], changed: () => {}, calm: () => false, ...more });
  m.set({ x: 100, y: 50, s: 1 });
  let t = 1000;
  m.step(t);
  /** Pictures, 60 a second, for this long; where the view was in each. */
  const run = (ms: number) => { const out: Camera[] = []; for (let i = 0; i < Math.round(ms / 16); i++) { m.step((t += 16)); out.push(m.cam); } return out; };
  return { m, run };
};
const world = (c: Camera, px: number, py: number) => [(px - c.x) / c.s, (py - c.y) / c.s];
const middle = (c: Camera) => world(c, W / 2, H / 2);
const notch = (up = true) => ({ deltaY: up ? -100 : 100, deltaMode: 0, ctrlKey: false, wheelDeltaY: up ? 120 : -120 });
beforeEach(() => { Object.assign(FEEL, FEEL_DEFAULT); });

describe("zooming", () => {
  it("glides to the new zoom, with what is under the mouse staying there", () => {
    const { m, run } = make(), at = world(m.cam, 300, 200);
    m.wheel(notch(), 300, 200);
    const way = run(320);
    way.forEach((c, i) => {
      expect(c.s).toBeGreaterThanOrEqual(i ? way[i - 1]!.s : 1);
      const [x, y] = world(c, 300, 200);
      expect(x).toBeCloseTo(at[0]!, 6); expect(y).toBeCloseTo(at[1]!, 6);
    });
    expect(way[0]!.s).toBeGreaterThan(1.02); // the first picture shows it already
    expect(way[7]!.s).toBeGreaterThan(1.15); // nearly there after 0.12 s
    expect(m.cam.s).toBeCloseTo(1.16, 6);
    expect(m.moving).toBe(false);
  });
  it("adds up notches, and turns back at once", () => {
    const { m, run } = make();
    for (let i = 0; i < 3; i++) { m.wheel(notch(), 300, 200); run(32); }
    expect(m.goal.s).toBeCloseTo(1.16 ** 3, 6);
    const was = m.cam.s;
    for (let i = 0; i < 4; i++) m.wheel(notch(false), 300, 200);
    expect(run(16)[0]!.s).toBeLessThan(was);
    run(400);
    expect(m.cam.s).toBeCloseTo(1 / 1.16, 6);
  });
  it("does not pile up notches past the end", () => {
    const { m, run } = make();
    for (let i = 0; i < 50; i++) m.wheel(notch(), 0, 0);
    run(600);
    expect(m.cam.s).toBe(2.5);
    m.wheel(notch(false), 0, 0); run(400);
    expect(m.cam.s).toBeCloseTo(2.5 / 1.16, 6);
  });
  it("follows a touchpad directly", () => {
    const { m } = make();
    m.wheel({ deltaY: -4, deltaMode: 0, ctrlKey: true, wheelDeltaY: 12 }, 300, 200);
    expect(m.cam.s).toBeCloseTo(Math.exp(0.04), 6);
    expect(m.moving).toBe(false);
  });
});

describe("going to someone", () => {
  const to = (x: number, y: number, s = 1): Camera => ({ s, x: W / 2 - x * s, y: H / 2 - y * s });
  it("arrives exactly, quicker when it is near", () => {
    for (const [x, ms] of [[600, 300], [90000, 460]] as const) {
      const { m, run } = make();
      m.fly(to(x, 400)); run(240);
      expect(m.moving).toBe(true);
      run(ms - 240);
      expect(m.moving).toBe(false);
      expect(m.cam).toEqual(to(x, 400));
    }
  });
  it("zooms out on the way when it is far, not when it is near", () => {
    const { m, run } = make();
    m.fly(to(20000, 300));
    expect(Math.min(...run(460).map((c) => c.s))).toBeLessThan(0.3);
    m.fly(to(20300, 300));
    expect(Math.min(...run(460).map((c) => c.s))).toBeCloseTo(1, 6);
  });
  it("does not zoom out further than it may", () => {
    const { m, run } = make({ dip: 0.3 });
    m.fly(to(20000, 300));
    expect(Math.min(...run(460).map((c) => c.s))).toBeCloseTo(0.3, 1);
    m.set(to(0, 0, 0.1)); m.fly(to(20000, 300, 0.1));
    expect(Math.min(...run(460).map((c) => c.s))).toBeCloseTo(0.1, 6);
  });
  it("starts from where the last movement was, without a leap", () => {
    const { m, run } = make();
    m.fly(to(5000, 300)); run(100);
    const was = middle(m.cam);
    m.fly(to(0, 0));
    const [x] = middle(run(16)[0]!);
    expect(Math.abs(x! - was[0]!)).toBeLessThan(150);
    run(500);
    expect(m.cam).toEqual(to(0, 0));
  });
  it("goes at once when less motion is asked for", () => {
    const { m } = make({ calm: () => true });
    m.fly(to(5000, 300)); expect(m.cam).toEqual(to(5000, 300));
    m.zoomBy(2); expect(m.cam.s).toBe(2);
    m.slide(3, 0); expect(m.moving).toBe(false);
  });
  it("keeps to where there is something to see", () => {
    const { m, run } = make({ keep: (c) => ({ ...c, x: Math.min(200, c.x) }) });
    m.slide(4, 0);
    expect(Math.max(...run(500).map((c) => c.x))).toBe(200);
  });
  it("comes along when the window changes size on the way", () => {
    const { m, run } = make();
    m.fly(to(5000, 300)); run(100);
    m.shift(-50, 0); run(500);
    expect(m.cam).toEqual({ ...to(5000, 300), x: to(5000, 300).x - 50 });
  });
});

describe("letting go", () => {
  it("slides on at the speed of the hand, slows down, and stops within 0.4 s", () => {
    const { m, run } = make();
    m.slide(1, 0);
    const steps = run(416).map((c, i, all) => c.x - (i ? all[i - 1]!.x : 100));
    expect(steps[0]).toBeGreaterThan(13); expect(steps[0]).toBeLessThan(17);
    steps.forEach((d, i) => i && expect(d).toBeLessThanOrEqual(steps[i - 1]! + 1e-9));
    expect(m.moving).toBe(false);
  });
  it("measures the last of the movement, and nothing when the hand was held still first", () => {
    const track = Array.from({ length: 20 }, (_, i) => ({ t: i * 10, x: i < 10 ? 0 : (i - 9) * 20, y: 0 }));
    expect(speed(track, 192)[0]).toBeGreaterThan(1.7);
    expect(speed(track, 300)).toEqual([0, 0]);
    expect(speed([], 10)).toEqual([0, 0]);
  });
});

describe("arrow keys", () => {
  it("move evenly while held, and a tap goes a good step", () => {
    const { m, run } = make();
    expect(m.steer("Enter")).toBe(false);
    m.steer("ArrowRight");
    const way = run(320); m.steer("ArrowRight"); // the keyboard repeats it
    const steps = way.map((c, i) => (i ? way[i - 1]!.x : 100) - c.x);
    steps.forEach((d) => expect(d).toBeCloseTo((16 * FEEL.arrows) / 1000, 6));
    m.release("ArrowRight");
    const x = m.cam.x; run(100); expect(m.cam.x).toBe(x);
    m.steer("ArrowUp"); const y = m.cam.y; run(16); m.release("ArrowUp"); run(500);
    expect(m.cam.y).toBeCloseTo(y + 120, 6);
  });
});

describe("mouse and touch", () => {
  /** Just enough of an element to press on. */
  class Pad extends EventTarget {
    classList = { add() {}, remove() {} };
    setPointerCapture() {}
    getBoundingClientRect() { return { left: 0, top: 0 }; }
    send(type: string, o: Record<string, unknown>, t = 0) {
      const e = new Event(type, { cancelable: true });
      Object.defineProperty(e, "timeStamp", { value: t });
      this.dispatchEvent(Object.assign(e, { button: 0, pointerId: 1, clientX: 0, clientY: 0, ...o }));
    }
  }
  const setup = () => {
    const { m, run } = make(), pad = new Pad(), clicks: boolean[] = [];
    const hand = bindCamera(pad as unknown as HTMLElement, m, { click: (_, stopped) => clicks.push(stopped) });
    return { m, run, pad, clicks, hand };
  };
  it("takes over at once from every movement", () => {
    for (const start of [(m: Mover) => m.fly({ x: -9000, y: 0, s: 1 }), (m: Mover) => m.wheel(notch(), 5, 5), (m: Mover) => m.slide(3, 1), (m: Mover) => m.zoomBy(2), (m: Mover) => void m.steer("ArrowLeft")]) {
      const { m, run, pad } = setup();
      start(m); run(64);
      const was = m.cam;
      pad.send("pointerdown", { clientX: 10, clientY: 10 }); run(100);
      expect(m.cam).toEqual(was);
      pad.send("pointermove", { clientX: 40, clientY: 30 }, 10);
      expect(m.cam).toEqual({ ...was, x: was.x + 30, y: was.y + 20 }); // with the hand, exactly
    }
  });
  it("tells a click from a drag, also while the view moves", () => {
    const { m, run, pad, clicks } = setup();
    pad.send("pointerdown", {}); pad.send("pointermove", { clientX: 2 }, 5); pad.send("pointerup", { clientX: 2 }, 9);
    m.fly({ x: -9000, y: 0, s: 1 }); run(64);
    pad.send("pointerdown", {}); pad.send("pointerup", {}, 9);
    pad.send("pointerdown", {}); pad.send("pointermove", { clientX: 50 }, 5); pad.send("pointerup", { clientX: 50 }, 9);
    expect(clicks).toEqual([false, true]);
  });
  it("slides on after a drag, not when the press is taken away", () => {
    const { m, pad, hand } = setup();
    const drag = () => { pad.send("pointerdown", {}); for (let i = 1; i <= 8; i++) pad.send("pointermove", { clientX: i * 20 }, i * 10); };
    drag(); pad.send("pointerup", {}, 82); expect(m.moving).toBe(true);
    drag(); expect(m.moving).toBe(false); pad.send("pointerup", {}, 400); expect(m.moving).toBe(false);
    drag(); pad.send("pointercancel", {}, 82); expect(m.moving).toBe(false);
    drag(); hand.cancel(); pad.send("pointerup", {}, 82); expect(m.moving).toBe(false);
  });
  it("pinches around the point between two fingers, and goes on with one", () => {
    const { m, pad } = setup(), at = world(m.cam, 200, 100);
    pad.send("pointerdown", { clientX: 100, clientY: 100 }); pad.send("pointerdown", { pointerId: 2, clientX: 300, clientY: 100 });
    pad.send("pointermove", { clientX: 50, clientY: 120 }); pad.send("pointermove", { pointerId: 2, clientX: 450, clientY: 120 });
    expect(m.cam.s).toBeCloseTo(2, 6);
    expect(world(m.cam, 250, 120).map((v) => +v.toFixed(6))).toEqual(at);
    pad.send("pointerup", { pointerId: 2 });
    const x = m.cam.x;
    pad.send("pointermove", { clientX: 60, clientY: 120 });
    expect(m.cam.x).toBeCloseTo(x + 10, 6);
  });
});
