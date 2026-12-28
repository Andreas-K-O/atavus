// The book in its frame: cut into sheets, with the page numbers of the contents
// and the index filled in.

import { t, BOOK_GAP } from "@atavus/model";
import { cutPages } from "./cut-pages";

export interface BookPages {
  count: number;
  /** The first page of each chapter, by its place in the book; one that is left out has none. */
  start: Map<number, number>;
  /** Pages where something did not fit. Should be none. */
  over: number[];
}

/** Rounds to get the numbers right: with them in place, lines can become longer and move others. */
const ROUNDS = 4;

export function paginate(doc: Document): BookPages {
  const text = doc.querySelector<HTMLElement>(".book");
  if (!text?.children.length) throw new Error(t("There is nothing in this book yet. Add a chapter, or choose whom its chapters are about."));
  const out = doc.createElement("div");
  out.className = "sheets";
  const make = (tag: string, look: string, words = "") => { const e = doc.createElement(tag); e.className = look; e.textContent = words; return e; };
  const cut = (book: HTMLElement) => {
    out.replaceChildren();
    let last: Element | undefined;
    // the sheets are put in when all is measured: the text is read first and moved after
    cutPages(book, BOOK_GAP, (i, chapter) => {
      const sheet = make("div", "sheet"), page = make("div", "text"), is = (chapter as HTMLElement).dataset;
      sheet.append(page);
      if (is.is !== "cover") {
        if (chapter === last) sheet.append(make("div", "edge head", is.title));
        sheet.append(make("div", "edge foot", String(i + 1)));
      }
      last = chapter;
      out.append(sheet);
      return page;
    });
  };
  const fill = (root: ParentNode, at: Map<string, number>) => {
    for (const e of root.querySelectorAll<HTMLElement>("[data-to]")) {
      const first = new Map<number, string>();
      for (const x of e.dataset.to!.split(" ")) { const n = at.get(x); if (n && !first.has(n)) first.set(n, x); }
      // each number leads to its page, in the PDF too
      e.replaceChildren(...[...first].sort(([a], [b]) => a - b).flatMap(([n, x], i) => { const a = doc.createElement("a"); a.href = `#${x}`; a.textContent = String(n); return i ? [", ", a] : [a]; }));
    }
  };
  const read = () => new Map([...out.children].flatMap((s, i) => [...s.querySelectorAll("[id]")].map((e): [string, number] => [e.id, i + 1])));
  const same = (a: Map<string, number>, b: Map<string, number>) => a.size === b.size && [...a].every(([k, n]) => b.get(k) === n);

  // a copied picture may load again: its size is set, so it takes up its room at once
  for (const i of text.querySelectorAll("img")) { const w = i.offsetWidth, h = i.offsetHeight; i.style.width = `${w}px`; i.style.height = `${h}px`; }
  text.after(out);
  let at: Map<string, number> | undefined;
  for (let i = 0; i < ROUNDS; i++) {
    const book = text.cloneNode(true) as HTMLElement;
    if (at) fill(book, at);
    // measured alone: two copies would have the same names
    text.replaceWith(book);
    cut(book);
    book.replaceWith(text);
    const now = read(), done = at && same(at, now);
    at = now;
    if (done) break;
  }
  text.remove();
  // right in any case, also when the rounds did not settle
  fill(out, at!);
  const start = new Map<number, number>();
  for (const [id, n] of at!) { const m = /^c(\d+)$/.exec(id); if (m) start.set(Number(m[1]), n); }
  const over = [...out.children].flatMap((s, i) => { const t = s.firstElementChild!; return t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1 ? [i + 1] : []; });
  return { count: out.children.length, start, over };
}
