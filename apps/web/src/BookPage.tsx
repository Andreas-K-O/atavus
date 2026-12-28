// Lists & charts › Family book: books kept with the tree, their chapters on
// the left, the pages as they will be printed on the right. Everything is
// saved as it is changed, and can be undone while the book is open.

import { rich } from "./words";
import { Cross, PageBar } from "./Menus";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { choiceLabel, inEnglish, listOf, say, tn, type Marked, t, msg, displayName, newId, years, type Book, type BookPaper, type Chapter, type FamilyGraph, type ReportLiving } from "@atavus/model";
import { chapterKind, CHAPTERS, MOST_CHAPTERS, newBook, newChapter, type BookStart, type ChapterKind } from "@atavus/layout/book";
import { api, errorText, onTreeChange } from "./api";
import { printFrame } from "./print";
import { paginate, type BookPages } from "./book/paginate";
import { ChapterPeople, ChapterPhotos, PhotoPicker } from "./book/Picks";
import { Dialog, Field, RichText } from "./editors";
import { mediaThumbUrl } from "./PhotoViewer";
import { PersonPicker } from "./Relatives";

/** Longer than this, the print window takes long to get ready. */
const LONG = 400;
const pagesText = (n: number) => tn(n, "{n} page", "{n} pages");
/** The book that was open, to come back to after looking at someone. */
let lastOpen: string | undefined;

export function BookPage({ graph, homeId, person, covered, onClose }: {
  graph: FamilyGraph; homeId?: string; /** Whom a new book starts with. */ person?: string; /** Someone's page lies over the book. */ covered: boolean; onClose: () => void;
}) {
  const [books, setBooks] = useState<Book[]>();
  const [open, setOpen] = useState(lastOpen);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string>();
  const load = useCallback(() => { setError(undefined); api.books().then(setBooks).catch((e) => setError(errorText(e))); }, []);
  useEffect(load, [load]);
  useEffect(() => { lastOpen = open; }, [open]);
  const book = books?.find((b) => b.id === open);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !covered && !document.querySelector(".dialog")) onClose(); };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [covered, onClose]);

  const add = async (b: Book) => { await api.saveBook(b); setBooks((all) => [...(all ?? []), b]); setOpen(b.id); };
  if (book) {
    return <OpenBook key={book.id} start={book} graph={graph} homeId={homeId} covered={covered} onClose={onClose}
      onAll={(b) => { setBooks((all) => all!.map((x) => (x.id === b.id ? b : x))); setOpen(undefined); }}
      onCopy={(b) => add({ ...b, id: newId(), title: t("{title} (copy)", { title: b.title }).trim(), chapters: b.chapters.map((c) => ({ ...c, id: newId() })) })}
      onDelete={async (id) => { await api.deleteBook(id); setBooks((all) => all!.filter((x) => x.id !== id)); setOpen(undefined); }} />;
  }
  return (
    <div className="page" role="region" aria-label={t("Family books")}>
      <PageBar title={t("Family books")} onClose={onClose}><button className="primary" onClick={() => setStarting(true)}>{t("New book…")}</button></PageBar>
      <div className="book-shelf">
        {error && <p className="error" role="alert">{error} <button onClick={load}>{t("Try again")}</button></p>}
        {books && !books.length && (
          <div className="book-none">
            <h2>{t("Make a book of your family")}</h2>
            <p className="muted">{t("Charts and reports as chapters, with a cover, a contents page, sources and an index of names. It follows the tree: what you correct there is right in the book too.")}</p>
            <button className="primary" onClick={() => setStarting(true)}>{t("New book…")}</button>
          </div>
        )}
        {!!books?.length && <ul className="book-list">{books.map((b) => (
          <li key={b.id}><button onClick={() => setOpen(b.id)}>
            {b.photo ? <img src={mediaThumbUrl(b.photo)} alt="" /> : <span className="book-blank" aria-hidden />}
            <span><strong>{b.title || t("Untitled book")}</strong><span className="muted small">{tn(b.chapters.length, "{n} chapter", "{n} chapters")}, {b.paper.toUpperCase()}</span></span>
          </button></li>
        ))}</ul>}
      </div>
      {starting && <NewBook graph={graph} person={[person, homeId].find((id) => id && graph.persons.has(id))} onClose={() => setStarting(false)} onMake={add} />}
    </div>
  );
}

