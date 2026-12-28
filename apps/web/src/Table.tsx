// The table behind the lists. Only the rows in sight are in the page, so
// tens of thousands scroll freely. Click a heading to sort, a row to open it;
// arrow keys, Enter and Space do the same from the keyboard.

import { t, compareText } from "@atavus/model";
import { textSize } from "@atavus/treeview";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

export interface Column<R> {
  id: string;
  label: string;
  /** Least width in pixels; `grow` shares out what is left. */
  width: number;
  grow?: number;
  text: (r: R) => string;
  /** Sort by a number instead of the text; undefined goes last. */
  sort?: (r: R) => number | undefined;
  cell?: (r: R) => ReactNode;
  /** Hidden until chosen. */
  off?: boolean;
  right?: boolean;
}
export interface Sort { col: string; down?: boolean }

const ROW = 36, HEAD = 34, SPARE = 8;

/** Sorted rows; empty values last whichever way it goes. */
export function sortRows<R>(rows: R[], cols: Column<R>[], sort: Sort): R[] {
  const c = cols.find((x) => x.id === sort.col);
  if (!c) return rows;
  // texts repeat a lot: order the different ones once, then sort by number
  const texts = c.sort ? [] : rows.map(c.text);
  const rank = new Map([...new Set(texts)].filter(Boolean).sort(compareText).map((t, i) => [t, i]));
  const keys = c.sort ? rows.map(c.sort) : texts.map((t) => rank.get(t));
  const dir = sort.down ? -1 : 1;
  return rows.map((_, i) => i).sort((a, b) => {
    const x = keys[a], y = keys[b];
    if (x === undefined || y === undefined) return x === y ? a - b : x === undefined ? 1 : -1;
    return (x - y) * dir || a - b;
  }).map((i) => rows[i]!);
}

