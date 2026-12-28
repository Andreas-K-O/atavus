// Finding people by name the way records spell them, whatever the language:
// the same name in other spellings (Christian/Kristian, Müller/Mueller,
// Aa/Å, Ivanov/Иванов), and the forms one family name or father's name takes
// for men and women (Olsen/Olsdatter, Kowalski/Kowalska, Novák/Nováková).
// Letters that are not Latin, Cyrillic or Greek are kept as they are.

const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ж: "zh", з: "z", и: "i", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "iu", я: "ia", і: "i", є: "ie", ґ: "g", ј: "j", љ: "l", њ: "n", ћ: "c", ђ: "d", џ: "dz", ѕ: "z", ѣ: "e",
};
const GREEK: Record<string, string> = {
  α: "a", β: "v", γ: "g", δ: "d", ε: "e", ζ: "z", η: "i", θ: "th", ι: "i", κ: "k", λ: "l", μ: "m", ν: "n", ξ: "x", ο: "o", π: "p", ρ: "r", σ: "s", ς: "s", τ: "t", υ: "y", φ: "f", χ: "ch", ψ: "ps", ω: "o",
};
const LATIN: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i", ə: "a", ħ: "h" };
/** Hebrew letters written differently at the end of a word. */
const FINAL: Record<string, string> = { ך: "כ", ם: "מ", ן: "נ", ף: "פ", ץ: "צ", ة: "ه", ى: "ي", ی: "ي", ک: "ك" };

/** Without accents, in small Latin letters where there are such; other scripts without vowel signs. */
function plainWord(w: string): string {
  let s = w.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f\u0591-\u05c7\u064b-\u065f\u0670\u0640]/g, "");
  if (/[^\x00-\x7f]/.test(s)) {
    if (/[\u0370-\u03ff]/.test(s)) s = s.replace(/ου/g, "ou").replace(/([αε])υ/g, "$1β").replace(/^μπ/, "b").replace(/[\u0370-\u03ff]/g, (c) => GREEK[c] ?? c);
    s = s.replace(/[\u0400-\u04ff]/g, (c) => CYRILLIC[c] ?? c).replace(/[øæœßłđðþıəħ]/g, (c) => LATIN[c]!).replace(/[ךםןףץةىیک]/g, (c) => FINAL[c]!);
  }
  return s.replace(/[^\p{L}\p{M}]/gu, "");
}

const known = new Map<string, string>();
/** A name word in a form that ignores spelling habits: Christian/Kristian, Olsdatter/Olsdtr, Müller/Mueller, Aa/Å. */
export function nameWord(w: string): string {
  const k = known.get(w);
  if (k !== undefined) return k;
  let s = plainWord(w);
  if (/[a-z]/.test(s)) {
    s = s.replace(/^mc(?=[a-z])/, "mac").replace(/aa/g, "a").replace(/([aou])e(?=[a-z])/g, "$1").replace(/ij/g, "i")
      .replace(/ch|kh/g, "k").replace(/ph/g, "f").replace(/th/g, "t").replace(/dt(?!r)/g, "t")
      .replace(/c(?=[eiy])/g, "s").replace(/c/g, "k").replace(/q/g, "k").replace(/w/g, "v").replace(/z/g, "s").replace(/x/g, "ks").replace(/y/g, "i");
    s = s.replace(/(.)\1+/g, "$1");
    s = s.replace(/(?:dater|doter|dotir|dtr|(?<=s)dr?)$/, "dtr").replace(/(?:sen|son|sn)$/, "sen");
  }
  if (known.size > 100_000) known.clear();
  known.set(w, s);
  return s;
}

