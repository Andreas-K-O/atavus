// The Docker image is made from what .dockerignore names, and nothing else.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (f: string) => readFileSync(join(import.meta.dirname, "../../..", f), "utf8").split(/\r?\n/).map((l) => l.trim());

it("everything the Dockerfile copies is let into the image", () => {
  const let_in = read(".dockerignore").filter((l) => l.startsWith("!")).map((l) => l.slice(1));
  const copied = read("Dockerfile").filter((l) => /^COPY (?!--from)/.test(l)).flatMap((l) => l.split(/\s+/).slice(1, -1)).filter((p) => !p.startsWith("--") && p !== ".");
  expect(copied.length).toBeGreaterThan(3);
  expect(copied.filter((p) => !let_in.some((d) => p === d || p.startsWith(`${d}/`)))).toEqual([]);
});
