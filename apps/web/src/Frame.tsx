// A square or a dot over a picture that can be taken hold of: drag it to move
// it, a corner to make it larger or smaller; or the arrow keys, with Shift for
// the size. In percent of what it lies in, which has to be as large as the picture.

import { t } from "@atavus/model";
import { useRef, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from "react";

const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
/** The smallest side, in pixels on the screen. */
const LEAST = 14;
type Corner = readonly [number, number];
const clamp = (n: number, least: number, most: number) => Math.min(Math.max(n, least), Math.max(least, most));

/** Moved by so much, or with one corner pulled by so much; everything in pixels. */
function changed(at: number[], w: number, h: number, dx: number, dy: number, corner?: Corner, square?: boolean): number[] {
  const px = at.map((n, i) => (n / 100) * (i % 2 ? h : w)), pct = (l: number[]) => l.map((n, i) => clamp((n / (i % 2 ? h : w)) * 100, 0, 100));
  const [l, t, r = l, b = t] = px as [number, number, number?, number?];
  if (!corner) {
    const x = clamp(l + dx, 0, w - (r - l)), y = clamp(t + dy, 0, h - (b - t));
    return pct(at.length === 2 ? [x, y] : [x, y, x + r - l, y + b - t]);
  }
  const [sx, sy] = corner, roomX = sx > 0 ? w - l : r, roomY = sy > 0 ? h - t : b;
  let nw = clamp(r - l + dx * sx, LEAST, roomX), nh = clamp(b - t + dy * sy, LEAST, roomY);
  if (square) nw = nh = Math.min(Math.max(nw, nh), roomX, roomY);
  return pct([sx > 0 ? l : r - nw, sy > 0 ? t : b - nh, sx > 0 ? l + nw : r, sy > 0 ? t + nh : b]);
}

export function Frame({ at, square, className, label, onChange, onDone }: {
  at: number[]; /** Keeps its sides equal. */ square?: boolean; className: string; label: string;
  onChange: (at: number[]) => void; /** Let go of, after a change. */ onDone?: (at: number[]) => void;
}) {
  const held = useRef<{ x: number; y: number; from: number[]; corner?: Corner; w: number; h: number; now?: number[] } | undefined>(undefined), keyed = useRef<number[] | undefined>(undefined);
  const size = (e: { currentTarget: HTMLElement }) => (e.currentTarget.offsetParent ?? e.currentTarget).getBoundingClientRect();
  const down = (e: RPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const c = (e.target as HTMLElement).dataset.corner, { width: w, height: h } = size(e);
    held.current = { x: e.clientX, y: e.clientY, from: at, w, h, ...(c && { corner: CORNERS[Number(c)]! }) };
  };
  const move = (e: RPointerEvent) => {
    e.stopPropagation();
    const d = held.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.now && Math.hypot(dx, dy) < 3) return; // a click
    d.now = changed(d.from, d.w, d.h, dx, dy, d.corner, square);
    onChange(d.now);
  };
  const up = (e: RPointerEvent) => { e.stopPropagation(); const now = held.current?.now; held.current = undefined; if (now) onDone?.(now); };
  const key = (e: RKeyboardEvent<HTMLElement>) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!by) return;
    e.preventDefault(); e.stopPropagation();
    const { width: w, height: h } = size(e), step = Math.max(2, Math.min(w, h) / 100), [x, y] = by as [number, number];
    // Shift: right and down larger, left and up smaller
    const resize = e.shiftKey && at.length === 4, both = square ? (x + y) * step : 0;
    keyed.current = resize ? changed(at, w, h, square ? both : x * step, square ? both : y * step, [1, 1], square) : changed(at, w, h, x * step, y * step);
    onChange(keyed.current);
  };
  const [l, top, r, b] = at;
  return (
    <div className={`frame ${className}${at.length === 2 ? " dot" : ""}`} role="group" tabIndex={0} aria-label={(at.length === 4 ? t("{label}: arrow keys move it, with Shift they change its size", { label }) : t("{label}: arrow keys move it", { label }))}
      style={{ left: `${l}%`, top: `${top}%`, ...(at.length === 4 && { width: `${r! - l!}%`, height: `${b! - top!}%` }) }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key} onKeyUp={() => { const k = keyed.current; keyed.current = undefined; if (k) onDone?.(k); }}>
      {at.length === 4 && CORNERS.map(([x, y], i) => <span key={i} data-corner={i} className={`grip ${y < 0 ? "n" : "s"}${x < 0 ? "w" : "e"}`} />)}
    </div>
  );
}

/** A square to begin with: around a place in the picture, or in the middle of it. */
export function startSquare(img: HTMLImageElement | null, around?: number[], room = 1): [number, number, number, number] {
  const w = img?.offsetWidth || 1, h = img?.offsetHeight || 1, [l = 50, t = 40, r = l, b = t] = around ?? [];
  const side = Math.min(w, h, Math.max(((r - l) / 100) * w, ((b - t) / 100) * h, r > l ? 0 : Math.min(w, h) * 0.25) * room);
  const x = clamp(((l + r) / 200) * w - side / 2, 0, w - side), y = clamp(((t + b) / 200) * h - side / 2, 0, h - side);
  return [(x / w) * 100, (y / h) * 100, Math.min(100, ((x + side) / w) * 100), Math.min(100, ((y + side) / h) * 100)];
}
