import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const lines = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8").split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#") && !/^ {4}(build|image):/.test(l));
it("the ready-made image is started in the same way as one built here", () => {
  expect(lines("docker/compose.yaml")).toEqual(lines("compose.yaml"));
});
it("the short example in the README says nothing else than the whole file", () => {
  const short = /```yaml\r?\n([\s\S]*?)```/.exec(readFileSync(new URL("../../../README.md", import.meta.url), "utf8"))![1]!.split(/\r?\n/).filter((l) => l.trim());
  const whole = readFileSync(new URL("../../../docker/compose.yaml", import.meta.url), "utf8").replace("${ATAVUS_VERSION:-latest}", "latest").replace("${ATAVUS_PORT:-5181}", "5181").split(/\r?\n/);
  expect(short.filter((l) => !/^ {6}TZ:/.test(l) && !whole.includes(l))).toEqual([]);
});
