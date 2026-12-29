// Where everything is: the Lists & charts page and the Settings page, which
// hold every feature of the app, the bar at the top of each page, and the
// phone's menu. One list says what there is, who gets it, and how the search
// box finds it.

import { may, myRole, who } from "./me";
import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import { CHARTS } from "@atavus/layout/charts";
import { count, inEnglish, msg, reportKind, REPORTS, say, t, type Marked } from "@atavus/model";
import { Art } from "./Art";
import { useEscape } from "./useEscape";

export interface MenuItem { id: string; label: Marked; hint: Marked; /** Other words to find it by. */ words?: Marked }
export interface MenuGroup { title: Marked; /** Not charts or reports. */ lists?: true; items: MenuItem[] }

/** Lists & charts: what can be looked at, printed or saved. */
const LIBRARY: MenuGroup[] = [
  { title: msg("Lists"), lists: true, items: [
    { id: "people", label: msg("People"), hint: msg("Everyone, with filters and tags"), words: msg("persons table csv filter filters search tags labels conditions", "words to search by") },
    { id: "families", label: msg("Families"), hint: msg("Couples and their children"), words: msg("marriages couples", "words to search by") },
    { id: "events", label: msg("Facts"), hint: msg("Births, marriages, deaths and everything else recorded"), words: msg("events", "words to search by") },
    { id: "places", label: msg("Places"), hint: msg("Farm, parish, county, country"), words: msg("farms parishes", "words to search by") },
    { id: "sources", label: msg("Sources"), hint: msg("Where each fact comes from"), words: msg("citations repositories archives", "words to search by") },
    { id: "media", label: msg("Photos and documents"), hint: msg("As a gallery"), words: msg("pictures images media scans", "words to search by") },
    { id: "notes", label: msg("Notes"), hint: msg("All notes, searchable") },
    { id: "worth", label: msg("What to look for"), hint: msg("Who has no parents, birth, death or source, and how complete your lines are"), words: msg("research missing search worth looking how complete known ancestors percent generations", "words to search by") },
    { id: "todos", label: msg("To do"), hint: msg("What you want to find out about people"), words: msg("todo tasks list research remember", "words to search by") },
    { id: "private", label: msg("Marked private"), hint: msg("Everything others can't see"), words: msg("hidden secret privacy", "words to search by") },
    { id: "suggestions", label: msg("Suggestions"), hint: msg("What relatives and assistants think should be different"), words: msg("proposals approve corrections", "words to search by") },
  ] },
  { title: msg("Charts"), items: [
    ...CHARTS.map((k): MenuItem => ({ id: k.id, label: k.label, hint: k.hint, words: msg("chart poster print", "words to search by") })),
    { id: "map", label: msg("Map"), hint: msg("Where the family lived and moved"), words: msg("places", "words to search by") },
    { id: "relationship", label: msg("How are we related?"), hint: msg("Between any two people"), words: msg("relationship cousin kinship", "words to search by") },
  ] },
  { title: msg("Reports"), items: [
    ...REPORTS.map((k): MenuItem => ({ id: k.id, label: k.label, hint: k.hint, words: msg("report print pdf", "words to search by") })),
    { id: "book", label: msg("Family book"), hint: msg("Charts and reports as one book"), words: msg("print pdf", "words to search by") },
  ] },
];

/** The checks, by the page each opens. */
export const CHECKS: MenuItem[] = [
  { id: "consistency", label: msg("Dates and ages"), hint: msg("What can't be right or is unlikely, and records nothing uses"), words: msg("consistency errors leftovers unused", "words to search by") },
  { id: "duplicates", label: msg("Possible duplicates"), hint: msg("The same person entered twice"), words: msg("merge twice", "words to search by") },
  { id: "data-check", label: msg("Broken or messy data"), hint: msg("Broken links, loops, doubled facts, garbled text"), words: msg("data checker errors", "words to search by") },
  { id: "unreadable", label: msg("Dates and places missing"), hint: msg("Dates kept as text, facts with no place"), words: msg("unreadable", "words to search by") },
  { id: "disconnected", label: msg("People not connected"), hint: msg("Not linked to the home person's tree"), words: msg("disconnected alone groups", "words to search by") },
  { id: "locate", label: msg("Places not on the map"), hint: msg("Find where they are, on this computer"), words: msg("coordinates locate position", "words to search by") },
];

