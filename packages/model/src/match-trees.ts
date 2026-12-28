// Who in one tree is who in another: a relative's file beside the tree that is
// open. First the surest ones, by name, dates and relatives
// that look alike, and clearly better than the next best. Then outwards from
// them: the father of someone found is held against the father here, their
// children against the children here. Whoever only might be someone is left for
// the user to look at. Changes nothing in either tree.

import { t as t_, tn } from "./words";
import type { TreeIndex } from "./index-tree";
import { nameWord } from "./names";
import type { DateValue, Id, Sex, Tree } from "./tree";

export interface MatchPair { /** In the file. */ a: Id; /** In the tree. */ b: Id; /** Why they look alike: "same name", "born the same year". */ reasons: string[]; /** The user said so. */ said?: true }
/** What the user said about pairs, first the one in the file. */
export interface PairAnswers { same: [Id, Id][]; not: [Id, Id][]; /** Brought in from the file: those are the same for sure, as long as they are here. */ brought?: [Id, Id][] }
export interface TreeMatch {
  /** The same person, as good as sure. */
  here: MatchPair[];
  /** May be the same person; the best guess first. The same person of the file can have several. */
  look: MatchPair[];
  /** New to the tree, and connected to someone who is here or may be. */
  fresh: Id[];
  /** New, and connected to nobody here. */
  loose: Id[];
}

type Kin = "parents" | "partners" | "children" | "siblings";
const KIN: Kin[] = ["parents", "partners", "children", "siblings"];
interface When { y: number; /** Days, when the whole date is known. */ day?: number; loose: boolean }
interface Side extends Record<Kin, Id[]> {
  id: Id; uid?: string; sex: Sex; given: string[]; /** Names as they sound, of all their names. */ sur: Set<string>; /** The father's name in Olsen and Olsdatter. */ stems: Set<string>;
  born?: When; died?: When;
}

const when = (d: DateValue | undefined): When | undefined => {
  const s = d?.start;
  if (!d || !s?.y || s.bc || d.mod === "text" || d.mod === "before" || d.mod === "after" || d.mod === "to") return undefined;
  const exact = d.mod === "exact" && !d.quality;
  return { y: s.y, loose: !exact, ...(exact && s.m && s.d ? { day: s.y * 372 + s.m * 31 + s.d } : {}) };
};
const words = (s: string) => s.split(/[\s-]+/).map(nameWord).filter(Boolean);
/** Names that say that the name is not known. */
const NOBODY = new Set(["nn", "n", "unknown", "ukjent", "okand", "unbekannt", "inconnu", "inconnue"].map(nameWord));

function sides(t: Tree, ix: TreeIndex): Map<Id, Side> {
  const out = new Map<Id, Side>();
  for (const p of t.persons.values()) {
    const first = (types: string[]) => {
      for (const type of types) for (const r of p.eventRefs) {
        const e = r.role === "primary" ? t.events.get(r.eventId) : undefined, w = e?.type === type ? when(e.date) : undefined;
        if (w) return w;
      }
      return undefined;
    };
    const sur = new Set(p.names.flatMap((n) => n.surnames.flatMap((s) => words(s.name)))), stems = new Set<string>();
    for (const w of NOBODY) sur.delete(w);
    for (const w of sur) { const m = /^(.{2,}?)(?:sen|s?dtr)$/.exec(w); if (m) stems.add(m[1]!); }
    const s: Side = { id: p.id, uid: p.uid, sex: p.sex, given: words(p.names[0]?.given ?? "").filter((w) => !NOBODY.has(w)), sur, stems, born: first(["birth", "baptism", "christening"]), died: first(["death", "burial", "cremation"]), parents: [], partners: [], children: [], siblings: [] };
    const add = (k: Kin, id: Id | undefined) => { if (id && id !== p.id && t.persons.has(id) && !s[k].includes(id)) s[k].push(id); };
    for (const id of ix.parentFamilies.get(p.id) ?? []) { const f = t.families.get(id); add("parents", f?.fatherId); add("parents", f?.motherId); for (const c of f?.children ?? []) add("siblings", c.personId); }
    for (const id of ix.partnerFamilies.get(p.id) ?? []) { const f = t.families.get(id); add("partners", f?.fatherId); add("partners", f?.motherId); for (const c of f?.children ?? []) add("children", c.personId); }
    out.set(p.id, s);
  }
  return out;
}

