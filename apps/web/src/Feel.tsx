// Sliders for how the tree, the charts and the map move, to find the right feel
// while using them. Not in any menu: add ?feel to the address. What is set is
// kept in this browser; the numbers that are liked become FEEL_DEFAULT.

import { decimal, say, type Marked, t, msg } from "@atavus/model";
import { useEffect, useState } from "react";
import { FEEL, FEEL_DEFAULT, lastMove, still, type Feel as Numbers } from "@atavus/treeview";

const KEY = "atavus.feel";
const ASKED = new URLSearchParams(location.search).has("feel");

export function loadFeel() {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Record<keyof Numbers, unknown>>;
    for (const k of Object.keys(FEEL_DEFAULT) as (keyof Numbers)[]) if (typeof kept[k] === typeof FEEL_DEFAULT[k]) Object.assign(FEEL, { [k]: kept[k] });
  } catch { /* as it comes */ }
}

const SLIDERS: { key: keyof Numbers; label: Marked; hint?: Marked; max: number; step: number; unit: string; min?: number }[] = [
  { key: "wheel", label: msg("Mouse wheel: glide"), hint: msg("0 jumps, as before"), max: 500, step: 10, unit: "ms" },
  { key: "notch", label: msg("Mouse wheel: zoom for each notch"), min: 5, max: 50, step: 1, unit: "%" },
  { key: "slide", label: msg("Slide on after letting go"), hint: msg("0 stops dead, as before"), max: 1200, step: 20, unit: "ms" },
  { key: "glide", label: msg("The − and + buttons, Fit"), max: 600, step: 10, unit: "ms" },
  { key: "near", label: msg("Going to someone close by"), max: 1000, step: 10, unit: "ms" },
  { key: "far", label: msg("Going to someone far away"), max: 1500, step: 10, unit: "ms" },
  { key: "cards", label: msg("Opening a branch, choosing someone else"), hint: msg("The boxes on their way"), max: 1000, step: 10, unit: "ms" },
  { key: "arrows", label: msg("Holding an arrow key (charts and map)"), min: 200, max: 3000, step: 50, unit: "px/s" },
];

export function Feel() {
  const [open, setOpen] = useState(ASKED), [now, setNow] = useState<Numbers>({ ...FEEL }), [last, setLast] = useState({ ...lastMove }), [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setLast((l) => (l.ms === lastMove.ms ? l : { ...lastMove })), 250);
    return () => clearInterval(t);
  }, [open]);
  if (!open) return null;
  const set = (n: Partial<Numbers>) => { Object.assign(FEEL, n); setNow({ ...FEEL }); setCopied(false); try { localStorage.setItem(KEY, JSON.stringify(FEEL)); } catch { /* only for now, then */ } };
  return (
    <div className="settings feel" role="dialog" aria-label={t("How it moves")}>
      <div className="row"><strong>{t("How it moves")}</strong><button className="x" onClick={() => setOpen(false)} aria-label={t("Close")}>×</button></div>
      {SLIDERS.map((s) => (
        <label key={s.key} title={s.hint && say(s.hint)}>
          <span className="row"><span>{say(s.label)}</span><b>{now[s.key]} {s.unit}</b></span>
          <input type="range" min={s.min ?? 0} max={s.max} step={s.step} value={now[s.key]} onChange={(e) => set({ [s.key]: Number(e.target.value) })} />
        </label>
      ))}
      {still() && <p className="small">{t("Nothing glides now: movement is off in Settings › Look, or by this computer.")}</p>}
      <p className="muted small">{last.frames ? t("Last movement: {frames} pictures, {n} ms each, the slowest {slowest} ms", { frames: last.frames, n: decimal(last.ms / last.frames), slowest: decimal(last.slowest, 0) }) : t("Move the tree to see how smooth it is")}</p>
      <div className="row">
        <button onClick={() => set(FEEL_DEFAULT)}>{t("Reset")}</button>
        <button onClick={() => void navigator.clipboard.writeText(SLIDERS.map((s) => `${s.key} ${now[s.key]}`).join(", ")).then(() => setCopied(true), () => {})}>{copied ? t("Copied") : t("Copy the numbers")}</button>
      </div>
    </div>
  );
}
