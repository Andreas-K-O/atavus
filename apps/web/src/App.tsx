import { backToSpot, rememberTree, TREE } from "./tree-address";
import { notAStep, readPlace, useBackForward, type Place } from "./back-forward";
import { EmptyTree, NewTreeDialog, StartPage, TreeMenu, TreesPage } from "./Trees";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ago, displayName, count, msg, say, t, tn, type Collection, type Marked, searchNames, years, type FamilyGraph, type GraphPerson, setDateFormat, setMonthNames, reportKind } from "@atavus/model";
import { DEFAULT_SETTINGS, near, READABLE, TreeView, type ChartView, type ViewSettings } from "@atavus/treeview";
import { DataCheckPage, GapsPage, ReplacePage, TreeSettingsPage } from "./DataTools";
import { KinshipPage } from "./Kinship";
import { listThose, reportAt, reportFrom, ReportPage, type ReportOf } from "./ReportPage";
import { BookPage } from "./BookPage";
import { ChartPage, PrintTree } from "./ChartPage";
import { chartKind } from "@atavus/layout/charts";
import type { Opened } from "@atavus/layout/shown";
import { BackupsPage, messageAfterReload } from "./Backups";
import { watchOthers, WhoseDialog } from "./together";
import { api, changed, errorText, onTreeChange, type HistoryInfo, type TreeInfo } from "./api";
import { applyAppearance, asksStill, FONTS, loadAppearance, MOTIONS, SIZES, THEMES, type Appearance } from "./appearance";
import { AboutPage } from "./About";
import { Avatar, personPhotoUrl } from "./Avatar";
import { SearchSitesPage } from "./OtherSites";
import { PersonPanel } from "./PersonPanel";
import { loadStars, opened, recent, useStars } from "./Stars";
import { MarkedList } from "./Marked";
import { TodoPage } from "./Todo";
import type { ProfileSection } from "./PersonActions";
import { ProfilePage } from "./ProfilePage";
import { askPanel } from "./forms";
import { DraftNote, LanguageChoice, useLanguages } from "./LanguageChoice";
import { DONATE } from "./donate";
import { locale, lower } from "./words";
import { KeysDialog, typing, useTreeKeys } from "./Keys";
import { CardMenu, type CardSpot } from "./CardMenu";
import { AddRelativeDialog, CardPlus, HoverPlus, type AddChoice } from "./Relatives";
import { ExportDialog } from "./ExportDialog";
import { EventsList, FamiliesList, NotesList, PeopleList } from "./Lists";
import { allowed, ChecksPage, findFeatures, firstSetting, LibraryPage, Nav, PhoneMenu, sectionOf, ToolPage } from "./Menus";
import { useCounts } from "./checks";
import { SourcesPage } from "./Sources";
import { LocatePage } from "./Locate";
import { AccountPage } from "./Login";
import { may, setRole, who as me } from "./me";
import { PeoplePage } from "./People";
import { AssistantsPage } from "./Assistants";
import { MapPage } from "./map/MapPage";
import type { MapView } from "./map/MapView";
import { PlacesPage } from "./Places";
import { FacesPage } from "./Faces";
import { MediaPage } from "./Media";
import { GO } from "./Working";
import { AsidePage } from "./Aside";
import { ImportPage, ImportReportPage, PhotoFolderDialog } from "./Import";
import { DuplicatesPage, ParentsToo } from "./Merge";
import { MergeFamilies } from "./MergeMore";
import { LinkPicked } from "./LinkPicked";
import { LinkTo } from "./LinkTo";
import { useSearchIndex } from "./search-index";
import { usePageFocus } from "./focus";
import { TreeWords } from "./TreeWords";
import { BranchPage, DisconnectedPage, RemoveMany } from "./Cleanup";
import { ConsistencyPage } from "./Consistency";
import { WorthPage } from "./Worth";
import { NEWS, SuggestionsPage } from "./Suggestions";

type Loaded = { info: TreeInfo; graph: FamilyGraph; settings: ViewSettings };

backToSpot();
/** Something to do at once, asked for by the page before: #do=export */
const toDo = () => new URLSearchParams(location.hash.slice(1)).get("do");
/** Typing somewhere: keys like Ctrl+Z belong to the text, not to the tree. */
/** Read once, when the page loads. */
const startMessage = TREE ? messageAfterReload() : undefined; // the start address only passes on

/** Pages opened from the top bar, over the tree. They stay open under a person's page, so going back finds them as they were. */
const LIST_PAGES = ["library", "people", "families", "events", "notes", "worth", "todos", "private", "suggestions", "sources", "places", "media", "relationship", "chart", "map", "report", "book",
  "checks", "consistency", "duplicates", "data-check", "unreadable", "disconnected", "locate", "faces", "find-replace", "remove-branch",
  "tree-settings", "import", "backups", "account", "viewers", "assistants", "look", "place-lists", "search-sites", "about", "trees", "import-report", "aside", "phone-menu"] as const;
type ListPage = (typeof LIST_PAGES)[number];
const isListPage = (id: string): id is ListPage => (LIST_PAGES as readonly string[]).includes(id);

/** The list, chart, report or settings page of a place in the address, as far as it exists and may be seen. */
function listAt({ l, k, of, to, a }: Place, graph: FamilyGraph) {
  const known = (id?: string) => (id && graph.persons.has(id) ? id : undefined);
  const kind = l === "chart" ? !!k && !!chartKind(k) && allowed(k) : l === "report" ? !!k && !!reportKind(k) && allowed(k) : true;
  const page = l && isListPage(l) && kind && (l === "chart" || l === "report" || allowed(l)) ? l : undefined;
  return {
    page, about: known(a),
    chart: page === "chart" ? { kind: k!, start: known(of), person: known(to) ?? known(of) } : undefined,
    report: page === "report" ? reportFrom(k!, of, to, known) : undefined,
    relatedTo: page === "relationship" ? known(of) : undefined,
  };
}

export function App() {
  const [data, setData] = useState<Loaded>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!TREE) return;
    Promise.all([api.tree(), api.graph(), api.settings()])
      .then(([info, graph, s]) => { setRole(info.role, info.hidesLiving); setDateFormat(info.options.dateFormat); setMonthNames(info.options.months); rememberTree(); loadStars(s.stars); setData({ info, graph, settings: { ...DEFAULT_SETTINGS, ...s.view } }); })
      .catch((e: Error) => setError(errorText(e)));
  }, []);

  if (!TREE || error) return <StartPage error={error} />;
  if (!data) return <div className="splash"><div className="spinner" />{t("Loading tree…")}</div>;
  if (!data.graph.persons.size) return <EmptyTree name={data.info.name} />;
  return <TreeScreen {...data} />;
}

