import { expect, it } from "vitest";
import { slower } from "./compare";

it("tells of what is clearly slower, not of a hair more or something new", () => {
  expect([slower(undefined, 9, 100), slower(10, 14, 100), slower(10, 16, 100), slower(10, 30, 1), slower(10, 5, 100)]).toEqual([false, false, true, false, false]);
});