/** Settings, with the checks in it. */
const SETTINGS: MenuGroup[] = [
  { title: msg("This tree"), items: [
    { id: "tree-settings", label: msg("Name, home and dates"), hint: msg("For this tree, whoever opens it"), words: msg("tree settings home person living age country rename", "words to search by") },
    { id: "import", label: msg("Import and export"), hint: msg("GEDCOM, Gramps XML or an Atavus archive"), words: msg("gedcom gramps file save", "words to search by") },
    { id: "backups", label: msg("Backups"), hint: msg("Go back to an earlier one; a second copy in another place"), words: msg("restore copy", "words to search by") },
  ] },
  { title: msg("Check & fix"), items: [
    { id: "checks", label: msg("Overview"), hint: msg("Everything that may need a look"), words: msg("check fix problems errors", "words to search by") },
    ...CHECKS,
    { id: "faces", label: msg("Faces in photos"), hint: msg("Portraits with the face in the middle, who is who, photos on their side"), words: msg("face detection portraits crop zoom centre center rotate turn sideways pictures ai recognition", "words to search by") },
    { id: "find-replace", label: msg("Find and replace"), hint: msg("Fix the same mistake everywhere at once"), words: msg("spelling bulk", "words to search by") },
    { id: "remove-branch", label: msg("Remove a branch"), hint: msg("Someone, and all their ancestors or descendants"), words: msg("delete", "words to search by") },
  ] },
  { title: msg("Accounts"), items: [
    { id: "account", label: msg("My account"), hint: msg("Your name, password and devices"), words: msg("sign out login password user", "words to search by") },
    { id: "viewers", label: msg("People and access"), hint: msg("Who can sign in, and links to look"), words: msg("invite users accounts share login link guest relatives read-only", "words to search by") },
    { id: "assistants", label: msg("AI assistants"), hint: msg("Let Claude and other AI apps look in a tree, and suggest"), words: msg("ai claude chatgpt codex gemini lm studio ollama copilot mcp key connect artificial intelligence", "words to search by") },
  ] },
  { title: msg("Program"), items: [
    { id: "look", label: msg("Look"), hint: msg("Language, theme, font, text size and movement"), words: msg("language translation translate large bigger letters zoom appearance theme font dark night colours movement motion animation smooth", "words to search by") },
    { id: "place-lists", label: msg("Place lists"), hint: msg("Used to find places on the map"), words: msg("countries download", "words to search by") },
    { id: "search-sites", label: msg("Search sites"), hint: msg("Where to search for someone on the internet"), words: msg("online records ancestry familysearch myheritage geni matches links other sites", "words to search by") },
    { id: "about", label: msg("About Atavus"), hint: msg("The licence, and where the source code is"), words: msg("license copyright agpl open source code github version privacy donate support give", "words to search by") },
  ] },
];
/** Not on a page of their own list: found by searching, or opened from somewhere else. */
const OTHERS: MenuItem[] = [
  { id: "trees", label: msg("Manage trees"), hint: msg("Under the tree's name, top left"), words: msg("switch copy rename remove new tree", "words to search by") },
  { id: "select-many", label: msg("Pick many people"), hint: msg("Ctrl-click them in the tree"), words: msg("select remove export several", "words to search by") },
];

/** What only owners get, and what those who edit get. Looking is for everyone. */
const OWNERS = new Set(["tree-settings", "backups", "viewers", "assistants", "trees", "search-sites", "aside"]);
const LOOKERS = new Set([...LIBRARY.flatMap((g) => g.items.map((i) => i.id)).filter((id) => id !== "book" && id !== "worth" && id !== "todos" && id !== "private" && !reportKind(id)?.edits), "library", "account", "look", "about", "phone-menu"]);
/** Suggestions: they are answered on a computer, but made anywhere. Without logins only assistants make them. */
const suggests = () => (!who.login ? may.edit : !!who.user && !who.user.guest && (may.edit || myRole() === "viewer"));
export const allowed = (id: string) => (id === "account" ? !!who.user && !who.user.guest : id === "suggestions" ? suggests() : may.own || (may.edit ? !OWNERS.has(id) : LOOKERS.has(id)));
const mine = (groups: MenuGroup[]) => groups.map((g) => ({ ...g, items: g.items.filter((i) => allowed(i.id)) })).filter((g) => g.items.length);
const has = (groups: MenuGroup[], id: string) => groups.some((g) => g.items.some((i) => i.id === id));
/** Which of the two pages something belongs to. */
export const sectionOf = (id: string | undefined): "library" | "settings" | undefined => (!id ? undefined : has(LIBRARY, id) ? "library" : has(SETTINGS, id) ? "settings" : undefined);
export const firstSetting = () => mine(SETTINGS)[0]!.items[0]!.id;

