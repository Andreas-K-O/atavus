// A small XML reader for Gramps XML: elements, attributes, text, the five
// standard entities and numeric references, comments, CDATA, <?…?> and
// <!DOCTYPE>. Gramps writes plain, machine-made XML, so this is enough and
// keeps the importer free of dependencies. Whitespace-only text between
// elements is dropped; other text is kept exactly (note text depends on it).

export interface XmlEl {
  name: string;
  attrs: Record<string, string>;
  children: XmlEl[];
  text: string;
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function unescapeXml(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENT[e] ?? m;
  });
}

export class XmlError extends Error {}

/** Parse a whole document and return its root element. */
export function parseXml(src: string): XmlEl {
  const root: XmlEl = { name: "#document", attrs: {}, children: [], text: "" };
  const stack: XmlEl[] = [root];
  const attrRe = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let i = 0;
  const n = src.length;
  const line = (at: number) => src.slice(0, at).split("\n").length;
  while (i < n) {
    const lt = src.indexOf("<", i);
    const end = lt < 0 ? n : lt;
    if (end > i) {
      const text = src.slice(i, end);
      if (/\S/.test(text)) stack[stack.length - 1]!.text += unescapeXml(text);
    }
    if (lt < 0) break;
    if (src.startsWith("<!--", lt)) {
      const e = src.indexOf("-->", lt + 4);
      if (e < 0) throw new XmlError(`Unclosed comment at line ${line(lt)}`);
      i = e + 3;
    } else if (src.startsWith("<![CDATA[", lt)) {
      const e = src.indexOf("]]>", lt + 9);
      if (e < 0) throw new XmlError(`Unclosed CDATA at line ${line(lt)}`);
      stack[stack.length - 1]!.text += src.slice(lt + 9, e);
      i = e + 3;
    } else if (src.startsWith("<?", lt)) {
      const e = src.indexOf("?>", lt + 2);
      i = e < 0 ? n : e + 2;
    } else if (src.startsWith("<!", lt)) {
      // DOCTYPE (Gramps' has no internal subset)
      const e = src.indexOf(">", lt + 2);
      i = e < 0 ? n : e + 1;
    } else if (src[lt + 1] === "/") {
      const e = src.indexOf(">", lt + 2);
      const name = src.slice(lt + 2, e).trim();
      const top = stack.pop();
      if (!top || top.name !== name) throw new XmlError(`</${name}> does not match <${top?.name}> at line ${line(lt)}`);
      i = e + 1;
    } else {
      // start tag: find its end, skipping '>' inside quoted attribute values
      let e = lt + 1;
      let q = "";
      for (; e < n; e++) {
        const ch = src[e];
        if (q) { if (ch === q) q = ""; }
        else if (ch === '"' || ch === "'") q = ch;
        else if (ch === ">") break;
      }
      if (e >= n) throw new XmlError(`Unclosed tag at line ${line(lt)}`);
      const selfClosing = src[e - 1] === "/";
      const body = src.slice(lt + 1, selfClosing ? e - 1 : e);
      const sp = body.search(/\s/);
      const name = sp < 0 ? body : body.slice(0, sp);
      const el: XmlEl = { name, attrs: {}, children: [], text: "" };
      if (sp >= 0) {
        attrRe.lastIndex = 0;
        const rest = body.slice(sp);
        let m: RegExpExecArray | null;
        while ((m = attrRe.exec(rest))) el.attrs[m[1]!] = unescapeXml(m[3] ?? m[4] ?? "");
      }
      stack[stack.length - 1]!.children.push(el);
      if (!selfClosing) stack.push(el);
      i = e + 1;
    }
  }
  if (stack.length !== 1) throw new XmlError(`<${stack[stack.length - 1]!.name}> is never closed`);
  const top = root.children[0];
  if (!top) throw new XmlError("No root element");
  return top;
}

export const kids = (el: XmlEl, name: string) => el.children.filter((c) => c.name === name);
export const kid = (el: XmlEl, name: string) => el.children.find((c) => c.name === name);
