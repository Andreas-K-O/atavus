// Focus-centred family layout. Pure logic: graph + focus in,
// positions out. Lays out only the visible neighbourhood of the focus person:
//
//   ancestors   — a pedigree above the focus's parents (father's side left, mother's right)
//   siblings    — the focus row: the parents' children, the focus among them
//   descendants — each person with their partners, each couple's children below that couple
//
// Branches are packed tightly: each subtree keeps its outline (contour) per
// generation, and neighbours are pushed together until their outlines touch
// (Reingold–Tilford style), so a small branch tucks in next to a big one.
//
// Branches can be collapsed and expanded (see LayoutOptions); collapsed cards
// report how many children or parents they hide, so the UI can show a badge.
//
// A person reached by more than one line (pedigree collapse, e.g. a cousin
// marriage) gets their ancestors drawn once only, at the copy closest to the
// focus; the other copies are marked `treeElsewhere`.
//
// Old generations (compactFromGen and up) use narrow cards to keep the
// pedigree from spreading the parents far apart.
//
// Positions are card centres. The focus person ends up at (0, 0).

import { parentsOf as modelParentsOf, partnerIn, type FamilyGraph } from "@atavus/model";

export interface LayoutOptions {
  ancestorGens: number; // generations above the focus (1 = parents)
  descendantGens: number; // generations below the focus
  siblingDescendantGens: number; // how far siblings' descendants are shown
  /**
   * Half-siblings: the parents' children with other partners, beside each parent on
   * that parent's outer side. 0 = off, 1 = the half-siblings, 2 = and their
   * children, 3 = and grandchildren, …
   */
  halfSiblingGens: number;
  /**
   * Collapse a descendant's branch by default when it would add more than this
   * many cards (the focus's own row is never collapsed). 0 = never.
   */
  autoCollapse: number;
  /** People whose children are shown even past the generation limit or auto-collapse. */
  expanded?: ReadonlySet<string>;
  /** People whose children are hidden. */
  collapsed?: ReadonlySet<string>;
  /** Ancestors whose parents are shown even past the generation limit. */
  expandedUp?: ReadonlySet<string>;
  /** Ancestors whose parents are hidden even within the generation limit. */
  collapsedUp?: ReadonlySet<string>;
  /**
   * Which set of parents to show for a person with more than one (birth and adoptive,
   * say): person id -> family id. Left out: their main set.
   */
  parentChoice?: ReadonlyMap<string, string>;
  /** Ancestor generations from this one upwards (1 = parents) use compact cards. 0 = never. */
  compactFromGen: number;
  cardW: number;
  compactW: number;
  cardH: number;
  hGap: number;
  vGap: number;
}

export const DEFAULT_LAYOUT: LayoutOptions = {
  ancestorGens: 4, descendantGens: 3, siblingDescendantGens: 1, halfSiblingGens: 1, autoCollapse: 40, compactFromGen: 5,
  cardW: 170, compactW: 112, cardH: 64, hGap: 18, vGap: 56,
};

export type NodeRole = "focus" | "ancestor" | "sibling" | "halfSibling" | "descendant" | "partner";

export interface LayoutNode {
  key: string; // unique per drawn card (a person can be drawn twice, e.g. pedigree collapse)
  personId: string;
  x: number;
  y: number;
  gen: number; // 0 = focus row, negative = ancestors
  role: NodeRole;
  duplicate: boolean; // this person is drawn elsewhere too
  /** How many cards show this person in this layout (1 = just this one). */
  copies: number;
  /** Children not shown (collapsed or past the limit). 0 for partner cards. */
  hiddenChildren: number;
  /** Children are shown and the branch can be collapsed. */
  childrenShown: boolean;
  /** Parents exist but are not shown (collapsed or past the limit). */
  hiddenParents: boolean;
  /** Parents are shown and the line can be collapsed. */
  parentsShown: boolean;
  /** This person's ancestors are drawn at another copy of the same person. */
  treeElsewhere: boolean;
  /** Card width (compact cards are narrower). */
  w: number;
  compact: boolean;
}

