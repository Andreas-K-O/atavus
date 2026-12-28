// Comparing place names, whatever the language, and the words for kinds of
// areas in many languages: "Dale kommune", "Gemeinde Dale" and "Dale" can be
// the same place, "Dale kommune" and "Dale sogn" are not.

/** Letters that are the same to a reader: "Møre", "More" and "MØRE"; "Århus" and "Aarhus". */
export function foldPlace(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").toLowerCase()
    .replace(/ø/g, "o").replace(/æ/g, "ae").replace(/œ/g, "oe").replace(/ß/g, "ss").replace(/ð/g, "d").replace(/þ/g, "th").replace(/ł/g, "l").replace(/đ/g, "d").replace(/ı/g, "i").replace(/aa/g, "a")
    .replace(/['’`´ʻ]/g, "").replace(/[-–.,()/]/g, " ").replace(/\s+/g, " ").trim();
}

const KINDS = {
  region: "fylke amt len lan stift landskap region county shire province department governorate bundesland regierungsbezirk departement canton provincia provincie wojewodztwo oblast kraj megye judet ili maakunta laani",
  municipality: "kommune herad herred kommun municipality borough township gemeinde commune gemeente comune municipio concelho gmina kunta",
  parish: "sogn sokn socken prestegjeld prestegjell sokneprestegjeld parish pitaja paroisse parroquia parrocchia freguesia pfarrei parochie parafia farnost",
  district: "harad district division territory taluk taluka tehsil mandal landkreis kreis bezirk arrondissement distrito powiat raion rayon okres jaras ilcesi",
};
const kindOf = new Map(Object.entries(KINDS).flatMap(([k, l]) => l.split(" ").map((w) => [w, k] as const)));
/** Words for areas with a border of their own, folded. */
export const AREA_WORDS: readonly string[] = [...kindOf.keys()];
/** What may stand between such a word and the name: "Provincia di Lucca". */
export const JOIN_WORDS: readonly string[] = ["of", "de", "de la", "de l", "du", "des", "di", "della", "da", "do", "von"];
const after = new RegExp(`(?<=\\S)(?: (${AREA_WORDS.join("|")}))+$`), before = new RegExp(`^(?:the )?(${AREA_WORDS.join("|")})(?: (?:${JOIN_WORDS.join("|")}))? (?=\\S)`);

/** A place name without the word for its kind, and what kind that word says. */
export function bareArea(name: string): { name: string; kind?: string } {
  const s = foldPlace(name), m = after.exec(s) ?? before.exec(s);
  return m ? { name: s.replace(m[0], ""), kind: kindOf.get(m[1]!)! } : { name: s };
}
