// Family books: what a chapter can be, and reading what was saved.
import { describe, expect, it } from "vitest";
import { bookPage, chartOnPage, inEnglish } from "@atavus/model";
import { CHAPTERS, chapterKind, MOST_TEXT, newBook, newChapter, readBook } from "./book";

describe("family books", () => {
  it("offers the reports and the charts about a person as chapters", () => {
    expect(CHAPTERS.map((k) => k.id)).toEqual(["cover", "contents", "sources", "index", "text", "photos", "portraits", "person-report", "family-sheet", "ancestor-report", "descendant-report", "statistics", "pedigree", "descendant-chart", "hourglass", "fan", "timeline"]);
    // the book has one list of sources and one index
    for (const k of CHAPTERS) if (inEnglish(k.group) === "People" && !k.people) expect(k.options.map((o) => o.id)).not.toEqual(expect.arrayContaining(["sources"]));
    expect(chapterKind("ancestor-report")!.options.some((o) => o.id === "index")).toBe(false);
  });

  it("starts with ancestors, descendants or nothing", () => {
    const b = newBook("ancestors", "p1", "Ola Example");
    expect([b.title, b.living, b.chapters.map((c) => c.kind)]).toEqual(["The ancestors of Ola Example", "names", ["cover", "contents", "fan", "ancestor-report", "sources", "index"]]);
    expect(b.chapters[3]).toMatchObject({ person: "p1", values: { generations: 5, children: 1, photos: 1 } });
    expect(newBook("descendants", "p1", "Ola and Kari").chapters.map((c) => c.kind)).toContain("descendant-report");
    expect(newBook("empty").chapters.map((c) => c.kind)).toEqual(["cover", "contents"]);
  });

  it("reads back what it saves, and drops what does not belong", () => {
    for (const start of ["ancestors", "descendants", "empty"] as const) { const b = newBook(start, "p1", "Ola"); expect(readBook(JSON.parse(JSON.stringify(b)))).toEqual(b); }
    const b = newBook("empty"), fan = newChapter("fan", "p1");
    const odd = { ...b, paper: "a0", living: "some", bound: "yes", extra: 1, chapters: [...b.chapters, { ...newChapter("cover") }, fan, fan, { id: "x", kind: "nothing" }, null, { id: "<b>", kind: "fan" }, { id: "y", kind: "fan", values: { up: 999 }, title: "T".repeat(500) }] };
    const got = readBook(odd)!;
    expect([got.paper, got.living, got.bound, "extra" in got]).toEqual(["a4", "names", false, false]);
    expect(got.chapters.map((c) => c.kind)).toEqual(["cover", "contents", "fan", "fan"]);
    expect([got.chapters[3]!.values.up, got.chapters[3]!.title!.length]).toEqual([5, 200]);
    for (const bad of [null, 1, "x", {}, { id: "../x", chapters: [] }, { id: "a", chapters: {} }]) expect(readBook(bad)).toBeUndefined();
  });

  it("keeps what was written and picked, made safe, and the same each time", () => {
    const b = newBook("empty"), text = newChapter("text", "p1"), photos = newChapter("photos"), people = newChapter("portraits", "p1");
    expect([text.html, text.photos, people.people, photos.values.per]).toEqual(["", [], ["p1"], 2]);
    text.html = '<h3>Æ &amp; 5 &lt; 6</h3><p onclick="x()">See https://example.com/a?b=1&amp;c=2.<script>x()</script></p><p>last';
    photos.photos = [{ id: "m1" }, { id: "m1", caption: "" }, { id: "m2", caption: "Us" }];
    people.people = ["p1", "p2", "p1"];
    b.chapters.push(text, photos, people);
    const got = readBook(b)!, [t, f, p] = got.chapters.slice(-3);
    expect(t!.html).toMatch(/^<h3>Æ &amp; 5 &lt; 6<\/h3><p>See <a href="https:\/\/example\.com\/a\?b=1&amp;c=2"[^>]*>.*<\/a>\.<\/p><p>last<\/p>$/);
    expect(f!.photos).toEqual(photos.photos);
    expect(p!.people).toEqual(["p1", "p2"]);
    expect(readBook(JSON.parse(JSON.stringify(got)))).toEqual(got);
    // a timeline can be of picked people, or of whom it is about
    const time = newChapter("timeline", "p1"), some = { ...newChapter("timeline", "p1"), people: ["p2", 3, "p2"] };
    expect(readBook({ ...b, chapters: [time, some] })!.chapters.map((c) => c.people)).toEqual([undefined, ["p2"]]);
    // odd things are left out, words are not cut
    photos.photos = [null, { id: 7 }, { id: "m1", caption: 5 }] as never;
    expect(readBook(b)!.chapters.at(-2)!.photos).toEqual([{ id: "m1" }]);
    text.html = "x".repeat(MOST_TEXT + 1);
    expect(readBook(b)).toBeUndefined();
  });

  it("lays a wide chart on its side, within the page", () => {
    const p = bookPage({ paper: "a4", bound: false }), wide = chartOnPage(p, 1000, 500), tall = chartOnPage(p, 500, 900);
    expect([wide.side, tall.side]).toEqual([true, false]);
    for (const [c, w, h] of [[wide, 1000, 500], [tall, 500, 900]] as const) { expect(w * c.scale).toBeLessThanOrEqual(c.w + 1e-9); expect(h * c.scale).toBeLessThan(c.h - 16); }
    const bound = bookPage({ paper: "a5", bound: true });
    expect(bound.inner).toBeGreaterThan(bound.outer);
  });
});
