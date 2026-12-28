// Suggestions: what someone who can only look thinks should be different about
// a person. Nothing in the tree changes until someone who can edit it approves.

import { t as t_, msg, type Marked } from "./words";
import { dateText } from "./dates";
import { recordUrl } from "./record";
import type { CiteInput } from "./sources";
import { parseDateInput } from "./date-input";
import { EditError } from "./edit";
import { placeChain } from "./index-tree";
import type { Confidence, EventType, Id, Sex, Tree } from "./tree";

export const SUGGESTIONS = { birth: msg("Birth"), death: msg("Death"), name: msg("Name"), relative: msg("A relative is missing"), source: msg("A source"), photo: msg("A photo"), other: msg("Something else") } as const;
export type SuggestionKind = keyof typeof SUGGESTIONS;
export const SUGGESTED_RELATIVES = { parent: msg("Parent"), partner: msg("Partner"), child: msg("Child"), sibling: msg("Brother or sister") } as const;

/** The record it is from: one that is in the tree (`id`), or a new one. Added with the fact when that is approved. */
export interface SuggestedSource {
  id?: Id; title?: string; author?: string;
  /** Where in it. */ page?: string; url?: string; /** Of the record. */ date?: string; confidence?: Confidence; /** What it says. */ text?: string;
}
/** As typed by whoever suggests it; dates and places are plain text. */
export interface SuggestionInput {
  personId: Id; kind: SuggestionKind;
  given?: string; surname?: string;
  birthDate?: string; birthPlace?: string; deathDate?: string; deathPlace?: string;
  /** Of a photo. */ title?: string; date?: string;
  /** Of a missing relative. */ as?: keyof typeof SUGGESTED_RELATIVES; sex?: Sex; dead?: boolean;
  /** Of a source for what is there already: the fact, or "name"; nothing for the person as a whole. */ fact?: Id | "name";
  source?: SuggestedSource;
  /** How they know, or all there is to say. */ text?: string;
}
export interface Suggestion extends SuggestionInput {
  id: Id; by: { id: string; name: string }; at: string;
  state: "open" | "yes" | "no";
  /** The photo or scan. `id`: one that was sent by itself, which others can have too; `mediaId`: one of the tree's own. */
  file?: { name: string; ext: string; mime: string; id?: Id; mediaId?: Id };
  answer?: { by: string; at: string; text?: string };
  /** The change it was approved with, in the history: undone, it waits again. */ change?: number;
}
/** The same facts as they are in the tree now. */
export type SuggestionNow = Pick<SuggestionInput, "given" | "surname" | "birthDate" | "birthPlace" | "deathDate" | "deathPlace">;

const FIELDS: Record<SuggestionKind, (keyof SuggestionInput)[]> = {
  birth: ["birthDate", "birthPlace"], death: ["deathDate", "deathPlace"], name: ["given", "surname"],
  relative: ["given", "surname", "birthDate", "birthPlace", "deathDate", "deathPlace"], source: ["fact"], photo: ["title", "date"], other: [],
};
/** The words that go with a kind, for showing one. */
export const SUGGESTION_WORDS: [keyof SuggestionNow | "title" | "date", Marked][] = [["title", msg("Title")], ["date", msg("Date")], ["given", msg("Given names")], ["surname", msg("Surname")], ["birthDate", msg("Born")], ["birthPlace", msg("Birth place")], ["deathDate", msg("Died")], ["deathPlace", msg("Death place")]];

