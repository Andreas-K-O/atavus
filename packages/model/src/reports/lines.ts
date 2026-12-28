// The ancestor and descendant reports: everyone in a line as a numbered entry,
// generation by generation, with links between the entries and an index of names.

import { relationLabel } from "../labels";
import { t as t_, msg, type Marked, say, tn, lower, packCode } from "../words";
import { compareText } from "../locale";
import type { TreeIndex } from "../index-tree";
import type { ProfileEvent } from "../profile";
import { notePlain } from "../richtext";
import type { Id, Tree } from "../tree";
import type { Block, Cell, IndexName, Line, ReportDoc } from "./doc";
import { word, type ReportMaker } from "./maker";

/** An index is of no use in a report this short. */
const INDEX_FROM = 30;
const VITAL: Partial<Record<ProfileEvent["type"], Marked>> = { birth: msg("Born"), christening: msg("Christened"), baptism: msg("Baptised"), death: msg("Died"), burial: msg("Buried"), cremation: msg("Cremated") };

const ordinal = (n: number) => (packCode() === "en" ? `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}` : t_("{n}th", { n: String(n) }, "ordinal number"));
/** What the people g generations up (or down) are called. */
export const generationName = (g: number, what: "parents" | "children") =>
  what === "parents" ? (g < 2 ? t_("Parents") : g === 2 ? t_("Grandparents") : g === 3 ? t_("Great-grandparents") : g === 4 ? t_("2nd great-grandparents") : t_("{ordinal} great-grandparents", { ordinal: ordinal(g - 2), n: g - 2, less: g - 3, away: g }))
    : g < 2 ? t_("Children") : g === 2 ? t_("Grandchildren") : g === 3 ? t_("Great-grandchildren") : g === 4 ? t_("2nd great-grandchildren") : t_("{ordinal} great-grandchildren", { ordinal: ordinal(g - 2), n: g - 2, less: g - 3, away: g });

const partners = (t: Tree, fid: Id): Id[] => [t.families.get(fid)?.fatherId, t.families.get(fid)?.motherId].filter((x): x is Id => !!x);
const numbered = (n: string, name: string) => ({ text: `${n} ${name}`, goto: `p${n}` });

// ---------------------------------------------------------------- what both say about a person

/** Birth, death and work; or every fact. */
export function facts(m: ReportMaker, id: Id, every: boolean): Line[] {
  if (m.hidden.has(id)) return [{ text: t_("Details are not shown."), look: "soft" }];
  const p = m.profile(id), own = p.events.filter((e) => e.kind === "own" && (every || !e.role)), has = (type: string) => own.some((e) => e.type === type && (e.date || e.place));
  return own.filter((e) => every || e.type === "birth" || e.type === "death" || e.type === "occupation" || ((e.type === "christening" || e.type === "baptism") && !has("birth")) || ((e.type === "burial" || e.type === "cremation") && !has("death"))).flatMap((e): Line[] => {
    const cites = m.citesOf(p, e.cites), where = [e.date, e.place], more = [e.description, e.cause && t_("cause: {cause}", { cause: e.cause }), e.agency].map((x) => notePlain(x ?? ""));
    const verb = e.role ? undefined : VITAL[e.type], label = e.role ? `${e.label} (${lower(e.role)})` : e.label;
    const rest = (verb ? [...where, e.type === "death" && m.aged(e), ...more] : [...more, ...where]).filter(Boolean).join(", ");
    return rest || cites.length || e.type === "death" ? [{ text: verb ? `${say(verb)} ${rest}`.trim() : rest ? `${label}: ${rest}` : label, cites }] : [];
  });
}

