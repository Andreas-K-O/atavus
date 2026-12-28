// Cuts a long text into pages, for the family book. Tested on
// books of up to 1,047 pages.
//
// The browser lays the text out once, in columns as big as a page. What landed
// in each column is then moved into a box of its own, one per page. So the page
// of everything is known before printing (contents, index), the preview is what
// is printed, and the print does not depend on a second layout that agrees:
// letting the printer break the pages went wrong at other display scales.
//
// The text needs these styles while it is measured:
//   book      width and height of the text on a page (1 mm lower, to spare),
//             columns: <width> auto; column-gap: <gap>; column-fill: auto
//   chapters  break-before: column
//   thead     break-inside: avoid (then it is repeated, as in print)
// and lines of an index must be elements of their own, not lines in a paragraph.
// The book is in a frame, whose elements are not this window's: they are known
// by nodeType and tag, never by instanceof.

/** Moved in one piece when it is all on one page. */
const WHOLE = ".onepage, .shots, .portrait, .entry, tr, header, footer, figure, svg, img, h1, h2, h3, hr, br, .index div";
/** Spaces between tags; a line with only a hard space does take up room. */
const NOTHING = /^[ \t\r\n\f]*$/;

const isElement = (n: Node): n is Element => n.nodeType === 1;

interface Move { n: ChildNode; page: number; /** Not laid out: goes where the one before it went. */ near?: true; /** Where a text goes on to the next page. */ cuts?: number[] }
interface Page { text: HTMLElement; clones: Map<Element, Element> }

/** book: its children are the chapters. gap: between the columns, in pixels. makePage: the box for the text of page i (from 0), in the chapter that page is in. */
export function cutPages(book: HTMLElement, gap: number, makePage: (i: number, chapter: Element) => HTMLElement): HTMLElement[] {
  const r0 = book.getBoundingClientRect(), step = r0.width + gap, pageOf = (r: DOMRect) => Math.max(0, Math.floor((r.left - r0.left + 1) / step));
  const doc = book.ownerDocument, moves: Move[] = [], range = doc.createRange();
  for (const l of book.querySelectorAll("ol")) [...l.children].forEach((li, i) => { (li as HTMLLIElement).value = i + 1; });

  // first look, without changing anything: one layout is enough
  const widths = new Map([...book.querySelectorAll("table")].map((t) => [t as Element, [...(t.rows[0]?.cells ?? [])].map((c) => c.getBoundingClientRect().width)]));
  const charPage = (n: Text, i: number) => { range.setStart(n, i); range.setEnd(n, i + 1); const r = range.getClientRects(); return r.length ? pageOf(r[r.length - 1]!) : -1; };
  const lookText = (n: Text) => {
    if (NOTHING.test(n.data)) { if (n.data && n.parentElement!.closest("p, li, td, h1, h2, h3")) moves.push({ n, page: 0, near: true }); return; }
    range.selectNodeContents(n);
    const rs = range.getClientRects();
    if (!rs.length) return;
    const from = pageOf(rs[0]!), to = pageOf(rs[rs.length - 1]!), cuts: number[] = [];
    for (let p = from + 1, lo = 0; p <= to; p++) {
      let hi = n.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        let k = mid, q = -1;
        while (k < n.length && (q = charPage(n, k)) < 0) k++;
        if (q >= 0 && q < p) lo = k + 1; else hi = mid;
      }
      cuts.push(lo);
    }
    moves.push({ n, page: from, cuts });
  };
  const look = (n: ChildNode) => {
    if (n.nodeType === 3) { lookText(n as Text); return; }
    if (!isElement(n) || n.matches("thead, colgroup")) return;
    if (n.matches(WHOLE)) {
      const rs = n.getClientRects();
      if (!rs.length) { moves.push({ n, page: 0, near: true }); return; }
      const page = pageOf(rs[0]!);
      if (page === pageOf(rs[rs.length - 1]!) || !n.childNodes.length) { moves.push({ n, page }); return; }
    }
    for (const c of n.childNodes) look(c);
  };
  const chapters = [...book.children].map((c) => { look(c); return { c, page: pageOf(c.getClientRects()[0]!) }; });
  const count = Math.round((book.scrollWidth + gap) / step);

  // then move
  const pages: Page[] = [], done = new Set<Element>(), parents = new Map<Element, Element>();
  for (let i = 0, k = 0; i < count; i++) { while (chapters[k + 1] && chapters[k + 1]!.page <= i) k++; pages.push({ text: makePage(i, chapters[k]!.c), clones: new Map() }); }
  for (const m of moves) for (let e = m.n.parentElement!; e !== book && !parents.has(e); e = e.parentElement!) parents.set(e, e.parentElement!);
  /** An element's part on a page, made with everything around it when it is not there yet. */
  const partOf = (e: Element, p: number): Element => {
    const { text, clones } = pages[p]!;
    if (e === book) return text;
    const had = clones.get(e);
    if (had) return had;
    const up = partOf(parents.get(e)!, p), made = clones.get(e); // a row brings its cells
    if (made) return made;
    const c = e.cloneNode(false) as HTMLElement;
    clones.set(e, c);
    if (done.has(e)) { c.removeAttribute("id"); c.classList.add("cont"); }
    done.add(e);
    if (e.tagName === "TABLE") {
      // each part would get columns of its own widths
      const g = doc.createElement("colgroup"), head = (e as HTMLTableElement).tHead;
      for (const w of widths.get(e)!) { const col = doc.createElement("col"); col.style.width = `${w}px`; g.append(col); }
      c.style.tableLayout = "fixed";
      c.append(g);
      if (head) c.append(head.cloneNode(true));
    }
    if (e.tagName === "TR") for (const td of (e as HTMLTableRowElement).cells) { const x = td.cloneNode(false) as Element; clones.set(td, x); parents.set(td, e); c.append(x); }
    up.append(c);
    return c;
  };
  let last = 0;
  for (const m of moves) {
    const parent = m.n.parentElement!;
    if (!m.near) last = m.page;
    if (!m.cuts?.length) { partOf(parent, last).append(m.n); continue; }
    const s = (m.n as Text).data, at = [0, ...m.cuts, s.length];
    for (let j = 0; j + 1 < at.length; j++) if (at[j + 1]! > at[j]!) { last = m.page + j; partOf(parent, last).append(s.slice(at[j], at[j + 1])); }
  }

  const starts = new Set(chapters.map((c) => c.page));
  pages.forEach(({ text }, i) => {
    // what opens a page has no space above it, unless a chapter starts there
    if (!starts.has(i)) for (let e = text.firstElementChild as HTMLElement | null; e; e = e.matches("table, .onepage, .shots, .portrait, .entry, header, figure, svg") ? null : (e.firstElementChild as HTMLElement | null)) e.style.marginTop = "0";
  });
  // columns within a page are filled in order, as they were measured, when evening them out makes them too long
  for (const { text } of pages) {
    const ix = text.querySelector<HTMLElement>(".index");
    if (ix && text.scrollHeight > text.clientHeight + 1) { ix.style.columnFill = "auto"; ix.style.height = `${text.getBoundingClientRect().bottom - ix.getBoundingClientRect().top}px`; }
  }
  return pages.map((p) => p.text);
}
