// Dates in other calendars, and the names of months in other languages.
import { afterEach, describe, expect, it } from "vitest";
import { asGregorian } from "./calendars";
import { parseDateInput } from "./date-input";
import { monthLanguages } from "./date-words";
import { ageAt, dateText, gedcomDateText, yearText } from "./dates";
import type { Calendar, DateValue } from "./tree";
import { DATE_FORMATS, setDateFormat, setMonthNames, setTreeCountry, type DateFormat } from "./writing";

afterEach(() => { setDateFormat("short"); setMonthNames(""); setTreeCountry(""); });
const read = (s: string): DateValue => { const r = parseDateInput(s); expect(r.understood, s).toBe(true); return r.value!; };
const on = (calendar: Calendar, y: number, m?: number, d?: number) => asGregorian({ calendar, start: { y, ...(m && { m }), ...(d && { d }) } }).start;

describe("other calendars", () => {
  it("are read, shown and written with their own months", () => {
    for (const [typed, shown, gedcom, year] of [
      ["3 Tishrei 5610", "3 Tishri 5610", "@#DHEBREW@ 3 TSH 5610", "1849"], ["abt. Adar II 5611", "abt. Adar II 5611", "@#DHEBREW@ ABT ADS 5611", "abt. 1851"], ["1 av 5610", "1 Av 5610", "@#DHEBREW@ 1 AAV 5610", "1850"],
      ["18 brumaire an VIII", "18 Brumaire 8", "@#DFRENCH R@ 18 BRUM 8", "1799"], ["between 1 Nivose 3 and 5 Pluviôse 3", "bet. 1 Nivôse 3 and 5 Pluviôse 3", "@#DFRENCH R@ BET 1 NIVO 3 AND 5 PLUV 3", "bet. 1794–1795"],
      ["10 Ramadan 1266", "10 Ramadan 1266", "20 JUL 1850", "1850"], ["12 Mar 1700 (Julian)", "12 Mar 1700 (Julian)", "@#DJULIAN@ 12 MAR 1700", "1700"], ["5610 (Hebrew)", "5610 (Hebrew)", "@#DHEBREW@ 5610", "1850"],
      ["30 Feb 1712 (Swedish)", "30 Feb 1712 (Swedish)", "30 FEB 1712", "1712"],
    ] as const) {
      const d = read(typed);
      expect([dateText(d), gedcomDateText(d), yearText(d)]).toEqual([shown, gedcom, year]);
      for (const f of Object.keys(DATE_FORMATS) as DateFormat[]) { setDateFormat(f); expect(read(dateText(d))).toEqual(d); }
      setDateFormat("short");
    }
  });
  it("leave our own months and words alone", () => {
    expect(read("av 1850")).toMatchObject({ mod: "before", start: { y: 1850 } }); expect(read("av 1850").calendar).toBeUndefined();
    setTreeCountry("TR"); expect(read("3 nisan 1850")).toMatchObject({ start: { y: 1850, m: 4, d: 3 } });
    for (const bad of ["31 Tishri 5610", "7 jour complémentaire 3", "14 Tishri"]) expect(parseDateInput(bad).understood).toBe(false);
  });
  it("count as the same day in ours", () => {
    expect(on("french", 1, 1, 1)).toEqual({ y: 1792, m: 9, d: 22 }); expect(on("french", 8, 2, 18)).toEqual({ y: 1799, m: 11, d: 9 }); expect(on("french", 3, 13, 6)).toEqual({ y: 1795, m: 9, d: 22 });
    // against the calendars that come with Node, over three centuries
    const parts = (cal: string) => { const f = new Intl.DateTimeFormat(`en-u-ca-${cal}`, { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }); return (t: number) => Object.fromEntries(f.formatToParts(t).map((p) => [p.type, p.value])); };
    const hebrew = parts("hebrew"), islamic = parts("islamic-civil"), H = ["Tishri", "Heshvan", "Kislev", "Tevet", "Shevat", "Adar I", "Adar II", "Nisan", "Iyar", "Sivan", "Tamuz", "Av", "Elul"];
    const I = ["Muharram", "Safar", "Rabiʻ I", "Rabiʻ II", "Jumada I", "Jumada II", "Rajab", "Shaʻban", "Ramadan", "Shawwal", "Dhuʻl-Qiʻdah", "Dhuʻl-Hijjah"];
    for (let t = Date.UTC(1700, 0, 1); t < Date.UTC(2000, 0, 1); t += 37 * 86_400_000) {
      const day = new Date(t), want = { y: day.getUTCFullYear(), m: day.getUTCMonth() + 1, d: day.getUTCDate() }, h = hebrew(t), i = islamic(t);
      // Node 22 has 1 Tishri a day late in 5462, 5560 and 5807 (hebcal.com has 5807 as here)
      if (![5461, 5462, 5559, 5560].includes(Number(h.year))) expect(on("hebrew", Number(h.year), h.month === "Adar" ? 6 : H.indexOf(h.month!) + 1, Number(h.day))).toEqual(want);
      expect(on("islamic", Number(i.year), I.indexOf(i.month!) + 1, Number(i.day))).toEqual(want);
    }
  });
  it("sort and count ages with the rest", () => {
    expect([read("3 Tishri 5610").sort, read("18 Brumaire 8").sort]).toEqual([18490919, 17991109]);
    expect(ageAt(read("3 Tishri 5610"), read("20 Sep 1899"))).toBe("50");
  });
});

describe("months in other languages", () => {
  it("are read back as they are shown, in every language", () => {
    expect(monthLanguages().length).toBeGreaterThan(40);
    const wrong: string[] = [];
    for (const lang of monthLanguages()) for (const f of ["short", "long", "monthLong"] as const) {
      setMonthNames(lang); setDateFormat(f);
      for (let m = 1; m <= 12; m++) for (const start of [{ y: 1850, m }, { y: 1850, m, d: 12 }]) {
        const text = dateText({ mod: "exact", start, text: "", sort: 0 }), back = parseDateInput(text).value;
        if (JSON.stringify(back?.start) !== JSON.stringify(start)) wrong.push(`${lang} ${f}: ${text} -> ${back && back.text}`);
      }
    }
    expect(wrong).toEqual([]);
  });
  it("look as people write them", () => {
    setMonthNames("nb"); expect(dateText(read("abt 12 Oct 1850"))).toBe("abt. 12. okt 1850");
    setDateFormat("long"); setMonthNames("ru"); expect([dateText(read("12 Mar 1850")), dateText(read("Mar 1850"))]).toEqual(["12 марта 1850", "март 1850"]);
    setDateFormat("dotted"); expect(dateText(read("12 Mar 1850"))).toBe("12.03.1850");
  });
});
