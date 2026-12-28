// Lists & charts › every kind of chart (layout/charts.ts): the chart to zoom
// around in, the choices its kind offers, and the same chart as a file. The
// search box, Home and the zoom buttons in the top bar work on the open chart.

import { PageBar } from "./Menus";
import { may } from "./me";
import { doing } from "./doing";
import { treeUrl } from "./tree-address";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { ChartData } from "@atavus/layout/chart";
import { chartKind, readValues, SHOWN, type ChartKind, type ChartOption, type ChartValues } from "@atavus/layout/charts";
import { IMAGE_SIZES, imageFor, MOST_SHEETS, PAPER_SIZES, PAPERS, sheetsFor, type ImageSize, type PaperId, type PaperSize } from "@atavus/layout/paper";
import { PAPER_KEY, usualPaper } from "./paper";
import type { Opened } from "@atavus/layout/shown";
import { decimal, choiceLabel, keptWord, tn, msg, t, say, displayName, years, type FamilyGraph } from "@atavus/model";
import { ChartView, type ChartSpot } from "@atavus/treeview";
import { api, errorText, onTreeChange } from "./api";
import { printFile } from "./print";
import { ChapterPeople } from "./book/Picks";
import { HistoryDialog } from "./HistoryDialog";
import { Avatar, personPhotoUrl } from "./Avatar";
import { Dialog } from "./editors";
import { PersonPicker } from "./Relatives";

/** Where each kind of chart was left, for opening it again. start: whom it was opened for. */
const left = new Map<string, { start?: string; person?: string; people: string[]; values: ChartValues; spot: ChartSpot; selected?: string }>();
const asText = (v: ChartValues) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)]));