export type LayoutEdge =
  /**
   * half: a parent with another partner. lane > 0: a later partner, further out with
   * other cards in between; drawn behind those cards, a little higher per lane.
   * dy: the line's height relative to the cards' middle (several partners on one side
   * get evenly spaced lines).
   */
  | { type: "couple"; a: string; b: string; half?: boolean; lane?: number; dy?: number }
  /** half: a parent's family with another partner (half-siblings), drawn dashed with its own bus. */
  /**
   * bus: where the horizontal line runs, as a share of the gap below the parents' row
   * (0 = right under the cards, 1 = at the children's tops). Set when lines in the gap
   * would overlap, so each runs at its own height without crossing; otherwise halfway.
   */
  | { type: "children"; parents: string[]; children: string[]; familyId: string; half?: boolean; lane?: number; bus?: number; dy?: number };

export interface Layout {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

// ---------------------------------------------------------------- contours

/** Left and right outline of a subtree per row (row 0 = the subtree's own row), relative to its anchor. */
interface Contour { l: number[]; r: number[] }

/** Smallest offset for `c` so it sits right of `acc` with `gap` on every shared row. */
function packOffset(acc: Contour, c: Contour, gap: number): number {
  let o = -Infinity;
  const n = Math.min(acc.r.length, c.l.length);
  for (let d = 0; d < n; d++) o = Math.max(o, acc.r[d]! - c.l[d]! + gap);
  return o === -Infinity ? 0 : o;
}

/** Largest offset for `c` so it sits left of `acc` with `gap` on every shared row. */
function packLeft(acc: Contour, c: Contour, gap: number): number {
  let o = Infinity;
  const n = Math.min(acc.l.length, c.r.length);
  for (let d = 0; d < n; d++) o = Math.min(o, acc.l[d]! - c.r[d]! - gap);
  return o === Infinity ? 0 : o;
}

function mergeInto(acc: Contour, c: Contour, offset: number, rowShift = 0) {
  for (let d = 0; d < c.l.length; d++) {
    const i = d + rowShift;
    const l = c.l[d]! + offset, r = c.r[d]! + offset;
    if (i < acc.l.length) { acc.l[i] = Math.min(acc.l[i]!, l); acc.r[i] = Math.max(acc.r[i]!, r); }
    else { acc.l[i] = l; acc.r[i] = r; }
  }
}

// ---------------------------------------------------------------- subtrees

interface DSub {
  id: string;
  members: { pid: string; dx: number; fam?: string }[]; // the person (dx 0) and partners
  groups: { fam: string; kids: { sub: DSub; dx: number }[] }[];
  contour: Contour;
  hiddenChildren: number;
  childrenShown: boolean;
}

interface ASub {
  id: string;
  family?: string;
  parents: { sub: ASub; dx: number }[];
  contour: Contour; // rows go upwards: 0 = own row, 1 = parents, …
  hiddenParents: boolean;
  treeElsewhere: boolean;
  w: number;
}

export function layoutFamily(g: FamilyGraph, focusId: string, opt: LayoutOptions = DEFAULT_LAYOUT): Layout {
  const { cardW: W, cardH: H, hGap: GAP, vGap } = opt;
  const FAMGAP = GAP * 2; // extra space between children of different couples
  const expanded = opt.expanded ?? new Set<string>();
  const collapsed = opt.collapsed ?? new Set<string>();
  const rowY = (gen: number) => gen * (H + vGap);

  const familiesOf = (id: string) => g.persons.get(id)?.partnerIn ?? [];
  const parentsOf = (id: string) => modelParentsOf(g, id, opt.parentChoice?.get(id));
  const kidsOf = (fam: string) => g.families.get(fam)?.children ?? [];

  // cards a branch would add with the plain generation limit (for auto-collapse)
  const sizeMemo = new Map<string, number>();
  const branchSize = (id: string, depth: number, maxDepth: number): number => {
    const k = `${id}|${maxDepth - depth}`;
    const m = sizeMemo.get(k);
    if (m !== undefined) return m;
    sizeMemo.set(k, Infinity); // guard against loops in bad data
    let n = 1;
    for (const f of familiesOf(id)) {
      if (partnerIn(g.families.get(f)!, id)) n++;
      if (depth < maxDepth) for (const kid of kidsOf(f)) n += branchSize(kid, depth + 1, maxDepth);
    }
    sizeMemo.set(k, n);
    return n;
  };

  // ---------- descendants ----------
  const onPath = new Set<string>(); // loop guard (a person can't be their own descendant)

  const buildD = (id: string, depth: number, maxDepth: number): DSub => {
    const families = familiesOf(id);
    const sex = g.persons.get(id)?.sex;
    // unit order: one partner → man left; several → first partner left of the person, the rest right
    const withPartner = families.map((f) => ({ f, pid: partnerIn(g.families.get(f)!, id) })).filter((x): x is { f: string; pid: string } => !!x.pid);
    const order: { pid: string; fam?: string }[] = [];
    if (withPartner.length === 1) {
      const p = withPartner[0]!;
      if (sex === "F") order.push({ pid: p.pid, fam: p.f }, { pid: id });
      else order.push({ pid: id }, { pid: p.pid, fam: p.f });
    } else if (withPartner.length > 1) {
      order.push({ pid: withPartner[0]!.pid, fam: withPartner[0]!.f }, { pid: id });
      for (const p of withPartner.slice(1)) order.push({ pid: p.pid, fam: p.f });
    } else order.push({ pid: id });
    const selfIdx = order.findIndex((o) => o.pid === id && !o.fam);
    const members = order.map((o, i) => ({ ...o, dx: (i - selfIdx) * (W + GAP) }));
    const partnerDx = new Map(members.filter((m) => m.fam).map((m) => [m.fam!, m.dx]));

    const kidsTotal = families.reduce((a, f) => a + kidsOf(f).length, 0);
    const show = kidsTotal > 0 && !onPath.has(id) && !collapsed.has(id) && (
      expanded.has(id) ||
      (depth < maxDepth && !(opt.autoCollapse > 0 && depth >= 1 && branchSize(id, depth, maxDepth) - 1 > opt.autoCollapse))
    );

    const contour: Contour = { l: [members[0]!.dx - W / 2], r: [members.at(-1)!.dx + W / 2] };
    const groups: DSub["groups"] = [];
    if (show) {
      onPath.add(id);
      // each couple's children: packed together, ideally centred under that couple
      const built = families.filter((f) => kidsOf(f).length).map((f) => {
        const acc: Contour = { l: [], r: [] };
        const kids: { sub: DSub; dx: number }[] = [];
        for (const kid of kidsOf(f)) {
          const sub = buildD(kid, depth + 1, maxDepth);
          const dx = kids.length ? packOffset(acc, sub.contour, GAP) : 0;
          mergeInto(acc, sub.contour, dx);
          kids.push({ sub, dx });
        }
        const span = (kids[0]!.dx + kids.at(-1)!.dx) / 2;
        const pdx = partnerDx.get(f);
        // next to the person: under the couple; a partner further out: under that partner
        const ideal = pdx === undefined ? 0 : Math.abs(pdx) > W + GAP ? pdx : pdx / 2;
        return { fam: f, kids, acc, start: ideal - span, ideal, span };
      });
      // left to right: each group as close to its ideal place as the previous groups allow
      const all: Contour = { l: [], r: [] };
      built.forEach((b, i) => {
        if (i > 0) b.start = Math.max(b.start, packOffset(all, b.acc, FAMGAP));
        mergeInto(all, b.acc, b.start);
      });
      // then shift everything back: if possible so that every couple stays above its own
      // children (within a card width), otherwise centred under the couples on average
      const mean = built.reduce((a, b) => a + (b.start + b.span - b.ideal), 0) / built.length;
      let lo = -Infinity, hi = Infinity;
      for (const b of built) {
        lo = Math.max(lo, b.start + b.kids[0]!.dx - W - b.ideal);
        hi = Math.min(hi, b.start + b.kids.at(-1)!.dx + W - b.ideal);
      }
      const drift = lo <= hi ? Math.min(hi, Math.max(lo, mean)) : mean;
      for (const b of built) {
        b.start -= drift;
        groups.push({ fam: b.fam, kids: b.kids.map((k) => ({ sub: k.sub, dx: k.dx + b.start })) });
        mergeInto(contour, b.acc, b.start, 1);
      }
      onPath.delete(id);
    }
    return { id, members, groups, contour, hiddenChildren: show ? 0 : kidsTotal, childrenShown: show };
  };

  // ---------- ancestors ----------
  const expandedUp = opt.expandedUp ?? new Set<string>();
  const collapsedUp = opt.collapsedUp ?? new Set<string>();
  const widthAt = (depth: number) => (opt.compactFromGen > 0 && depth >= opt.compactFromGen ? opt.compactW : W);
  const wantsParents = (id: string, depth: number) => !collapsedUp.has(id) && (depth < opt.ancestorGens || expandedUp.has(id));

  // Which copy of a repeated ancestor gets their tree: the first one reached
  // breadth-first from the focus (closest generation; father's side first).
  // A copy is named by its path from the focus, e.g. "0.1.0" = father's mother's father.
  const owner = new Map<string, string>();
  {
    const queue: { id: string; path: string; depth: number }[] = [];
    const { father: f0, mother: m0 } = parentsOf(focusId);
    [f0, m0].forEach((p, i) => p && queue.push({ id: p, path: String(i), depth: 1 }));
    for (let qi = 0; qi < queue.length; qi++) {
      const { id, path, depth } = queue[qi]!;
      if (owner.has(id)) continue;
      owner.set(id, path);
      if (!wantsParents(id, depth)) continue;
      const { father, mother } = parentsOf(id);
      [father, mother].forEach((p, i) => p && queue.push({ id: p, path: `${path}.${i}`, depth: depth + 1 }));
    }
  }

  const buildA = (id: string, depth: number, path: string): ASub => {
    const { family, father, mother } = parentsOf(id);
    const present = [father, mother].filter((p): p is string => !!p);
    const isOwner = owner.get(id) === path;
    const show = !!family && present.length > 0 && isOwner && wantsParents(id, depth);
    const w = widthAt(depth);
    const contour: Contour = { l: [-w / 2], r: [w / 2] };
    const parents: ASub["parents"] = [];
    if (show) {
      const subs = [father, mother].map((p, i) => (p ? buildA(p, depth + 1, `${path}.${i}`) : undefined)).filter((x): x is ASub => !!x);
      const o = subs.length === 2 ? packOffset(subs[0]!.contour, subs[1]!.contour, GAP) : 0;
      subs.forEach((s, i) => {
        const dx = subs.length === 2 ? (i === 0 ? -o / 2 : o / 2) : 0;
        parents.push({ sub: s, dx });
        mergeInto(contour, s.contour, dx, 1);
      });
    }
    return {
      id, family: family?.id, parents, contour, w,
      hiddenParents: present.length > 0 && isOwner && !show,
      treeElsewhere: present.length > 0 && !isOwner,
    };
  };

  // ---------- placing ----------
  const nodes: LayoutNode[] = [];
  const edges: LayoutEdge[] = [];
  const seen = new Map<string, number>();
  let seq = 0;
  const add = (personId: string, x: number, gen: number, role: NodeRole, extra: Partial<LayoutNode> = {}): string => {
    const key = `${personId}#${seq++}`;
    seen.set(personId, (seen.get(personId) ?? 0) + 1);
    nodes.push({
      key, personId, x, y: rowY(gen), gen, role, duplicate: false, copies: 1, hiddenChildren: 0, childrenShown: false,
      hiddenParents: false, parentsShown: false, treeElsewhere: false, w: W, compact: false, ...extra,
    });
    return key;
  };

  const placeD = (s: DSub, x: number, gen: number, role: NodeRole, extra: Partial<LayoutNode> = {}): string => {
    let self = "";
    const famKey = new Map<string, string>();
    for (const m of s.members) {
      if (m.pid === s.id && !m.fam) self = add(m.pid, x + m.dx, gen, role, { hiddenChildren: s.hiddenChildren, childrenShown: s.childrenShown, ...extra });
      else famKey.set(m.fam!, add(m.pid, x + m.dx, gen, "partner"));
    }
    // a partner further out (other partners in between) gets a line of their own: a "lane"
    // (drawn behind the cards in between, a little higher per lane), and their children
    // hang from that partner instead of from a point hidden behind someone else
    const laneOf = new Map(s.members.filter((m) => m.fam).map((m) => [m.fam!, Math.round(Math.abs(m.dx) / (W + GAP)) - 1]));
    for (const [fam, k] of famKey) {
      const lane = laneOf.get(fam)!;
      edges.push({ type: "couple", a: self, b: k, ...(lane ? { lane } : {}) });
    }
    for (const grp of s.groups) {
      const kids = grp.kids.map((k) => placeD(k.sub, x + k.dx, gen + 1, "descendant"));
      const pk = famKey.get(grp.fam);
      const lane = pk ? laneOf.get(grp.fam)! : 0;
      edges.push({ type: "children", parents: !pk ? [self] : lane ? [pk] : [self, pk], children: kids, familyId: grp.fam, ...(lane ? { lane } : {}) });
    }
    return self;
  };

  /** Places the parents (and further ancestors) of an ancestor card already placed with key `childKey`. */
  const ancestorExtra = (s: ASub): Partial<LayoutNode> => ({
    hiddenParents: s.hiddenParents, parentsShown: s.parents.length > 0, treeElsewhere: s.treeElsewhere,
    w: s.w, compact: s.w !== W,
  });
  const placeAParents = (s: ASub, x: number, gen: number, childKey: string) => {
    if (!s.parents.length) return;
    const keys = s.parents.map((p) => {
      const k = add(p.sub.id, x + p.dx, gen - 1, "ancestor", ancestorExtra(p.sub));
      placeAParents(p.sub, x + p.dx, gen - 1, k);
      return k;
    });
    if (keys.length === 2) edges.push({ type: "couple", a: keys[0]!, b: keys[1]! });
    edges.push({ type: "children", parents: keys, children: [childKey], familyId: s.family! });
  };

  let focusKey: string;
  const { family: parentFam, father, mother } = parentsOf(focusId);
  const parentIds = [father, mother].filter((p): p is string => !!p);
  if (parentFam && parentIds.length && opt.ancestorGens > 0) {
    // parents row (couple centred on 0) with their pedigrees above
    const subs = [father, mother].map((p, i) => (p ? buildA(p, 1, String(i)) : undefined)).filter((x): x is ASub => !!x);
    const o = subs.length === 2 ? packOffset(subs[0]!.contour, subs[1]!.contour, GAP) : 0;
    const parentKeys = subs.map((s, i) => {
      const x = subs.length === 2 ? (i === 0 ? -o / 2 : o / 2) : 0;
      const k = add(s.id, x, -1, "ancestor", ancestorExtra(s));
      placeAParents(s, x, -1, k);
      return k;
    });
    if (parentKeys.length === 2) edges.push({ type: "couple", a: parentKeys[0]!, b: parentKeys[1]! });

    // siblings row, packed and centred under the parents
    const acc: Contour = { l: [], r: [] };
    const sibs = parentFam.children.map((sid) => {
      const sub = sid === focusId ? buildD(sid, 0, opt.descendantGens) : buildD(sid, 0, opt.siblingDescendantGens);
      const dx = acc.l.length ? packOffset(acc, sub.contour, GAP) : 0;
      mergeInto(acc, sub.contour, dx);
      return { sid, sub, dx };
    });
    // the parents sit straight above the focus (a clear "spine" through the tree),
    // the siblings spread out to both sides
    const centre = sibs.find((s) => s.sid === focusId)!.dx;
    const sibKeys = sibs.map(({ sid, sub, dx }) => placeD(sub, dx - centre, 0, sid === focusId ? "focus" : "sibling"));
    focusKey = sibKeys[sibs.findIndex((s) => s.sid === focusId)]!;
    edges.push({ type: "children", parents: parentKeys, children: sibKeys, familyId: parentFam.id });

    // half-siblings: each parent's other families on that parent's outer side
    // (father's to the left, mother's to the right). The other partner sits in the
    // parents' row next to the parent, that family's children in the focus's row.
    if (opt.halfSiblingGens > 0) {
      // what is already taken, as rows from the parents' row down
      const core: Contour = { l: [], r: [] };
      subs.forEach((s, i) => {
        const x = subs.length === 2 ? (i === 0 ? -o / 2 : o / 2) : 0;
        mergeInto(core, { l: [x - s.w / 2], r: [x + s.w / 2] }, 0);
      });
      mergeInto(core, acc, -centre, 1);
      // partner cards are packed per side in the parents' row; children against everything
      subs.forEach((s, i) => {
        const left = subs.length === 2 ? i === 0 : s.id === father;
        const px = nodes.find((n) => n.key === parentKeys[i])!.x;
        // every other partnership: the partner always, the children if any
        // families with no other partner recorded first: their children hang from the parent
        // itself, so they go nearest, and no other family's line has to pass under them
        const others = familiesOf(s.id).filter((f) => f !== parentFam.id && (kidsOf(f).length > 0 || partnerIn(g.families.get(f)!, s.id)))
          .sort((a, b) => Number(!!partnerIn(g.families.get(a)!, s.id)) - Number(!!partnerIn(g.families.get(b)!, s.id)));
        let lane = 0; // partner cards placed so far on this side
        for (const f of others) {
          const pid = partnerIn(g.families.get(f)!, s.id);
          const kAcc: Contour = { l: [], r: [] };
          const kids: { sub: DSub; dx: number }[] = [];
          for (const kid of kidsOf(f)) {
            if (kid === focusId) continue; // bad data: the focus can't be their own half-sibling
            const sub = buildD(kid, 0, opt.halfSiblingGens - 1);
            const dx = kids.length ? packOffset(kAcc, sub.contour, GAP) : 0;
            mergeInto(kAcc, sub.contour, dx);
            kids.push({ sub, dx });
          }
          let partnerKey: string | undefined;
          let famLane = 0;
          let anchor = px; // where the line comes down: below the other partner, or below a lone parent
          if (pid) {
            const card: Contour = { l: [-W / 2], r: [W / 2] };
            const cx = left ? Math.min(px - W - GAP, packLeft(core, card, GAP)) : Math.max(px + W + GAP, packOffset(core, card, GAP));
            mergeInto(core, card, cx);
            partnerKey = add(pid, cx, -1, "partner");
            edges.push({ type: "couple", a: parentKeys[i]!, b: partnerKey, half: true, ...(lane ? { lane } : {}) });
            // the children hang from the other partner's card: a line coming down between the
            // couple would land right above the outermost full sibling's line
            famLane = lane;
            anchor = cx;
            lane++;
          }
          if (!kids.length) continue;
          // the children: as close under the couple as the cards already placed allow
          const span = (kids[0]!.dx + kids.at(-1)!.dx) / 2;
          const rows: Contour = { l: [Infinity], r: [-Infinity] }; // row 0 (parents' row) is free for them
          mergeInto(rows, kAcc, 0, 1);
          const ideal = anchor - span;
          const kx = left ? Math.min(ideal, packLeft(core, rows, FAMGAP)) : Math.max(ideal, packOffset(core, rows, FAMGAP));
          mergeInto(core, kAcc, kx, 1);
          const keys = kids.map((k) => placeD(k.sub, kx + k.dx, 0, "halfSibling"));
          const from = [partnerKey ?? parentKeys[i]!];
          edges.push({ type: "children", parents: from, children: keys, familyId: f, half: true, ...(famLane ? { lane: famLane } : {}) });
        }
      });
    }
  } else {
    focusKey = placeD(buildD(focusId, 0, opt.descendantGens), 0, 0, "focus", { hiddenParents: parentIds.length > 0 });
  }

  // several partners on one side of a person: their lines evenly spaced over the cards'
  // height, the nearest partner lowest; a couple's children's line starts at its line
  {
    const xOf = new Map(nodes.map((n) => [n.key, n.x]));
    const sides = new Map<string, Extract<LayoutEdge, { type: "couple" }>[]>();
    for (const e of edges) {
      if (e.type !== "couple") continue;
      const k = `${e.a}|${Math.sign(xOf.get(e.b)! - xOf.get(e.a)!)}`;
      (sides.get(k) ?? sides.set(k, []).get(k)!).push(e);
    }
    const dyOf = new Map<string, number>();
    for (const list of sides.values()) {
      if (list.length < 2) continue;
      const step = Math.min(9, (H - 24) / (list.length - 1));
      const byLane = [...list].sort((p, q) => (p.lane ?? 0) - (q.lane ?? 0));
      byLane.forEach((e, i) => {
        e.dy = ((list.length - 1) / 2 - i) * step;
        dyOf.set(`${e.a}|${e.b}`, e.dy);
      });
    }
    for (const e of edges) {
      if (e.type !== "children" || e.parents.length !== 2) continue;
      const dy = dyOf.get(`${e.parents[0]}|${e.parents[1]}`);
      if (dy !== undefined) e.dy = dy;
    }
  }

  // Lines between two rows. Families whose horizontal lines would overlap each get their
  // own height, in an order that keeps any line from coming down through another:
  // lines going left from where they come down: the further left, the higher; lines going
  // right: mirrored; lines straight down last. Then each gap between two rows is made tall
  // enough for its lines (at least vGap), and the rows are placed accordingly.
  const LINE = 11; // least space between two horizontal lines
  const need = new Map<number, number>(); // gen of the parents' row -> lines needed
  {
    const at = new Map(nodes.map((n) => [n.key, n]));
    type Fam = { e: Extract<LayoutEdge, { type: "children" }>; drop: number; lo: number; hi: number; side: number };
    const rows = new Map<number, Fam[]>();
    for (const e of edges) {
      if (e.type !== "children") continue;
      const ps = e.parents.map((k) => at.get(k)!);
      const xs = e.children.map((k) => at.get(k)!.x);
      const drop = ps.reduce((a, p) => a + p.x, 0) / ps.length;
      const kl = Math.min(...xs), kh = Math.max(...xs);
      const f: Fam = { e, drop, lo: Math.min(drop, kl), hi: Math.max(drop, kh), side: kh < drop - 1 ? -1 : kl > drop + 1 ? 1 : 0 };
      const gen = ps[0]!.gen;
      (rows.get(gen) ?? rows.set(gen, []).get(gen)!).push(f);
    }
    for (const [gen, fams] of rows) {
      fams.sort((a, b) => a.lo - b.lo);
      let most = 1;
      for (let i = 0; i < fams.length;) {
        // a cluster: families whose lines overlap, directly or through each other
        let j = i + 1, hi = fams[i]!.hi;
        while (j < fams.length && fams[j]!.lo < hi - 1) hi = Math.max(hi, fams[j++]!.hi);
        const c = fams.slice(i, j);
        if (c.length > 1) {
          const order = [
            ...c.filter((f) => f.side < 0).sort((a, b) => a.drop - b.drop),
            ...c.filter((f) => f.side > 0).sort((a, b) => b.drop - a.drop),
            ...c.filter((f) => f.side === 0),
          ];
          order.forEach((f, k) => { f.e.bus = (k + 1) / (order.length + 1); });
          most = Math.max(most, c.length);
        }
        i = j;
      }
      need.set(gen, most);
    }
  }
  {
    const gens = nodes.map((n) => n.gen);
    const gap = (g: number) => Math.max(vGap, ((need.get(g) ?? 1) + 1) * LINE);
    const Y = new Map<number, number>([[0, 0]]);
    for (let g = 1; g <= Math.max(0, ...gens); g++) Y.set(g, Y.get(g - 1)! + H + gap(g - 1));
    for (let g = -1; g >= Math.min(0, ...gens); g--) Y.set(g, Y.get(g + 1)! - H - gap(g));
    for (const n of nodes) n.y = Y.get(n.gen)!;
  }

  // centre on the focus, mark duplicates, compute bounds
  const focus = nodes.find((n) => n.key === focusKey)!;
  const dx = -focus.x;
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const n of nodes) {
    n.x += dx;
    n.copies = seen.get(n.personId) ?? 1;
    n.duplicate = n.copies > 1;
    b.minX = Math.min(b.minX, n.x - n.w / 2); b.maxX = Math.max(b.maxX, n.x + n.w / 2);
    b.minY = Math.min(b.minY, n.y - H / 2); b.maxY = Math.max(b.maxY, n.y + H / 2);
  }
  return { nodes, edges, bounds: b };
}