const STARTS: { id: BookStart; label: Marked; hint: Marked }[] = [
  { id: "ancestors", label: msg("Someone's ancestors"), hint: msg("A fan chart, then five generations back") },
  { id: "descendants", label: msg("A couple and their descendants"), hint: msg("A chart, then five generations of children") },
  { id: "empty", label: msg("An empty book"), hint: msg("A cover and a contents page") },
];

function NewBook({ graph, person, onClose, onMake }: { graph: FamilyGraph; person?: string; onClose: () => void; onMake: (b: Book) => Promise<void> }) {
  const [start, setStart] = useState<BookStart>("ancestors");
  const [who, setWho] = useState(person);
  const p = who ? graph.persons.get(who) : undefined;
  const partner = p?.partnerIn.flatMap((f) => graph.families.get(f)?.partners.filter((x) => x !== p.id) ?? [])[0];
  const couple = listOf([who, partner].flatMap((id) => (id ? [displayName(graph.persons.get(id)!)] : [])));
  return (
    <Dialog title={t("New family book")} saveLabel={t("Make the book")} onClose={onClose} onSave={async () => {
      if (start !== "empty" && !p) throw new Error(t("Choose whom the book is about."));
      await onMake(newBook(start, who, start === "descendants" ? couple : p && displayName(p)));
    }}>
      <div className="book-starts" role="radiogroup" aria-label={t("What to start with")}>
        {STARTS.map((s) => (
          <label key={s.id} className={start === s.id ? "on" : ""}><input type="radio" name="start" checked={start === s.id} onChange={() => setStart(s.id)} /><span><strong>{say(s.label)}</strong><span className="muted small">{say(s.hint)}</span></span></label>
        ))}
      </div>
      {start !== "empty" && <>
        <p>{p ? <>{rich("About {couple}", { couple: <strong>{start === "descendants" ? couple : displayName(p)}</strong> })} <span className="muted">{start === "ancestors" ? years(p) : ""}</span></> : t("Choose whom the book is about.")}</p>
        <PersonPicker graph={graph} picked={who} onPick={setWho} label={t("Someone else")} autoFocus={false} />
      </>}
      <p className="muted small">{t("You can change everything later.")}</p>
    </Dialog>
  );
}

