// What languages that aren't here yet will need: their own forms of numbers,
// whatever order a file has them in, and being found by what a browser asks for.

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { bestLanguage, eitherOf, LANGUAGES as KNOWN, listOf, pluralForms, setPack, tn } from "@atavus/model";
import { allTexts, newLanguage, packFiles, progress, readProject, upToDate } from "./collect";
import { packFrom } from "./packs";
import { formsLine, inOrder, saidForms } from "./plurals";
import { readPo } from "./po";

afterEach(() => setPack(undefined));

describe("numbers", () => {
  it("have a line for their forms in every language there may be a file for", () => {
    for (const code of [...KNOWN.filter((c) => c !== "en"), "eu", "cy", "be", "bs", "pt-BR", "pt-PT", "zh-TW", "nn", "fo"]) {
      const line = formsLine(code);
      expect(line, code).toBeDefined();
      expect(saidForms(line)!.count, code).toBe(pluralForms(code).length);
      expect(inOrder(code, line)(pluralForms(code)), code).toEqual(pluralForms(code));
    }
  });
  it("are put in order when a file has them in another", () => {
    // Latvian: the computer begins with the one for 0, this file with the one for 1
    const po = (line: string) => `msgid ""\nmsgstr "Language: lv\\n"\n"Plural-Forms: ${line}\\n"\n\nmsgid "{n} child"\nmsgid_plural "{n} children"\nmsgstr[0] "{n} bērns"\nmsgstr[1] "{n} bērni"\nmsgstr[2] "{n} bērnu"\n`;
    setPack(packFrom(po("nplurals=3; plural=(n%10==1 && n%100!=11 ? 0 : n%10==0 || (n%100>=11 && n%100<=19) ? 2 : 1);"), "lv.po"));
    expect([1, 21, 2, 0, 11].map((n) => tn(n, "{n} child", "{n} children"))).toEqual(["1 bērns", "21 bērns", "2 bērni", "0 bērnu", "11 bērnu"]);
  });
  it("are read, never run", () => {
    expect(saidForms("nplurals=2; plural=n != 1;")!.of(1)).toBe(0);
    expect(saidForms("nplurals=3; plural=n==1 ? 0 : n%10>=2 && n%10<=4 && (n%100<10 || n%100>=20) ? 1 : 2;")!.of(23)).toBe(1);
    for (const bad of [undefined, "nplurals=INTEGER; plural=EXPRESSION;", "nplurals=2; plural=process.exit(1);", "nplurals=2; plural=(n;", "nplurals=2; plural=n;", "nplurals=2; plural=n n;", "nplurals=2; plural=1/0;"]) expect(saidForms(bad), String(bad)).toBeUndefined();
  });
});

describe("a new language", () => {
  const { texts } = allTexts(readProject());
  it("begins with a file that has everything, and is up to date", () => {
    const { code, text } = newLanguage("pl", texts), po = readPo(text);
    expect([code, po.head.Language, po.head["Language-Name"], po.entries.length]).toEqual(["pl", "pl", "Polski", texts.length]);
    expect(po.entries.filter((e) => e.plural !== undefined).every((e) => e.to.length === 3)).toBe(true);
    expect(upToDate(po, texts).entries).toEqual(po.entries);
    expect(progress(po).done).toBe(0);
    expect(newLanguage("pt_br", texts).code).toBe("pt-BR");
    expect(() => newLanguage("not a code", texts)).toThrow(/code of a language/);
    expect(() => newLanguage("en", texts)).toThrow(/English/);
  });
  it("is a draft until the line that says so is taken away", () => {
    const { text } = newLanguage("pl", texts);
    expect(packFrom(text, "pl.po").draft).toBe(true);
    expect(packFrom(text.replace(/"X-Draft.*\n/, ""), "pl.po").draft).toBeUndefined();
  });
  it("isn't short of words it has no use for", () => {
    for (const f of packFiles()) { const p = progress(readPo(readFileSync(new URL(`../../../../languages/${f}`, import.meta.url), "utf8"))); expect(p.done + p.left + p.again).toBeLessThan(texts.length); }
  });
  it("joins names its own way", () => {
    const as = (code: string) => { setPack({ code, name: "", texts: {} }); return [listOf(["Ana", "Bo", "Inés"]), eitherOf(["1", "2"])]; };
    expect([as("es"), as("ja"), as("nb")]).toEqual([["Ana, Bo e Inés", "1 o 2"], ["Ana、Bo、Inés", "1または2"], ["Ana, Bo og Inés", "1 eller 2"]]);
    // one the computer doesn't know says it with its own texts
    setPack({ code: "tlh", name: "", texts: { "{names} and {last}": "{names} & {last}" } });
    expect(listOf(["Ana", "Bo", "Inés"])).toBe("Ana, Bo & Inés");
  });
});

describe("what a browser asks for", () => {
  it("is matched with what there is", () => {
    const there = ["nb", "de", "pt-BR", "zh-Hans", "fr-CA", "fr"];
    expect([["nb-NO", "en"], ["no"], ["nn-NO"], ["de-AT"], ["pt-PT"], ["fr-CA"], ["fr-BE"], ["zh-CN"], ["sv", "de"]].map((w) => bestLanguage(w, there))).toEqual(["nb", "nb", "nb", "de", "pt-BR", "fr-CA", "fr", "zh-Hans", "de"]);
    // English comes first, isn't there, or is written another way
    expect([["en-GB", "nb"], ["sv"], ["zh-TW"], [], ["?"]].map((w) => bestLanguage(w, there))).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});