export interface Feature { id: string; label: string; where: string }
/** The features that fit what is typed: every word is the start of one of theirs. */
export function findFeatures(q: string): Feature[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (q.trim().length < 2) return [];
  const all = [
    ...mine(LIBRARY).flatMap((g) => g.items.map((i) => ({ i, where: `${t("Lists & charts")} › ${say(g.title)}` }))),
    ...mine(SETTINGS).flatMap((g) => g.items.map((i) => ({ i: i.id === "checks" ? { ...i, label: msg("Check & fix") } : i, where: `${t("Settings")} › ${say(g.title)}` }))),
    ...OTHERS.filter((i) => allowed(i.id)).map((i) => ({ i, where: say(i.hint) })),
  ];
  const fits = (text: string) => { const has = text.toLowerCase().split(/[^\p{L}\d]+/u); return words.every((w) => has.some((h) => h.startsWith(w))); };
  // two letters fit too much: then only the names themselves count
  return all.filter(({ i }) => fits(q.trim().length < 3 ? say(i.label) : [say(i.label), inEnglish(i.label), ...(i.words ? [say(i.words), inEnglish(i.words)] : [])].join(" "))).sort((a, b) => Number(fits(say(b.i.label))) - Number(fits(say(a.i.label)))).slice(0, 4)
    .map(({ i, where }) => ({ id: i.id, label: say(i.label), where }));
}

// ---------------------------------------------------------------- around every page

/** What the pages need to know about where they are. */
export const Nav = createContext<{ current?: string; counts: Record<string, number | undefined>; open: (id: string) => void }>({ counts: {}, open: () => {} });

export const Cross = ({ onClose }: { onClose: () => void }) => <button className="page-x" onClick={onClose} title={t("Close (Esc)")} aria-label={t("Close")}>×</button>;

/** The top of a page: its name, its own buttons, and the cross that closes it. */
export function PageBar({ title, onClose, children, className = "" }: { title: string; onClose: () => void; children?: ReactNode; className?: string }) {
  const nav = useContext(Nav);
  return (
    <div className={`page-bar ${className}`}>
      <div className="page-bar-name">
        {sectionOf(nav.current) === "library" && <button className="link small" onClick={() => nav.open("library")}>‹ {t("Lists & charts")}</button>}
        <h1>{title}</h1>
      </div>
      {children}
      <Cross onClose={onClose} />
    </div>
  );
}