function OpenBook({ start, graph, homeId, covered, onClose, onAll, onCopy, onDelete }: {
  start: Book; graph: FamilyGraph; homeId?: string; covered: boolean; onClose: () => void; onAll: (b: Book) => void; onCopy: (b: Book) => Promise<void>; onDelete: (id: string) => Promise<void>;
}) {
  const [book, setBook] = useState(start);
  /** The book as it was before each change, for undoing; and after, for doing it again. */
  const [past, setPast] = useState<Book[]>([]);
  const [undone, setUndone] = useState<Book[]>([]);
  const last = useRef({ step: "", at: 0 });
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<"making" | "ready" | "error">("making");
  const [error, setError] = useState<string>();
  const [made, setMade] = useState<{ url: string; chapters: string[]; titles: Record<string, string>; notes: Record<string, string>; coverLiving: boolean }>();
  const [pages, setPages] = useState<BookPages>();
  const [chosen, setChosen] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState<"person" | "photo" | "delete" | "text">();
  const [drag, setDrag] = useState<{ id: string; over?: number }>();
  const frame = useRef<HTMLIFrameElement>(null), scroll = useRef(0), saved = useRef(start), saving = useRef<Promise<unknown>>(Promise.resolve());
  /** A chapter just added: shown when its pages are there. */
  const goTo = useRef<string>(undefined);
  /** step: changes with the same name soon after each other, such as letters typed in a field, are undone together. */
  const change = (x: Partial<Book>, step = "") => {
    const now = Date.now(), same = !!step && step === last.current.step && now - last.current.at < 3000;
    last.current = { step, at: now };
    if (!same) setPast((p) => [...p.slice(-99), book]);
    setUndone([]);
    setBook({ ...book, ...x });
  };
  const setChapter = (id: string, x: Partial<Chapter>, step = "") => change({ chapters: book.chapters.map((c) => (c.id === id ? { ...c, ...x } : c)) }, step && `${id} ${step}`);
  const undo = () => { const b = past.at(-1); if (!b) return; last.current.step = ""; setPast(past.slice(0, -1)); setUndone([...undone, book]); setBook(b); };
  const redo = () => { const b = undone.at(-1); if (!b) return; last.current.step = ""; setUndone(undone.slice(0, -1)); setPast([...past, book]); setBook(b); };
  // here Ctrl+Z is for the book: taken before the tree gets it
  const keys = useRef({ undo, redo });
  keys.current = { undo, redo };
  useEffect(() => {
    if (covered) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement, k = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey) || (k !== "z" && k !== "y") || t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName) || document.querySelector(".dialog")) return;
      e.preventDefault(); e.stopPropagation();
      if (k === "z" && !e.shiftKey) keys.current.undo(); else keys.current.redo();
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [covered]);

  useEffect(() => onTreeChange(() => setVersion((v) => v + 1)), []);
  /** One save after the other, so the last change is the one that stays. */
  const save = useCallback((b: Book) => {
    if (b === saved.current) return saving.current;
    return (saving.current = saving.current.catch(() => {}).then(async () => { await api.saveBook(b); saved.current = b; }));
  }, []);
  const latest = useRef(book);
  latest.current = book;
  // leaving the page within the pause below must not lose what was typed
  useEffect(() => () => { void save(latest.current).catch(() => {}); }, [save]);
  useEffect(() => {
    let live = true;
    setState("making"); setError(undefined);
    const t = setTimeout(async () => {
      try {
        await save(book);
        const r = await api.bookPage(book.id);
        if (!live) return;
        const w = frame.current?.contentWindow;
        if (w) scroll.current = w.scrollY;
        setMade({ url: URL.createObjectURL(new Blob([r.html], { type: "text/html" })), chapters: book.chapters.map((c) => c.id), titles: r.titles, notes: r.notes, coverLiving: r.coverLiving });
      } catch (e) { if (live) { setError(errorText(e)); setState("error"); } }
    }, book === start ? 0 : 500);
    return () => { live = false; clearTimeout(t); };
  }, [book, version, save, start]);
  useEffect(() => () => { if (made) URL.revokeObjectURL(made.url); }, [made]);

  const cut = () => {
    const w = frame.current?.contentWindow;
    if (!w || !made) return;
    try {
      const p = paginate(w.document);
      setPages(p);
      w.scrollTo(0, scroll.current);
      const to = goTo.current ? made.chapters.indexOf(goTo.current) : -1, n = p.start.get(to);
      if (n) { w.document.querySelectorAll(".sheet")[n - 1]?.scrollIntoView({ block: "start" }); goTo.current = undefined; }
      setState((s) => (s === "making" ? "ready" : s));
    } catch (e) { setError(errorText(e)); setState("error"); }
  };
  // a frame can be done with an older text while a newer one is on its way
  const current = state === "ready";
  const pageOf = (id: string) => { const i = made?.chapters.indexOf(id) ?? -1; return i < 0 ? undefined : pages?.start.get(i); };
  const show = (id: string) => {
    const n = pageOf(id), sheet = n && frame.current?.contentDocument?.querySelectorAll(".sheet")[n - 1];
    if (sheet) sheet.scrollIntoView({ block: "start" });
  };
  const print = () => {
    const w = frame.current?.contentWindow;
    if (w) void printFrame(w, book.title || t("Family book"));
  };
  const [writing, setWriting] = useState(false), [wrote, setWrote] = useState<{ error?: string }>();
  const word = async () => {
    setWriting(true); setWrote(undefined);
    try { await save(book); await api.bookWord(book.id, book.title || t("Family book")); setWrote({}); } catch (e) { setWrote({ error: errorText(e) }); }
    setWriting(false);
  };
  const move = (id: string, to: number) => {
    const from = book.chapters.findIndex((c) => c.id === id), list = [...book.chapters], [c] = list.splice(from, 1);
    list.splice(to > from ? to - 1 : to, 0, c!);
    if (list.some((x, i) => x !== book.chapters[i])) change({ chapters: list });
  };
  const ch = book.chapters.find((c) => c.id === chosen);
  /** Whom the book is about, as far as one can tell: where picking starts. */
  const about = book.chapters.find((c) => c.person && graph.persons.has(c.person))?.person ?? homeId;

  return (
    <div className="page chart-page book-page" role="region" aria-label={t("Family book")}>
      <div className="page-bar report-bar">
        <button onClick={() => onAll(book)} title={t("All books")}>{t("‹ Books")}</button>
        <button onClick={undo} disabled={!past.length} title={t("Undo in this book (Ctrl+Z)")} aria-label={t("Undo in this book")}>↶</button>
        <button onClick={redo} disabled={!undone.length} title={t("Redo in this book (Ctrl+Y)")} aria-label={t("Redo in this book")}>↷</button>
        <span className="page-bar-name">{book.title || t("Untitled book")}</span>
        <span className="muted" role="status">{state === "making" ? t("Making the pages…") : pages && current ? pagesText(pages.count) : ""}</span>
        <select value={book.paper} onChange={(e) => change({ paper: e.target.value as BookPaper })} aria-label={t("Paper")} title={t("Paper")}>
          <option value="a4">A4</option><option value="a5">A5</option>
        </select>
        <label className="check" title={t("More room at the inside of every page")}><input type="checkbox" checked={book.bound} onChange={(e) => change({ bound: e.target.checked })} />{" "}{t("To be bound")}</label>
        <select value={book.living} onChange={(e) => change({ living: e.target.value as ReportLiving })} aria-label={t("Living people")} title={t("Living people")}>
          <option value="names">{t("Living people: names only")}</option>
          <option value="none">{t("Living people: no names")}</option>
          <option value="all">{t("Living people: everything")}</option>
        </select>
        <button onClick={() => void word()} disabled={!current || writing} title={t("A .docx file to edit in Word, LibreOffice or Google Docs")}>{writing ? t("Making the file…") : t("Save for Word")}</button>
        <button className="primary" onClick={print} disabled={!current} title={t("Print, or choose “Save as PDF” as the printer")}>{t("Print or PDF…")}</button>
        <Cross onClose={onClose} />
      </div>
      {wrote && (wrote.error ? <div className="report-note" role="alert">{t("The Word file could not be made. {error}", { error: wrote.error })}</div>
        : book.chapters.some((c) => c.kind === "contents" || c.kind === "index") && <div className="report-note" role="status">{t("The page numbers are filled in when the file is opened: answer Yes when Word asks to update the fields. In LibreOffice, choose Tools › Update › Update All.")}{" "}<button onClick={() => setWrote(undefined)}>{t("OK")}</button></div>)}
      {current && pages && pages.count > LONG && <div className="report-note" role="status">{t("This is a long book. The print window can take a minute or more to get ready, and a very long book may not get there. Fewer generations, or two books, are easier to print.")}</div>}
      {current && !!pages?.over.length && <div className="report-note" role="alert">{t("Something does not fit on page {list}. Look there before you print.", { list: pages.over.slice(0, 5).join(", ") })}</div>}
      <div className="book-body">
        <aside className="book-side">
          <ol className="book-chapters" onDragOver={(e) => drag && e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (drag?.over !== undefined) move(drag.id, drag.over); setDrag(undefined); }}>
            {book.chapters.map((c, i) => {
              const k = chapterKind(c.kind)!, n = pageOf(c.id), on = c.id === chosen;
              return (
                <li key={c.id} className={`${on ? "on" : ""}${drag?.over === i ? " before" : ""}${drag?.over === i + 1 && i === book.chapters.length - 1 ? " after" : ""}`}
                  onDragOver={(e) => { if (!drag) return; const r = e.currentTarget.getBoundingClientRect(), over = e.clientY > r.top + r.height / 2 ? i + 1 : i; if (over !== drag.over) setDrag({ ...drag, over }); }}>
                  <div className="book-row" draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", ""); setDrag({ id: c.id }); }} onDragEnd={() => setDrag(undefined)}>
                    <span className="book-grip" aria-hidden title={t("Drag to move")}>⠿</span>
                    <button className="book-name" aria-expanded={on} onClick={() => { setChosen(on ? undefined : c.id); if (!on) show(c.id); }}>
                      <span>{c.title || made?.titles[c.id] || k.title()}</span>
                      {made?.notes[c.id] && <span className="warn small">{made.notes[c.id]}</span>}
                    </button>
                    <span className="muted small" title={t("First page")}>{n ?? ""}</span>
                  </div>
                  {on && (
                    <div className="book-opts">
                      {c.kind === "cover" ? <>
                        <Field label={t("Title")}><input value={book.title} maxLength={200} onChange={(e) => change({ title: e.target.value }, "title")} /></Field>
                        <Field label={t("Subtitle")}><input value={book.subtitle} maxLength={300} onChange={(e) => change({ subtitle: e.target.value }, "subtitle")} /></Field>
                        <Field label={t("Author")}><input value={book.author} maxLength={200} onChange={(e) => change({ author: e.target.value }, "author")} /></Field>
                        <div className="book-photo">
                          {book.photo && <img src={mediaThumbUrl(book.photo)} alt={t("The photo on the cover")} />}
                          <button onClick={() => setAsking("photo")}>{book.photo ? t("Another photo…") : t("Add a photo…")}</button>
                          {book.photo && <button onClick={() => change({ photo: undefined })}>{t("No photo")}</button>}
                        </div>
                        {made?.coverLiving && <p className="warn small">{t("The photo shows someone who counts as living. It is printed, since you chose it.")}</p>}
                      </> : <Field label={t("Title")}><input value={c.title ?? ""} maxLength={200} placeholder={c.title ? k.title() : made?.titles[c.id] ?? k.title()} onChange={(e) => setChapter(c.id, { title: e.target.value || undefined }, "title")} /></Field>}
                      {k.text && <button className={c.html ? "" : "primary"} onClick={() => setAsking("text")}>{c.html ? t("Edit the text…") : t("Write the text…")}</button>}
                      {k.people && <ChapterPeople people={c.people ?? []} graph={graph} onChange={(people) => setChapter(c.id, { people })} />}
                      {k.photos && <ChapterPhotos photos={c.photos ?? []} captions={!!c.values.captions} graph={graph} start={about} onChange={(photos, step) => setChapter(c.id, { photos }, step)} />}
                      {k.person && <button className="chart-who" onClick={() => setAsking("person")} title={t("Choose another person")}>{c.person && graph.persons.has(c.person) ? displayName(graph.persons.get(c.person)!) : t("Choose a person")} ▾</button>}
                      {k.family && <FamilyChoice graph={graph} c={c} onPick={(family) => setChapter(c.id, { family })} />}
                      {k.picks?.(c.values) && <ChapterPeople people={c.people ?? (c.person ? [c.person] : [])} graph={graph} title={t("Whose life?")} sorted onChange={(people) => setChapter(c.id, { people })} />}
                      {k.options.filter((o) => !("when" in o) || !o.when || o.when(c.values)).map((o) => (o.choices ? (
                        <select key={o.id} value={c.values[o.id]} onChange={(e) => setChapter(c.id, { values: { ...c.values, [o.id]: Number(e.target.value) } })} aria-label={say(o.label)} title={say(o.label)}>
                          {o.choices.map((x) => <option key={x.value} value={x.value}>{choiceLabel(x.label)}</option>)}
                        </select>
                      ) : (
                        <label key={o.id} className="check"><input type="checkbox" checked={!!c.values[o.id]} onChange={(e) => setChapter(c.id, { values: { ...c.values, [o.id]: e.target.checked ? 1 : 0 } })} /> {say(o.label)}</label>
                      )))}
                      {(!!c.values.notes || k.text) && book.living !== "all" && <p className="muted small">{k.text ? t("What you write is printed as written: think of living people before you share it.") : t("Notes are printed as written: think of living people before you share it.")}</p>}
                      <div className="book-acts">
                        <button onClick={() => move(c.id, i - 1)} disabled={!i} title={t("Earlier in the book")} aria-label={t("Move up")}>↑</button>
                        <button onClick={() => move(c.id, i + 2)} disabled={i === book.chapters.length - 1} title={t("Later in the book")} aria-label={t("Move down")}>↓</button>
                        <button className="danger-quiet" onClick={() => { setChosen(undefined); change({ chapters: book.chapters.filter((x) => x.id !== c.id) }); }}>{t("Take out")}</button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          <button onClick={() => setAdding(true)} disabled={book.chapters.length >= MOST_CHAPTERS}>{t("+ Add a chapter…")}</button>
          {book.living === "none" && <p className="muted small">{t("Titles you typed yourself are printed as written, also with the names of living people.")}</p>}
          {book.living === "all" && <p className="muted small">{t("This book has the details of living people: think about who you share it with.")}</p>}
          <div className="book-foot"><button className="link" onClick={() => void onCopy(book).catch((e) => setError(errorText(e)))}>{t("Copy this book")}</button><button className="link" onClick={() => setAsking("delete")}>{t("Delete…")}</button></div>
        </aside>
        <div className="chart-wrap report-wrap">
          {made && <iframe key={made.url} ref={frame} className="book-frame" title={t("The pages of the book")} src={made.url} onLoad={cut} />}
          {!made && !error && <div className="chart-msg" role="status"><div className="spinner" />{t("Making the pages…")}</div>}
          {error && <div className="chart-msg error" role="alert">{error}<button onClick={() => setVersion(version + 1)}>{t("Try again")}</button></div>}
        </div>
      </div>
      {adding && <AddChapter book={book} onClose={() => setAdding(false)} onPick={(k) => {
        const c = newChapter(k.id, [...book.chapters].reverse().find((x) => x.person && graph.persons.has(x.person))?.person ?? homeId);
        // new chapters go before the sources and the index, which end a book; a cover comes first
        const end = book.chapters.findIndex((x) => x.kind === "sources" || x.kind === "index"), at = k.id === "cover" ? 0 : k.id === "contents" ? (book.chapters[0]?.kind === "cover" ? 1 : 0) : k.once || end < 0 ? book.chapters.length : end;
        change({ chapters: [...book.chapters.slice(0, at), c, ...book.chapters.slice(at)] });
        goTo.current = c.id;
        setChosen(c.id); setAdding(false);
      }} />}
      {asking === "person" && ch && (
        <Dialog title={t("Who is the chapter about?")} readOnly onClose={() => setAsking(undefined)} onSave={() => {}}>
          <PersonPicker graph={graph} picked={ch.person} onPick={(person) => { setAsking(undefined); setChapter(ch.id, { person, family: undefined }); }} />
        </Dialog>
      )}
      {asking === "photo" && <PhotoPicker title={t("A photo for the cover")} one graph={graph} start={about} had={book.photo ? [book.photo] : []} onClose={() => setAsking(undefined)} onPick={([photo]) => { setAsking(undefined); change({ photo }); }} />}
      {asking === "text" && ch && (
        <Dialog title={ch.title || chapterKind(ch.kind)!.title()} wide readOnly onClose={() => setAsking(undefined)} onSave={() => {}}>
          <div className="book-write"><RichText html={ch.html ?? ""} onChange={(html) => setChapter(ch.id, { html }, "text")} /></div>
          <p className="muted small">{state === "error" ? <span className="error" role="alert">{t("Not saved: {error}", { error: error ?? "" })}</span> : t("Saved as you write.")}</p>
        </Dialog>
      )}
      {asking === "delete" && (
        <Dialog title={t("Delete this book?")} saveLabel={t("Delete the book")} saveDanger onClose={() => setAsking(undefined)} onSave={async () => { latest.current = saved.current; await saving.current.catch(() => {}); await onDelete(book.id); }}>
          <p>{t("“{title}” and its {n} chapters are gone for good. The people and photos in the tree stay as they are.", { title: book.title || t("Untitled book"), n: book.chapters.length })}</p>
        </Dialog>
      )}
    </div>
  );
}

function FamilyChoice({ graph, c, onPick }: { graph: FamilyGraph; c: Chapter; onPick: (id: string) => void }) {
  const p = c.person ? graph.persons.get(c.person) : undefined, all = p ? [...p.partnerIn, ...p.childOf] : [];
  if (all.length < 2) return null;
  const name = (id: string) => {
    const own = p!.partnerIn.includes(id), names = (graph.families.get(id)?.partners ?? []).filter((x) => !own || x !== p!.id).map((x) => displayName(graph.persons.get(x)!));
    return own ? (names[0] ? t("With {names}", { names: names[0] }) : t("Children, partner not recorded")) : t("As a child of {list}", { list: listOf(names) || t("unknown parents") });
  };
  return <select value={c.family && all.includes(c.family) ? c.family : all[0]} onChange={(e) => onPick(e.target.value)} aria-label={t("Which family")} title={t("Which family")}>{all.map((id) => <option key={id} value={id}>{name(id)}</option>)}</select>;
}

function AddChapter({ book, onPick, onClose }: { book: Book; onPick: (k: ChapterKind) => void; onClose: () => void }) {
  const groups = useMemo(() => [msg("Your own"), msg("People"), msg("Charts"), msg("The book")].map((g) => ({ g, kinds: CHAPTERS.filter((k) => k.group === g && !(k.once && book.chapters.some((c) => c.kind === k.id))) })).filter((x) => x.kinds.length), [book]);
  return (
    <Dialog title={t("Add a chapter")} readOnly wide onClose={onClose} onSave={() => {}}>
      {groups.map(({ g, kinds }) => (
        <section key={inEnglish(g)} className="book-kinds"><h3>{say(g)}</h3><div>{kinds.map((k) => <button type="button" key={k.id} onClick={() => onPick(k)}><strong>{say(k.label)}</strong><span className="muted small">{say(k.hint)}</span></button>)}</div></section>
      ))}
    </Dialog>
  );
}
