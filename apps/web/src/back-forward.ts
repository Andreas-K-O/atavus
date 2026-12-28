// The browser's Back and Forward go through what was opened: people, profile
// pages, lists, charts, settings. What is open is written in the address, so
// reloading or sharing a link brings you back to it. Moving, zooming and opening
// branches in the tree are not steps. A photo or a window lies on top as a step
// of its own: Back closes it first.

import { useEffect, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { rememberSpot } from "./tree-address";

/** What is open, under the names used in the address. */
export interface Place {
  /** The person the tree is about. */
  p?: string;
  /** The person in the panel. */
  s?: string;
  /** Whose profile is open, and which page of it. */
  pg?: string; sec?: string;
  /** The list, chart, report or settings page open, and for whom it was opened. */
  l?: string; a?: string;
  /** Which chart or report, about whom, and whom the chart was turned to since. */
  k?: string; of?: string; to?: string;
}
const KEYS = ["p", "s", "pg", "sec", "l", "k", "of", "to", "a"] as const;

const write = (place: Place, keys: readonly (typeof KEYS)[number][] = KEYS) => {
  const h = new URLSearchParams();
  for (const k of keys) if (place[k]) h.set(k, place[k]);
  return String(h);
};
export function readPlace(): Place {
  const h = new URLSearchParams(location.hash.slice(1)), place: Place = {};
  for (const k of KEYS) { const v = h.get(k); if (v) place[k] = v; }
  return place;
}

/** Kept by the browser with each step. `win`: how many windows were open; `prev`: the step before it. */
interface Step { id: string; win: number; prev?: string }
const stepHere = (): Step | undefined => { const s = history.state as Step | null; return s && typeof s.id === "string" ? s : undefined; };

const windows: { close: () => void }[] = [];
let now: Place | undefined;
/** The next change belongs to the step we are on: it is not a new one. */
let quiet = true;
/** We are on our way back to the step before, because what was opened has been closed. */
let going: ReturnType<typeof setTimeout> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
// once for everything that changes together, such as a window that closes when a page opens
const later = () => { clearTimeout(timer); timer = setTimeout(sync, 0); };

/** From one place to the other, a page or the panel was closed and nothing opened. */
const onlyCloses = (from: Place, to: Place) =>
  (["s", "pg", "l"] as const).some((k) => from[k] && !to[k]) && KEYS.every((k) => !to[k] || to[k] === from[k]);

/** Make the browser's history say what is open. */
function sync() {
  if (!now || going) return;
  rememberSpot(write(now, ["p", "s", "pg", "sec"])); // the tree opens there next time, not on a settings page
  const hash = write(now), win = windows.length, id = `${win} ${hash}`, step = stepHere(), same = quiet;
  quiet = false;
  if (step?.id === id) return;
  const replace = () => history.replaceState({ id, win, prev: step?.prev } satisfies Step, "", `#${hash}`);
  if (!step) return replace();
  const closed = win < step.win;
  if (step.prev === id && (closed || (!same && onlyCloses(readPlace(), now)))) {
    going = setTimeout(arrived, 1000); // the browser should say so itself, long before this
    history.back();
  } else if (closed || (same && win === step.win)) replace();
  else history.pushState({ id, win, prev: step.id } satisfies Step, "", `#${hash}`);
}
function arrived() { clearTimeout(going); going = undefined; sync(); }

/** What changes now is not a step to go back to: what was open is gone. */
export const notAStep = () => { quiet = true; };

/** `place`: what is open now, once the tree is there. `open`: make it so. */
export function useBackForward(place: Place | undefined, open: (place: Place) => void) {
  const act = useRef(open);
  act.current = open;
  const text = place && write(place);
  useLayoutEffect(() => { now = place; later(); }, [text]);
  useEffect(() => {
    const onPop = () => {
      if (going) { arrived(); return; }
      const win = stepHere()?.win ?? 0;
      flushSync(() => { for (const w of windows.slice(win).reverse()) w.close(); });
      if (windows.length > win) { later(); return; } // busy, and stays open
      const to = readPlace();
      if (now && write(to) !== write(now)) flushSync(() => act.current(to));
      quiet = true;
      later();
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
}

/** A photo or window that is open while this is used: Back does `close`. */
export function useBackCloses(close: () => void, open = true) {
  const act = useRef(close);
  act.current = close;
  useLayoutEffect(() => {
    if (!open) return;
    const w = { close: () => act.current() };
    windows.push(w); later();
    return () => { windows.splice(windows.indexOf(w), 1); later(); };
  }, [open]);
}