/** A form of a name that has another one for the other sex. */
interface Form { female: boolean; /** The same for both. */ stem: string }
const FORMS: { male: RegExp; female: RegExp }[] = [
  // Slavic: Kowalski/Kowalska, Чайковский/Чайковская
  { male: /(?<=(?:s|c|z)k)(?:i|y|ii|ij|iy|yj)$/, female: /(?<=(?:s|c|z)k)a(?:ia|ya|ja)?$/ },
  // Ivanov/Ivanova, and the father's name: Ivanovich/Ivanovna
  { male: /(?<=..[oe])v$/, female: /(?<=..[oe])va$/ },
  { male: /(?<=..)[oe]vi(?:ch|c|cz|tch)$/, female: /(?<=..)[oe]vna$/ },
  // Lithuanian: Kazlauskas/Kazlauskienė/Kazlauskaitė
  { male: /(?<=...)(?:as|is|ys|us|ius)$/, female: /(?<=...)(?:iene|aite|yte|ute|iute)$/ },
  // Greek: Papadopoulos/Papadopoulou
  { male: /(?<=poul)os$/, female: /(?<=poul)ou$/ }, { male: /(?<=(?:i|a)d)(?:i|e)s$/, female: /(?<=(?:i|a)d)ou$/ }, { male: /(?<=..ak)is$/, female: /(?<=..ak)i$/ },
];
const formsOf = new Map<string, Form[]>();
function forms(raw: string): Form[] {
  const had = formsOf.get(raw);
  if (had) return had;
  const out: Form[] = [], sound = nameWord(raw), plain = plainWord(raw);
  // the father's name: Olsen/Olsdatter, Jónsson/Jónsdóttir
  const m = /^(.{2,}?)(sen|s?dtr)$/.exec(sound);
  if (m) out.push({ female: m[2] !== "sen", stem: `0${m[1]}` });
  FORMS.forEach((f, i) => { for (const sex of ["male", "female"] as const) if (f[sex].test(plain)) out.push({ female: sex === "female", stem: `${i + 1}${nameWord(plain.replace(f[sex], ""))}` }); });
  // only where the letters say so: Martin and Martina are two names, Pushkin and Pushkina (Пушкин, Пушкина) one
  if (/[\u0400-\u04ff]/.test(raw)) { if (/..in$/.test(plain)) out.push({ female: false, stem: `n${sound}` }); if (/..ina$/.test(plain)) out.push({ female: true, stem: `n${nameWord(plain.slice(0, -1))}` }); }
  // Czech and Slovak: Novotný/Novotná
  const written = raw.normalize("NFC");
  if (/..[ýí]$/.test(written)) out.push({ female: false, stem: `y${nameWord(plain.slice(0, -1))}` });
  if (/..á$/.test(written) && !/ová$/.test(written)) out.push({ female: true, stem: `y${nameWord(plain.slice(0, -1))}` });
  if (formsOf.size > 100_000) formsOf.clear();
  formsOf.set(raw, out);
  return out;
}
/** Czech and Slovak women's names: Nováková is Novák's, Hájková Hájek's. */
const husband = (raw: string) => (/..ová$/.test(raw.normalize("NFC")) ? noE(nameWord(plainWord(raw).slice(0, -3))) : undefined);
const noE = (w: string) => w.replace(/(?<=[^aeiou])e(?=[^aeiou]$)/, "");

/** How a name matches what was typed: 0 as written from the start of a word, 1 as written inside a word, 2 another spelling, 3 the form for the other sex, or the same father's name. */
export type NameMatch = 0 | 1 | 2 | 3;

/**
 * Look for the words typed in names: every word must be found. Returns how
 * well a name matches (its worst word), or undefined. `similar: false` only
 * finds what is written the same way.
 */
export function nameMatcher(query: string, similar = true): (name: string) => NameMatch | undefined {
  const words = query.toLowerCase().normalize("NFC").split(/[\s,]+/).filter(Boolean).map((raw) => {
    const sound = similar ? nameWord(raw) : "";
    return { raw, sound: sound.length >= 2 ? sound : "", forms: sound ? forms(raw) : [], husband: sound ? husband(raw) : undefined };
  });
  return (name) => {
    const text = name.toLowerCase().normalize("NFC");
    let worst: NameMatch = 0;
    let parts: string[] | undefined;
    for (const w of words) {
      const at = text.indexOf(w.raw);
      if (at === 0 || (at > 0 && (/[\s-]/.test(text[at - 1]!) || text.includes(` ${w.raw}`)))) continue;
      if (at > 0) { if (worst < 1) worst = 1; continue; }
      if (!w.sound) return undefined;
      parts ??= text.split(/[\s-]+/);
      if (parts.some((p) => nameWord(p).startsWith(w.sound))) { if (worst < 2) worst = 2; continue; }
      if (w.forms.length && parts.some((p) => forms(p).some((f) => w.forms.some((g) => g.female !== f.female && g.stem === f.stem)))) { worst = 3; continue; }
      if (w.husband && parts.some((p) => noE(nameWord(p)) === w.husband)) { worst = 3; continue; }
      return undefined;
    }
    return worst;
  };
}
