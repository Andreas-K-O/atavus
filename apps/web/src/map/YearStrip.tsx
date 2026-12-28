// The years under the map: how many facts each stretch of years has, two
// handles to choose from when to when, and a button that lets time pass.

import { t } from "@atavus/model";
import { useEffect, useMemo, useRef, useState } from "react";

/** From and up to and including; null: any year, and what has none. */
export type Years = [number, number] | null;
const WINDOW = 40;

export function YearStrip({ facts, value, onChange }: { facts: readonly { y?: [number, number] }[]; value: Years; onChange: (y: Years) => void }) {
  const [playing, setPlaying] = useState(false);
  const { lo, hi, bars, step } = useMemo(() => {
    const ys = facts.flatMap((f) => (f.y ? [Math.round((f.y[0] + f.y[1]) / 2)] : [])).sort((a, b) => a - b);
    // a few people of the Middle Ages should not squeeze everyone else together: the first year holds what came before
    const lo = Math.floor((ys[Math.floor(ys.length * 0.01)] ?? 1800) / 10) * 10, hi = Math.max(lo + 10, Math.ceil(((ys.at(-1) ?? 2000) + 1) / 10) * 10);
    const step = Math.max(5, Math.ceil((hi - lo) / 80 / 5) * 5), bars = new Array<number>(Math.ceil((hi - lo) / step)).fill(0);
    for (const y of ys) bars[Math.min(bars.length - 1, Math.max(0, Math.floor((y - lo) / step)))]!++;
    return { lo, hi, bars, step };
  }, [facts]);
  const inside = (y: number) => Math.min(hi, Math.max(lo, y)), a = value ? inside(value[0]) : lo, b = value ? inside(value[1]) : hi, most = Math.max(1, ...bars);
  // at the ends, everything beyond counts too
  const set = (x: number, y: number) => onChange(x <= lo && y >= hi ? null : [x <= lo ? -99999 : x, y >= hi ? 99999 : y]);

  const now = useRef({ a, b, lo, hi, set });
  now.current = { a, b, lo, hi, set };
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      // a long history goes by faster
      const { a, b, lo, hi, set } = now.current, by = Math.max(1, Math.round((hi - lo) / 300));
      if (b >= hi) { setPlaying(false); return; }
      set(a + by, Math.min(hi, b + by));
    }, 150);
    return () => clearInterval(t);
  }, [playing]);
  const play = () => {
    if (playing) { setPlaying(false); return; }
    // from the start, unless a stretch of years is chosen that can still move on
    if (!value || b >= hi || a <= lo) { const wide = value && b - a < (hi - lo) / 2 ? b - a : WINDOW; set(lo + 1, Math.min(hi - 1, lo + 1 + wide)); }
    setPlaying(true);
  };
  const at = (y: number) => `${((y - lo) / (hi - lo)) * 100}%`;
  return (
    <div className="map-years" role="group" aria-label={t("Years")}>
      <button className="map-play" onClick={play} title={playing ? t("Stop") : t("Let the years go by")} aria-label={playing ? t("Stop") : t("Let the years go by")}>{playing ? "❚❚" : "▶"}</button>
      <div className="map-strip">
        <div className="map-bars" aria-hidden="true">{bars.map((n, i) => { const y = lo + i * step; return <span key={i} className={!value || (y < b && y + step > a) ? "on" : ""} style={{ height: `${n ? Math.max(4, Math.sqrt(n / most) * 100) : 0}%` }} />; })}</div>
        <div className="map-track"><span style={{ left: at(a), right: `calc(100% - ${at(b)})` }} /></div>
        <div className="map-ticks" aria-hidden="true">{Array.from({ length: Math.ceil((hi - lo) / 10) + 1 }, (_, i) => lo + i * 10).filter((y) => y % (hi - lo > 400 ? 200 : hi - lo > 150 ? 50 : 20) === 0 && y - lo > (hi - lo) * 0.02 && hi - y > (hi - lo) * 0.02).map((y) => <span key={y} style={{ left: at(y) }}>{y}</span>)}</div>
        <input type="range" min={lo} max={hi} value={a} aria-label={t("From year")} aria-valuetext={a <= lo ? t("The earliest") : String(a)} onChange={(e) => { setPlaying(false); set(Math.min(Number(e.target.value), b), b); }} />
        <input type="range" min={lo} max={hi} value={b} aria-label={t("To year")} aria-valuetext={b >= hi ? t("The latest") : String(b)} onChange={(e) => { setPlaying(false); set(a, Math.max(Number(e.target.value), a)); }} />
      </div>
      <span className="map-when" aria-live="off">{!value ? t("Any year") : a <= lo ? t("Until {b}", { b }) : b >= hi ? t("From {a}", { a }) : `${a}–${b}`}</span>
      <button className="link" disabled={!value} onClick={() => { setPlaying(false); onChange(null); }}>{t("Any year")}</button>
    </div>
  );
}
