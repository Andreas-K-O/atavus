import { afterEach, describe, expect, it } from "vitest";
import { kinInWords } from "./kin-words";
import type { KinPart } from "./kinship";
import type { Sex } from "./tree";
import type { Pack } from "./words";
import { setPack } from "./writing";

afterEach(() => setPack(undefined));

describe("relatives in languages that tell more apart", () => {
  const sexes: Record<string, Sex> = { dad: "M", mum: "F", uncle: "M", aunt: "F", son: "M", girl: "F", cousin: "F", x: "U" }, IF = "kinship, if there is a word for it\u0004";
  const part = (up: number, down: number, way: string[]): KinPart => ({ up, down, half: false, wed: false, way, end: way.at(-1)! });
  const say = (p: KinPart) => kinInWords((id) => sexes[id] ?? "U", [p]);
  const pack = (texts: Record<string, string>): Pack => ({ code: "sv", name: "", texts });
  const general = { "kinship\u0004uncle": "onkel", "kinship\u0004aunt": "tant", "kinship\u0004grandson": "barnbarn", "kinship\u0004second cousin": "syssling" };
  it("use the word for just that one, and the general one when there is none", () => {
    const uncle = part(2, 1, ["dad", "grandpa", "uncle"]), aunt = part(2, 1, ["mum", "grandma", "aunt"]), grandson = part(0, 2, ["girl", "son"]), second = part(3, 3, ["dad", "a", "b", "c", "d", "cousin"]);
    setPack(pack(general));
    expect([uncle, aunt, grandson, second].map(say)).toEqual(["onkel", "tant", "barnbarn", "syssling"]);
    setPack(pack({ ...general, [`${IF}father's brother`]: "farbror", [`${IF}mother's sister`]: "moster", [`${IF}daughter's son`]: "dotterson", [`${IF}second cousin (a woman)`]: "Großcousine" }));
    expect([uncle, aunt, grandson, second].map(say)).toEqual(["farbror", "moster", "dotterson", "Großcousine"]);
    // whose brother isn't known: the general word
    expect(say(part(2, 1, ["x", "grandpa", "uncle"]))).toBe("onkel");
  });
});
