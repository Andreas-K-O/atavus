// The program can be translated, and stays that way: these stop a new text
// that nobody could translate. What to do about each is in docs/LANGUAGES.md.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DETAIL_KINDS, eventLabel, inEnglish, keptWord, linkLabel, LINK_KINDS, NOTE_KINDS, PERSONAL_FACTS, REPOSITORY_KINDS, toKeep, buildIndex, buildProfile, dateText, emptyTree, fits, makeWriting, parseDateInput, pluralForms, say, sayYear, setPack, soundPack, t, tn, msg , asEnglish } from "@atavus/model";
import { buildServer } from "../server";
import { Trees } from "../trees";
import { forReader, writeAs } from "../writing";
import { allTexts, LANGUAGES, packFiles, readNotYet, readProject, readTexts, TEMPLATE, template, upToDate } from "./collect";
import { askedLanguage, packFrom, Packs } from "./packs";
import { keyOf, mergePo, readPo, writePo, type Entry } from "./po";

const wrong = (code: string) => readTexts(`import { t, tn, msg, say, rich } from "@atavus/model";\n${code}`, "x.tsx").wrong.map((w) => w.text);
const raw = (code: string) => readTexts(`import { t, tn, msg, say, rich } from "@atavus/model";\n${code}`, "x.tsx").raw.map((w) => w.text);

describe("the texts of the program", () => {
  const project = readProject(), { texts, wrong: twice } = allTexts(project), notYet = readNotYet();

  it("can be translated, all that are new", () => {
    const more = [...project].filter(([file, f]) => f.raw.length > (notYet[file] ?? 0)).map(([file, f]) => `${file} has ${f.raw.length} texts that can't be translated, and may have ${notYet[file] ?? 0}. Use t(), tn() or msg() (docs/LANGUAGES.md). Among these:\n${f.raw.map((r) => `  ${r.line}: ${r.text.slice(0, 100)}`).join("\n")}`);
    expect(more.join("\n\n")).toBe("");
  });
  it("are written so that other languages can say them", () => {
    expect([...twice, ...[...project].flatMap(([file, f]) => f.wrong.map((w) => `${file}:${w.line}  ${w.text}`))].join("\n")).toBe("");
  });
  it("are all in the list for translators, and the languages follow it", () => {
    const say = "languages/ is not up to date with the code. Run: pnpm texts";
    expect(readFileSync(TEMPLATE, "utf8").replaceAll("\r\n", "\n") === template(texts), say).toBe(true);
    for (const f of packFiles()) { const text = readFileSync(join(LANGUAGES, f), "utf8").replaceAll("\r\n", "\n"); expect(text === writePo(upToDate(readPo(text), texts)), `${f}: ${say}`).toBe(true); }
    for (const [file, n] of Object.entries(notYet)) expect(project.get(file)?.raw.length ?? 0, `${file} in not-yet.json: ${say}`).toBe(n);
  });
  it("have translations that leave nothing out", () => {
    for (const f of packFiles()) {
      const po = readPo(readFileSync(join(LANGUAGES, f), "utf8")), bad = po.entries.filter((e) => !e.again && e.to.some(Boolean) && !fits(e.id, e.plural === undefined ? e.to[0]! : e.to, e.plural));
      expect(bad.map((e) => `${f}: “${e.id}” → “${e.to.join("” “")}”`)).toEqual([]);
      expect(po.head.Language, f).toBe(f.replace(/\.po$/, ""));
    }
  });
});