function TreeScreen({ info: initialInfo, graph: initialGraph, settings: initialSettings }: Loaded) {
  const host = useRef<HTMLDivElement>(null);
  // the graph changes with every edit; the view is made once, with the first one
  const [graph, setGraph] = useState(initialGraph);
  const graphRef = useRef(initialGraph);
  const [page, setPage] = useState<string | undefined>(() => readPlace().pg);
  const [first] = useState(() => listAt(readPlace(), initialGraph));
  const pageRef = useRef(page);
  pageRef.current = page;
  /** Which page of the profile. */
  const [part, setPart] = useState(() => (readPlace().sec ?? "overview") as ProfileSection);
  const partRef = useRef(part);
  partRef.current = part;
  const [hist, setHist] = useState<HistoryInfo>();
  const [toast, setToast] = useState<{ text: string; undo?: boolean; error?: boolean } | undefined>(startMessage ? { text: startMessage } : undefined);
  /** Suggestions waiting for an answer. */
  const [suggested, setSuggested] = useState(0);
  const [worry, setWorry] = useState<string | null>(null);
  useEffect(() => {
    if (!may.own) return;
    const look = () => void api.backupWorry().then((r) => setWorry(r.worry)).catch(() => {});
    look();
    const t = setInterval(look, 30 * 60_000);
    return () => clearInterval(t);
  }, []);
  const [view, setView] = useState<TreeView>();
  const [info, setInfo] = useState(initialInfo);
  useEffect(() => { document.title = t("{name} – Atavus", { name: info.name }); }, [info.name]);
  /** People shown in the panel, latest last (Back goes one step down). Empty: panel closed. */
  const [trail, setTrail] = useState<string[]>([]);
  const [focus, setFocus] = useState<string>();
  const [copies, setCopies] = useState(0);
  const [settings, setSettings] = useState(initialSettings);
  const [showSettings, setShowSettings] = useState(false);
  const [look, setLook] = useState<Appearance>(loadAppearance);
  const [adding, setAdding] = useState<{ personId: string; choice?: AddChoice }>();
  /** The export dialog: open, and for whom (picked people). */
  const [addPhotos, setAddPhotos] = useState(() => may.edit && toDo() === "photos");
  const [exporting, setExporting] = useState<{ people?: string[] } | undefined>(() => (may.edit && toDo() === "export" ? {} : undefined));
  const [newTree, setNewTree] = useState(false);
  const [listPage, setListPage] = useState<ListPage | undefined>(first.page);
  /** Shown first in the People list: those just brought in from a file. */
  const [theseOnly, setTheseOnly] = useState<string[]>();
  useEffect(() => { if (listPage !== "people") setTheseOnly(undefined); }, [listPage]);
  /** Who "How are we related?" starts with, next to the home person. */
  const [relatedTo, setRelatedTo] = useState(first.relatedTo);
  /** The open chart: search, Home and zoom in the top bar act on it instead of the tree. */
  const chartRef = useRef<ChartView>(null);
  const onChart = listPage === "chart" && !page;
  /** The open map: the zoom buttons act on it too. */
  const mapRef = useRef<MapView>(null);
  const onMap = listPage === "map" && !page;
  /** Which kind of chart, whom it was opened for, and whom it has been turned to since. */
  const [chartOf, setChartOf] = useState<{ kind: string; start?: string; person?: string }>(first.chart ?? { kind: "chart" });
  /** On the open chart: go to someone. A chart about one person is made again when they are not on it. */
  const chartGo = (id: string) => {
    const c = chartRef.current;
    if (c?.has(id)) { c.select(id); c.go(id); }
    else if (chartKind(chartOf.kind)?.person) setChartOf({ ...chartOf, person: id });
    else setToast({ text: t("That person is not on this chart. Choose Everyone to find them.") });
  };
  /** Which kind of report is open, and whom it is about. */
  const [reportOf, setReportOf] = useState<ReportOf>(first.report ?? { kind: "person-report" });
  const onReport = listPage === "report" && !page;
  /** Whom the charts and reports start with, when Lists & charts was opened for someone. */
  const [about, setAbout] = useState(first.about);
  /** The settings page last open: the button goes back to it. */
  const lastSetting = useRef<string>(undefined);
  const section = page ? undefined : sectionOf(reportKind(reportOf.kind) && listPage === "report" ? reportOf.kind : listPage);
  const { counts, error: countError } = useCounts(may.edit && section === "settings", graph);
  const [findStart, setFindStart] = useState(""), [openAt, setOpenAt] = useState<{ c: Collection; id: string }>();
  const goTo = useRef<(id: string) => void>(() => {});
  const openItem = (id: string, who = about) => {
    if (!allowed(id)) return;
    setFindStart(""); setOpenAt(undefined); setRelatedTo(id === "relationship" ? who : undefined); setShowSettings(false);
    openPage(undefined);
    const person = who ?? shown ?? focus;
    if (id === "select-many") { setListPage(undefined); setToast({ text: t("Hold Ctrl (or Shift) and click people in the tree to pick them.") }); return; }
    if (reportKind(id)) { setReportOf({ kind: id, person, place: reportOf.place, source: reportOf.source, ...(!who && { surname: reportOf.surname, other: reportOf.other }) }); setListPage("report"); return; }
    if (chartKind(id)) { setChartOf({ kind: id, start: person }); setListPage("chart"); return; }
    if (sectionOf(id) === "settings") lastSetting.current = id;
    if (isListPage(id)) setListPage(id);
  };
  goTo.current = openItem;
  useEffect(() => { const go = (e: Event) => goTo.current((e as CustomEvent<string>).detail); addEventListener(GO, go); return () => removeEventListener(GO, go); }, []);
  /** Lists & charts, for someone: the charts and reports there start with them. */
  const openLibrary = () => { setAbout((onChart ? chartOf.person : onReport ? reportOf.person : undefined)); setShowSettings(false); openPage(undefined); setListPage("library"); };
  /** People picked in the tree (Ctrl- or Shift-click), to act on together. */
  const [picked, setPicked] = useState<string[]>([]);
  const [removingPicked, setRemovingPicked] = useState(false), [linking, setLinking] = useState(false);
  const homeRef = useRef(initialInfo.homePersonId);
  homeRef.current = info.homePersonId;
  const shown = trail.at(-1);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const lookedAt = page ?? shown;
  useEffect(() => { if (lookedAt) opened(lookedAt); }, [lookedAt]);
  const [cardMenu, setCardMenu] = useState<CardSpot>();
  /** Whose edit form is to open in the panel. */
  const [editNext, setEditNext] = useState<string>();

  useEffect(() => {
    const v = new TreeView(host.current!, { photoUrl: (p, size) => personPhotoUrl(p, size), settings: initialSettings });
    const graph = initialGraph;
    v.events.select = (id) => {
      const go = () => setTrail((t) => (!id ? [] : t.at(-1) === id ? t : t.at(-2) === id ? t.slice(0, -1) : [...t, id].slice(-50)));
      // something typed in the panel, about someone who is still there: the panel stays until that is decided
      const was = shownRef.current;
      if (was === id || !was || !graphRef.current.persons.has(was) || !askPanel(go, () => { setEditNext(undefined); v.select(was); })) go();
    };
    v.events.menu = (personId, x, y) => setCardMenu({ personId, x, y });
    v.events.pick = setPicked;
    v.events.focus = setFocus;
    const h = readPlace();
    const start = [h.p, initialInfo.homePersonId].find((id) => id && graph.persons.has(id)) ?? graph.persons.keys().next().value!;
    v.setGraph(graph, start);
    if (h.s && graph.persons.has(h.s)) v.select(h.s);
    setView(v);
    Object.assign(window, { __atavus: { view: v, debug: v.debug } }); // for checks from the console
    // the canvas renderer measures and draws text itself: redraw once web fonts arrive
    const onFonts = () => v.refreshTheme();
    document.fonts.addEventListener("loadingdone", onFonts);
    return () => { document.fonts.removeEventListener("loadingdone", onFonts); v.destroy(); };
  }, [initialGraph, initialInfo.homePersonId, initialSettings]);

  // the browser's Back and Forward
  const at = listPage && {
    l: listPage, a: about,
    ...(listPage === "chart" ? { k: chartOf.kind, of: chartOf.start, to: chartOf.person === chartOf.start ? undefined : chartOf.person }
      : listPage === "report" ? reportAt(reportOf) : listPage === "relationship" ? { of: relatedTo } : {}),
  };
  useBackForward(focus ? { p: focus, s: shown, pg: page, sec: page && part !== "overview" ? part : undefined, ...at } : undefined, (to) => {
    const g = graphRef.current, known = (id?: string) => (id && g.persons.has(id) ? id : undefined), list = listAt(to, g);
    if (view && known(to.p) && to.p !== view.focusId) view.focusOn(to.p!);
    view?.select(known(to.s));
    setPage(known(to.pg)); setPart((to.sec ?? "overview") as ProfileSection);
    setListPage(list.page); setAbout(list.about); setRelatedTo(list.relatedTo);
    if (list.chart) setChartOf(list.chart);
    if (list.report) setReportOf(list.report);
    if (list.page && sectionOf(list.page) === "settings") lastSetting.current = list.page;
    setShowSettings(false);
  });

  // after every change (edit, undo, redo): new graph into the same view, history and counts refreshed
  useEffect(() => {
    if (!view) return;
    if (may.edit) void api.history().then(setHist).catch(() => {});
    return onTreeChange((c) => {
      const text = c.kind === "edit" ? ago(c.label) : c.kind === "undo" ? t("Undone: {change}", { change: ago(c.label) }) : t("Redone: {change}", { change: ago(c.label) });
      if (!c.other) setToast({ text, undo: c.kind !== "undo" });
      else if (c.other.told) setToast({ text: `${c.other.by ?? t("On another page")}: ${text}` });
      void api.graph().then((g) => { if (!g.persons.size) { location.reload(); return; } /* the last person was removed */ graphRef.current = g; setGraph(g); view.updateGraph(g, homeRef.current); gone(g); });
      if (may.edit) void api.history().then(setHist);
      void api.tree().then((i) => { setDateFormat(i.options.dateFormat); setMonthNames(i.options.months); setInfo(i); });
    });
  }, [view]);
  // what others change comes in by itself
  useEffect(() => watchOthers((l) => changed({ version: l.version, label: l.label ?? t("The tree was changed"), kind: l.kind ?? "edit", other: { by: l.by, told: may.edit && !!l.label } }), (n) => { setSuggested(n); dispatchEvent(new Event(NEWS)); }), []);
  /** Someone removed the person whose page is open. */
  const gone = (g: FamilyGraph) => {
    setTrail((t) => { const left = t.filter((id) => g.persons.has(id)); return left.length === t.length ? t : left; });
    if (pageRef.current && !g.persons.has(pageRef.current)) { notAStep(); setPage(undefined); }
  };
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(undefined), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const undo = useCallback(async (seq?: number) => { try { await api.undo(seq); } catch (e) { setToast({ text: errorText(e), error: true }); } }, []);
  const redo = useCallback(async (seq?: number) => { try { await api.redo(seq); } catch (e) { setToast({ text: errorText(e), error: true }); } }, []);
  // Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z), except while typing or in a form
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!may.edit || !(e.ctrlKey || e.metaKey) || typing(e.target) || document.querySelector(".dialog")) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) { e.preventDefault(); void undo(); }
      else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); void redo(); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [undo, redo]);

  const openPage = useCallback((id: string | undefined, section: ProfileSection = "overview") => { setPage(id); setPart(section); }, []);
  /** The same page of someone else's profile; not when it was about doing something with this one. */
  const samePart = (): ProfileSection => (["related", "charts", "sites", "todo", "merge"].includes(partRef.current) ? "overview" : partRef.current);

  // the panel narrows the tree: that makes room for it, or keeps the shown person's card in sight; and count their copies
  const hadPanel = useRef(false);
  useEffect(() => {
    if (!view) return;
    const opens = !!shown && !hadPanel.current;
    if (!shown) {
      if (!hadPanel.current) return;
      hadPanel.current = false;
      const r = requestAnimationFrame(() => view.giveBack());
      return () => cancelAnimationFrame(r);
    }
    setCopies(view.copiesOf(shown));
    const r = requestAnimationFrame(() => {
      // on small screens the panel is a sheet over the tree's lower part
      const tree = view.element.getBoundingClientRect(), panel = document.querySelector(".panel")?.getBoundingClientRect();
      const sheet = !!panel && panel.left <= tree.left + 1 && panel.top < tree.bottom, covered = sheet ? tree.bottom - panel.top : 0;
      hadPanel.current = true;
      if (opens) view.makeRoom(shown, panel && !sheet ? panel.width : 0, covered); else view.reveal(shown, covered);
    });
    return () => cancelAnimationFrame(r);
  }, [view, shown, focus]);

  useTreeKeys(view, (id) => openPage(id));
  usePageFocus(listPage && `${listPage} ${listPage === "chart" ? chartOf.kind : listPage === "report" ? reportOf.kind : ""}`, page, shown);
  const [showKeys, setShowKeys] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "?" && !typing(e.target) && !document.querySelector(".dialog, .viewer")) { e.preventDefault(); setShowKeys(true); } };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  // keyboard: Esc closes the panel
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || typing(e.target)) return;
      if (pageRef.current) { e.stopImmediatePropagation(); /* not the list under it too */ setPage(undefined); return; }
      if (document.querySelector(".page, .dialog")) return; // those close themselves
      view?.select(undefined); view?.pick([]); setShowSettings(false);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [view]);

  // settings: apply at once, save shortly after the last change
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const changeSettings = useCallback((s: ViewSettings) => {
    setSettings(s);
    view?.setSettings(s);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void api.saveView(s).catch(console.error), 600);
  }, [view]);

  // theme and fonts: saved in this browser; the tree reads the new tokens once the fonts are in
  const changeLook = useCallback((a: Appearance) => {
    setLook(a);
    const scale = (l: Appearance) => SIZES.find((s) => s.id === l.size)?.scale ?? 1;
    if (a.size !== look.size) view?.zoomBy(scale(a) / scale(look));
    const fresh = () => { view?.refreshTheme(); chartRef.current?.refreshTheme(); };
    void applyAppearance(a).then(fresh);
    fresh();
  }, [view, look]);

  const closeList = useCallback(() => setListPage(undefined), []);
  const goHome = () => {
    if (onChart) { if (info.homePersonId) chartGo(info.homePersonId); return; }
    if (!view || !info.homePersonId) return;
    if (focus === info.homePersonId) view.centre(near(0.8)); else view.focusOn(info.homePersonId, near(READABLE));
  };
  const makeHome = async (id: string) => { await api.setHome(id); setInfo({ ...info, homePersonId: id }); };
  const open = (id: string) => view?.select(id);

  const toTree = (id: string) => { setListPage(undefined); openPage(undefined); view?.focusOn(id, near(READABLE)); view?.select(id); };
  const [printing, setPrinting] = useState<{ person: string; opened: Opened }>();
  const print = useCallback(() => { if (view?.focusId) setPrinting({ person: view.focusId, opened: view.opened }); }, [view]);
  useEffect(() => { // the browser would print the buttons and what happens to be in the window
    const onKey = (e: KeyboardEvent) => { if (!may.phone && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "p" && !document.querySelector(".page, .dialog, .viewer")) { e.preventDefault(); print(); } };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [print]);
  // T: show whoever is open or chosen in the tree, from a profile, a chart or the tree itself
  const showChosen = useRef<() => boolean>(() => false);
  showChosen.current = () => {
    const id = page ?? (onChart ? chartRef.current?.selectedId : listPage ? undefined : shown);
    if (!view || !id || !graph.persons.has(id)) return false;
    if (!page && !listPage && id === focus) view.centre(near(READABLE)); else toTree(id);
    return true;
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key.toLowerCase() !== "t" || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || document.querySelector(".dialog, .viewer, .menu-panel, .add-menu, .history")) return;
      if (showChosen.current()) e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  // the browser's own print button, while the tree is what one looks at: the part in the window, on one sheet, without the buttons around it
  useEffect(() => {
    const root = document.documentElement;
    let sheet: HTMLStyleElement | undefined;
    const after = () => { sheet?.remove(); sheet = undefined; root.classList.remove("print-tree"); };
    const before = () => {
      after();
      const box = host.current?.getBoundingClientRect();
      if (!box?.width || !box.height || document.querySelector(".page, .dialog, .viewer")) return;
      const wide = box.width >= box.height, [w, h] = wide ? [1000, 670] : [670, 980]; // what A4 and Letter both have room for inside the margins
      sheet = document.createElement("style");
      sheet.textContent = `@page { size: ${wide ? "landscape" : "portrait"}; margin: 10mm; } @media print { .tree-wrap { width: ${box.width}px !important; height: ${box.height}px !important; zoom: ${Math.min(w / box.width, h / box.height)}; } }`;
      document.head.append(sheet);
      root.classList.add("print-tree");
    };
    addEventListener("beforeprint", before); addEventListener("afterprint", after);
    return () => { removeEventListener("beforeprint", before); removeEventListener("afterprint", after); after(); };
  }, []);
  const tools = (
    <ViewTools onHome={onMap ? undefined : goHome} homeOff={!info.homePersonId}
      onZoom={(by) => (onMap ? mapRef.current : onChart ? chartRef.current : view)?.zoomBy(by)}
      onFit={() => { if (onMap) mapRef.current?.fit(true); else if (onChart) chartRef.current?.fit(true); else view?.fit(); }} onKeys={may.phone ? undefined : () => setShowKeys(true)}
      fitHint={onMap ? t("Show where nearly everything happened (0)") : onChart ? t("The whole chart in the window (0)") : t("The whole tree as it is opened now, in the window (0)")}
      onPrint={may.phone || onMap || onChart ? undefined : print}
      shown={onMap || onChart ? undefined : showSettings} onShown={() => setShowSettings(!showSettings)}>
      {showSettings && !onMap && !onChart && <SettingsPanel value={settings} onChange={changeSettings} onClose={() => setShowSettings(false)} />}
    </ViewTools>
  );
  const listProps = { graph, homeId: info.homePersonId, onClose: closeList, onPerson: openPage };

  return (
    <Nav.Provider value={{ current: listPage === "report" ? reportOf.kind : listPage === "chart" ? chartOf.kind : listPage, counts, open: (id) => (id === "library" ? openLibrary() : openItem(id)) }}>
    <div className={`app${may.phone ? " phone" : ""}`}>
      <header className="bar">
        <TreeMenu name={info.name} count={info.counts.persons} onNew={() => setNewTree(true)} onImport={() => openItem("import")} onManage={() => openItem("trees")} />
        <Search graph={graph} at={lookedAt} onFeature={(id) => { setAbout(undefined); openItem(id); }} onPick={(id) => {
          if (onReport) { setReportOf({ ...reportOf, person: id, surname: undefined }); return; }
          if (onChart) { chartGo(id); return; }
          view?.focusOn(id, near(READABLE)); view?.select(id); if (page) openPage(id, samePart());
        }} />
        <div className="tools">
          {may.edit && <>
          <button onClick={() => void undo()} disabled={!hist?.undo} title={hist?.undo ? t("Undo: {change} (Ctrl+Z)", { change: ago(hist.undo) }) : t("Undo (Ctrl+Z)")} aria-label={t("Undo")}>↶</button>
          <button onClick={() => void redo()} disabled={!hist?.redo} title={hist?.redo ? t("Redo: {change} (Ctrl+Y)", { change: ago(hist.redo) }) : t("Redo (Ctrl+Y)")} aria-label={t("Redo")}>↷</button>
          <HistoryMenu hist={hist} onUndo={(e) => void (e.undone ? redo : undo)(e.seq)} />
          </>}
          {may.edit && allowed("suggestions") && suggested > 0 && <button className={listPage === "suggestions" && !page ? "on" : ""} title={t("From relatives and assistants")} onClick={() => openItem("suggestions")}>{tn(suggested, "{n} suggestion", "{n} suggestions")}</button>}
          {worry && <button className="danger" title={worry} onClick={() => openItem("backups")}>{t("Backups!")}</button>}
          {may.phone ? <button className={listPage === "phone-menu" ? "on" : ""} onClick={() => (listPage === "phone-menu" ? closeList() : openItem("phone-menu"))}>☰ {t("Menu")}</button> : <>
            <button className={section === "library" || (listPage === "library" && !page) ? "on" : ""} onClick={() => (listPage === "library" && !page ? closeList() : (setAbout(undefined), openLibrary()))}>☰ {t("Lists & charts")}</button>
            <button className={section === "settings" ? "on" : ""} onClick={() => (section === "settings" ? closeList() : openItem(lastSetting.current ?? firstSetting()))}>⚙ {t("Settings")}</button>
            {DONATE && may.edit && <a className="button bar-give" href={DONATE} target="_blank" rel="noopener noreferrer" title={`${t("Donate…")} ${t("Opens a page in your browser")}`} aria-label={t("Donate…")}>♡</a>}
            {me.user && !me.user.guest && <button className="li-me" title={t("Signed in as {name}", { name: me.user.name })} aria-label={t("My account")} onClick={() => openItem("account")}>{[...me.user.name][0]!.toUpperCase()}</button>}
          </>}
        </div>
      </header>
      <div className="body">
        <main className="tree-wrap" inert={!!listPage || !!page}>
          <h1 className="sr">{t("Family tree: {name}", { name: info.name })}</h1>
          {view && focus && <TreeWords graph={graph} around={focus} chosen={shown} onChoose={(id) => view.select(id)} />}
          <div className="tree" ref={host} tabIndex={0} role="application" aria-label={t("The tree: Enter chooses someone, the arrow keys go to parents, children, partners, brothers and sisters, and Enter again opens the profile")} />
          {view && picked.length > 0 && (
            <div className="pick-bar" role="status">
              <strong>{tn(picked.length, "{n} picked", "{n} picked")}</strong>
              <span className="muted small">{t("Ctrl-click people in the tree to add or take away")}</span>
              {may.edit && <button className="danger" onClick={() => setRemovingPicked(true)}>{t("Remove…")}</button>}
              {may.edit && picked.length > 1 && picked.length <= 50 && <button onClick={() => setLinking(true)}>{t("Link…")}</button>}
              {may.edit && <button onClick={() => setExporting({ people: picked })}>{t("Export…")}</button>}
              <button onClick={() => view.pick([])}>{t("Clear")}</button>
            </div>
          )}
          {!listPage && !page && tools}
          {may.edit && view && shown && graph.persons.has(shown) && <CardPlus view={view} graph={graph} personId={shown} copies={copies} onPick={(choice) => setAdding({ personId: shown, choice })} />}
          {may.edit && view && !picked.length && <HoverPlus view={view} graph={graph} not={shown} onPick={(personId, choice) => setAdding({ personId, choice })} />}
        </main>
        {view && shown && (
          <PersonPanel covered={!!listPage || !!page} personId={shown} canGoBack={trail.length > 1} isFocus={shown === focus} isHome={shown === info.homePersonId} copies={copies}
            onBack={() => open(trail.at(-2)!)} onClose={() => view.select(undefined)} onPerson={open}
            onFocus={() => { view.focusOn(shown); view.select(shown); }} onJump={() => view.jumpToTree(shown)} onHome={() => void makeHome(shown)}
            onSection={(s) => openPage(shown, s)} view={view} graph={graph} homeId={info.homePersonId} onAdd={(choice) => setAdding({ personId: shown, choice })}
            edit={editNext === shown} onEditing={() => setEditNext(undefined)} />
        )}
        {view && cardMenu && graph.persons.has(cardMenu.personId) && (
          <CardMenu key={`${cardMenu.personId} ${cardMenu.x} ${cardMenu.y}`} at={cardMenu} graph={graph} view={view} inTree={cardMenu.personId === focus} isHome={cardMenu.personId === info.homePersonId}
            copies={view.copiesOf(cardMenu.personId)} onClose={() => setCardMenu(undefined)} onEdit={() => { setEditNext(cardMenu.personId); view.select(cardMenu.personId); }}
            onAdd={(choice) => setAdding({ personId: cardMenu.personId, choice })} onShowInTree={() => { view.focusOn(cardMenu.personId); view.select(cardMenu.personId); }}
            onJump={() => view.jumpToTree(cardMenu.personId)} onSection={(s) => openPage(cardMenu.personId, s)} onHome={() => void makeHome(cardMenu.personId)} onSaid={(text) => setToast({ text })} />
        )}
        {listPage === "library" && <LibraryPage about={about && graph.persons.has(about) ? displayName(graph.persons.get(about)!) : undefined} onClose={closeList} />}
        {listPage === "phone-menu" && <PhoneMenu onClose={closeList} onTree={closeList} />}
        {listPage === "checks" && <ChecksPage error={countError} onClose={closeList} />}
        {listPage === "account" && <AccountPage onClose={closeList} />}
        {listPage === "look" && <LookPage look={look} onLook={changeLook} onClose={closeList} />}
        {listPage === "place-lists" && <LocatePage key="lists" only onClose={closeList} />}
        {listPage === "search-sites" && <SearchSitesPage onClose={closeList} />}
        {listPage === "about" && <AboutPage onClose={closeList} />}
        {listPage === "backups" && <BackupsPage onClose={closeList} />}
        {listPage === "disconnected" && <DisconnectedPage graph={graph} homeId={info.homePersonId} onClose={closeList} onPerson={toTree} />}
        {listPage === "remove-branch" && <BranchPage graph={graph} homeId={info.homePersonId} startId={shown} onClose={closeList} onPerson={toTree} />}
        {listPage === "consistency" && <ConsistencyPage {...listProps} />}
        {listPage === "duplicates" && <DuplicatesPage graph={graph} onClose={closeList} onPerson={openPage} />}
        {listPage === "media" && <MediaPage graph={graph} onFaces={() => openItem("faces")} onFolder={() => setAddPhotos(true)} onClose={closeList} onPerson={openPage} />}
        {listPage === "faces" && <FacesPage graph={graph} onClose={closeList} onPerson={openPage} />}
        {listPage === "places" && <PlacesPage key={openAt?.id} start={openAt?.c === "places" ? openAt.id : undefined} onClose={closeList} onPerson={openPage} onReport={(place) => { setReportOf({ kind: "place", person: reportOf.person, place }); setListPage("report"); }} />}
        {listPage === "sources" && <SourcesPage key={openAt?.id} start={openAt?.c === "sources" ? openAt.id : undefined} startRepo={openAt?.c === "repositories" ? openAt.id : undefined} onClose={closeList} onPerson={openPage} onReport={(source) => { setReportOf({ ...reportOf, kind: "source-report", source }); setListPage("report"); }} />}
        {listPage === "data-check" && <DataCheckPage onClose={closeList} onPerson={openPage} onLeftovers={() => openItem("consistency")} onReplace={(find) => { setFindStart(find); setListPage("find-replace"); }} />}
        {listPage === "unreadable" && <GapsPage onClose={closeList} onPerson={openPage} />}
        {listPage === "find-replace" && <ReplacePage onClose={closeList} onPerson={openPage} start={findStart} />}
        {listPage === "locate" && <LocatePage onLists={() => openItem("place-lists")} onClose={closeList} />}
        {listPage === "map" && <MapPage graph={graph} homeId={info.homePersonId} startPerson={about ?? shown ?? focus} viewRef={mapRef} covered={!!page} tools={onMap && tools} onClose={closeList} onPerson={openPage} onLocate={() => openItem("locate")} />}
        {listPage === "relationship" && <KinshipPage key={relatedTo} graph={graph} homeId={info.homePersonId} startB={relatedTo ?? shown ?? focus} onClose={closeList} onPerson={openPage} onReport={(person, other) => { setReportOf({ ...reportOf, kind: "related", person, other }); setListPage("report"); }} />}
        {listPage === "chart" && (
          <ChartPage key={chartOf.kind} kindId={chartOf.kind} startPerson={chartOf.start} person={chartOf.person} onChartPerson={(id) => setChartOf({ ...chartOf, person: id })} graph={graph} homeId={info.homePersonId} viewRef={chartRef} covered={!!page} tools={onChart && tools} onClose={closeList} onPerson={openPage}
            onShowInTree={toTree} />
        )}
        {listPage === "report" && (
          <ReportPage key={reportOf.kind} of={reportOf} onOf={(change) => setReportOf({ ...reportOf, ...change })} graph={graph} homeId={info.homePersonId} covered={!!page} onClose={closeList} onPerson={openPage} />
        )}
        {listPage === "book" && <BookPage graph={graph} homeId={info.homePersonId} person={about ?? shown} covered={!!page} onClose={closeList} />}
        {listPage === "trees" && <TreesPage onClose={closeList} onExport={() => setExporting({})} onImport={() => openItem("import")} onReport={() => setListPage("import-report")} onRenamed={() => void api.tree().then(setInfo)} />}
        {listPage === "import" && <ImportPage treeName={info.name} onClose={closeList} onExport={() => setExporting({})} onAside={() => setListPage("aside")} />}
        {listPage === "aside" && <AsidePage graph={graph} onClose={closeList} onPerson={openPage} onImport={() => openItem("import")} onShow={(ids) => { setTheseOnly(ids); setListPage("people"); }} />}
        {listPage === "import-report" && <ImportReportPage onClose={closeList} onPhotos={() => setAddPhotos(true)} />}
        {listPage === "viewers" && <PeoplePage onClose={closeList} onCalendar={() => openItem("calendar")} />}
        {listPage === "assistants" && <AssistantsPage onClose={closeList} />}
        {listPage === "tree-settings" && <TreeSettingsPage info={info} graph={graph} onClose={closeList} />}
        {listPage === "people" && <PeopleList {...listProps} only={theseOnly} onReport={(filter) => { listThose(filter); openItem("people-list"); }} onExport={(people) => setExporting({ people })} onPick={(ids) => { setListPage(undefined); view?.pick(ids); }} />}
        {listPage === "families" && <FamiliesList {...listProps} />}
        {listPage === "events" && <EventsList {...listProps} />}
        {listPage === "notes" && <NotesList {...listProps} />}
        {listPage === "worth" && <WorthPage graph={graph} onClose={closeList} onPerson={openPage} onReport={() => openItem("look-for", info.homePersonId)} />}
        {listPage === "todos" && <TodoPage graph={graph} onClose={closeList} onPerson={openPage} />}
        {listPage === "private" && <MarkedList {...listProps} onOpen={(c, id) => { openItem(c === "places" ? "places" : "sources"); setOpenAt({ c, id }); }} />}
        {listPage === "suggestions" && <SuggestionsPage graph={graph} onClose={closeList} onPerson={openPage} />}
        <ParentsToo />
        <MergeFamilies />
        {view && page && graph.persons.has(page) && (
          <ProfilePage personId={page} graph={graph} view={view} homeId={info.homePersonId} isHome={page === info.homePersonId} onClose={() => openPage(undefined)}
            section={part} onSection={(s) => openPage(page, s)} onChart={(id) => { setAbout(page); openItem(id, page); }} onAdd={(choice) => setAdding({ personId: page, choice })}
            onPerson={(id) => { const s = samePart(); view.select(id); openPage(id, s); }} onShowInTree={() => toTree(page)} onHome={() => void makeHome(page)} />
        )}
      </div>
      {adding && !adding.choice && graph.persons.has(adding.personId) && <LinkTo key={adding.personId} graph={graph} personId={adding.personId} onClose={() => setAdding(undefined)} />}
      {adding?.choice && graph.persons.has(adding.personId) && (
        <AddRelativeDialog key={`${adding.personId} ${adding.choice.as} ${adding.choice.sex} ${adding.choice.familyId ?? ""}`} graph={graph} personId={adding.personId} choice={adding.choice} onClose={() => setAdding(undefined)} />
      )}
      {linking && <LinkPicked graph={graph} ids={picked} onClose={() => setLinking(false)} />}
      {removingPicked && (
        <RemoveMany graph={graph} homeId={info.homePersonId} ids={picked} title={tn(picked.length, "Remove this person?", "Remove these {n} people?")}
          what={t("picked in the tree")} onClose={() => setRemovingPicked(false)} />
      )}
      {newTree && <NewTreeDialog onClose={() => setNewTree(false)} />}
      {addPhotos && <PhotoFolderDialog onClose={() => setAddPhotos(false)} />}
      {exporting && <ExportDialog graph={graph} personId={shown ?? focus} people={exporting.people} onClose={() => setExporting(undefined)} />}
      <WhoseDialog />
      {printing && <PrintTree {...printing} onClose={() => setPrinting(undefined)} />}
      {showKeys && <KeysDialog onClose={() => setShowKeys(false)} />}
      <div role="status">{toast && (
        <div className={`toast${toast.error ? " error" : ""}`}>
          <span>{toast.text}</span>
          {toast.undo && <button className="link" onClick={() => void undo()}>{t("Undo")}</button>}
          <button className="icon small" aria-label={t("Dismiss")} onClick={() => setToast(undefined)}>×</button>
        </div>
      )}</div>
    </div>
    </Nav.Provider>
  );
}