/** "Married 1 June 1908, Bergen, to X". number: X's own, when X has one. */
export function couple(m: ReportMaker, id: Id, fid: Id, other: Id | undefined, number?: string): Line[] {
  const f = m.tree.families.get(fid);
  if (!f) return [];
  const p = m.profile(id), events = m.familyEvents(id, fid), wed = events.find((e) => e.type === "marriage");
  const name = other ? m.name(other) : "", years = other && !number ? m.profile(other).person.years : "";
  const link = other ? (number ? numbered(number, name) : { text: years ? `${name} (${years})` : name }) : undefined;
  const when = wed ? [wed.date, wed.place].filter(Boolean).join(", ") : "", married = !!wed || f.type === "married";
  const cites = [...new Set([...(wed ? m.citesOf(p, wed.cites) : []), ...m.cite(f.citationIds)])].sort((a, b) => a - b);
  const out: Line[] = [];
  if (link || when) out.push({ ...(other && !number && { anchor: m.mention([other]) }), text: !married ? `${t_("Partner:")} ` : !link ? t_("Married {when}", { when }) : `${when ? t_("Married {when}, to", { when }) : t_("Married to")} `, link, cites });
  for (const e of events) if (e !== wed) out.push({ text: `${e.label}: ${[e.date, e.place].filter(Boolean).join(", ")}`.replace(/: $/, ""), cites: m.citesOf(p, e.cites) });
  return out;
}

/** Parents who are not so by birth: said, since the numbers do not show it. */
function notByBirth(m: ReportMaker, id: Id): Line[] {
  const rel = m.profile(id).parents[0]?.relation?.split(" / ").find((r) => r !== relationLabel("birth"));
  return rel ? [{ text: t_("Relation to the parents: {rel}", { rel: lower(rel) }), look: "soft" }] : [];
}
export function notes(m: ReportMaker, id: Id): Block[] {
  const p = m.profile(id);
  return m.notes([...(p.biography ? [p.biography] : []), ...p.notes]);
}
function indexOf(m: ReportMaker, wanted: boolean, numbers: Iterable<[Id, string]>): Block[] {
  const list = [...numbers];
  if (!wanted || list.length < INDEX_FROM) return [];
  const by = new Map<string, IndexName[]>(), sort = compareText;
  for (const [id, number] of list) {
    if (m.living === "none" && m.hidden.has(id)) continue;
    const n = m.profile(id).names[0], key = n?.surname || t_("(no surname)");
    by.set(key, [...(by.get(key) ?? []), { given: n?.given || t_("(no name)"), years: m.profile(id).person.years, number }]);
  }
  return [{ kind: "heading", text: t_("Names") }, { kind: "index", groups: [...by].sort(([a], [b]) => sort(a, b)).map(([surname, names]) => ({ surname, names: names.sort((a, b) => sort(a.given, b.given)) })) }];
}
const soft = (m: ReportMaker, id: Id) => (m.hidden.has(id) ? "" : m.profile(id).person.years);
const inGenerations = (n: number) => tn(n, "{n} generation", "{n} generations");

// ---------------------------------------------------------------- ancestors

/** The ancestors (0 generations: all of them), the person's own partners and, when asked for, the children of each couple. */
export function ancestorPeople(t: Tree, ix: TreeIndex, id: Id, generations: number, children: boolean): Id[] {
  const out = new Set<Id>([id]);
  for (const fid of ix.partnerFamilies.get(id) ?? []) for (const p of partners(t, fid)) out.add(p);
  const seen = new Set<Id>([id]);
  for (let gen = [id], g = 1; gen.length && (!generations || g <= generations); g++) {
    const next: Id[] = [];
    for (const x of gen) {
      const fid = ix.parentFamilies.get(x)?.[0];
      if (!fid) continue;
      for (const p of partners(t, fid)) if (!seen.has(p)) { seen.add(p); out.add(p); next.push(p); }
      if (children) for (const c of t.families.get(fid)!.children) out.add(c.personId);
    }
    gen = next;
  }
  return [...out];
}

