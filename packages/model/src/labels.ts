// Labels for the model's values, in the language of the reader. What is marked
// with msg() here is shown with say(); files other programs read keep English.

import type { ChildRelation, Event, EventRole, FamilyType, PersonName } from "./tree";
import { inEnglish, msg, say, type Marked } from "./words";

/** Marked: show one with say(). */
export const EVENT_LABELS: Record<Event["type"], Marked> = {
  birth: msg("Birth"), christening: msg("Christening"), baptism: msg("Baptism"), death: msg("Death"), burial: msg("Burial"),
  cremation: msg("Cremation"), adoption: msg("Adoption"), marriage: msg("Marriage"), marriage_banns: msg("Marriage banns"),
  marriage_contract: msg("Marriage contract"), marriage_license: msg("Marriage licence"), marriage_settlement: msg("Marriage settlement"),
  engagement: msg("Engagement"), divorce: msg("Divorce"), divorce_filed: msg("Divorce filed"), annulment: msg("Annulment"),
  residence: msg("Residence"), occupation: msg("Occupation"), education: msg("Education"), graduation: msg("Graduation"),
  retirement: msg("Retirement"), military: msg("Military service"), emigration: msg("Emigration"), immigration: msg("Immigration"),
  naturalization: msg("Naturalisation"), census: msg("Census"), probate: msg("Probate"), will: msg("Will"), confirmation: msg("Confirmation"),
  first_communion: msg("First communion"), ordination: msg("Ordination"), religion: msg("Religion"), property: msg("Property"),
  nobility_title: msg("Title", "nobility"), custom: msg("Event"),
};

export function eventLabel(e: Pick<Event, "type" | "customType">): string {
  return (e.type === "custom" && e.customType && keptWord(e.customType)) || say(EVENT_LABELS[e.type]);
}

// ---------------------------------------------------------------- words offered, and kept in the tree as they are in English
// One can also type a word of one's own. What is offered is kept in English, so
// that a tree is the same for everyone, and shown in the language of who reads it.

/** Personal facts as MyHeritage keeps them (custom facts with a text). */
export const PERSONAL_FACTS = [
  msg("Hobbies"), msg("Interests"), msg("Activities"), msg("Sports"), msg("Favorite music"), msg("Favorite books"), msg("Favorite movies"), msg("Favorite TV shows"),
  msg("Favorite food"), msg("Favorite restaurants"), msg("Vacation spots"), msg("Idols"), msg("Political view"), msg("Language spoken"), msg("Personality"), msg("Anecdote"),
];
export const DETAIL_KINDS = [msg("Description"), msg("Physical description"), msg("Eye colour"), msg("Hair colour"), msg("Height"), msg("National origin"), msg("Nationality"), msg("Caste"), msg("Medical condition"), msg("Number of children"), msg("Social security number")];
export const NOTE_KINDS = [msg("Person Note"), msg("Research"), msg("Transcript"), msg("To do"), msg("Source text")];
export const REPOSITORY_KINDS = [msg("Archive", "a place that keeps records"), msg("Library"), msg("Website"), msg("Church", "a building"), msg("Cemetery"), msg("Album"), msg("Collection"), msg("Bookstore")];
/** What people who aren't family are to each other. */
export const LINK_KINDS = [
  msg("Friend"), msg("Neighbour"), msg("Colleague"), msg("Employer"), msg("Business partner"), msg("Servant"), msg("Apprentice"), msg("Master", "of an apprentice"), msg("Lodger"), msg("Landlord"),
  msg("Tenant"), msg("Guardian"), msg("Godparent"), msg("Teacher"), msg("Namesake"), msg("Housemate"), msg("Fellow traveller"),
];
const KEPT = new Map([msg("Biography"), ...PERSONAL_FACTS, ...DETAIL_KINDS, ...NOTE_KINDS, ...REPOSITORY_KINDS, ...LINK_KINDS].map((m) => [inEnglish(m), m]));
/** To show a word that is kept in the tree: in the reader's language if it is one of those offered, else as it was typed. */
export const keptWord = (word: string): string => { const m = KEPT.get(word); return m ? say(m) : word; };
/** To keep a word that was typed or chosen: the English of one that is offered. */
export const toKeep = (offered: readonly Marked[], typed: string): string => {
  const m = offered.find((x) => say(x) === typed); // exactly: "Friend " may be on its way to "Friend of the family"
  return m ? inEnglish(m) : typed;
};

const ROLES: Record<EventRole, Marked> = {
  primary: msg("Primary"), family: msg("Family"), witness: msg("Witness"), godparent: msg("Godparent"), informant: msg("Informant"),
  clergy: msg("Clergy"), celebrant: msg("Celebrant"), aide: msg("Aide"), bride: msg("Bride"), groom: msg("Groom"), unknown: msg("Unknown"), custom: msg("Other"),
};
export const roleLabel = (r: EventRole, custom?: string) => (r === "custom" && custom !== undefined ? custom : say(ROLES[r]));
/** The same in English, for files and for what is kept in the tree. */
export const roleName = (r: EventRole, custom?: string) =>
  r === "custom" ? custom ?? "Other" : r[0]!.toUpperCase() + r.slice(1); // not shown

const RELATIONS: Record<ChildRelation, Marked> = { birth: msg("Birth", "relation"), adopted: msg("Adopted"), step: msg("Step"), foster: msg("Foster"), sponsored: msg("Sponsored"), unknown: msg("Unknown") };
export const relationLabel = (r?: ChildRelation) => say(RELATIONS[r ?? "birth"]);

const FAMILIES: Record<FamilyType, Marked> = { married: msg("Married"), unmarried: msg("Unmarried"), civil: msg("Civil union"), unknown: msg("Relationship") };
export const familyTypeLabel = (t: FamilyType) => say(FAMILIES[t]);

const NAMES: Record<NonNullable<PersonName["type"]>, Marked> = {
  birth: msg("Birth name"), married: msg("Married name"), aka: msg("Also known as"), immigrant: msg("Immigrant name"), maiden: msg("Maiden name"), religious: msg("Religious name"), other: msg("Other name"),
};
export const nameTypeLabel = (t?: PersonName["type"]) => say(t ? NAMES[t] : msg("Name"));

const CONFIDENCE = [msg("Very low"), msg("Low"), msg("Normal", "confidence"), msg("High"), msg("Very high")];
export const confidenceLabel = (c?: number) => say(CONFIDENCE[c ?? 2] ?? CONFIDENCE[2]!);

/** All of a name's surnames as one text (prefix, name, connector each). */
export function surnameText(n: PersonName): string {
  return n.surnames.map((s) => [s.prefix, s.name, s.connector].filter(Boolean).join(" ")).join(" ").replace(/\s+/g, " ").trim();
}