// ---------------------------------------------------------------- history

function HistoryMenu({ hist, onUndo }: { hist?: HistoryInfo; onUndo: (e: HistoryInfo["entries"][number]) => void }) {
  const [open, setOpen] = useState(false);
  const fmt = (at: string) => new Date(at).toLocaleString(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <span className="history-wrap">
      <button className={open ? "on" : ""} aria-expanded={open} onClick={() => setOpen(!open)} title={t("Changes made to the tree")} disabled={!hist?.entries.length}>{t("History")}</button>
      {open && hist && (
        <div className="history" role="dialog" aria-label={t("History of changes")}>
          <div className="row"><strong>{t("Changes")}</strong><button className="x" onClick={() => setOpen(false)} aria-label={t("Close")}>×</button></div>
          <ol>
            {hist.entries.map((e) => (
              <li key={e.seq} className={e.undone ? "undone" : ""}><span>{ago(e.label)}</span><span className="muted small">{e.undone ? t("undone") : fmt(e.at)}{e.by && ` · ${e.by}`}{e.may && <> · <button className="link small" onClick={() => onUndo(e)}>{e.undone ? t("Redo") : t("Undo")}</button></>}</span></li>
            ))}
          </ol>
          <p className="muted small">{t("Saved as you go. Undo takes back one change; what came after it stays. A backup of the whole tree is made before the first change of each hour.")}</p>
        </div>
      )}
    </span>
  );
}