export function ancestorReport(m: ReportMaker, id: Id, v: { generations: number; every: boolean; children: boolean; index: boolean }): ReportDoc {
  const blocks: Block[] = [], numbers = new Map<Id, string>([[id, "1"]]);
  /** n: the father of n is 2n, the mother 2n + 1. A big number: past 53 generations others lose count. */
  interface Entry { id: Id; n: bigint; /** The family through which they are an ancestor. */ fid?: Id }
  let gen: Entry[] = [{ id, n: 1n }], count = 0, g = 0, more = false;
  for (; gen.length; g++) {
    if (g) blocks.push({ kind: "heading", text: generationName(g, "parents"), soft: g < 11 ? t_("{n} of {all}", { n: gen.length, all: String(2 ** g) }) : String(gen.length) });
    const next: Entry[] = [], first = gen.filter((e) => g === 0 || !numbers.has(e.id));
    // numbered before anything is written, so couples can point at each other
    const own = new Set<Entry>(g === 0 ? gen : []);
    for (const e of first) if (!numbers.has(e.id)) { numbers.set(e.id, String(e.n)); own.add(e); }
    for (const e of gen) {
      const number = String(e.n), name = m.name(e.id);
      m.mention([e.id], `p${number}`);
      if (!own.has(e)) { blocks.push({ kind: "entry", number, name, lines: [{ text: `${t_("The same as")} `, link: numbered(numbers.get(e.id)!, name) }] }); continue; }
      if (g) count++;
      const lines = [...facts(m, e.id, v.every), ...notByBirth(m, e.id)];
      if (g === 0) for (const f of m.profile(e.id).families) lines.push(...couple(m, e.id, f.familyId, f.partner?.id));
      else if (e.fid) {
        const [one, two] = partners(m.tree, e.fid);
        // the wedding once: with the first of the two
        if (one === e.id) {
          lines.push(...couple(m, e.id, e.fid, two, gen.find((x) => x.id === two && x.fid === e.fid && own.has(x))?.n.toString()));
          const brood = v.children ? m.tree.families.get(e.fid)!.children : [];
          const kids = brood.map((c) => { const y = soft(m, c.personId); return m.name(c.personId) + (y ? ` (${y})` : ""); });
          if (kids.length) lines.push({ anchor: m.mention(brood.map((c) => c.personId)), text: t_("Children: {list}", { list: kids.join(", ") }) });
        }
      }
      blocks.push({ kind: "entry", number, name, soft: soft(m, e.id), photo: m.portrait(e.id), lines }, ...notes(m, e.id));
      const fid = m.ix.parentFamilies.get(e.id)?.[0], up = fid ? partners(m.tree, fid) : [];
      if (v.generations && g >= v.generations) { more ||= m.parentsInTree(e.id) > 0; continue; }
      const mother = up.length === 1 ? m.person(up[0]!).sex === "F" : false;
      up.forEach((p, i) => next.push({ id: p, n: e.n * 2n + (i || mother ? 1n : 0n), fid }));
    }
    gen = next;
  }
  return {
    title: m.name(id), soft: soft(m, id), photo: undefined, lead: [{ text: count ? tn(count, "{n} ancestor in {generations}. Someone's father has twice their number, and the mother one more.", "{n} ancestors in {generations}. Someone's father has twice their number, and the mother one more.", { generations: inGenerations(g - 1) }) : t_("No ancestors are recorded."), look: "soft" }],
    blocks: [...blocks, ...indexOf(m, v.index, numbers)], sources: m.sources, mentions: m.mentions, leftOut: [...(more ? [tn(v.generations, "Earlier generations than these {n} are in the tree.", "Earlier generations than these {n} are in the tree.")] : []), ...m.leftOut(false)],
  };
}

// ---------------------------------------------------------------- descendants

/** The descendants (0 generations: all of them) and their partners. */
export function descendantPeople(t: Tree, ix: TreeIndex, id: Id, generations: number): Id[] {
  const seen = new Set<Id>([id]), out = new Set<Id>([id]);
  for (let gen = [id], g = 0; gen.length; g++) {
    const next: Id[] = [];
    for (const x of gen) for (const fid of ix.partnerFamilies.get(x) ?? []) {
      for (const p of partners(t, fid)) out.add(p);
      if (generations && g >= generations) continue;
      for (const c of t.families.get(fid)!.children) if (!seen.has(c.personId)) { seen.add(c.personId); out.add(c.personId); next.push(c.personId); }
    }
    gen = next;
  }
  return [...out];
}