describe("each language", () => {
  const files = packFiles().map((f) => ({ code: f.replace(/\.po$/, ""), entries: readPo(readFileSync(join(LANGUAGES, f), "utf8")).entries.filter((e) => e.context !== "words to search by") }));
  /** Those with a word of their own in them, without what the program fills in. */
  const those = (code: string, is: (to: string, id: string) => boolean) => files.filter((f) => f.code === code || code === "").flatMap((f) => f.entries.flatMap((e) => e.to.filter((x) => x && is(x.replace(/\{\w+\}/g, "#"), e.id)).map((x) => `${f.code}: ${x}`)));
  const word = (list: string) => new RegExp(`(?<![\\p{L}:])(?:${list})(?!\\p{L})`, "iu");
  it("speaks to people in one way", () => {
    // German says Sie, French vous, Dutch je, Spanish tú, Portuguese você, Italian tu
    const never: Record<string, string> = { de: "du|dich|dir|dein|deine|deinen|deiner|deinem|füge|wähle|gib|klicke|öffne|speichere", nl: "u|uw", fr: "tu|toi|ton|tes", es: "usted|ustedes|vosotros|haga|elija", "pt-BR": "teu|tua|ficheiro|ecrã", it: "vostro|vostra|vostri|vostre", sv: "ni|er|ert|era" };
    for (const [code, words] of Object.entries(never)) { const re = word(words); expect(those(code, (x) => re.test(x))).toEqual([]); }
  });
  it("has one word for what comes back everywhere", () => {
    const always: [RegExp, Record<string, string>][] = [
      [/\bfacts?\b/i, { nb: "opplysning", sv: "uppgift", da: "oplysning", de: "angabe", nl: "gegeven", fr: "fait", es: "dato", "pt-BR": "fato", it: "fatt" }],
      [/\bhome person\b/i, { nb: "hovedperson", sv: "huvudperson", da: "hovedperson", de: "hauptperson", nl: "hoofdperso", fr: "principale", es: "principal", "pt-BR": "principal", it: "principale" }],
    ];
    for (const [en, words] of always) for (const [code, w] of Object.entries(words)) expect(those(code, (x, id) => en.test(id.replace(/\{\w+\}/g, "#")) && !x.toLowerCase().includes(w))).toEqual([]);
  });
  it("writes … and ’ as the others do", () => {
    expect(those("", (x) => /\p{L} …$/u.test(x) || /\p{L}'\p{L}/u.test(x))).toEqual([]);
  });
});

describe("what stops a text", () => {
  it("sees what can't be translated", () => {
    expect(raw('const A = () => <p title="Close it">Hello there <b>{x}</b></p>;')).toEqual(["Close it", "Hello there"]);
    expect(raw('function f() { throw new Error("That person is gone."); }')).toEqual(["That person is gone."]);
    expect(raw("const f = (n) => `${n} people in the tree`;")).toEqual(["… people in the tree"]);
    expect(raw('const A = () => <p className="muted small" onClick={() => go("tree-settings")}>{x === "Some Name" && t("Yes")}</p>;')).toEqual([]);
    expect(raw('const BIOGRAPHY = "Biography of them"; // not shown')).toEqual([]);
  });
  it("sees what would not work", () => {
    expect(wrong("const f = (x) => t(x);")[0]).toMatch(/written out/);
    expect(wrong('const LABEL = t("Lists");')[0]).toMatch(/runs once/);
    expect(wrong('const f = (n) => (n === 1 ? t("child") : t("children"));')[0]).toMatch(/One or many/);
    expect(wrong('const f = (n) => `${t("Added")} by someone ${n}`;')[0]).toMatch(/glued/);
    expect(wrong("const f = (name) => `${name}'s`;")[0]).toMatch(/glued/);
    expect(wrong('const f = () => t("Hello {name}");')[0]).toMatch(/nothing is given/);
    expect(wrong('const f = () => t("Hello {name}", { nam: 1 });')[0]).toMatch(/nothing is given/);
    expect(wrong('const f = () => t(" and ");')[0]).toMatch(/begins or ends/);
    expect(wrong('const L = msg("Lists"); const f = (name, n) => [say(L), t("Hello {name}", { name }), tn(n, "{n} child", "{n} children")];')).toEqual([]);
  });
});

describe("a language file", () => {
  const texts: Entry[] = [{ id: "Lists", to: [] }, { id: "Title", context: "nobility", to: [] }, { id: "{n} child", plural: "{n} children", to: [] }, { id: 'Say "yes"\nor\\no', to: [] }];
  it("is read as it was written", () => {
    const po = { head: { Language: "nb" }, entries: texts.map((e, i) => ({ ...e, to: e.plural ? ["ett", "{n} to"] : [`x${i} "\n\\`], where: ["a.ts"], notes: ["hm"] })), old: [{ id: "Gone", to: ["Borte"] }] };
    expect(readPo(writePo(po))).toEqual(po);
    expect(readPo(writePo(po).replaceAll("\n", "\r\n"))).toEqual(po);
    expect(() => readPo("<html>\nno")).toThrow(/Not a language file/);
  });
  it("keeps what was translated when the program changes", () => {
    const po = { head: {}, entries: [{ id: "Open the list of people", to: ["Åpne personlista"] }, { id: "Lists", to: ["Lister"] }, { id: "Away", to: ["Bort"] }], old: [] };
    const now = mergePo(po, [{ id: "Lists", to: [] }, { id: "Open the big list of people", to: [] }, { id: "New", to: [] }], 2);
    expect(now.entries).toEqual([{ id: "Lists", to: ["Lister"] }, { id: "Open the big list of people", to: ["Åpne personlista"], again: true, was: "Open the list of people" }, { id: "New", to: [""] }]);
    expect(now.old.map(keyOf)).toContain("Away");
    // it comes back when the text does
    expect(mergePo(now, [{ id: "Away", to: [] }], 2).entries[0]!.to).toEqual(["Bort"]);
    // and what is to be looked at isn't shown until it has been
    expect(Object.keys(packFrom(writePo({ ...now, head: { Language: "nb" } }), "nb.po").texts)).toEqual(["Lists"]);
  });
  it("leaves out a line that would leave something out", () => {
    const p = soundPack({ code: "nb", name: "", texts: { "Hello {name}": "Hei", "See <a>it</a>": "Se <a>det</a>", "{n} child": ["ett barn", "{n} barn"], "{n} in {place}": ["{n}", "{n} i {place}"] } });
    expect(Object.keys(p.texts)).toEqual(["See <a>it</a>", "{n} child"]);
  });
  it("names its language", () => {
    expect(packFrom('msgid ""\nmsgstr "Language: pt_BR\\n"\n', "x.po").code).toBe("pt-BR");
    expect(() => packFrom('msgid ""\nmsgstr "Language: not a code\\n"\n', "x.po")).toThrow(/code of a language/);
  });
});

describe("words", () => {
  afterAll(() => setPack(undefined));
  it("are English without a pack, and where it has nothing", () => {
    expect([t("Hello {name}", { name: "Ada" }), tn(1, "{n} child", "{n} children"), tn(3, "{n} child", "{n} children"), t("Title", undefined, "nobility"), say(msg("Title", "nobility"))]).toEqual(["Hello Ada", "1 child", "3 children", "Title", "Title"]);
  });
  it("come from the pack, with its own forms and numbers", () => {
    setPack({ code: "pl", name: "", texts: { "{n} child": ["{n} dziecko", "{n} dzieci (few)", "{n} dzieci"], "Hello {name}": "Cześć {name}", "nobility\u0004Title": "Tytuł" } });
    expect(pluralForms("pl")).toEqual(["one", "few", "many"]);
    expect([1, 3, 5, 22].map((n) => tn(n, "{n} child", "{n} children"))).toEqual(["1 dziecko", "3 dzieci (few)", "5 dzieci", "22 dzieci (few)"]);
    expect([t("Hello {name}", { name: "{name}" }), say(msg("Title", "nobility")), t("Title"), t("Not there")]).toEqual(["Cześć {name}", "Tytuł", "Title", "Not there"]);
  });
  it("are in the dates too, and those can be typed as they are shown", () => {
    setPack({ code: "nb", name: "", texts: { "abt. {date}": "ca. {date}", "bet. {from} and {to}": "mellom {from} og {to}", "bet. {years}": "mellom {years}" } });
    for (const s of ["abt. 12 May 1850", "bet. 3 Dec 1850 and 1860"]) {
      const d = parseDateInput(s).value!, shown = dateText(d);
      expect(shown).toBe(s.startsWith("abt") ? "ca. 12. mai 1850" : "mellom 3. des 1850 og 1860");
      expect(dateText(parseDateInput(shown).value)).toBe(shown);
    }
    expect(["abt. 1850", "bet. 1850–1860", "1850", "from the church book"].map(sayYear)).toEqual(["ca. 1850", "mellom 1850–1860", "1850", "from the church book"]);
  });
});

describe("words that are offered and kept in the tree", () => {
  afterEach(() => setPack(undefined));
  const nb = () => new Packs().get("nb")!, lists = { PERSONAL_FACTS, DETAIL_KINDS, NOTE_KINDS, REPOSITORY_KINDS, LINK_KINDS };
  it("are shown in the reader's language and kept in English; what is typed otherwise stays as it is", () => {
    setPack(nb());
    expect([keptWord("Hobbies"), keptWord("Transcript"), keptWord("Neighbour"), keptWord("Milk round")]).toEqual(["Hobbyer", "Avskrift", "Nabo", "Milk round"]);
    expect([toKeep(LINK_KINDS, "Nabo"), toKeep(LINK_KINDS, "Neighbour"), toKeep(LINK_KINDS, "Nabo "), toKeep(LINK_KINDS, "nabokone")]).toEqual(["Neighbour", "Neighbour", "Nabo ", "nabokone"]);
    expect([linkLabel({ relation: "Employer", of: true }), linkLabel({ relation: "Neighbour", of: true }), eventLabel({ type: "custom", customType: "Hobbies" })]).toEqual(["Arbeidsgiver til", "Nabo", "Hobbyer"]);
    setPack(undefined);
    expect([linkLabel({ relation: "Employer", of: true }), toKeep(LINK_KINDS, "Friend "), eventLabel({ type: "custom", customType: "Hobbies" })]).toEqual(["Employer of", "Friend ", "Hobbies"]);
  });
  it("come back as they were in every language", () => {
    const packs = new Packs();
    for (const { code } of packs.all().list) {
      setPack(packs.get(code));
      for (const [name, list] of Object.entries(lists)) expect(list.map((m) => toKeep(list, say(m))), `${name} in ${code}: two of them are called the same`).toEqual(list.map(inEnglish));
    }
  });
});

describe("the server", () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "atavus-lang-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name: string, language: string, more: string) => writeFileSync(join(dir, name), `msgid ""\nmsgstr ""\n"Language: ${language}\\n"\n\n${more}\n`);

  it("takes languages people put in the folder, at once, and says which can't be used", () => {
    const packs = new Packs(dir);
    expect(packs.get("eo")).toBeUndefined();
    file("eo.po", "eo", 'msgid "Birth"\nmsgstr "Naskiĝo"');
    writeFileSync(join(dir, "broken.po"), "what is this");
    const { list, problems } = packs.all();
    expect(list.find((l) => l.code === "eo")).toMatchObject({ own: true });
    expect(problems.map((p) => p.file)).toEqual(["broken.po"]);
    expect(packs.get("eo")!.texts.Birth).toBe("Naskiĝo");
    expect([packs.get("__proto__"), packs.get("../x"), packs.get(undefined)]).toEqual([undefined, undefined, undefined]);
  });
  it("answers each in their own language, at the same time", async () => {
    file("eo.po", "eo", 'msgid "Birth"\nmsgstr "Naskiĝo"\n\nmsgid "abt. {date}"\nmsgstr "ĉ. {date}"');
    const trees = new Trees({ folder: join(dir, "trees") }), server = await buildServer(trees, { languages: dir }), id = await trees.createExample();
    const get = (url: string, cookie?: string) => server.inject({ url, headers: cookie ? { cookie } : {} });
    try {
      expect((await get("/api/languages")).json().list.map((l: { code: string }) => l.code)).toContain("eo");
      expect([(await get("/api/languages/eo")).json().texts.Birth, (await get("/api/languages/xx")).statusCode]).toEqual(["Naskiĝo", 404]);
    } finally { await server.close(); await trees.close(); }
    expect(id).toBeTruthy();
    const w = makeWriting("short", ""), as = (cookie?: string) => forReader(w, { headers: { cookie } } as never), birth = msg("Birth");
    const said = await Promise.all(["atavus-language=eo", undefined, "a=b; atavus-language=eo; c=d", "atavus-language=zz"].map((c) => writeAs(as(c), async () => { await new Promise((r) => setTimeout(r, 5)); return `${say(birth)} ${asEnglish(() => say(birth))} ${dateText(parseDateInput("abt. 1850").value)}`; })));
    expect(said).toEqual(["Naskiĝo Birth ĉ. 1850", "Birth Birth abt. 1850", "Naskiĝo Birth ĉ. 1850", "Birth Birth abt. 1850"]);
    expect(as("atavus-language=eo")).toBe(as("atavus-language=eo"));
    expect([askedLanguage("xatavus-language=eo"), askedLanguage("atavus-language=<b>")]).toEqual([undefined, undefined]);
  });
  it("keeps what people wrote as it is", () => {
    setPack({ code: "nb", name: "", texts: { Birth: "Fødsel" } });
    const tree = emptyTree("x"), person = { id: "p", names: [{ given: "Ada", surnames: [] }], sex: "F" as const, eventRefs: [{ eventId: "e", role: "primary" as const }], mediaRefs: [], noteIds: [], citationIds: [] };
    tree.persons.set("p", person as never);
    tree.events.set("e", { id: "e", type: "custom", customType: "Birth stone", citationIds: [], noteIds: [], mediaRefs: [], attributes: [] } as never);
    expect(buildProfile(tree, buildIndex(tree), "p")!.events[0]!.label).toBe("Birth stone");
    setPack(undefined);
  });
});
