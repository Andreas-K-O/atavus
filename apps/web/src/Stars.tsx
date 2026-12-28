// People to find back quickly: those starred, kept by the server for whoever is
// signed in, and those opened last, kept in this browser. The search box shows
// them before anything is typed. Neither is part of the tree.

import { useSyncExternalStore } from "react";
import { t } from "@atavus/model";
import { api } from "./api";
import { who } from "./me";
import { here } from "./tree-address";

let stars: string[] = [];
const told = new Set<() => void>(), set = (l: string[]) => { stars = l; for (const f of told) f(); };
export const loadStars = set;
export const useStars = () => useSyncExternalStore((f) => { told.add(f); return () => told.delete(f); }, () => stars);

/** Shown at once; taken back when it can't be kept. `there`: who is still in the tree. */
export async function star(id: string, on: boolean, there: (id: string) => boolean) {
  const was = stars, next = [...(on ? [id] : []), ...was.filter((x) => x !== id && there(x))];
  set(next);
  try { await api.saveStars(next); } catch { if (stars === next) set(was); }
}

export function StarButton({ id, name, there }: { id: string; name: string; there: (id: string) => boolean }) {
  const on = useStars().includes(id);
  if (who.user?.guest) return null; // there is nowhere to keep them
  return <button className={`star${on ? " on" : ""}`} aria-pressed={on} aria-label={t("Star {name}", { name })} title={on ? t("Take the star away") : t("Star: shown in the search box before you type. Only for you")} onClick={() => void star(id, !on, there)}>{on ? "★" : "☆"}</button>;
}

const KEEP = 20, key = () => `atavus.recent.${here()}.${who.user?.id ?? ""}`;
export function recent(): string[] { try { const l: unknown = JSON.parse(localStorage.getItem(key()) ?? "[]"); return Array.isArray(l) ? l.filter((x) => typeof x === "string") : []; } catch { return []; } }
export function opened(id: string) { try { localStorage.setItem(key(), JSON.stringify([id, ...recent().filter((x) => x !== id)].slice(0, KEEP))); } catch { /* nothing to look back on, then */ } }