function readSource(x: unknown): SuggestedSource {
  if (!x || typeof x !== "object") throw new EditError(t_("Not a source."));
  const i = x as Record<string, unknown>, out: SuggestedSource = {};
  for (const [k, most] of [["id", 100], ["title", 500], ["author", 300], ["page", 1000], ["url", 1000], ["date", 200], ["text", 4000]] as const) {
    const v = i[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") throw new EditError(t_("Not a source."));
    if (v.length > most) throw new EditError(t_("That is too long: at most {most} letters.", { most }));
    if (v.trim()) out[k] = v.trim();
  }
  if (!out.id && !out.title) throw new EditError(t_("Give the source a title."));
  if (out.id) { delete out.title; delete out.author; }
  if (out.url && !(out.url = recordUrl(out.url))) throw new EditError(t_("The address of the source begins with https://"));
  if (i.confidence !== undefined && i.confidence !== null) {
    if (![0, 1, 2, 3, 4].includes(i.confidence as number)) throw new EditError(t_("Unknown confidence."));
    out.confidence = i.confidence as Confidence;
  }
  return out;
}
/** The source of a suggestion as a citation to save. */
export const suggestedCite = (s: SuggestedSource): CiteInput & { page: string } =>
  ({ source: s.id ? { id: s.id } : { title: s.title!, author: s.author }, page: [s.page, s.url].filter(Boolean).join(", "), date: s.date, confidence: s.confidence, text: s.text, reuse: true });

/** Checked and with nothing in it that doesn't belong. */
export function readSuggestion(x: unknown): SuggestionInput {
  const i = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  if (typeof i.kind !== "string" || !Object.hasOwn(SUGGESTIONS, i.kind) || typeof i.personId !== "string") throw new EditError(t_("Not a suggestion."));
  const kind = i.kind as SuggestionKind, out: SuggestionInput = { personId: i.personId, kind };
  const text = (k: string, most: number) => {
    const v = i[k];
    if (v === undefined || v === null) return undefined;
    if (typeof v !== "string") throw new EditError(t_("Not a suggestion."));
    if (v.length > most) throw new EditError(t_("That is too long: at most {most} letters.", { most }));
    return v.trim() || undefined;
  };
  for (const f of FIELDS[kind]) { const v = text(f, 300); if (v) Object.assign(out, { [f]: v }); }
  const said = text("text", 4000);
  if (kind === "relative") {
    if (typeof i.as !== "string" || !Object.hasOwn(SUGGESTED_RELATIVES, i.as)) throw new EditError(t_("Say what they are to this person."));
    out.as = i.as as SuggestionInput["as"];
    out.sex = i.sex === "M" || i.sex === "F" || i.sex === "X" ? i.sex : "U";
    if (i.dead === true || out.deathDate || out.deathPlace) out.dead = true;
    if (!out.given && !out.surname) throw new EditError(t_("Give a first or last name."));
  } else if (kind === "other") {
    if (!said) throw new EditError(t_("Write what should be different."));
    if (i.source) throw new EditError(t_("Write where it is from together with the rest: this kind is changed by hand."));
  } else if (kind === "source") {
    if (!i.source) throw new EditError(t_("Give the source a title."));
  } else if (kind !== "photo" && !FIELDS[kind].some((f) => out[f])) throw new EditError(kind === "name" ? t_("Write the name.") : t_("Write a date or a place."));
  if (i.source) out.source = readSource(i.source);
  if (said) out.text = said;
  return out;
}

/** What the tree says now, to see beside a suggestion. */
export function suggestionNow(t: Tree, id: Id): SuggestionNow {
  const p = t.persons.get(id), n = p?.names[0], out: SuggestionNow = {};
  if (!p) return out;
  if (n?.given) out.given = n.given;
  const surname = n?.surnames.map((s) => [s.prefix, s.name].filter(Boolean).join(" ")).join(" ");
  if (surname) out.surname = surname;
  const event = (type: EventType) => p.eventRefs.flatMap((r) => (r.role === "primary" ? t.events.get(r.eventId) ?? [] : [])).find((e) => e.type === type);
  for (const k of ["birth", "death"] as const) {
    const e = event(k), place = placeChain(t, e?.placeId).join(", ");
    if (e?.date) out[`${k}Date`] = dateText(e.date);
    if (place) out[`${k}Place`] = place;
  }
  return out;
}
/** A date as it will be read, or as written when it can't be. */
export const suggestedDate = (text: string) => { const d = parseDateInput(text); return d.understood ? dateText(d.value) : text; };