const amount = (n: number | undefined) => (n === undefined ? "" : n ? count(n) : "✓");
/** How far the menu was scrolled: each page brings its own, and it must not jump. */
let navAt = 0;
function SideNav() {
  const nav = useContext(Nav), groups = mine(SETTINGS), box = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (box.current) box.current.scrollTop = navAt; }, []);
  return (
    <>
      <nav className="set-nav" aria-label={t("Settings")} ref={box} onScroll={(e) => { navAt = e.currentTarget.scrollTop; }}>
        {groups.map((g) => (
          <div key={g.items[0]!.id}>
            <h2>{say(g.title)}</h2>
            {g.items.map((i) => (
              <button key={i.id} className={i.id === nav.current ? "on" : ""} aria-current={i.id === nav.current ? "page" : undefined} onClick={() => nav.open(i.id)}>
                <span>{say(i.label)}</span><span className="muted">{amount(nav.counts[i.id])}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>
      {/* the same, where there is no room beside the page */}
      <select className="set-pick" aria-label={t("Settings")} value={nav.current} onChange={(e) => nav.open(e.target.value)}>
        {groups.map((g) => <optgroup key={g.items[0]!.id} label={say(g.title)}>{g.items.map((i) => <option key={i.id} value={i.id}>{say(i.label)}</option>)}</optgroup>)}
      </select>
    </>
  );
}

/** A page with text and forms. Those that belong to Settings get its menu beside them. */
export function ToolPage({ name, label, onClose, children }: { name: string; label: string; onClose: () => void; children: ReactNode }) {
  const nav = useContext(Nav), framed = sectionOf(nav.current) === "settings";
  useEscape(onClose);
  return (
    <div className={`page ${framed ? "set-page " : ""}${name}`} role="region" aria-label={label}>
      {framed ? <>
        <div className="set-cols">
          <SideNav />
          <div className="page-scroll">
            <div className="set-main">
              <header className="set-head"><h1>{label}</h1></header>
              <div className="mp-body">{children}</div>
            </div>
          </div>
        </div>
        <Cross onClose={onClose} />
      </> : <><PageBar title={label} onClose={onClose} /><div className="page-scroll"><div className="mp-body">{children}</div></div></>}
    </div>
  );
}

// ---------------------------------------------------------------- the pages themselves

/** about: whom the charts and reports will start with, when it was opened for someone. */
const Tiles = ({ items, onOpen }: { items: MenuItem[]; onOpen: (id: string) => void }) => (
  <div className="lib-tiles">
    {items.map((i) => (
      <button key={i.id} onClick={() => onOpen(i.id)}>
        <Art of={i.id} />
        <span><strong>{say(i.label)}</strong><span className="muted small">{say(i.hint)}</span></span>
      </button>
    ))}
  </div>
);
/** The charts and reports, on someone's profile; how they are related has its own page there. */
export const ChartTiles = ({ onOpen }: { onOpen: (id: string) => void }) => mine(LIBRARY).filter((g) => !g.lists).map((g) => (
  <section key={g.items[0]!.id} className="pf-tiles"><h4>{say(g.title)}</h4><Tiles items={g.items.filter((i) => i.id !== "relationship")} onOpen={onOpen} /></section>
));

export function LibraryPage({ about, onClose }: { about?: string; onClose: () => void }) {
  const nav = useContext(Nav);
  useEscape(onClose);
  return (
    <div className="page library" role="region" aria-label={t("Lists & charts")}>
      <div className="page-scroll">
        <div className="lib-body">
          <header className="set-head"><h1>{t("Lists & charts")}</h1>{about && <span className="muted">{t("For {name}", { name: about })}</span>}</header>
          {mine(LIBRARY).map((g) => (
            <section key={g.items[0]!.id}>
              <h2>{say(g.title)}</h2>
              <Tiles items={g.items} onOpen={nav.open} />
            </section>
          ))}
        </div>
      </div>
      <Cross onClose={onClose} />
    </div>
  );
}

/** Check & fix: every check with how much it found. */
export function ChecksPage({ error, onClose }: { error?: string; onClose: () => void }) {
  const nav = useContext(Nav);
  return (
    <ToolPage name="checks-page" label={t("Check & fix")} onClose={onClose}>
      <p className="muted">{t("What may need a look. Nothing is changed unless you say so, and every fix can be undone.")}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="ck-list cf-list">
        {CHECKS.map((c) => {
          const n = nav.counts[c.id];
          return (
            <li key={c.id}>
              <span className={`cf-n${n === 0 ? " ok" : ""}`} aria-label={n === 0 ? t("Nothing found") : undefined}>{n === undefined ? !error && <span className="work-ring" aria-label={t("Checking")} /> : amount(n)}</span>
              <div className="ck-main"><strong>{say(c.label)}</strong><span className="muted small">{n === 0 ? t("Nothing found") : say(c.hint)}</span></div>
              <button onClick={() => nav.open(c.id)}>{n === 0 ? t("Open") : t("Look through")}</button>
            </li>
          );
        })}
      </ul>
    </ToolPage>
  );
}

/** Phones are for looking around: these, and one's own account. */
const ON_PHONES = ["people", "media", "map", "timeline", "calendar", "relationship"];
export function PhoneMenu({ onClose, onTree }: { onClose: () => void; onTree: () => void }) {
  const nav = useContext(Nav);
  useEscape(onClose);
  const row = (i: MenuItem) => <button key={i.id} className="menu-item" onClick={() => nav.open(i.id)}>{say(i.label)}</button>;
  const all = [...LIBRARY, ...SETTINGS].flatMap((g) => g.items), some = (ids: string[]) => ids.filter(allowed).flatMap((id) => all.filter((i) => i.id === id)).map(row);
  return (
    <div className="page phone-menu" role="region" aria-label={t("Menu")}>
      <PageBar title={t("Menu")} onClose={onClose} />
      <div className="page-scroll">
        <span className="field-label">{t("Look at")}</span>
        <button className="menu-item" onClick={onTree}>{t("The tree")}</button>
        {some(ON_PHONES)}
        <button className="menu-item" onClick={() => nav.open("library")}>{t("All lists and charts")}</button>
        <span className="field-label">{t("You")}</span>
        {some(["suggestions", "account", "look", "about"])}
        {may.phone && <p className="muted small">{t("Phones are for looking. To change the tree, open it on a computer.")}</p>}
      </div>
    </div>
  );
}
