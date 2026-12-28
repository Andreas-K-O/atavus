// The texts of the program's own windows, from the same files as those of the
// rest (languages/*.po, docs/LANGUAGES.md): in the language of the computer,
// until one is chosen in the program.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bestLanguage, setPack } from "@atavus/model";
import { packFrom } from "../../api/src/languages/packs";

/** The first of these languages that there is a file for; English when there is none. */
export function speak(folder: string, wanted: readonly string[]): string {
  let code: string | undefined;
  try {
    code = bestLanguage(wanted, readdirSync(folder).filter((f) => f.endsWith(".po")).map((f) => f.slice(0, -3)));
    setPack(code ? packFrom(readFileSync(join(folder, `${code}.po`), "utf8"), `${code}.po`) : undefined);
  } catch { code = undefined; setPack(undefined); }
  return code ?? "en";
}
