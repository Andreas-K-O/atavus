import { describe, expect, it } from "vitest";
import { inEnglish, kindOfTitle, readWhere, RECORD_KINDS, recordKind, recordTitle, whereLine } from "./index";

const kind = (id: string) => recordKind(id)!;

describe("the kinds of record", () => {
  it("makes the title of a new source, without what is not filled in", () => {
    expect(recordTitle(kind("church"), { place: "Example parish", years: "1820–1850" })).toBe("Church book, Example parish 1820–1850");
    expect(recordTitle(kind("church"), { years: "1820" })).toBe("Church book 1820");
    expect(recordTitle(kind("church"), { place: "  " })).toBe("");
    expect(recordTitle(kind("census"), { year: "1900", place: "York" })).toBe("Census 1900, York");
    expect(recordTitle(kind("land"), { place: "York" })).toBe("York");
    expect(recordTitle(kind("letter"), { from: "Ann" })).toBe("Letter from Ann");
    expect(recordTitle(kind("letter"), { to: "Ann" })).toBe("To Ann");
    expect(recordTitle(kind("book"), { name: "A {year} [history]", year: "1987" })).toBe("A {year} [history] (1987)");
  });
  it("writes where in it as one line, and reads it back", () => {
    const k = kind("church");
    expect(whereLine(k, { page: "112", number: "14" })).toBe("p. 112, no. 14");
    expect(whereLine(k, { page: "p. 112", number: "#14" })).toBe("p. 112, no. 14");
    for (const [line, page, number, rest] of [["p. 112, no. 14", "112", "14", ""], ["page 5", "5", undefined, ""], ["s. 5, nr 3", "5", "3", ""], ["Baptisms, p. 5b, left", "5b, left", undefined, "Baptisms"], ["Peder, son of Nora", undefined, undefined, "Peder, son of Nora"]] as const) {
      const r = readWhere(k, line);
      expect([r.values.page, r.values.number, r.rest]).toEqual([page, number, rest]);
    }
  });
  it("loses nothing of what it wrote, whatever the kind", () => {
    for (const k of RECORD_KINDS) {
      const values = Object.fromEntries(k.where.map((f, i) => [f.id, f.id === "address" ? "https://example.org/a?b=1,2" : `${i + 1}, north`]));
      const line = whereLine(k, values, "Before");
      expect([k.id, readWhere(k, line)]).toEqual([k.id, { values, rest: "Before" }]);
      // no two fields of a kind are mixed up, and every field in the title is asked for
      expect(new Set(k.where.map((f) => f.id)).size).toBe(k.where.length);
      const asked = k.source.map((f) => f.id);
      for (const m of inEnglish(k.title).matchAll(/\{(\w+)\}/g)) expect(asked).toContain(m[1]);
      if (k.author) expect(asked).toContain(k.author);
    }
  });
  it("knows a kind by the title, in several languages", () => {
    for (const [title, id] of [["Church book, Example parish 1820–1850", "church"], ["Kirchenbuch Beispiel", "church"], ["Folketelling 1900", "census"], ["Recensement 1906", "census"], ["Registro Civil", "civil"], ["Something else", undefined], ["William's notes", undefined]] as const) {
      expect([title, kindOfTitle(title)?.id]).toEqual([title, id]);
    }
    // what it calls a new source itself, it knows again
    for (const id of ["church", "civil", "census", "probate", "grave"]) expect(kindOfTitle(recordTitle(kind(id), Object.fromEntries(kind(id).source.map((f) => [f.id, "Xx"]))))?.id).toBe(id);
  });
});
