import { describe, expect, it } from "vitest";
import { EDGE, imageFor, OVERLAP, PAPER_SIZES, PAPERS, sheetName, sheetsFor } from "./paper";

describe("sheets of paper", () => {
  it("covers the whole chart, with as few sheets as that takes", () => {
    for (const p of PAPERS) for (const z of PAPER_SIZES) for (const [w, h] of [[170, 64], [3000, 700], [700, 3000], [9000, 9000]] as const) {
      const s = sheetsFor({ w, h }, p.id, z.id), W = w * s.scale, H = h * s.scale;
      const roomX = s.across * s.stepX + OVERLAP, roomY = s.down * s.stepY + OVERLAP;
      expect([Math.round(s.w * s.h), s.x >= -0.01, s.y >= -0.01]).toEqual([Math.round(p.w * p.h), true, true]);
      expect(W).toBeLessThanOrEqual(roomX + 0.01);
      expect(H).toBeLessThanOrEqual(roomY + 0.01);
      if (s.across > 1) expect(W).toBeGreaterThan(roomX - s.stepX);
      if (s.down > 1) expect(H).toBeGreaterThan(roomY - s.stepY);
      expect(s.stepX + OVERLAP + 2 * EDGE).toBeCloseTo(s.w);
      if (z.id === "one") expect(s.count).toBe(1);
    }
  });
  it("lays the sheet the way that suits the chart", () => {
    const wide = sheetsFor({ w: 3000, h: 700 }, "a4", "one"), high = sheetsFor({ w: 700, h: 3000 }, "a4", "one");
    expect(wide.w).toBeGreaterThan(wide.h);
    expect(high.h).toBeGreaterThan(high.w);
  });
  it("goes a little smaller when that saves sheets, but never much", () => {
    const one = sheetsFor({ w: 100, h: 100 }, "a4", "medium"), justOver = { w: ((one.h - 2 * EDGE) / 0.65) * 1.05, h: 100 };
    expect(sheetsFor(justOver, "a4", "medium")).toMatchObject({ count: 1 });
    expect(sheetsFor({ ...justOver, w: justOver.w * 1.2 }, "a4", "medium")).toMatchObject({ count: 2, scale: 0.65 });
  });
  it("makes images as large as asked for, or as large as they can get", () => {
    expect(imageFor({ w: 1000, h: 400 }, "medium")).toEqual({ w: 1500, h: 600, scale: 1.5, less: false, name: 19.5 });
    for (const [w, h] of [[90000, 80000], [200000, 300], [300, 200000]] as const) {
      const i = imageFor({ w, h }, "large");
      expect([i.less, i.w <= 16000, i.h <= 16000, i.w * i.h <= 120e6, i.w > 0, i.h > 0]).toEqual(Array(6).fill(true));
    }
  });
  it("names the sheets", () => expect([sheetName(0, 0), sheetName(2, 4), sheetName(25, 0), sheetName(26, 0), sheetName(701, 1), sheetName(702, 0)]).toEqual(["A1", "C5", "Z1", "AA1", "ZZ2", "AAA1"]));
});