export function Table<R extends { id: string }>({ label, rows, cols, sort, onSort, onOpen, ticked, onTick, action }: {
  label: string; rows: R[]; cols: Column<R>[]; sort: Sort; onSort: (s: Sort) => void; onOpen: (r: R) => void;
  ticked?: Set<string>; onTick?: (s: Set<string>) => void; /** A button at the end of each row. */ action?: (r: R) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(600);
  const [active, setActive] = useState(-1);
  const last = useRef(-1); // where a Shift-click range starts
  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // another filter or order: back to the top
  useEffect(() => { box.current?.scrollTo({ top: 0 }); setActive(-1); last.current = -1; }, [sort, rows.length]);

  const size = textSize(); // the list is opened anew after a change in Look
  const template = useMemo(() => [...(onTick ? ["36px"] : []), ...cols.map((c) => `minmax(${Math.round(c.width * size)}px, ${c.grow ?? 1}fr)`), ...(action ? ["36px"] : [])].join(" "), [cols, onTick, !action, size]);
  const minWidth = cols.reduce((n, c) => n + Math.round(c.width * size), (onTick ? 36 : 0) + (action ? 36 : 0)) + 24;
  const from = Math.max(0, Math.floor(top / ROW) - SPARE), to = Math.min(rows.length, Math.ceil((top + height) / ROW) + SPARE);

  const tick = (i: number, range: boolean) => {
    if (!onTick || !ticked) return;
    const next = new Set(ticked), on = !ticked.has(rows[i]!.id);
    const start = range && last.current >= 0 ? last.current : i;
    for (let k = Math.min(start, i); k <= Math.max(start, i); k++) { if (on) next.add(rows[k]!.id); else next.delete(rows[k]!.id); }
    last.current = i;
    onTick(next);
  };
  const click = (e: MouseEvent, i: number) => {
    setActive(i);
    if (onTick && (e.ctrlKey || e.metaKey || e.shiftKey)) { e.preventDefault(); tick(i, e.shiftKey); } else onOpen(rows[i]!);
  };
  const key = (e: KeyboardEvent) => {
    if (e.target !== box.current) return;
    const page = Math.max(1, Math.floor((height - HEAD) / ROW) - 1);
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -rows.length, End: rows.length }[e.key];
    if (step !== undefined && rows.length) {
      e.preventDefault();
      const i = Math.max(0, Math.min(rows.length - 1, active < 0 ? (step > 0 ? step - 1 : 0) : active + step));
      setActive(i);
      const el = box.current!;
      if (i * ROW < el.scrollTop) el.scrollTop = i * ROW;
      else if ((i + 1) * ROW > el.scrollTop + height - HEAD) el.scrollTop = (i + 1) * ROW - height + HEAD;
    } else if (active >= 0 && rows[active] && e.key === "Enter") onOpen(rows[active]);
    else if (active >= 0 && rows[active] && e.key === " " && onTick) { e.preventDefault(); tick(active, false); }
  };
  const all = !!ticked && rows.length > 0 && rows.every((r) => ticked.has(r.id));

  return (
    <div className="tb" ref={box} tabIndex={0} role="grid" aria-label={label} aria-rowcount={rows.length + 1} aria-activedescendant={active >= from && active < to ? `tb-${active}` : undefined}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)} onKeyDown={key}>
      <div className="tb-head" role="row" style={{ gridTemplateColumns: template, minWidth, height: HEAD }}>
        {onTick && ticked && (
          <span role="columnheader"><input type="checkbox" aria-label={t("Tick every row shown")} checked={all}
            onChange={() => { const n = new Set(ticked); for (const r of rows) { if (all) n.delete(r.id); else n.add(r.id); } onTick(n); }} /></span>
        )}
        {cols.map((c) => {
          const on = sort.col === c.id;
          return (
            <span key={c.id} role="columnheader" aria-sort={on ? (sort.down ? "descending" : "ascending") : undefined} className={c.right ? "right" : ""}>
              <button onClick={() => onSort(on ? { col: c.id, down: !sort.down } : { col: c.id })}>{c.label}{on ? (sort.down ? " ↓" : " ↑") : ""}</button>
            </span>
          );
        })}
        {action && <span role="columnheader" />}
      </div>
      <div className="tb-rows" style={{ height: rows.length * ROW, minWidth }}>
        {rows.slice(from, to).map((r, k) => {
          const i = from + k;
          return (
            <div key={r.id} id={`tb-${i}`} role="row" aria-rowindex={i + 2} className={`tb-row${i === active ? " active" : ""}${ticked?.has(r.id) ? " ticked" : ""}`}
              style={{ gridTemplateColumns: template, height: ROW, top: i * ROW }} onClick={(e) => click(e, i)}>
              {onTick && ticked && (
                <span role="gridcell" onClick={(e) => { e.stopPropagation(); tick(i, e.shiftKey); }}>
                  <input type="checkbox" tabIndex={-1} readOnly checked={ticked.has(r.id)} aria-label={t("Tick this row")} />
                </span>
              )}
              {cols.map((c) => { const t = c.text(r); return <span key={c.id} role="gridcell" className={c.right ? "right" : ""} title={t}>{c.cell ? c.cell(r) : t}</span>; })}
              {action && <span role="gridcell" className="tb-act" onClick={(e) => e.stopPropagation()}>{action(r)}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- saving as a spreadsheet file

/** Text for a CSV cell; a leading = + - @ would run as a formula in a spreadsheet, so it gets an apostrophe. */
function csvCell(s: string, sep: string): string {
  const safe = /^[=+@\t\r]|^-(?!\d)/.test(s) ? `'${s}` : s;
  return safe.includes(sep) || /["\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
export function toCsv<R>(rows: R[], cols: Column<R>[], sep: string): string {
  return [cols.map((c) => c.label), ...rows.map((r) => cols.map((c) => c.text(r)))].map((line) => line.map((s) => csvCell(s, sep)).join(sep)).join("\r\n");
}
export function saveCsv<R>(name: string, rows: R[], cols: Column<R>[]) {
  // where the decimal sign is a comma (Norway), Excel expects semicolons between columns
  const sep = (1.5).toLocaleString(navigator.language).includes(",") ? ";" : ",";
  const url = URL.createObjectURL(new Blob(["\ufeff", toCsv(rows, cols, sep)], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = `${name}.csv`; a.click(); // not shown
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