/** kindId: which chart. startPerson: whom it is about when it opens. person: whom it has been turned to since. */
export function ChartPage({ kindId, startPerson, person: asked, onChartPerson, graph, homeId, viewRef, covered, tools, onClose, onPerson, onShowInTree }: {
  kindId: string; startPerson?: string; person?: string; onChartPerson: (id: string | undefined) => void;
  graph: FamilyGraph; homeId?: string; viewRef: RefObject<ChartView | null>; /** Someone's page lies over the chart. */ covered: boolean; /** Home, zoom and centre, on the chart. */ tools: ReactNode; onClose: () => void; onPerson: (id: string) => void; onShowInTree: (id: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const kind = chartKind(kindId)!;
  const was = left.get(kindId), same = was && (!kind.person || was.start === startPerson) ? was : undefined;
  const [values, setValues] = useState<ChartValues>(() => ({ ...readValues(kind, {}), ...was?.values }));
  const [first] = useState(same?.person ?? startPerson);
  const about = kind.person ? [asked, first, homeId].find((id) => id && graph.persons.has(id)) ?? graph.persons.keys().next().value : undefined;
  const [people, setPeople] = useState<string[]>(() => was?.people ?? []);
  const picks = !!kind.picks?.(values);
  // nobody picked yet: the person it was about
  const picked = useMemo(() => { const l = people.filter((id) => graph.persons.has(id)); return l.length ? l : about ? [about] : []; }, [people, about, graph]);
  const ask = useMemo(() => ({ ...asText(values), ...(about && { person: about }), ...(picks && { people: picked.join(",") }) }), [values, about, picks, picked]);
  const key = JSON.stringify(ask);
  const [got, setGot] = useState<{ key: string; about?: string; chart: ChartData }>();
  const [picking, setPicking] = useState(false);
  const [history, setHistory] = useState(false);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [saving, setSaving] = useState(false);
  const back = useRef(same);
  const shownKey = useRef<string>(undefined);
  const openRef = useRef(onPerson);
  openRef.current = onPerson;

  useEffect(() => {
    const v = new ChartView(host.current!, personPhotoUrl);
    v.events.select = setSelected;
    v.events.open = (id) => openRef.current(id);
    viewRef.current = v;
    Object.assign(window, { __atavusChart: v }); // for checks from the console
    return () => { viewRef.current = null; v.destroy(); };
  }, [viewRef]);

  useEffect(() => onTreeChange(() => setVersion((v) => v + 1)), []);
  useEffect(() => {
    let live = true;
    setError(undefined);
    api.chart(kindId, ask).then((chart) => live && setGot({ key, about, chart })).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [kindId, key, version, homeId]);

  useEffect(() => {
    const v = viewRef.current;
    if (!v || !got) return;
    const fresh = shownKey.current !== got.key;
    shownKey.current = got.key;
    v.setData(got.chart, graph, got.about ?? homeId, fresh);
    if (fresh && got.about) v.begin(got.about);
    if (back.current) { v.spot = back.current.spot; if (back.current.selected && v.has(back.current.selected)) v.select(back.current.selected); }
    back.current = undefined;
  }, [got, graph, homeId, viewRef]);
  // remembered when the page closes (before the view itself is gone: effects are undone in order)
  const now = useRef<() => void>(() => {});
  now.current = () => { const v = viewRef.current; if (v && got) left.set(kindId, { start: startPerson, person: about, people, values, spot: v.spot, selected }); };
  const close = () => { now.current(); onClose(); };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (covered || document.querySelector(".dialog") || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const v = viewRef.current;
      if (e.key === "Escape") { if (v?.selectedId) v.select(undefined); else closeRef.current(); }
      else if (e.key === "+" || e.key === "=") v?.zoomBy(1.25);
      else if (e.key === "-") v?.zoomBy(0.8);
      else if (e.key === "0") v?.fit(true);
      else if (v?.steer(e.key)) e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [viewRef, covered]);

  const chart = got?.key === key ? got.chart : undefined, p = selected ? graph.persons.get(selected) : undefined;
  const others = selected ? viewRef.current?.placesOf(selected) ?? 0 : 0;
  const total = graph.persons.size, who = about ? graph.persons.get(about) : undefined;
  const set = (o: ChartOption, v: number) => {
    const next = { ...values, [o.id]: v };
    setValues(next);
    if (!picks && kind.picks?.(next)) setPicking(true);
  };
  return (
    <div className="page chart-page" role="region" aria-label={say(kind.label)}>
      <PageBar title={say(kind.label)} onClose={close}>
        {picks ? <button className="chart-who" onClick={() => setPicking(true)} title={t("Choose the people")}>{tn(picked.length, "{n} person", "{n} people")} ▾</button>
          : who && <button className="chart-who" onClick={() => setPicking(true)} title={t("Choose another person")}>{displayName(who)} ▾</button>}
        {kind.options.filter((o) => !o.when || o.when(values)).map((o) => (o.choices ? (
          <select key={o.id} value={values[o.id]} onChange={(e) => set(o, Number(e.target.value))} aria-label={say(o.label)} title={say(o.label)}>
            {o.choices.filter((c) => !c.over || total > c.over).map((c) => <option key={c.value} value={c.value}>{hasTwin(kind, o) ? `${say(o.label)}: ${choiceLabel(c.label)}` : choiceLabel(c.label)}</option>)}
          </select>
        ) : (
          <label key={o.id} className="check"><input type="checkbox" checked={!!values[o.id]} onChange={(e) => set(o, e.target.checked ? 1 : 0)} /> {say(o.label)}</label>
        )))}
        {may.edit && kind.history && !!values.history && <button onClick={() => setHistory(true)} title={t("Choose countries and add events of your own")}>{t("History…")}</button>}
        <button onClick={() => viewRef.current?.fit(true)} title={t("Show the whole chart (0)")}>{t("Show all")}</button>
        <button className="primary" onClick={() => setSaving(true)} disabled={!chart}>{t("Print or save…")}</button>
      </PageBar>
      <div className="chart-wrap">
        <div className="chart" ref={host} role="application" aria-label={t("Chart: drag to move, scroll to zoom")} />
        {tools}
        {!!chart?.time?.more && <div className="chart-note" role="status">{t("The {people} nearest are shown, {more} more are not", { people: chart.people, more: chart.time.more })}</div>}
        {!chart && !error && <div className="chart-msg" role="status"><div className="spinner" />{t("Making the chart…")}</div>}
        {error && <div className="chart-msg error" role="alert">{error}<button onClick={() => setVersion(version + 1)}>{t("Try again")}</button></div>}
        {p && (
          <div className="chart-person" role="status">
            <Avatar person={p} size={44} />
            <span className="who"><strong>{displayName(p)}</strong><span className="muted small">{years(p)}{others > 0 && ` · ${tn(others + 1, "shown in {n} place", "shown in {n} places")}`}</span></span>
            <span className="acts">
              <button onClick={() => onPerson(p.id)}>{t("Profile")}</button>
              <button onClick={() => { now.current(); onShowInTree(p.id); }} title={t("The tree around this person (T)")}>{t("Show in tree")}</button>
              {kind.person && !picks && p.id !== about && <button onClick={() => onChartPerson(p.id)} title={t("Make this chart about them")}>{t("Chart from here")}</button>}
              {others > 0 && <button onClick={() => viewRef.current?.nextPlace(p.id)} title={t("Go to the next place this person is shown in")}>{t("Next place")}</button>}
            </span>
            <button className="x" onClick={() => viewRef.current?.select(undefined)} aria-label={t("Close")}>×</button>
          </div>
        )}
      </div>
      {picking && picks && (
        <Dialog title={t("Whose lives?")} readOnly onClose={() => setPicking(false)} onSave={() => {}}>
          <ChapterPeople people={picked} graph={graph} onChange={setPeople} title={t("Whose life?")} sorted />
        </Dialog>
      )}
      {history && <HistoryDialog shown={new Set(chart?.time?.sets.map((s) => s.id))} onClose={(changed) => { setHistory(false); if (changed) setVersion((v) => v + 1); }} />}
      {picking && !picks && (
        <Dialog title={t("Who is the chart about?")} readOnly onClose={() => setPicking(false)} onSave={() => {}}>
          <PersonPicker graph={graph} picked={about} onPick={(id) => { setPicking(false); onChartPerson(id); }} />
        </Dialog>
      )}
      {saving && chart && <SaveDialog kind={kind} ask={ask} chart={chart} onClose={() => setSaving(false)} />}
    </div>
  );
}

/** Two choices with the same words ("4 generations" up and down) need their name with them. */
const hasTwin = (kind: ChartKind, o: ChartOption) => {
  const first = (x: ChartOption) => (x.choices?.[0] ? choiceLabel(x.choices[0].label) : "");
  return kind.options.some((x) => x !== o && first(x) === first(o));
};

/** The drawing as a picture of that many pixels. */
async function toPng(svg: Blob, w: number, h: number): Promise<Blob> {
  const url = URL.createObjectURL(svg), failed = () => new Error(t("The image could not be made. Try a smaller size."));
  try {
    const img = new Image(), canvas = document.createElement("canvas");
    await new Promise<void>((ok, no) => { img.onload = () => ok(); img.onerror = () => no(failed()); img.src = url; });
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw failed();
    ctx.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(failed())), "image/png"));
  } finally { URL.revokeObjectURL(url); }
}

