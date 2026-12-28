// pnpm texts: brings languages/ up to date with the code. pnpm texts de: starts German, or says how far it is.
// --start counts what can't be translated from the beginning.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { allTexts, LANGUAGES, newLanguage, packFiles, progress, readNotYet, readProject, update } from "./collect";
import { readPo } from "./po";

const asked = process.argv.slice(2).find((a) => !a.startsWith("-"));
const said = update(process.argv.includes("--start")), left = Object.values(readNotYet()).reduce((a, b) => a + b, 0), { texts } = allTexts(readProject());
if (asked) try {
  const { code, text } = newLanguage(asked, texts), file = join(LANGUAGES, `${code}.po`);
  if (!existsSync(file)) { writeFileSync(file, text); console.log(`Made languages/${code}.po. Open it in Poedit or a text editor; how to go about it is in docs/LANGUAGES.md.`); }
} catch (e) { said.push((e as Error).message); }
console.log(`${texts.length} texts can be translated, ${left} not yet.`);
for (const f of packFiles()) { const p = progress(readPo(readFileSync(join(LANGUAGES, f), "utf8"))); console.log(`${f.padEnd(9)} ${p.done} done${p.again ? `, ${p.again} to look at again` : ""}${p.left ? `, ${p.left} left` : ""}`); }
if (said.length) { console.error(`\n${said.join("\n")}`); process.exitCode = 1; }
