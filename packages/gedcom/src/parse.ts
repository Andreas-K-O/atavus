// Minimal GEDCOM 5.5.1 reader, for the tests: people, families,
// names, sex, birth/death years, parent links and photo paths. Everything is
// parsed into a generic record tree first, so the full importer can build on it.

import { emptyGraph, type ChildRelation, type GraphFamily, type FamilyGraph, type GraphPerson, did } from "@atavus/model";

export interface GedNode {
  tag: string;
  xref?: string;
  value: string;
  children: GedNode[];
}

export interface ParseReport {
  lines: number;
  records: number;
  encoding: string;
  source: string; // SOUR of the header, e.g. "GRAMPS", "MYHERITAGE"
  recordTags: Record<string, number>;
  warnings: string[];
}

export interface ParseResult {
  graph: FamilyGraph;
  report: ParseReport;
}

/** Decode file bytes: BOM first, then the header's CHAR line. */
export function decodeGedcom(bytes: Uint8Array): { text: string; encoding: string } {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: new TextDecoder("utf-8").decode(bytes.subarray(3)), encoding: "UTF-8 (BOM)" };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder("utf-16le").decode(bytes), encoding: "UTF-16LE" };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(bytes), encoding: "UTF-16BE" };
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4000));
  const m = /\n\s*1\s+CHAR\s+(\S+)/i.exec(head);
  const declared = (m?.[1] ?? "UTF-8").toUpperCase();
  if (declared === "UTF-8" || declared === "UNICODE") {
    return { text: new TextDecoder("utf-8").decode(bytes), encoding: declared };
  }
  // ANSEL and others: latin1 is wrong for accented letters but keeps the structure.
  // A proper ANSEL decoder belongs in the real importer.
  return { text: new TextDecoder("latin1").decode(bytes), encoding: `${declared} (read as latin1)` };
}

/** Parse GEDCOM text into top-level records. CONC/CONT are folded into the value. */
export function parseRecords(text: string, warnings: string[] = []): { records: GedNode[]; lines: number } {
  const records: GedNode[] = [];
  const stack: GedNode[] = [];
  const lines = text.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trimStart();
    if (!line) continue;
    const sp1 = line.indexOf(" ");
    const level = Number(sp1 < 0 ? line : line.slice(0, sp1));
    if (!Number.isInteger(level) || sp1 < 0) {
      if (warnings.length < 50) warnings.push(did("Line {n}: can't read \"{line}\"", { n: i + 1, line: line.slice(0, 60) }));
      continue;
    }
    let rest = line.slice(sp1 + 1);
    let xref: string | undefined;
    if (rest.startsWith("@")) {
      const end = rest.indexOf("@", 1);
      xref = rest.slice(1, end);
      rest = rest.slice(end + 1).trimStart();
    }
    const sp2 = rest.indexOf(" ");
    const tag = (sp2 < 0 ? rest : rest.slice(0, sp2)).toUpperCase();
    let value = sp2 < 0 ? "" : rest.slice(sp2 + 1);
    if (value.startsWith("@@")) value = value.slice(1); // an escaped "@" at the start of a text

    if ((tag === "CONC" || tag === "CONT") && stack[level - 1]) {
      const parent = stack[level - 1]!;
      parent.value += (tag === "CONT" ? "\n" : "") + value;
      continue;
    }
    const node: GedNode = { tag, value, children: [] };
    if (xref) node.xref = xref;
    if (level === 0) records.push(node);
    else if (stack[level - 1]) stack[level - 1]!.children.push(node);
    else if (warnings.length < 50) warnings.push(did("Line {n}: level {level} has no parent", { n: i + 1, level }));
    stack[level] = node;
    stack.length = level + 1;
  }
  return { records, lines: lines.length };
}

const child = (n: GedNode, tag: string) => n.children.find((c) => c.tag === tag);
const ptr = (v: string) => v.replace(/@/g, "").trim();

const QUALIFIERS: Record<string, string> = {
  ABT: "abt.", EST: "est.", CAL: "calc.", BEF: "bef.", AFT: "aft.", BET: "bet.", FROM: "from", TO: "to",
};

/** "ABT 12 MAR 1850" → "abt. 1850"; "BET 1850 AND 1860" → "bet. 1850–1860". Spike: years only. */
export function dateToYearText(date: string): string {
  const d = date.trim().toUpperCase();
  if (!d) return "";
  const yearsFound = d.match(/\b\d{3,4}\b/g) ?? [];
  if (!yearsFound.length) return "";
  const q = QUALIFIERS[d.split(/\s+/)[0]!] ?? "";
  if ((q === "bet." || q === "from") && yearsFound.length > 1) return `${q} ${yearsFound[0]}–${yearsFound[1]}`;
  return q ? `${q} ${yearsFound[0]}` : yearsFound[0]!;
}

function relationOf(v: string | undefined): ChildRelation {
  switch ((v ?? "").trim().toLowerCase()) {
    case "": case "birth": return "birth";
    case "adopted": return "adopted";
    case "step": case "stepchild": return "step";
    case "foster": return "foster";
    default: return "unknown";
  }
}