/** The browser's own print window for a PDF, without leaving the page. */
async function printPdf(file: Blob, title: string) {
  if (await printFile(file, title)) return;
  const url = URL.createObjectURL(file), frame = document.createElement("iframe");
  document.querySelector("iframe.print-frame")?.remove();
  frame.className = "print-frame"; frame.title = t("To print"); frame.tabIndex = -1;
  frame.src = url;
  await new Promise<void>((ok) => { frame.onload = () => ok(); setTimeout(ok, 8000); document.body.append(frame); });
  await new Promise((ok) => setTimeout(ok, 300)); // the browser's PDF page needs a moment more
  try { frame.contentWindow!.focus(); frame.contentWindow!.print(); }
  catch { if (!open(url, "_blank")) throw new Error(t("The print window could not be opened. Save it as a PDF, and print that.")); }
}
/** The paper chosen last; before that, what is sold where they live. */

/** "Print…" by the tree: what is open now, as a chart. */
export function PrintTree({ person, opened, onClose }: { person: string; opened: Opened; onClose: () => void }) {
  const [chart, setChart] = useState<ChartData>(), [error, setError] = useState<string>();
  const [ask] = useState(() => ({ person, open: JSON.stringify(opened) }));
  useEffect(() => {
    // everything that is asked for goes in an address, and those can't be endless
    if (encodeURIComponent(ask.open).length > 12_000) { setError(t("Too many branches have been opened one by one to print this. Close some, or show more generations with “What's shown”.")); return; }
    api.chart(SHOWN.id, ask).then(setChart, (e) => setError(errorText(e)));
  }, [ask]);
  if (chart) return <SaveDialog kind={SHOWN} ask={ask} chart={chart} title={t("Print the tree")} onClose={onClose} />;
  return <Dialog title={t("Print the tree")} readOnly onClose={onClose} onSave={() => {}}>{error ? <p className="error" role="alert">{error}</p> : <div className="spinner" />}</Dialog>;
}