const NEVER = -99;
/** How well two dates of a life agree; undefined when one is not known. */
function dates(x: When | undefined, y: When | undefined): number | undefined {
  if (!x || !y) return undefined;
  const off = Math.abs(x.y - y.y);
  // days apart: a birth against a baptism, or a slip. Months apart: a child named after one who died
  if (x.day && y.day) return x.day === y.day ? 5 : Math.abs(x.day - y.day) <= 62 ? 2 : off <= 1 && (x.day % 31 === y.day % 31) ? 1 : NEVER;
  if (off === 0) return 2.5;
  if (x.loose || y.loose) return off <= 2 ? 1 : off <= 6 ? 0.5 : NEVER;
  return off === 1 ? 1.5 : off === 2 ? 0.5 : NEVER;
}
const shares = (a: Set<string>, b: Set<string>) => { for (const x of a) if (b.has(x)) return true; return false; };

/** Ids made by this program; not the short ones of the example family. */
const OWN_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function matchTrees(file: Tree, fileIx: TreeIndex, tree: Tree, treeIx: TreeIndex, answers: PairAnswers = { same: [], not: [] }): TreeMatch {
  const no = new Set(answers.not.map(([a, b]) => `${a} ${b}`)), never = (a: Id, b: Id) => no.has(`${a} ${b}`);
  const A = sides(file, fileIx), B = sides(tree, treeIx);
  const surname = (a: Side, b: Side): number => {
    if (!a.sur.size || !b.sur.size) return 0;
    if (shares(a.sur, b.sur)) return 2;
    if (shares(a.stems, b.stems)) return 1.5;
    // a woman under her husband's name in one of them
    if (a.sex === "F" && (b.partners.some((p) => shares(B.get(p)!.sur, a.sur)) || a.partners.some((p) => shares(A.get(p)!.sur, b.sur)))) return 1;
    return -1;
  };
  /** What sex and dates say; below 0: not the same person. */
  const life = (a: Side, b: Side): number => {
    if (a.sex !== b.sex && a.sex !== "U" && b.sex !== "U") return NEVER;
    const born = dates(a.born, b.born) ?? 0, died = dates(a.died, b.died) ?? 0;
    return born < 0 || died < 0 || (a.born && b.died && a.born.y > b.died.y + 1) || (b.born && a.died && b.born.y > a.died.y + 1) ? NEVER : born + died;
  };
  /** How alike they are by themselves; below 0: not the same person. */
  const alike = (a: Side, b: Side): number => {
    const [g, h] = [a.given, b.given], lived = life(a, b);
    if (!g.length || !h.length || lived < 0) return NEVER;
    const given = g.join(" ") === h.join(" ") ? 2 : g[0] === h[0] ? 1.5 : g.includes(h[0]!) || h.includes(g[0]!) ? 1 : NEVER;
    return given + surname(a, b) + lived;
  };
  /** What their relatives add. */
  const family = (a: Side, b: Side): number => {
    let n = 0;
    for (const k of KIN) {
      const used = new Set<Id>();
      for (const x of a[k]) {
        const y = b[k].find((id) => !used.has(id) && alike(A.get(x)!, B.get(id)!) >= (k === "children" || k === "siblings" ? 3 : 1.5));
        if (y) { used.add(y); n += k === "parents" || k === "partners" ? 1.5 : 1; }
      }
    }
    return n;
  };

  // people here by a given name with a surname, or with a year: only those can be alike enough by themselves
  const blocks = new Map<string, Side[]>(), uids = new Map<string, Side>();
  const keys = (s: Side, near: number) => {
    const out = new Set<string>();
    for (const g of s.given) {
      for (const w of s.sur) out.add(`${g} ${w}`);
      for (const w of s.stems) out.add(`${g} -${w}`);
      for (const [c, d] of [["b", s.born], ["d", s.died]] as const) if (d) for (let y = d.y - near; y <= d.y + near; y++) out.add(`${g} ${c}${y}`);
    }
    return out;
  };
  for (const s of B.values()) {
    if (s.uid) uids.set(s.uid, s);
    for (const k of keys(s, 0)) { const l = blocks.get(k); if (l) l.push(s); else blocks.set(k, [s]); }
  }

  const to = new Map<Id, Id>(), back = new Map<Id, Id>(), sure = new Set<Id>(), said = new Set<Id>(), queue: Id[] = [];
  const pair = (a: Id, b: Id) => { if (to.has(a) || back.has(b) || never(a, b)) return false; to.set(a, b); back.set(b, a); queue.push(a); return true; };

  // what the user said comes first, and settles their relatives as well
  for (const [a, b] of answers.same) if (A.has(a) && B.has(b) && pair(a, b)) { sure.add(a); said.add(a); }

  for (const [a, b] of answers.brought ?? []) if (A.has(a) && B.has(b) && pair(a, b)) sure.add(a);

  // the same record, from the same program: its own mark says so, unless it is someone else by now. In a copy of this tree,
  // and in a tree that took someone over from here, it is the id: those are never given twice
  for (const a of A.values()) { const b = (OWN_ID.test(a.id) && B.get(a.id)) || (a.uid && uids.get(a.uid)); if (b && (!a.given.length || !b.given.length || alike(a, b) >= 0)) { if (pair(a.id, b.id)) sure.add(a.id); } }

  const best = new Map<Id, { b: Id; score: number }[]>(), first: { a: Id; b: Id; score: number }[] = [];
  for (const a of A.values()) {
    if (to.has(a.id)) continue;
    const seen = new Set<Side>(), found: { b: Id; score: number }[] = [];
    for (const k of keys(a, 2)) for (const b of blocks.get(k) ?? []) {
      if (seen.has(b) || never(a.id, b.id)) continue;
      seen.add(b);
      const own = alike(a, b);
      if (own >= 4) found.push({ b: b.id, score: own + family(a, b) });
    }
    if (!found.length) continue;
    found.sort((x, y) => y.score - x.score);
    best.set(a.id, found.slice(0, 4));
    if (found[0]!.score >= 9 && found[0]!.score - (found[1]?.score ?? 0) >= 2.5) first.push({ a: a.id, ...found[0]! });
  }
  first.sort((x, y) => y.score - x.score);
  for (const f of first) if (pair(f.a, f.b)) sure.add(f.a);

  // outwards, from each one found to their relatives
  for (let i = 0; i < queue.length; i++) {
    const a = A.get(queue[i]!)!, b = B.get(to.get(a.id)!)!;
    for (const k of KIN) for (const id of a[k]) {
      if (to.has(id)) continue;
      const x = A.get(id)!, free = b[k].map((y) => B.get(y)!).filter((y) => !back.has(y.id) && !never(id, y.id));
      // no name, but the only one it can be: "NN", the mother of the same child
      if (k === "parents" && (!x.given.length || !free.every((y) => y.given.length))) {
        const same = (s: Side) => s.sex === x.sex, [only, more] = free.filter(same);
        if (only && !more && a[k].filter((y) => same(A.get(y)!)).length === 1 && (!x.given.length || !only.given.length)) { pair(id, only.id); continue; }
      }
      const fit = free.map((y) => ({ y: y.id, score: alike(x, y) })).filter((f) => f.score >= 1).sort((f, g) => g.score - f.score);
      if (fit[0] && (fit.length === 1 || fit[0].score - fit[1]!.score >= 1)) pair(id, fit[0].y);
    }
  }

  const reasons = (a: Side, b: Side): string[] => {
    const out = [!a.given.length || !b.given.length ? t_("one has no name") : a.given.join(" ") === b.given.join(" ") && surname(a, b) === 2 ? t_("same name") : alike(a, b) >= 0 ? t_("similar name") : surname(a, b) >= 1.5 ? t_("another first name") : t_("another name")];
    const [born, died] = [dates(a.born, b.born), dates(a.died, b.died)];
    if (born !== undefined && born >= 0) out.push(born === 5 ? t_("born the same day") : born >= 2.5 ? t_("born the same year") : t_("born close in time"));
    if (died !== undefined && died >= 0) out.push(died === 5 ? t_("died the same day") : died >= 2.5 ? t_("died the same year") : t_("died close in time"));
    for (const k of ["parents", "partners", "children", "siblings"] as const) {
      const n = a[k].filter((x) => b[k].includes(to.get(x) ?? "")).length;
      if (n) out.push(k === "children" ? tn(n, "same child", "{n} children in common") : k === "parents" ? tn(n, "same parent", "same parents") : k === "partners" ? tn(n, "same partner", "same partners") : tn(n, "same sibling", "same siblings"));
    }
    return out;
  };
  /** Relatives of theirs who are each other too. */
  const agree = (a: Side, b: Side) => KIN.reduce((n, k) => n + a[k].filter((x) => b[k].includes(to.get(x) ?? "")).length, 0);

  const here: MatchPair[] = [], look: (MatchPair & { score: number })[] = [], maybe = new Set<Id>();
  for (const x of A.keys()) { // in the order of the file
    const y = to.get(x);
    if (y === undefined) continue;
    const a = A.get(x)!, b = B.get(y)!, own = alike(a, b), kin = agree(a, b), p: MatchPair = { a: x, b: y, reasons: said.has(x) ? [t_("you said so")] : reasons(a, b), ...(said.has(x) && { said: true as const }) };
    // found by their family: sure when something besides the first name agrees, or more of the family says so
    if (sure.has(x) || own >= 2.5 || kin >= 2) here.push(p); else { look.push({ ...p, score: own + kin }); maybe.add(x); }
  }
  for (const [x, l] of best) {
    if (to.has(x)) continue;
    const free = l.filter((f) => !back.has(f.b) && f.score >= 5.5).slice(0, 3);
    for (const f of free) { look.push({ a: x, b: f.b, reasons: reasons(A.get(x)!, B.get(f.b)!), score: f.score }); maybe.add(x); }
  }
  // another first name in the same place of the family: Sam for Samuel, a pet name, a second name
  for (const [x, y] of [...to]) {
    if (maybe.has(x)) continue;
    const a = A.get(x)!, b = B.get(y)!;
    for (const k of KIN) for (const id of a[k]) {
      if (to.has(id) || maybe.has(id)) continue;
      const p = A.get(id)!, fits = b[k].map((z) => B.get(z)!).filter((z) => {
        if (back.has(z.id) || never(id, z.id) || !p.given.length || !z.given.length || life(p, z) < 0) return false;
        return dates(p.born, z.born) === 5 || ((k === "parents" || k === "partners") && surname(p, z) >= 1.5);
      });
      if (fits.length === 1) { look.push({ a: id, b: fits[0]!.id, reasons: reasons(p, fits[0]!), score: life(p, fits[0]!) }); maybe.add(id); }
    }
  }
  // the best guess first, and those of one person together
  const top = new Map<Id, number>();
  for (const p of look) top.set(p.a, Math.max(top.get(p.a) ?? NEVER, p.score));
  look.sort((p, q) => top.get(q.a)! - top.get(p.a)! || (p.a < q.a ? -1 : p.a > q.a ? 1 : q.score - p.score));

  // who is connected to anyone here, through whoever is in the file
  const reached = new Set<Id>([...to.keys(), ...maybe]), edge = [...reached];
  for (let i = 0; i < edge.length; i++) for (const k of KIN) for (const id of A.get(edge[i]!)![k]) if (!reached.has(id)) { reached.add(id); edge.push(id); }
  const fresh: Id[] = [], loose: Id[] = [];
  for (const id of A.keys()) if (!to.has(id) && !maybe.has(id)) (reached.has(id) ? fresh : loose).push(id);
  return { here, look: look.map(({ a, b, reasons: r }) => ({ a, b, reasons: r })), fresh, loose };
}
