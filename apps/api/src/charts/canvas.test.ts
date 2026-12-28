import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { sheetsFor } from "@atavus/layout/paper";
import { PdfCanvas, textWidth } from "./canvas";

/** What each page draws. */
const drawn = (b: Buffer) => { const s = b.toString("latin1"); return [...s.matchAll(/\/Filter\/FlateDecode\/Length (\d+)>>\nstream\n/g)].map((m) => inflateSync(b.subarray(m.index + m[0].length, m.index + m[0].length + Number(m[1]))).toString("latin1")); };
const chart = (w: number, h: number) => { const c = new PdfCanvas(w, h); c.text(100, 100, "TopLeft", { size: 12, color: "#000000" }); c.text(w - 100, h - 100, "End", { size: 12, color: "#000000" }); return c; };

describe("a chart on sheets", () => {
  it("draws on each sheet only what lies there, and leaves out empty ones", () => {
    const s = sheetsFor({ w: 4000, h: 4000 }, "a4", "large"), [plan, ...pages] = drawn(chart(4000, 4000).done("Made up", s));
    expect(s.count).toBeGreaterThan(20);
    expect(pages.length).toBe(2);
    expect(pages.map((p) => [p.includes("(TopLeft)"), p.includes("(End)")])).toEqual([[true, false], [false, true]]);
    expect(plan).toContain("(2 sheets, ");
    expect(plan).toContain("(A1)");
    expect(pages[0]).toContain("(A1   Made up)");
  });
  it("puts everything in the same place on neighbouring sheets, one step apart", () => {
    const c = new PdfCanvas(4000, 300);
    c.rect(0, 0, 4000, 300, { fill: "#ff0000" });
    const s = sheetsFor({ w: 4000, h: 300 }, "a4", "large"), pages = drawn(c.done("Made up", s)).slice(1);
    const x = pages.map((p) => Number(/ re W n [\d.]+ 0 0 [\d.]+ (-?[\d.]+) /.exec(p)![1]));
    expect(pages.length).toBe(s.across);
    for (let i = 1; i < x.length; i++) expect(x[i - 1]! - x[i]!).toBeCloseTo(s.stepX, 1);
  });
  it("has links that go to the right place on the right sheet", () => {
    const c = chart(4000, 4000), s = sheetsFor({ w: 4000, h: 4000 }, "a4", "large");
    c.link(90, 90, 60, 20, { x: 3800, y: 3850, w: 100, h: 60 });
    c.link(90, 120, 60, 20, { x: 2000, y: 2000, w: 100, h: 60 }); // on a sheet with nothing on it: not printed
    const raw = c.done("Made up", s).toString("latin1"), pages = [...raw.matchAll(/(\d+) 0 obj\n<<\/Type\/Page\/[^\n]*/g)];
    expect(pages.map((p) => /Annots/.test(p[0]))).toEqual([false, true, false]);
    const links = [...pages[1]![0].matchAll(/Rect\[([^\]]+)\]\/Dest\[(\d+) 0 R\/FitR ([^\]]+)\]/g)];
    expect(links.length).toBe(1);
    expect(links[0]![2]).toBe(pages[2]![1]);
    for (const box of [links[0]![1]!, links[0]![3]!]) {
      const [x0, y0, x1, y1] = box.split(" ").map(Number) as [number, number, number, number];
      expect(x0 >= 0 && y0 >= 0 && x1 <= s.w && y1 <= s.h && x1 > x0 && y1 > y0).toBe(true);
    }
    const whole = c.done("Made up").toString("latin1");
    expect([...whole.matchAll(/\/Subtype\/Link/g)].length).toBe(2);
    expect(whole).toContain("/Dest[8 0 R/FitR 3800 90 3900 150]");
  });
  it("knows how wide a cut-off name is", () => expect(textWidth("…", 10)).toBe(10));
  it("is one page as big as the chart without paper", () => expect(drawn(chart(4000, 4000).done("Made up")).length).toBe(1));
});