export function parseGedcom(input: string | Uint8Array): ParseResult {
  let text: string;
  let encoding = "string";
  if (typeof input === "string") text = input;
  else ({ text, encoding } = decodeGedcom(input));

  const warnings: string[] = [];
  const { records, lines } = parseRecords(text, warnings);
  const graph = emptyGraph();
  const recordTags: Record<string, number> = {};
  const objects = new Map<string, string>(); // OBJE xref → FILE
  let source = "";

  for (const r of records) {
    recordTags[r.tag] = (recordTags[r.tag] ?? 0) + 1;
    if (r.tag === "HEAD") source = child(r, "SOUR")?.value ?? "";
    if (r.tag === "OBJE" && r.xref) {
      const f = child(r, "FILE")?.value;
      if (f) objects.set(r.xref, f);
    }
  }

  // pedigree per (child, family) from INDI.FAMC.PEDI
  const pedi = new Map<string, ChildRelation>();

  for (const r of records) {
    if (r.tag !== "INDI" || !r.xref) continue;
    const p: GraphPerson = { id: r.xref, given: "", surname: "", sex: "U", birth: "", death: "", deceased: false, childOf: [], partnerIn: [] };
    for (const c of r.children) {
      switch (c.tag) {
        case "NAME": {
          if (p.given || p.surname) break; // first NAME is the primary one
          const givn = child(c, "GIVN")?.value;
          const surn = child(c, "SURN")?.value;
          const m = /^([^/]*)\/([^/]*)\/?(.*)$/.exec(c.value);
          p.given = (givn ?? (m ? `${m[1]} ${m[3]}` : c.value)).replace(/\s+/g, " ").trim();
          p.surname = (surn ?? m?.[2] ?? "").trim();
          break;
        }
        case "SEX": p.sex = c.value.trim().toUpperCase() === "M" ? "M" : c.value.trim().toUpperCase() === "F" ? "F" : "U"; break;
        case "BIRT": p.birth = dateToYearText(child(c, "DATE")?.value ?? ""); break;
        case "CHR": case "BAPM": if (!p.birth) { const y = dateToYearText(child(c, "DATE")?.value ?? ""); if (y) p.birth = `bapt. ${y}`; } break;
        case "DEAT": p.deceased = true; p.death = dateToYearText(child(c, "DATE")?.value ?? "") || p.death; break;
        case "BURI": p.deceased = true; if (!p.death) { const y = dateToYearText(child(c, "DATE")?.value ?? ""); if (y) p.death = `bur. ${y}`; } break;
        case "FAMC": {
          const f = ptr(c.value);
          p.childOf.push(f);
          const pd = child(c, "PEDI")?.value;
          if (pd) pedi.set(`${p.id}|${f}`, relationOf(pd));
          break;
        }
        case "FAMS": p.partnerIn.push(ptr(c.value)); break;
        case "OBJE": {
          if (p.photo) break;
          p.photo = c.value.startsWith("@") ? objects.get(ptr(c.value)) : child(c, "FILE")?.value;
          break;
        }
      }
    }
    graph.persons.set(p.id, p);
  }

  for (const r of records) {
    if (r.tag !== "FAM" || !r.xref) continue;
    const f: GraphFamily = { id: r.xref, partners: [], children: [] };
    for (const c of r.children) {
      if (c.tag === "HUSB" || c.tag === "WIFE") f.partners.push(ptr(c.value));
      else if (c.tag === "CHIL") {
        const id = ptr(c.value);
        f.children.push(id);
        const rel = pedi.get(`${id}|${f.id}`) ??
          (child(c, "_FREL") || child(c, "_MREL") ? relationOf(child(c, "_FREL")?.value ?? child(c, "_MREL")?.value) : "birth");
        if (rel !== "birth") (f.relation ??= {})[id] = rel;
      }
    }
    graph.families.set(f.id, f);
  }

  // Repair one-sided links (a FAM lists a child the INDI doesn't, or the reverse) and drop dangling ones.
  for (const f of graph.families.values()) {
    f.partners = f.partners.filter((id) => graph.persons.has(id));
    f.children = f.children.filter((id) => graph.persons.has(id));
    for (const id of f.partners) { const p = graph.persons.get(id)!; if (!p.partnerIn.includes(f.id)) p.partnerIn.push(f.id); }
    for (const id of f.children) { const p = graph.persons.get(id)!; if (!p.childOf.includes(f.id)) p.childOf.push(f.id); }
  }
  for (const p of graph.persons.values()) {
    p.childOf = p.childOf.filter((id) => graph.families.has(id));
    p.partnerIn = p.partnerIn.filter((id) => graph.families.has(id));
    // preferred parents: a birth family first
    if (p.childOf.length > 1) {
      p.childOf.sort((a, b) => Number(!!graph.families.get(a)!.relation?.[p.id]) - Number(!!graph.families.get(b)!.relation?.[p.id]));
    }
  }

  return { graph, report: { lines, records: records.length, encoding, source, recordTags, warnings } };
}