type Living = "all" | "names" | "0";
const FORMATS = [
  { id: "print", label: msg("Print"), hint: msg("On paper, from this browser: on one sheet, or on several to put together.") },
  { id: "html", label: msg("Web page"), hint: msg("One file that opens in any browser, to zoom, move and search in. Good for sending to family.") },
  { id: "pdf", label: msg("PDF"), hint: msg("To keep, or for a print shop: one big page, or sheets of paper.") },
  { id: "png", label: msg("Image (PNG)"), hint: msg("For a document, a slide or a message.") },
  { id: "svg", label: msg("Drawing (SVG)"), hint: msg("Sharp at any size, to work on in a drawing program such as Inkscape or Illustrator.") },
] as const;

function SaveDialog({ kind, ask, chart, title: heading = t("Print or save the chart"), onClose }: { kind: ChartKind; ask: Record<string, string>; chart: ChartData; title?: string; onClose: () => void }) {
  const [format, setFormat] = useState<(typeof FORMATS)[number]["id"]>("print"), print = format === "print", pdf = print || format === "pdf";
  const [title, setTitle] = useState("");
  const [photos, setPhotos] = useState(true);
  const [living, setLiving] = useState<Living>("names");
  const [sheet, setSheet] = useState<PaperId>(usualPaper), [big, setBig] = useState(true);
  const paper: PaperId | "" = print || !big ? sheet : "", setPaper = (p: PaperId | "") => { setBig(!p); if (p) { setSheet(p); try { localStorage.setItem(PAPER_KEY, p); } catch { /* asked again next time */ } } };
  // small enough to read on one sheet: that; else as many as it takes
  const [size, setSize] = useState<PaperSize>(() => (sheetsFor(chart, usualPaper(), "one").name >= 5 ? "one" : "medium"));
  const [imageSize, setImageSize] = useState<ImageSize>("medium");
  const [background, setBackground] = useState(true);
  const image = format === "png" ? imageFor(chart, imageSize) : undefined;
  const names = chart.fan ? t("The outermost names") : t("Names");
  const count = chart.people, on = pdf && paper ? sheetsFor(chart, paper, size) : undefined, tooMany = !!on && on.count > MOST_SHEETS;
  const save = () => doing("chart", t("Making the file of the chart"), async () => {
    if (tooMany) throw new Error(t("That would take too many sheets. Choose larger paper or a smaller size."));
    const r = await fetch(treeUrl(`/api/charts/${kind.id}.${image ? "svg" : pdf ? "pdf" : format}?${new URLSearchParams({ ...ask, photos: photos ? "1" : "0", living, ...(on && { paper, size }), ...((image || format === "svg") && !background && { background: "0" }), ...(title.trim() && (format === "html" || pdf) && { title: title.trim() }) })}`));
    if (!r.ok) throw new Error(t("The file could not be made."));
    const a = document.createElement("a");
    const file = await r.blob();
    if (print) return printPdf(file, document.title);
    a.href = URL.createObjectURL(image ? await toPng(file, image.w, image.h) : file);
    a.download = `${kind.id === "chart" ? "whole-tree" : kind === SHOWN ? "family-tree" : kind.id}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  });
  return (
    <Dialog title={heading} saveLabel={print ? "Print…" : format === "html" ? t("Save web page") : t("Save {format}", { format: format.toUpperCase() })} onClose={onClose} onSave={save}>
      <div className="chart-opts">
        <div className="chart-formats" role="radiogroup" aria-label={t("Kind of file")}>
          {FORMATS.map((f) => (
            <label key={f.id} className={f.id === format ? "on" : ""}>
              <input type="radio" name="format" checked={f.id === format} onChange={() => setFormat(f.id)} />
              <span><strong>{say(f.label)}</strong><span className="muted small">{say(f.hint)}</span></span>
            </label>
          ))}
        </div>
        {(format === "html" || pdf) && <label className="chart-field">{t("Title")}{" "}<input type="text" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind.person ? t("{chart}: the person's name", { chart: say(kind.label) }) : t("Family tree")} /></label>}
        {pdf && (
          <div className="chart-paper">
            <label className="chart-field">{t("Paper")}
              <select value={paper} onChange={(e) => setPaper(e.target.value as PaperId | "")}>
                {!print && <option value="">{t("One big page, as large as the chart")}</option>}
                {PAPERS.map((p) => <option key={p.id} value={p.id}>{keptWord(p.label)}</option>)}
              </select>
            </label>
            {on && (
              <label className="chart-field">{t("Size")}
                <select value={size} onChange={(e) => setSize(e.target.value as PaperSize)}>
                  {PAPER_SIZES.map((s) => <option key={s.id} value={s.id}>{say(s.label)}</option>)}
                </select>
              </label>
            )}
            {on && (
              <p className={`small${tooMany || on.name < 4 ? " warn" : " muted"}`} role="status">
                {tooMany ? t("About {count} sheets: too many to put together. Choose larger paper, a smaller size or fewer people.", { count: on.count }) : (
                  <>
                    {on.count < 2 ? t("One sheet") : ((on.across > 1 && on.down > 1) ? t("Up to {count} sheets ({across} × {down}, empty ones are left out), {size} × {height} cm when put together", { count: on.count, across: on.across, down: on.down, size: Math.round(on.cm[0]), height: Math.round(on.cm[1]) }) : t("{count} sheets, {size} × {height} cm when put together", { count: on.count, size: Math.round(on.cm[0]), height: Math.round(on.cm[1]) }))}.{" "}
                    {on.name < 1 ? t("{names} will be far too small to read: choose larger paper or fewer people.", { names }) : on.name < 4 ? t("{names} will be very small ({name} pt): hard to read without a magnifying glass.", { names, name: decimal(on.name) }) : t("{names} will be about {size} pt.", { names, size: Math.round(on.name) })}
                    {on.count > 1 && ` ${t("The first page shows how they go together.")}`}
                  </>
                )}
              </p>
            )}
          </div>
        )}
        {image && (
          <div className="chart-paper">
            <label className="chart-field">{t("Size")}
              <select value={imageSize} onChange={(e) => setImageSize(e.target.value as ImageSize)}>
                {IMAGE_SIZES.map((s) => <option key={s.id} value={s.id}>{say(s.label)}</option>)}
              </select>
            </label>
            <p className={`small${image.name < 7 ? " warn" : " muted"}`} role="status">
              {image.less ? image.name < 7 ? t("{w} × {h} pixels, the largest image that can be made of it. {names} will be too small to read: a web page or PDF shows a chart this big better.", { w: image.w, h: image.h, names }) : t("{w} × {h} pixels, the largest image that can be made of it.", { w: image.w, h: image.h }) : image.name < 7 ? t("{w} × {h} pixels. {names} will be too small to read: choose a larger size.", { w: image.w, h: image.h, names }) : t("{w} × {h} pixels.", { w: image.w, h: image.h })}
            </p>
          </div>
        )}
        {format === "svg" && count > 2000 && <p className="small warn">{t("A drawing this big is more than most programs can handle: a web page or PDF works better.")}</p>}
        {may.living && <label className="chart-field">{t("Living people")}
          <select value={living} onChange={(e) => setLiving(e.target.value as Living)}>
            <option value="names">{t("Names only, no dates or photos")}</option>
            <option value="0">{t("No names: “Living”")}</option>
            <option value="all">{t("Show everything")}</option>
          </select>
        </label>}
        {(!chart.time || format === "html") && <label className="check"><input type="checkbox" checked={photos} onChange={(e) => setPhotos(e.target.checked)} />{" "}{t("Photos")}</label>}
        {(image || format === "svg") && <label className="check"><input type="checkbox" checked={background} onChange={(e) => setBackground(e.target.checked)} />{" "}{t("Background colour (without it, the background is see-through)")}</label>}
        <p className="muted small">
          {tn(count, "{n} person.", "{n} people.")} {!may.living ? t("Living people are only “Living” on it.") : living === "all" ? t("Anyone who gets the file can read all of this, also about living people and private records.") : t("People with private records are treated like the living.")}
          {count > 2000 && ` ${t("Making the file takes a little while.")}`}
        </p>
      </div>
    </Dialog>
  );
}
