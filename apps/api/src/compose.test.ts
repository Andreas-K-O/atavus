import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const lines = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8").split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#") && !/^ {4}(build|image):/.test(l));
it("the ready-made image is started in the same way as one built here", () => {
  expect(lines("docker/compose.yaml")).toEqual(lines("compose.yaml"));
});
