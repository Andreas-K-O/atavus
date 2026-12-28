// Tags on people, on the made-up example family.
import { describe, expect, it } from "vitest";
import { applyOps, buildIndex, exampleTree, hasPrivate, hideLiving, peopleRows, runCommand, tagList, type EditCommand, type Tree } from "./index";

const run = (t: Tree, c: EditCommand) => {
  const all = () => JSON.stringify([...t.persons].sort(([a], [b]) => (a < b ? -1 : 1))), before = all(), ch = runCommand(t, buildIndex(t), c);
  applyOps(t, ch.ops); applyOps(t, ch.ops, "undo");
  expect(all()).toBe(before);
  applyOps(t, ch.ops);
  return ch.label;
};
const tags = (t: Tree, id: string) => t.persons.get(id)!.tags;

describe("tags", () => {
  it("are put on and taken off one or many, spelled as they are already", () => {
    const t = exampleTree();
    expect(run(t, { cmd: "tags.change", personIds: ["p1", "p2"], add: [" Moved   away "] })).toBe("Tagged 2 people “Moved away”");
    run(t, { cmd: "tags.change", personIds: ["p2", "p11"], add: ["moved AWAY", "Ask"] });
    expect([tags(t, "p1"), tags(t, "p2"), tags(t, "p11")]).toEqual([["Moved away"], ["Ask", "Moved away"], ["Ask", "Moved away"]]);
    expect(tagList(t)).toEqual([{ name: "Ask", people: 2 }, { name: "Moved away", people: 3 }]);
    expect(run(t, { cmd: "tags.change", personIds: ["p1", "p2"], remove: ["moved away"] })).toMatch(/^Took “Moved away” off /);
    expect([tags(t, "p1"), tags(t, "p2")]).toEqual([undefined, ["Ask"]]);
    expect(peopleRows(t, buildIndex(t)).rows.find((r) => r.id === "p2")!.tags).toEqual(["Ask"]);
  });
  it("get another name, become one with another, and go away", () => {
    const t = exampleTree();
    run(t, { cmd: "tags.change", personIds: ["p1", "p2"], add: ["ask"] }); run(t, { cmd: "tags.change", personIds: ["p2"], add: ["Call"] });
    expect(run(t, { cmd: "tag.rename", tag: "ask", to: "Ask" })).toBe("Renamed the tag “ask” to “Ask”");
    expect(run(t, { cmd: "tag.rename", tag: "Ask", to: "call" })).toBe("Made the tag “Ask” one with “Call”");
    expect([tags(t, "p1"), tags(t, "p2")]).toEqual([["Call"], ["Call"]]);
    expect(run(t, { cmd: "tag.rename", tag: "Call", to: null })).toBe("Took the tag “Call” off 2 people");
    expect(tagList(t)).toEqual([]);
  });
  it("say what is wrong", () => {
    const t = exampleTree(), no = (c: EditCommand) => expect(() => runCommand(t, buildIndex(t), c));
    no({ cmd: "tags.change", personIds: ["p1"], add: ["  "] }).toThrow("name");
    no({ cmd: "tags.change", personIds: ["p1"], add: ["x".repeat(61)] }).toThrow("60");
    no({ cmd: "tags.change", personIds: ["nobody"], add: ["Ask"] }).toThrow("no longer");
    no({ cmd: "tags.change", personIds: [], add: ["Ask"] }).toThrow("Choose");
    no({ cmd: "tag.rename", tag: "Ask", to: "x" }).toThrow("no longer");
  });
  it("come together when two people are merged, and are not for who can only look", () => {
    const t = exampleTree();
    run(t, { cmd: "tags.change", personIds: ["p11"], add: ["Ask"] });
    expect(hasPrivate(t)).toBe(true);
    const two = exampleTree();
    two.persons.get("p9")!.tags = ["Ask", "Call"]; two.persons.get("p7")!.tags = ["Call", "Write"];
    run(two, { cmd: "person.merge", keepId: "p9", mergeId: "p7" });
    expect(tags(two, "p9")).toEqual(["Ask", "Call", "Write"]);
    const seen = hideLiving(t, buildIndex(t), { showLiving: true }).tree;
    expect([JSON.stringify([...seen.persons]).includes("Ask"), tags(t, "p11")]).toEqual([false, ["Ask"]]);
  });
});
