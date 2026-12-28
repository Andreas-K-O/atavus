// Which country a place name means, in whatever language it is written:
// "Tyskland", "Allemagne" and "Germany" are all DE. The names come with the
// browser and Node (Intl), so nothing has to be kept up to date here.

export const LANGUAGES = ["en", "nb", "da", "sv", "fi", "is", "de", "nl", "fr", "es", "it", "pt", "pl", "cs", "sk", "hu", "ro", "hr", "sl", "et", "lv", "lt", "el", "tr", "ru", "uk", "ga", "ca", "ar", "he", "fa", "hi", "bn", "pa", "gu", "mr", "ta", "te", "ur", "zh", "ja", "ko", "th", "vi", "id", "ms", "sw", "af", "bg", "sr", "mk", "sq", "ka", "hy"];
/** Names people write that are no country of their own today, or short forms. */
const MORE: Record<string, string> = {
  GB: "England, Angleterre, Inglaterra, Inghilterra, Engeland, Anglia, Englanti, Scotland, Skottland, Skotland, Schottland, Écosse, Escocia, Scozia, Schotland, Skotlanti, Wales, Gales, Galles, Pays de Galles, Northern Ireland, Nord-Irland, Nordirland, Irlande du Nord, Great Britain, Storbritannia, Storbritannien, Grossbritannien, Großbritannien, Grande-Bretagne, Gran Bretaña, Gran Bretagna, Britain, UK, U.K.",
  US: "USA, U.S.A., U.S., United States of America, America, Amerika, Amerikas forente stater, De forente stater, Vereinigte Staaten von Amerika, États-Unis d'Amérique, Etats-Unis, Estados Unidos de América, Stati Uniti d'America, EE.UU.",
  DE: "Deutsches Reich, German Empire, Prussia, Preussen, Preußen, Prøyssen, Prusse, West Germany, East Germany, BRD, DDR, GDR",
  NL: "Holland, Hollande, Olanda, The Netherlands", NO: "Noreg, Kingdom of Norway", CZ: "Bohemia, Böhmen, Czech Republic, Tsjekkia", RU: "Russian Empire", IE: "Republic of Ireland, Eire",
};
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").toLowerCase().replace(/[.()]/g, "").replace(/\s+/g, " ").trim();

let known: Map<string, string> | undefined, codes: string[] | undefined;
/** The codes of today's countries. */
export function countryCodes(): readonly string[] { names(); return codes!; }
function names(): Map<string, string> {
  if (known) return known;
  known = new Map();
  for (const [code, list] of Object.entries(MORE)) for (const n of list.split(", ")) known.set(plain(n), code);
  codes = [];
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"], english = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
  /** Codes of countries that are gone (DD, SU) stand for the one that came after. */
  const current = (c: string) => Intl.getCanonicalLocales(`und-${c}`)[0] === `und-${c}`;
  // not countries: the EU, the eurozone, the UN, made-up ones for testing
  for (const a of letters) for (const b of letters) if (current(a + b) && !["EU", "EZ", "UN", "XA", "XB", "ZZ", "QO"].includes(a + b) && english.of(a + b)) codes.push(a + b);
  for (const l of LANGUAGES) {
    const say = new Intl.DisplayNames(l, { type: "region", fallback: "none" });
    for (const c of codes) { const n = say.of(c); if (n && !known.has(plain(n))) known.set(plain(n), c); }
  }
  return known;
}

/** Countries that are no more, and those that lie there now. */
const FORMER: [string, string[]][] = [
  ["Austria-Hungary, Austro-Hungarian Empire, Austrian Empire, Habsburg Monarchy, Österreich-Ungarn, Østerrike-Ungarn, Østrig-Ungarn, Österrike-Ungern, Autriche-Hongrie, Austria-Hungría, Austria-Ungheria, Austro-Węgry, Rakousko-Uhersko, Osztrák-Magyar Monarchia", ["AT", "HU", "CZ", "SK", "SI", "HR", "BA", "PL", "UA", "RO", "IT", "RS"]],
  ["Yugoslavia, Jugoslavia, Jugoslavija, Jugoslawien, Jugoslavien, Yougoslavie, Югославија", ["RS", "HR", "SI", "BA", "MK", "ME", "XK"]],
  ["Soviet Union, USSR, U.S.S.R., Sovjetunionen, Sovjetsamveldet, Sowjetunion, UdSSR, Union soviétique, URSS, Unión Soviética, Unione Sovietica, CCCP, СССР, Советский Союз", ["RU", "UA", "BY", "EE", "LV", "LT", "MD", "GE", "AM", "AZ", "KZ", "UZ", "TM", "KG", "TJ"]],
  ["Czechoslovakia, Tsjekkoslovakia, Tjekkoslovakiet, Tjeckoslovakien, Tschechoslowakei, Tchécoslovaquie, Československo, Checoslovaquia, Cecoslovacchia", ["CZ", "SK"]],
  ["Ottoman Empire, Det osmanske riket, Osmanske rike, Osmanisches Reich, Empire ottoman, Osmanlı İmparatorluğu", ["TR", "GR", "BG", "SY", "LB", "IQ", "IL", "PS", "JO", "EG", "MK", "AL", "BA", "RS"]],
  ["British India, British Raj", ["IN", "PK", "BD", "MM"]],
];
let former: Map<string, string[]> | undefined;
/** The countries of today that a country that is no more may mean. */
export function formerCountry(name: string | undefined): string[] | undefined {
  former ??= new Map(FORMER.flatMap(([list, codes]) => list.split(", ").map((n) => [plain(n), codes] as const)));
  return name ? former.get(plain(name)) : undefined;
}

/** The two-letter code of a country, or undefined when the name is not one. */
export function countryCode(name: string | undefined): string | undefined {
  return name ? names().get(plain(name)) : undefined;
}
