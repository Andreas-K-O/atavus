import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setPack, t } from "@atavus/model";
import { afterEach, expect, it } from "vitest";
import { speak } from "./words";

const COME_WITH = fileURLToPath(new URL("../../../languages", import.meta.url));
afterEach(() => setPack(undefined));

it("asks in the language of the computer, or the one chosen in the program", () => {
  const say = (...wanted: string[]) => { const code = speak(COME_WITH, wanted); return [code, t("Look again")]; };
  for (const l of [["nb-NO"], ["nn-NO"], ["no"], ["xx-nonsense", "nb"], ["fi-FI", "nb-NO"]]) expect(say(...l), l.join()).toEqual(["nb", "Se etter igjen"]);
  for (const l of [["en-US", "nb-NO"], ["fi-FI"], []]) expect(say(...l), l.join()).toEqual(["en", "Look again"]);
  expect(say("pt-PT")[0]).toBe("pt-BR"); expect(say("de", "nb-NO")[0]).toBe("de");
});
it("starts in English when the files are gone or spoilt", () => {
  const dir = mkdtempSync(join(tmpdir(), "atavus-words-"));
  try {
    expect(speak(join(dir, "none"), ["nb"])).toBe("en");
    writeFileSync(join(dir, "nb.po"), "<html>"); expect(speak(dir, ["nb"])).toBe("en"); expect(t("Move")).toBe("Move");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
