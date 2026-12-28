// What happened in the world and in each country, to show with the lives on a
// timeline. A set is a file of years and words: to add a country, copy one,
// name it after the country's two letters, and put it in the list here.
// No country is special: which ones are shown follows from the people.

import { msg, say, t } from "@atavus/model";
import type { HistoryEvent, HistorySet } from "../timeline";
import be from "./be.json";
import de from "./de.json";
import dk from "./dk.json";
import es from "./es.json";
import fr from "./fr.json";
import gb from "./gb.json";
import it from "./it.json";
import no from "./no.json";
import se from "./se.json";
import us from "./us.json";
import world from "./world.json";

export const HISTORY: HistorySet[] = [world, ...[be, de, dk, es, fr, gb, it, no, se, us].sort((a, b) => a.label.localeCompare(b.label))];

/** The words of the files are collected for the translators too (languages/collect.ts), with this context. */
export const HISTORY_WORDS = "timeline";
const told = (text: string) => say(msg(text, HISTORY_WORDS));
/** What a set is called, in the language of the reader. */
export const setLabel = (s: HistorySet) => told(s.label);

/** What the user wants to see. auto: follow the people. */
export interface HistoryChoice { /** Set → always or never; missing: when the people were there (the world: always). */ sets: Record<string, "on" | "off">; own: HistoryEvent[] }
export const OWN_SET = "own", MOST_OWN = 300;

/** What was saved or sent, with only what belongs in it. */
export function readHistory(x: unknown): HistoryChoice {
  const h = (x && typeof x === "object" ? x : {}) as { sets?: Record<string, unknown>; own?: unknown };
  const sets = Object.fromEntries(HISTORY.flatMap((s): [string, "on" | "off"][] => { const v = h.sets?.[s.id]; return v === "on" || v === "off" ? [[s.id, v]] : []; }));
  const year = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > -4000 && v < 3000 && v !== 0 ? v : undefined);
  const own = (Array.isArray(h.own) ? h.own : []).slice(0, MOST_OWN).flatMap((e: { from?: unknown; to?: unknown; text?: unknown } | null): HistoryEvent[] => {
    const from = year(e?.from), to = year(e?.to), text = typeof e?.text === "string" ? e.text.trim().slice(0, 120) : "";
    return from === undefined || !text ? [] : [{ from, ...(to !== undefined && to > from && { to }), text }];
  });
  return { sets, own };
}
/** The sets for a timeline, and those that are there whoever is on it. */
export function historyFor(c: HistoryChoice): { sets: HistorySet[]; always: ReadonlySet<string> } {
  const sets = HISTORY.filter((s) => c.sets[s.id] !== "off").map((s) => ({ ...s, label: setLabel(s), events: s.events.map((e) => ({ ...e, text: told(e.text) })) })), always = new Set(["world", OWN_SET, ...sets.filter((s) => c.sets[s.id] === "on").map((s) => s.id)]);
  return { sets: c.own.length ? [...sets, { id: OWN_SET, label: t("Our own", undefined, HISTORY_WORDS), events: c.own }] : sets, always };
}
