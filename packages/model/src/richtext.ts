// Notes as safe HTML. Notes from MyHeritage hold HTML (paragraphs, lists,
// links, headings); others are plain text. Either way the result only has
// tags from a short list, no attributes except a checked link address, and
// nothing that runs: it can be shown with innerHTML.

const KEEP = new Set([
  "p", "br", "hr", "b", "strong", "i", "em", "u", "s", "sub", "sup", "small", "span", "div",
  "ul", "ol", "li", "blockquote", "pre", "code", "h1", "h2", "h3", "h4", "h5", "h6",
  "table", "thead", "tbody", "tr", "td", "th", "a",
]);
const VOID = new Set(["br", "hr"]);
/** Dropped with everything inside them. */
const DROP_ALL = new Set(["script", "style", "head", "title", "iframe", "object", "noscript", "template", "svg", "math"]);

const escapeText = (s: string) => s.replace(/&(?!#?[a-z0-9]+;)/gi, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

const HTML_TAG = /<\/?(p|br|div|span|b|i|a|ul|ol|li|strong|em|pre|blockquote|h[1-6]|hr|table|font)\b[^>]*>/i;

/** Bare web addresses in (escaped) text become links; trailing punctuation stays text. */
function linkify(escaped: string): string {
  return escaped.replace(/\bhttps?:\/\/[^\s<>"]+/gi, (url) => {
    const tail = /[.,;:!?)\]]+$/.exec(url)?.[0] ?? "";
    const u = tail ? url.slice(0, -tail.length) : url;
    return `<a href="${u.replace(/"/g, "&quot;")}" target="_blank" rel="noopener noreferrer">${u}</a>${tail}`;
  });
}

/** Whether a note's text is HTML (rather than plain text). */
export const isHtmlNote = (text: string) => HTML_TAG.test(text);

function safeHref(raw: string): string | undefined {
  const v = raw.replace(/&amp;/g, "&").trim();
  return /^(https?:|mailto:)/i.test(v) ? v : undefined;
}

/** Safe HTML for a note's text (HTML or plain). */
export function noteHtml(text: string): string {
  if (!isHtmlNote(text)) {
    // plain text: paragraphs on blank lines, line breaks kept
    return text.trim().split(/\n\s*\n/).map((para) => `<p>${linkify(escapeText(para)).replace(/\n/g, "<br>")}</p>`).join("");
  }
  let out = "";
  let skipUntil: string | undefined;
  let inLink = 0;
  const textOut = (t: string) => (inLink ? escapeText(t) : linkify(escapeText(t)));
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (!skipUntil) out += textOut(text.slice(last, m.index));
    last = re.lastIndex;
    if (m[0].startsWith("<!--")) continue;
    const closing = m[1] === "/", name = m[2]!.toLowerCase();
    if (skipUntil) {
      if (closing && name === skipUntil) skipUntil = undefined;
      continue;
    }
    if (DROP_ALL.has(name)) { if (!closing && !m[3]!.trim().endsWith("/")) skipUntil = name; continue; }
    if (!KEEP.has(name)) continue;
    if (closing) {
      if (name === "a") inLink = Math.max(0, inLink - 1);
      if (!VOID.has(name)) out += `</${name}>`;
      continue;
    }
    if (name === "a") {
      inLink++;
      const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[3]!);
      const url = href ? safeHref(href[1] ?? href[2] ?? href[3] ?? "") : undefined;
      out += url ? `<a href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">` : "<a>";
      continue;
    }
    out += `<${name}>`;
  }
  if (!skipUntil) out += textOut(text.slice(last));
  return out;
}

/** HTML's names for the characters 160–255, in order. */
const LATIN = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(" ");
const ENTITY: Record<string, string> = {
  ...Object.fromEntries(LATIN.map((name, i) => [name, String.fromCharCode(160 + i)])),
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ndash: "–", mdash: "—", hellip: "…", bull: "•",
  lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„", oelig: "œ", OElig: "Œ", scaron: "š", Scaron: "Š", euro: "€", dagger: "†",
};
/** Names an HTML note can write characters with ("oslash" → "ø"). */
export const LATIN_ENTITIES: Readonly<Record<string, string>> = ENTITY;
/** A note's text without formatting, on one line: for lists and searching. */
export function notePlain(text: string): string {
  let s = text;
  if (isHtmlNote(s)) {
    s = s.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(/<\/?(b|i|u|s|a|em|strong|span|font|sub|sup|small)\b[^>]*>/gi, "").replace(/<\/?[a-z][^>]*>/gi, " ");
  }
  // plain notes can hold these too, and noteHtml shows them as characters
  s = s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]*));/gi, (all, dec?: string, hex?: string, name?: string) => {
    if (name) return ENTITY[name] ?? all;
    const n = dec ? Number(dec) : parseInt(hex!, 16);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
  });
  return s.replace(/\s+/g, " ").trim();
}