export function descendantReport(m: ReportMaker, id: Id, v: { generations: number; every: boolean; byLine: boolean; index: boolean }): ReportDoc {
  interface Entry { id: Id; n: string; parent?: Entry }
  const blocks: Block[] = [], numbers = new Map<Id, string>([[id, "1"]]);
  /** Someone without a family is in the list of children already, unless there is more to say. */
  const hasPart = (x: Id) => { const p = m.profile(x); return p.families.length > 0 || notes(m, x).length > 0 || p.events.some((e) => e.kind === "own" && (e.type === "occupation" || (v.every && (!VITAL[e.type] || !!e.role)))); };
  let gen: Entry[] = [{ id, n: "1" }], last = 1, g = 0, deepest = 0, more = false;
  for (; gen.length; g++) {
    const next: Entry[] = [], entries: Block[] = [];
    for (const e of gen) {
      const families = m.profile(e.id).families, own = facts(m, e.id, v.every), text = notes(m, e.id);
      if (v.generations && g >= v.generations) more ||= m.childrenInTree(e.id) > 0;
      if (g && !hasPart(e.id)) continue;
      m.mention([e.id], `p${e.n}`);
      entries.push({ kind: "entry", number: e.n, name: m.name(e.id), soft: soft(m, e.id), photo: m.portrait(e.id), lines: [
        ...(e.parent ? [{ text: `${word(m.person(e.id).sex, t_("Son of"), t_("Daughter of"), t_("Child of"))} `, link: numbered(e.parent.n, m.name(e.parent.id)) }] : []), ...notByBirth(m, e.id), ...own,
      ] }, ...text);
      let k = 0;
      for (const f of families) {
        const lines = couple(m, e.id, f.familyId, f.partner?.id, f.partner && numbers.get(f.partner.id));
        if (f.partner && !m.hidden.has(f.partner.id) && !numbers.has(f.partner.id)) {
          const born = m.vital(f.partner.id, "birth"), died = m.vital(f.partner.id, "death"), when = (c: Cell) => c.map((l) => l.text).filter((x) => x && x !== t_("yes")).join(", ");
          const text = [when(born) && t_("born {when}", { when: when(born) }), when(died) && t_("died {when}", { when: when(died) })].filter(Boolean).join("; ");
          if (text) lines.push({ text: `${m.name(f.partner.id)}: ${text}`, look: "soft", cites: [...new Set([...born, ...died].flatMap((l) => l.cites ?? []))].sort((a, b) => a - b) });
        }
        if (lines.length) entries.push({ kind: "lines", lines, inset: true });
        if (v.generations && g >= v.generations) continue;
        const rows = f.children.map((c): Cell[] => {
          k++;
          const before = numbers.get(c.id), n = before ?? (v.byLine ? `${e.n}.${k}` : String(++last));
          if (!before) { numbers.set(c.id, n); next.push({ id: c.id, n, parent: e }); }
          return [[before ? { text: `${t_("see")} `, link: { text: n, goto: `p${n}` } } : hasPart(c.id) ? { text: "", link: { text: n, goto: `p${n}` } } : { text: n, anchor: `p${n}` }], [{ text: m.name(c.id), look: "strong", anchor: m.mention([c.id]) }, { text: c.relation ? lower(c.relation) : "", look: "soft" }], m.vital(c.id, "birth"), m.vital(c.id, "death")];
        });
        if (rows.length) entries.push({ kind: "table", look: "grid", inset: true, head: ["", t_("Children"), t_("Born"), t_("Died")], rows });
      }
    }
    if (g) deepest = g;
    if (g && entries.length) blocks.push({ kind: "heading", text: generationName(g, "children"), soft: String(gen.length) });
    blocks.push(...entries);
    gen = next;
  }
  const count = numbers.size - 1;
  return {
    title: m.name(id), soft: soft(m, id), lead: [{ text: count ? tn(count, "{n} descendant in {generations}. Those with a family of their own come again in the next part, under their number.", "{n} descendants in {generations}. Those with a family of their own come again in the next part, under their number.", { generations: inGenerations(deepest) }) : t_("No descendants are recorded."), look: "soft" }],
    blocks: [...blocks, ...indexOf(m, v.index, numbers)], sources: m.sources, mentions: m.mentions, leftOut: [...(more ? [tn(v.generations, "Later generations than these {n} are in the tree.", "Later generations than these {n} are in the tree.")] : []), ...m.leftOut(false)],
  };
}
