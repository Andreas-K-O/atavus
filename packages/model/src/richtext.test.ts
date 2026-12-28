import { describe, expect, it } from "vitest";
import { ageAt, noteHtml, type DateValue } from "./index";

const d = (mod: DateValue["mod"], y?: number, m?: number, day?: number): DateValue =>
  ({ mod, start: { y, m, d: day }, text: "", sort: 0 });

describe("ageAt", () => {
  it("counts whole years, and says when it is a guess", () => {
    expect(ageAt(d("exact", 1900, 6, 15), d("exact", 1950, 6, 14))).toBe("49");
    expect(ageAt(d("exact", 1900, 6, 15), d("exact", 1950, 6, 15))).toBe("50");
    expect(ageAt(d("exact", 1900, 6, 15), d("exact", 1900, 8, 1))).toBe("<1");
    expect(ageAt(d("about", 1900), d("exact", 1950, 1, 1))).toBe("abt. 50");
    expect(ageAt(d("exact", 1900), d("exact", 1950))).toBe("abt. 50");
  });
  it("gives up when it can't be told", () => {
    expect(ageAt(d("before", 1900), d("exact", 1950))).toBeUndefined();
    expect(ageAt(d("exact", 1950), d("exact", 1900))).toBeUndefined();
    expect(ageAt(undefined, d("exact", 1900))).toBeUndefined();
    expect(ageAt(d("exact", 1900), d("between", 1950))).toBeUndefined();
  });
});

describe("noteHtml", () => {
  it("keeps plain text as paragraphs and escapes it", () => {
    expect(noteHtml("Line one\nline two\n\nNext <para> & more")).toBe("<p>Line one<br>line two</p><p>Next &lt;para&gt; &amp; more</p>");
  });
  it("keeps simple formatting and drops attributes", () => {
    expect(noteHtml('<p class="x" style="color:red">Hei <strong onclick="evil()">du</strong> &aring;</p><font face="A">ok</font>'))
      .toBe("<p>Hei <strong>du</strong> &aring;</p>ok");
  });
  it("removes scripts and other active content", () => {
    const out = noteHtml('<p>a</p><script>alert(1)</script><style>p{}</style><img src=x onerror=alert(1)><iframe src="x"></iframe><p>b</p>');
    expect(out).toBe("<p>a</p><p>b</p>");
  });
  it("only keeps web and mail links", () => {
    expect(noteHtml('<p><a href="https://example.org/?a=1&amp;b=2">ok</a> <a href="javascript:alert(1)">no</a> <a href=\'mailto:x@example.org\'>m</a></p>'))
      .toBe('<p><a href="https://example.org/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">ok</a> <a>no</a> <a href="mailto:x@example.org" target="_blank" rel="noopener noreferrer">m</a></p>');
  });
  it("handles attribute values containing >", () => {
    expect(noteHtml('<p title="a>b">x</p>')).toBe("<p>x</p>");
  });
  it("turns bare web addresses into links, but not inside links", () => {
    expect(noteHtml("See https://example.org/a?b=1&c=2.")).toBe('<p>See <a href="https://example.org/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">https://example.org/a?b=1&amp;c=2</a>.</p>');
    expect(noteHtml('<p><a href="https://x.org">https://x.org</a> and http://y.org</p>'))
      .toBe('<p><a href="https://x.org" target="_blank" rel="noopener noreferrer">https://x.org</a> and <a href="http://y.org" target="_blank" rel="noopener noreferrer">http://y.org</a></p>');
  });
  it("escapes a stray < in HTML text", () => {
    expect(noteHtml("<p>3 < 4</p>")).toBe("<p>3 &lt; 4</p>");
  });
});