// ---------------------------------------------------------------- search

function Search({ graph, at, onPick, onFeature }: { graph: FamilyGraph; /** Who is open now. */ at?: string; onPick: (id: string) => void; onFeature: (id: string) => void }) {
  const index = useSearchIndex(graph);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const stars = useStars(), empty = !q.trim(), picked = useRef<string>(undefined);
  // the search is over once someone else was opened in another way; until then it stays, to try the next one
  useEffect(() => { if (at && at !== picked.current && document.activeElement !== input.current) setQ(""); }, [at]);
  /** Before anything is typed: those starred, and those opened last. */
  const quick = useMemo(() => {
    if (!open || !empty) return [];
    const there = (l: string[], head: string) => l.flatMap((id) => graph.persons.get(id) ?? []).map((p, i) => ({ p, head: i ? undefined : head }));
    return [...there(stars, t("Starred")), ...there(recent().filter((id) => id !== at && !stars.includes(id)).slice(0, 10), t("Opened last"))];
  }, [open, empty, stars, graph, at]);
  const found = useMemo(() => (q.trim() ? searchNames(index, q, 30).map((h) => ({ p: graph.persons.get(h.id)!, similar: h.match >= 2, place: h.place })) : []), [index, graph, q]);

  const results: { p: GraphPerson; place?: string; head?: string }[] = empty ? quick : found.map((r, i) => ({ p: r.p, place: r.place, head: r.place ? (found[i - 1]?.place ? undefined : t("Lived there")) : r.similar && !found[i - 1]?.similar ? t("Similar names") : undefined }));
  const features = useMemo(() => findFeatures(q), [q]);
  const last = results.length + features.length - 1;

  // "/" or Ctrl+K jumps to the search box
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "/" && !(e.target instanceof HTMLInputElement)) || (e.key === "k" && (e.ctrlKey || e.metaKey))) {
        e.preventDefault(); input.current?.focus(); input.current?.select();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const pick = (p: GraphPerson | undefined) => {
    if (!p) return;
    picked.current = p.id;
    onPick(p.id);
    setOpen(false);
    input.current?.blur();
  };
  const go = (id: string) => { onFeature(id); setQ(""); setOpen(false); input.current?.blur(); };
  return (
    <div className="search">
      <input ref={input} type="search" placeholder={may.phone ? t("Search") : t("Search people and features  ( / )")} aria-label={t("Search people and features")} role="combobox" aria-expanded={open && (!empty || quick.length > 0)} aria-controls="search-found" aria-activedescendant={open && active >= 0 && active <= last ? `found-${active}` : undefined} value={q} spellCheck={false}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(e.target.value.trim() ? 0 : -1); }}
        onFocus={() => { setOpen(true); if (empty) setActive(-1); }} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, last)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter") { const f = features[active - results.length]; if (f) go(f.id); else pick(results[active]?.p); }
          else if (e.key === "Escape") { setOpen(false); input.current?.blur(); }
        }} />
      {open && (!empty || quick.length > 0) && (
        <div className="results" id="search-found" role="listbox" aria-label={t("Found")}>
          {(results.length > 0 || !features.length) && <ul role="group" aria-label={t("People")}>
            {results.length === 0 && <li className="none" role="status">{t("Nothing found. Try fewer letters, or another spelling.")}</li>}
            {results.map(({ p, head, place }, i) => (
              <li key={p.id} id={`found-${i}`} role="option" aria-selected={i === active} data-head={head} className={i === active ? "active" : ""} onMouseDown={(e) => { e.preventDefault(); pick(p); }} onMouseEnter={() => setActive(i)}>
                <Avatar person={p} />
                <span className="nm">{displayName(p)}{place && <span className="muted"> · {place}</span>}</span>
                <span className="muted">{years(p)}</span>
              </li>
            ))}
          </ul>}
          {/* always in sight under the people, however many there are */}
          {features.length > 0 && <ul className="feats" role="group" aria-label={t("Features")}>
            {features.map((f, i) => (
              <li key={f.id} id={`found-${results.length + i}`} role="option" aria-selected={results.length + i === active} className={results.length + i === active ? "active" : ""} onMouseDown={(e) => { e.preventDefault(); go(f.id); }} onMouseEnter={() => setActive(results.length + i)}>
                <span className="nm">{f.label}</span><span className="muted">{f.where}</span>
              </li>
            ))}
          </ul>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- view settings

const SLIDERS: { key: keyof ViewSettings; label: Marked; min: number; max: number; off?: boolean; names?: Marked[]; hint: Marked }[] = [
  { key: "ancestorGens", label: msg("Generations up"), min: 1, max: 12, hint: msg("Ancestors shown above the focus person") },
  { key: "descendantGens", label: msg("Generations down"), min: 0, max: 8, hint: msg("Children, grandchildren…") },
  { key: "siblingDescendantGens", label: msg("Siblings' families"), min: 0, max: 4, hint: msg("Generations shown below brothers, sisters and cousins") },
  { key: "halfSiblingGens", label: msg("Half-siblings"), min: 0, max: 3, names: [msg("off"), msg("shown"), msg("+ their children"), msg("+ grandchildren")],
    hint: msg("The parents' other partners, and their children beside the focus") },
  { key: "autoCollapse", label: msg("Fold big families over"), min: 0, max: 60, off: true, hint: msg("Families with more children start folded (+N)") },
  { key: "compactFromGen", label: msg("Small boxes from generation"), min: 0, max: 10, off: true, hint: msg("Older generations get narrower boxes") },
];

/** On the tree, a chart or the map: home, zoom, fit and, on the tree, what is shown. */
function ViewTools({ onHome, homeOff, onZoom, onFit, fitHint, onKeys, onPrint, shown, onShown, children }: {
  onHome?: () => void; homeOff: boolean; onZoom: (by: number) => void; onFit: () => void; fitHint: string; onKeys?: () => void; onPrint?: () => void; /** Is the panel open? Undefined: there is none here. */ shown?: boolean; onShown: () => void; children?: ReactNode;
}) {
  return (
    <div className="view-tools">
      {children}
      <span className="vt-group">
        {onHome && <button onClick={onHome} disabled={homeOff} title={t("Go to the home person")}>⌂ {t("Home")}</button>}
        <button onClick={() => onZoom(1 / 1.25)} title={t("Zoom out (−)")} aria-label={t("Zoom out")}>−</button>
        <button onClick={() => onZoom(1.25)} title={t("Zoom in (+)")} aria-label={t("Zoom in")}>+</button>
        <button onClick={onFit} title={fitHint}>{t("Fit")}</button>
      </span>
      {onPrint && <span className="vt-group"><button onClick={onPrint} title={t("Print or save the tree as it is opened now (Ctrl + P)")}>{t("Print…")}</button></span>}
      {shown !== undefined && <span className="vt-group"><button className={shown ? "on" : ""} aria-expanded={shown} onClick={onShown} title={t("How many generations, half-siblings, big families")}>{t("What's shown")}</button></span>}
      {onKeys && <span className="vt-group"><button onClick={onKeys} title={t("Keys and mouse (?)")} aria-label={t("Keys and mouse")}>?</button></span>}
    </div>
  );
}

function SettingsPanel({ value, onChange, onClose }: { value: ViewSettings; onChange: (s: ViewSettings) => void; onClose: () => void }) {
  return (
    <div className="settings" role="dialog" aria-label={t("What the tree shows")}>
      <div className="row"><strong>{t("What the tree shows")}</strong><button className="x" onClick={onClose} aria-label={t("Close")}>×</button></div>
      {SLIDERS.map((s) => (
        <label key={s.key} title={say(s.hint)}>
          <span className="row"><span>{say(s.label)}</span><b>{s.names?.[value[s.key]] ? say(s.names[value[s.key]]!) : s.off && !value[s.key] ? t("off") : value[s.key]}</b></span>
          <input type="range" min={s.min} max={s.max} value={value[s.key]} onChange={(e) => onChange({ ...value, [s.key]: Number(e.target.value) })} />
        </label>
      ))}
      <div className="row">
        <span className="muted">{me.login ? t("Saved for you, for this tree") : t("Saved for this tree")}</span>
        <button onClick={() => onChange(DEFAULT_SETTINGS)}>{t("Reset")}</button>
      </div>
    </div>
  );
}

/** Settings › Look: for this browser, at once. */
function LookPage({ look, onLook, onClose }: { look: Appearance; onLook: (a: Appearance) => void; onClose: () => void }) {
  const row = (label: string, hint: string, key: "theme" | "font" | "size" | "motion", all: readonly { id: string; label: Marked; hint: Marked }[]) => (
    <label className="set-row"><div><strong>{label}</strong><span className="muted small">{hint}</span></div>
      <select value={look[key]} onChange={(e) => onLook({ ...look, [key]: e.target.value })}>{all.map((x) => <option key={x.id} value={x.id}>{say(x.label)} ({lower(say(x.hint))})</option>)}</select></label>
  );
  const there = useLanguages();
  return (
    <ToolPage name="look-page" label={t("Look")} onClose={onClose}>
      <p className="muted">{t("For you, in this browser.")}</p>
      <div>
        <label className="set-row"><div><strong>{t("Language")}</strong><span className="muted small">{t("Of the program. What isn't translated yet is in English, and what people wrote in the tree stays as it is")}</span></div>
          <LanguageChoice there={there} /></label><DraftNote there={there} />
        {may.own && there?.problems.map((p) => <p key={p.file} className="error small">{t("The language file {file} can't be used: {why}", { file: p.file, why: p.why })}</p>)}
        {row(t("Theme"), t("Colours of the whole program"), "theme", THEMES)}{row(t("Font"), t("Names, headings and text"), "font", FONTS)}{row(t("Text size"), t("Everywhere. The tree comes nearer instead, and you can zoom it as always"), "size", SIZES)}
        {row(t("Movement"), look.motion === "auto" && asksStill.matches ? t("This computer asks for no animations, as Windows does over remote desktop. Choose On to have them here") : t("Gliding when you zoom, drag or go to someone"), "motion", MOTIONS)}</div>
    </ToolPage>
  );
}
