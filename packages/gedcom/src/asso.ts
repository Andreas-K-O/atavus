// What people are to each other when they aren't family, in GEDCOM (ASSO).
// GEDCOM 7 has a fixed list of words, with OTHER and a phrase for the rest.
// 5.5.1 has free text (RELA), and only on people: on events it goes in _ASSO,
// as other programs do. Read back, "Godparent" and GODP are the same.

import { PART_ROLES, roleName, type EventRole } from "@atavus/model";

const WORDS: Record<string, string> = {
  WITN: "Witness", GODP: "Godparent", CLERGY: "Clergy", OFFICIATOR: "Celebrant", FRIEND: "Friend", NGHBR: "Neighbour",
  CHIL: "Child", FATH: "Father", MOTH: "Mother", PARENT: "Parent", HUSB: "Husband", WIFE: "Wife", SPOU: "Spouse", MULTIPLE: "Twin",
};
const CODES = new Map(["WITN", "GODP", "CLERGY", "OFFICIATOR", "FRIEND", "NGHBR"].map((c) => [WORDS[c]!, c]));

/** The word for GEDCOM 7; `phrase` when the list doesn't have it. */
export const roleOut = (words: string): { role: string; phrase?: string } => { const role = CODES.get(words); return role ? { role } : { role: "OTHER", phrase: words }; };
/** In words, from GEDCOM 7's ROLE (and its PHRASE) or 5.5.1's RELA. */
export function roleIn(value: string | undefined, phrase: string | undefined): string | undefined {
  const v = value?.trim() ?? "", said = phrase?.trim();
  return said || (v && v.toUpperCase() !== "OTHER" ? WORDS[v] ?? v : undefined);
}
/** Someone's part in an event, from the words for it. */
export function partOf(words: string): { role: EventRole; customRole?: string } {
  const role = [...PART_ROLES, "unknown" as const].find((r) => roleName(r).toLowerCase() === words.toLowerCase());
  return role ? { role } : { role: "custom", customRole: words };
}
