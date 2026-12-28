import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { sheetsFor } from "@atavus/layout/paper";
import { fit, PdfCanvas, textWidth } from "./canvas";
import { pieces } from "./letters";

const pdf = (...texts: string[]) => { const c = new PdfCanvas(4000, 400); texts.forEach((t, i) => c.text(20, 40 + 30 * i, t, { size: 12, color: "#000000", bold: i % 2 === 1 })); return c; };
const streams = (b: Buffer) => { const s = b.toString("latin1"); return [...s.matchAll(/\/Filter\/FlateDecode(?:\/Length1 \d+)?\/Length (\d+)>>\nstream\n/g)].map((m) => inflateSync(b.subarray(m.index + m[0].length, m.index + m[0].length + Number(m[1])))); };

describe("letters in a PDF", () => {
  it("are those every reader has when they are enough", () => {
    for (const t of ["Ada Lovelace", "Bjørn Ærlig", "Hélène – “née” Müller…", "× 3 €"]) expect(pieces(t, "R"), t).toBeUndefined();
    expect(pdf("Bjørn Ærlig").done("Made up").toString("latin1")).not.toContain("FontFile2");
  });
  it("come along for other languages, and can be searched and copied", () => {
    const b = pdf("Łucja Wałęsa", "Αθήνα", "Анна Иванова", "Őri Ágnes").done("Łódź"), s = b.toString("latin1");
    expect(s).toContain("/FontFile2");
    expect(s).toContain("/Title<feff0141"); // Ł
    const maps = streams(b).map((x) => x.toString("latin1")).filter((x) => x.includes("beginbfchar")).join();
    for (const ch of "ŁęΑθАн") expect(maps, ch).toContain(`<${ch.charCodeAt(0).toString(16).padStart(4, "0")}>`);
    // every object the page names is there
    const there = new Set([...s.matchAll(/^(\d+) 0 obj$/gm)].map((m) => m[1])), named = new Set([...s.matchAll(/(\d+) 0 R/g)].map((m) => m[1]));
    expect([...named].filter((n) => !there.has(n))).toEqual([]);
  });
  it("are whole fonts, which a reader can open", () => {
    const fonts = streams(pdf("Łódź", "Łódź", "Москва").done("x")).filter((x) => x.length > 12 && x.readUInt32BE(0) === 0x00010000);
    expect(fonts.length).toBeGreaterThan(1);
    for (const f of fonts) for (let i = 0; i < f.readUInt16BE(4); i++) {
      const o = 12 + 16 * i, tag = f.toString("latin1", o, o + 4), at = f.readUInt32BE(o + 8), size = f.readUInt32BE(o + 12);
      let sum = 0;
      for (let k = at; k < at + Math.ceil(size / 4) * 4; k += 4) sum = (sum + f.readUInt32BE(k)) >>> 0;
      expect(at + size).toBeLessThanOrEqual(f.length);
      if (tag !== "head") expect(sum, tag).toBe(f.readUInt32BE(o + 4));
    }
  });
  it("are measured with the font they are written in", () => {
    expect(textWidth("Łódź", 10)).toBeGreaterThan(15);
    expect(textWidth(fit("Кузнецова Александра Владимировна", 12, 90), 12)).toBeLessThanOrEqual(90);
  });
  it("are on the sheets of paper too", () => {
    const c = new PdfCanvas(4000, 4000);
    c.text(50, 50, "x", { size: 12, color: "#000000" }); c.text(3900, 3900, "y", { size: 12, color: "#000000" });
    expect(c.done("Семья", sheetsFor({ w: 4000, h: 4000 }, "a4", "large")).toString("latin1")).toContain("/FontFile2");
  });
  it("don't stop at what no font here has", () => {
    expect(pieces("山田", "R")).toBeUndefined();
    expect(() => pdf("山田 太郎", "Ł 山").done("山")).not.toThrow();
  });
});
