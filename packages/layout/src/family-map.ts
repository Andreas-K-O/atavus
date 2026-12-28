// The family map: everyone in the tree on one sheet, upright like the tree
// view, oldest at the top.
//
// 1. Everybody lives in one place. A couple lives with his birth family when
//    it is known, otherwise with hers.
// 2. That leaves families of descent; big ones are cut where a branch moves
//    out. Each is drawn like the tree view: a row per generation, couples side
//    by side, children below.
// 3. Families are packed outwards from the home person: the family someone was
//    born into goes above them, a branch that moved out goes below, as near
//    and as straight as there is room for. A line runs from the parents to the
//    child; when it would be too long, a pointer card stands in for it.

import { parentsOf, type FamilyGraph } from "@atavus/model";

export interface MapOptions { cardW: number; cardH: number; hGap: number; vGap: number; /** Cards beside each other in one family. */ maxWide: number; maxGens: number; /** Branches up to this many people keep together. */ rigid: number; /** Longest line between two families. */ maxLine: number }
export interface MapCard {
  id: string; x: number; y: number; w: number; h: number;
  /** "person" lives here; "pointer" lives elsewhere; "port" is where a line leaves for a child who lives elsewhere. */
  kind: "person" | "pointer" | "port";
  /** Where a line from another family comes into this one (or, for a port, leaves it). */
  gate: number;
}
export interface MapLine { pts: number[]; dashed?: boolean }
export interface MapBlock { n: number; x: number; y: number; cards: MapCard[]; lines: MapLine[]; /** Left, top, right, bottom per generation. */ rows: [number, number, number, number][]; area: number; people: number; parent?: number }
export interface FamilyMap { blocks: MapBlock[]; /** Lines between families, on the sheet; to = the family they end in, gate = where they come into it. */ links: (MapLine & { to: number; gate: number; child: string })[]; w: number; h: number; home: Map<string, number>; stats: Record<string, number> }

interface Fam { partner?: string; /** The partner lives elsewhere. */ away?: boolean; /** The one of the couple this partner belongs with, when not the host. */ of?: string; kids: Node[] }
interface Node { id: string; fams: Fam[]; ghost?: boolean; wide: number; gens: number }
interface Link { a: number; b: number; id: string; kind: "child" | "partner" }

export function familyMap(g: FamilyGraph, homeId: string, o: MapOptions): FamilyMap {
  const P = g.persons;
  const main = (id: string) => parentsOf(g, id).family;
  const mates = (id: string) => P.get(id)!.partnerIn.flatMap((f) => g.families.get(f)!.partners.filter((x) => x !== id && P.has(x)));

  // ---- 1. who lives with whom
  const host = new Map<string, string>(), settled = new Set<string>();
  const rank = (id: string) => (main(id)?.partners.length ? 4 : 0) + (P.get(id)!.sex === "M" ? 2 : 0) + (mates(id).length > 1 ? 1 : 0);
  const order = [...P.keys()].map((id) => [id, rank(id)] as const).sort((a, b) => b[1] - a[1]).map(([id]) => id);
  for (const id of order) {
    if (host.has(id)) continue;
    settled.add(id);
    for (const m of mates(id)) if (!settled.has(m) && !host.has(m)) host.set(m, id);
  }

  // ---- 2. families of descent
  const drawn = new Set<string>(), nodes = new Map<string, Node>();
  const ghost = (id: string): Node => ({ id, fams: [], ghost: true, wide: 0.3, gens: 1 });
  const addFamily = (n: Node, fid: string, of?: string) => {
    if (drawn.has(fid)) return;
    drawn.add(fid);
    const f = g.families.get(fid)!, partner = f.partners.find((x) => x !== (of ?? n.id) && P.has(x));
    let fam = n.fams.find((x) => x.partner === partner && x.of === of);
    if (!fam) n.fams.push((fam = { partner, away: partner ? host.get(partner) !== n.id : undefined, of, kids: [] }));
    for (const c of f.children) if (P.has(c)) fam.kids.push(main(c)?.id !== fid || host.has(c) || nodes.has(c) ? ghost(c) : make(c));
  };
  const make = (id: string): Node => {
    const n: Node = { id, fams: [], wide: 1, gens: 1 };
    nodes.set(id, n);
    for (const fid of P.get(id)!.partnerIn) addFamily(n, fid);
    return n;
  };
  const roots: Node[] = [];
  for (const id of order) if (!host.has(id) && !nodes.has(id) && !main(id)?.partners.some((x) => P.has(x))) roots.push(make(id));
  for (const id of order) if (!host.has(id) && !nodes.has(id)) roots.push(make(id));
  for (const id of order) if (host.has(id)) for (const fid of P.get(id)!.partnerIn) addFamily(nodes.get(host.get(id)!)!, fid, id);

  // cut what is too wide or too deep
  const tops: Node[] = [];
  const kidsIn = (n: Node) => n.fams.flatMap((f) => f.kids);
  const size = (n: Node): number => (n.ghost ? 0 : 1 + n.fams.filter((f) => f.partner && !f.away).length + kidsIn(n).reduce((s, k) => s + size(k), 0));
  const measure = (n: Node) => {
    const ks = kidsIn(n);
    n.wide = n.ghost ? 0.3 : Math.max(1 + n.fams.filter((f) => f.partner).length, ks.reduce((s, k) => s + k.wide, 0));
    n.gens = 1 + Math.max(0, ...ks.map((k) => k.gens));
  };
  const cut = (n: Node) => {
    kidsIn(n).forEach(cut);
    measure(n);
    while (n.wide > o.maxWide || n.gens > o.maxGens) {
      const big = kidsIn(n).filter((k) => !k.ghost && size(k) >= 5).sort((a, b) => (n.gens > o.maxGens ? b.gens - a.gens : 0) || b.wide - a.wide)[0];
      if (!big) break;
      tops.push(big);
      for (const f of n.fams) { const i = f.kids.indexOf(big); if (i >= 0) f.kids[i] = ghost(big.id); }
      measure(n);
    }
  };
  for (const r of roots) { cut(r); tops.push(r); }

  // ---- how families hang together, outwards from the home person
  const home = new Map<string, number>(), links: Link[] = [];
  const each = (n: Node, f: (n: Node) => void) => { f(n); if (!n.ghost) kidsIn(n).forEach((k) => each(k, f)); };
  tops.forEach((t, i) => each(t, (n) => { if (!n.ghost) { home.set(n.id, i); for (const f of n.fams) if (f.partner && !f.away) home.set(f.partner, i); } }));
  tops.forEach((t, i) => each(t, (n) => {
    if (n.ghost) links.push({ a: i, b: home.get(n.id)!, id: n.id, kind: "child" });
    else for (const f of n.fams) if (f.partner && f.away) links.push({ a: i, b: home.get(f.partner)!, id: f.partner, kind: "partner" });
  }));
  const people = tops.map(size), near = tops.map((): Link[] => []);
  for (const l of links) if (l.a !== l.b) { near[l.a]!.push(l); near[l.b]!.push(l); }
  const up: (Link | undefined)[] = [], from: (number | undefined)[] = [], below = tops.map((): number[] => []), outwards: number[] = [], starts: number[] = [];
  const reached = new Set<number>();
  for (const s of [home.get(homeId)!, ...tops.map((_, i) => i).sort((a, b) => people[b]! - people[a]!)]) {
    if (reached.has(s)) continue;
    starts.push(s); reached.add(s);
    const q = [s];
    for (const at of q) {
      outwards.push(at);
      // parents and children first, other partners after
      for (const l of [...near[at]!].sort((x, y) => (x.kind === "child" ? 0 : 1) - (y.kind === "child" ? 0 : 1))) {
        const to = l.a === at ? l.b : l.a;
        if (reached.has(to)) continue;
        reached.add(to); up[to] = l; from[to] = at; below[at]!.push(to); q.push(to);
      }
    }
  }
  const under = [...people];
  for (const i of [...outwards].reverse()) if (from[i] !== undefined) under[from[i]!]! += under[i]!;

  /** Those drawn under their parents in the family where they live. */
  const raised = new Set<string>();
  const climb = (m: Node, top: boolean) => { if (m.ghost) return; if (!top) raised.add(m.id); for (const f of m.fams) for (const k of f.kids) climb(k, false); };
  for (const t of tops) climb(t, true);
  const lined = new Set<Link>(up.filter((l): l is Link => !!l && l.kind === "child"));
  // lines that come out too long, or would run upwards, become pointers, and everything is placed again without them
  for (let round = 0; round < 6; round++) { const { out } = place(o.maxLine); if (out) return out; }
  return place(Infinity).out!;

  // ---------------------------------------------------------------- placing
  function place(maxLine: number): { out?: FamilyMap } {
    const W = o.cardW, H = o.cardH, step = H + o.vGap, linedAt = new Set([...lined].map((l) => `${l.a}|${l.id}`));
    // where on the card a line comes in: the middle, or beside it when another set of parents has that
    const comes = new Map<Link, number>(), into = new Map<string, number[]>();
    for (const l of lined) {
      const all = into.get(l.id) ?? into.set(l.id, []).get(l.id)!, k = all.length + (raised.has(l.id) ? 1 : 0), x = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 18;
      all.push(x || 0); comes.set(l, x || 0);
    }
    const blocks = tops.map((t, i) => draw(t, i));
    // cells: the free space is found on a grid, but lines stay straight, as each family is nudged by less than a cell
    const CX = 20, CY = step / 8, AIR = 18;
    const spans = blocks.map((b) => {
      const out: number[] = [];
      for (const [l, t, r, bot] of b.rows) for (let y = Math.floor((t - AIR) / CY + 0.001); y < Math.ceil((bot + AIR) / CY - 0.001); y++) {
        const a = Math.floor((l - AIR) / CX - 0.5), z = Math.ceil((r + AIR) / CX + 0.5) - 1;
        const last = out.length - 3;
        if (last >= 0 && out[last] === y) { out[last + 1] = Math.min(out[last + 1]!, a); out[last + 2] = Math.max(out[last + 2]!, z); } else out.push(y, a, z);
      }
      return Int32Array.from(out);
    });
    const spot = (i: number, id: string, lives: boolean) => blocks[i]!.cards.find((c) => c.id === id && (c.kind === "person") === lives)!;
    const nudge = tops.map(() => 0), wish: [number, number, number][] = [];
    for (const i of outwards) {
      const l = up[i];
      if (!l) continue;
      const p = from[i]!, mine = spot(i, l.id, l.b === i), theirs = spot(p, l.id, l.b === p);
      const dx = nudge[p]! + theirs.x + theirs.w / 2 - mine.x - mine.w / 2 + (l.b === p ? 1 : -1) * (comes.get(l) ?? 0);
      const cells = Math.round(dx / CX);
      nudge[i] = dx - cells * CX;
      // above for a family of birth, below for a branch; beside for another partner
      wish[i] = l.kind === "partner" ? [cells, Math.round((theirs.y - mine.y) / CY), 0] : l.a === i ? [cells, Math.floor((theirs.gate - mine.gate - 2 * AIR) / CY), -1] : [cells, Math.ceil((theirs.gate - mine.gate + 2 * AIR) / CY), 1];
    }
    interface Piece { spans: Int32Array; at: Map<number, [number, number]>; n: number }
    const join = (grid: Grid, all: Map<number, [number, number]>, k: number, piece: Piece): Int32Array => {
      const [px, py] = all.get(from[k]!)!, [wx, wy, side] = wish[k]!, [ox, oy] = piece.at.get(k)!;
      const [dx, dy] = grid.nearest(piece.spans, px + wx - ox, py + wy - oy, CX, CY, side);
      const moved = piece.spans.map((v, i) => v + (i % 3 ? dx : dy));
      grid.fill(moved, 0, 0);
      for (const [m, [x, y]] of piece.at) all.set(m, [x + dx, y + dy]);
      return moved;
    };
    const build = (n: number, rigid: number): Piece => {
      const kids = below[n]!.filter((k) => under[k]! <= rigid).map((k) => ({ k, piece: build(k, rigid) })).sort((x, y) => x.piece.n - y.piece.n);
      const at = new Map<number, [number, number]>([[n, [0, 0]]]);
      if (!kids.length) return { spans: spans[n]!, at, n: spans[n]!.length };
      const grid = new Grid(), all: Int32Array[] = [spans[n]!];
      grid.fill(spans[n]!, 0, 0);
      for (const { k, piece } of kids) all.push(join(grid, at, k, piece));
      const s = new Int32Array(all.reduce((q, x) => q + x.length, 0));
      let i = 0;
      for (const x of all) { s.set(x, i); i += x.length; }
      return { spans: s, at, n: s.length };
    };
    const first = build(starts[0]!, o.rigid), grid = new Grid(), all = first.at;
    grid.fill(first.spans, 0, 0);
    for (let ring = [...first.at.keys()]; ring.length; ) {
      const todo = ring.flatMap((r) => below[r]!.filter((k) => !all.has(k))).sort((a, b) => under[b]! - under[a]!);
      ring = [];
      for (const k of todo) { const piece = build(k, o.rigid); join(grid, all, k, piece); ring.push(...piece.at.keys()); }
    }
    // people with no link to the home person: below everything
    for (const s of starts.slice(1)) {
      const piece = build(s, Infinity), box = grid.box();
      const [dx, dy] = grid.nearest(piece.spans, Math.round((box[0] + box[2]) / 2), box[3] + 12, CX, CY, 1);
      grid.fill(piece.spans, dx, dy);
      for (const [m, [x, y]] of piece.at) all.set(m, [x + dx, y + dy]);
    }
    const [x0, y0, x1, y1] = grid.box();
    blocks.forEach((b, i) => { const [x, y] = all.get(i)!; b.x = (x - x0 + 2) * CX + nudge[i]!; b.y = (y - y0 + 2) * CY; });
    const w = (x1 - x0 + 5) * CX, h = (y1 - y0 + 5) * CY;

    // lines between families: around the others, never behind them
    const length = new Map<Link, number>(), between: FamilyMap["links"] = [];
    let wrong = 0, behind = 0;
    const ends = [...lined].map((l) => {
      const a = blocks[l.a]!, b = blocks[l.b]!, p = spot(l.a, l.id, false), c = spot(l.b, l.id, true);
      const ax = a.x + p.x, ay = a.y + p.gate, bx = b.x + c.x + W / 2 + comes.get(l)!, by = b.y + c.gate, d = Math.abs(ax - bx) + Math.abs(ay - by);
      length.set(l, d);
      return { l, ax, ay, bx, by, d, card: b.y + c.y };
    }).sort((x, y) => x.d - y.d);
    const long = maxLine === Infinity ? [] : ends.filter((e) => e.d > maxLine || e.ay > e.by);
    if (long.length) { long.forEach((e) => lined.delete(e.l)); return {}; }
    // when lines had to share a stretch, once more with those first: they had the least room
    let best: { roads: Map<Link, number[] | undefined>; tight: Link[] } | undefined;
    for (let pass = 0, first: Link[] = []; pass < 4; pass++) {
      const roads = new Roads(blocks, w, h), got = new Map<Link, number[] | undefined>(), tight: Link[] = [];
      for (const e of ends) roads.keep(e.ax, e.ay, e.bx, e.by, e.card);
      const early = new Set(first);
      for (const e of [...ends.filter((q) => early.has(q.l)), ...ends.filter((q) => !early.has(q.l))]) {
        const road = roads.find(e.ax, e.ay, e.bx, e.by);
        got.set(e.l, road);
        if (!road || roads.shared) tight.push(e.l);
      }
      if (!best || tight.length < best.tight.length) best = { roads: got, tight };
      if (!tight.length) break;
      first = [...tight, ...first.filter((l) => !tight.includes(l))];
    }
    for (const { l, ax, ay, bx, by, card } of ends) {
      if (ay > by) wrong++;
      const road = best!.roads.get(l);
      if (!road) behind++;
      const mid = Math.max(ay + 8, by - 8);
      between.push({ pts: [...(road ?? [ax, ay, ax, mid, bx, mid, bx, by]).slice(0, -2), bx, card], to: l.b, gate: by, child: l.id });
    }
    areas(blocks);
    const len = [...length.values()].sort((a, b) => a - b), cards = blocks.flatMap((b) => b.cards);
    const at = blocks.reduce((s, b) => s + b.rows.reduce((q, [l, t, r, bot]) => q + (r - l) * (bot - t), 0), 0);
    return { out: { blocks, links: between, w, h, home, stats: {
      people: cards.filter((c) => c.kind === "person").length, different: home.size, blocks: blocks.length, unlinked: starts.length - 1, pointers: cards.filter((c) => c.kind === "pointer").length,
      lines: len.length, tight: best!.tight.length, straight: between.filter((l) => l.pts.length === 4).length, upwards: wrong, noRoad: behind, lineMedian: Math.round(len[len.length >> 1] ?? 0), lineP95: Math.round(len[Math.floor(len.length * 0.95)] ?? 0), lineMax: Math.round(len.at(-1) ?? 0),
      covered: Math.round((100 * at) / (w * h)), widest: Math.round(Math.max(...blocks.map((b) => Math.max(...b.rows.map((r) => r[2])) - Math.min(...b.rows.map((r) => r[0]))))),
    } } satisfies FamilyMap };

    /** One family, like the tree view draws it. Positions are from the middle of the first row. */
    function draw(t: Node, n: number): MapBlock {
      const cards: MapCard[] = [], lines: MapLine[] = [], depths = new Map<MapCard, number>(), leaving = new Map<MapCard, MapLine>();
      /** l, r: the outline per row from its own row down; ups: where a line from above must have a clear way. */
      interface Sub { me: number; l: number[]; r: number[]; ups: number[]; put(x: number, row: number): MapCard }
      const HALF = W / 2, WAY = 9;
      const add = (id: string, x: number, depth: number, kind: MapCard["kind"]) => {
        const port = kind === "port", c: MapCard = { id, x: x - (port ? 0 : HALF), y: depth * step, w: port ? 0 : W, h: port ? 0 : H, kind, gate: 0 };
        cards.push(c); depths.set(c, depth);
        return c;
      };
      const sub = (m: Node): Sub => {
        if (m.ghost) {
          const port = linedAt.has(`${n}|${m.id}`), half = port ? WAY : HALF;
          // a line that leaves needs a clear way down past everything below
          const l = Array.from({ length: port ? 14 : 1 }, () => -half);
          return { me: 0, l, r: l.map((v) => -v), ups: [], put: (x, row) => add(m.id, x, row, port ? "port" : "pointer") };
        }
        // the couple's row: him left of her; with several partners, one on the left and the rest on the right
        const withP = m.fams.filter((f) => f.partner), row: (Fam | undefined)[] = [undefined, ...withP];
        if (withP.length === 1 ? P.get(m.id)!.sex === "F" && P.get(withP[0]!.partner!)!.sex !== "F" : withP.length > 1) { row[0] = withP[0]; row[1] = undefined; }
        const gap = W + o.hGap, x = (i: number) => (i - (row.length - 1) / 2) * gap, me = row.indexOf(undefined);
        const groups = m.fams.filter((f) => f.kids.length).map((f) => {
          const i = f.partner ? row.indexOf(f) : me, joint = f.partner ? (i < me ? x(i) + gap / 2 : x(i) - gap / 2) : x(me);
          return { f, joint, subs: f.kids.map(sub), at: [] as number[] };
        }).sort((a, b) => a.joint - b.joint);
        // children pushed together until their outlines touch
        const L: number[] = [], R: number[] = [], over: number[] = [];
        for (const q of groups) q.subs.forEach((s, i) => {
          let at = L.length ? -Infinity : 0;
          for (let d = 0; d < Math.min(R.length, s.l.length); d++) at = Math.max(at, R[d]! - s.l[d]! + o.hGap * (i ? 1 : 1.6));
          q.at.push(at);
          s.l.forEach((v, d) => { L[d] = Math.min(L[d] ?? Infinity, v + at); R[d] = Math.max(R[d] ?? -Infinity, s.r[d]! + at); });
          over.push(...s.ups.map((u) => u + at));
        });
        // the couple above the middle of the children, moved aside where a line to a child's partner comes down
        let mid = groups.reduce((s, q) => s + (q.at[0]! + q.subs[0]!.me + q.at.at(-1)! + q.subs.at(-1)!.me) / 2 - q.joint, 0) / (groups.length || 1);
        const left = x(0) - HALF, right = x(row.length - 1) + HALF, clear = (v: number) => over.every((u) => u - v < left - WAY + 0.01 || u - v > right + WAY - 0.01);
        if (!clear(mid)) mid = over.flatMap((u) => [u - right - WAY, u - left + WAY]).filter(clear).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0]!;
        const ups = [...over.map((u) => u - mid), ...row.flatMap((f, i) => (f?.away ? [] : (into.get(f ? f.partner! : m.id) ?? []).map((v) => x(i) + v)))];
        const l = [Math.min(left, ...over.map((u) => u - mid - WAY))], r = [Math.max(right, ...over.map((u) => u - mid + WAY))];
        L.forEach((v, d) => { l[d + 1] = v - mid; r[d + 1] = R[d]! - mid; });
        return { me: x(me), l, r, ups, put: (cx, depth) => {
          const y = depth * step, my = y + H / 2;
          let own!: MapCard;
          row.forEach((f, i) => {
            const c = add(f ? f.partner! : m.id, cx + x(i), depth, f?.away ? "pointer" : "person");
            if (!f) { own = c; return; }
            const other = f.of ? Math.max(0, row.findIndex((q) => q?.partner === f.of && !q?.of)) : me;
            lines.push({ pts: [cx + x(Math.min(i, other)) + HALF, my, cx + x(Math.max(i, other)) - HALF, my] });
          });
          groups.forEach((q, gi) => {
            const jx = cx + q.joint, jy = q.f.partner ? my : y + H, bus = y + H + (o.vGap * (gi + 1)) / (groups.length + 1);
            q.subs.forEach((s, i) => {
              const k = s.put(cx + q.at[i]! - mid, depth + 1), kx = k.x + k.w / 2, ky = y + step;
              const line: MapLine = { pts: Math.abs(kx - jx) < 1 ? [jx, jy, jx, ky] : [jx, jy, jx, bus, kx, bus, kx, ky] };
              lines.push(line);
              if (k.kind === "port") leaving.set(k, line);
            });
          });
          return own;
        } };
      };
      sub(t).put(0, 0);
      // the ground: per row from the first to the last card, and the lines above them
      const deep = Math.max(...cards.filter((c) => c.kind !== "port").map((c) => depths.get(c)!)), ext = Array.from({ length: deep + 1 }, (): [number, number] => [Infinity, -Infinity]);
      const grow = (d: number, x: number) => { const e = ext[Math.min(d, deep)]!; e[0] = Math.min(e[0], x); e[1] = Math.max(e[1], x); };
      for (const c of cards) { const d = depths.get(c)!; grow(d, c.x); grow(d, c.x + c.w); }
      for (const l of lines) if (l.pts.length === 8) grow(Math.round((l.pts[7]! / step)), l.pts[0]!);
      const tail = [...leaving.keys()].some((c) => depths.get(c)! > deep);
      // each row begins above the highest line that runs across to its cards
      const begins = ext.map((_, d) => d * step - (d ? o.vGap / 2 : 0));
      for (const l of lines) if (l.pts.length === 8) { const d = Math.round(l.pts[7]! / step); if (d <= deep) begins[d] = Math.min(begins[d]!, l.pts[3]! - 8); }
      const rows = ext.map(([l, r], d): [number, number, number, number] => [l, begins[d]!, r, d < deep ? begins[d + 1]! : d * step + H + (tail ? o.vGap / 2 + 14 : 0)]);
      const inside = (d: number, x: number) => x > rows[d]![0] - AIR_ && x < rows[d]![2] + AIR_;
      for (const c of cards) {
        const d = Math.min(depths.get(c)!, deep), x = c.x + c.w / 2;
        if (c.kind === "port") {
          let e = Math.min(depths.get(c)! - 1, deep);
          for (let q = deep; q > e; q--) if (inside(q, x)) { e = q; break; }
          c.gate = c.y = rows[e]![3];
          const line = leaving.get(c)!;
          line.pts[line.pts.length - 1] = c.gate;
        } else {
          let e = d;
          for (let q = 0; q < d; q++) if (inside(q, x)) { e = q; break; }
          c.gate = rows[e]![1];
        }
      }
      return { n, x: 0, y: 0, cards, lines, rows, area: -1, people: people[n]!, parent: from[n] };
    }
  }

  /** Colours: the branches around the home person, the biggest split until they are of a size. */
  function areas(blocks: MapBlock[]) {
    const s = starts[0]!, total = under[s]!;
    let list = below[s]!.map((n) => ({ n, all: under[n]!, own: false }));
    while (list.length < 12) {
      const big = list.filter((x) => !x.own).sort((a, b) => b.all - a.all)[0];
      if (!big || big.all < total * 0.12) break;
      const kids = below[big.n]!.map((n) => ({ n, all: under[n]!, own: false })).sort((a, b) => b.all - a.all);
      if (!kids.length) break;
      // the family itself keeps a colour with its small branches
      const large = kids.filter((k) => k.all > total * 0.03);
      if (!large.length) { big.own = true; continue; }
      list = list.filter((x) => x !== big);
      list.push(...large, { n: big.n, all: big.all - large.reduce((q, k) => q + k.all, 0), own: true });
    }
    const mark = new Map(list.sort((a, b) => b.all - a.all).map((x, i) => [x.n, i + 1]));
    for (const i of outwards) blocks[i]!.area = i === s ? 0 : from[i] === undefined ? -1 : mark.get(i) ?? blocks[from[i]!]!.area;
  }
}

/** How far a family's ground reaches past its cards, with a little to spare. */
const AIR_ = 14;

/** Which way the exact place of a line is off the middle of its lane, when by much. */
const lean = (x: number) => { const d = x - Math.round(x / LANE) * LANE; return d > 2 ? 1 : d < -2 ? -1 : 0; };
const LANE = 9;

/** What a cell that another line runs along costs: as much as a long way round. */
const SHARED = 20000;

/** Finds a way for a line between the families, with few bends and apart from other lines. */
class Roads {
  private C = LANE; private w: number; private h: number;
  private shut: Uint8Array; private used: Uint8Array; private cost: Float32Array; private seen: Uint32Array; private back: Uint8Array; private run = 0;
  constructor(blocks: MapBlock[], w: number, h: number) {
    const C = this.C;
    this.w = Math.ceil(w / C) + 1; this.h = Math.ceil(h / C) + 1;
    const n = this.w * this.h;
    this.shut = new Uint8Array(n); this.used = new Uint8Array(n);
    // two layers: going across, going up or down
    this.cost = new Float32Array(2 * n); this.seen = new Uint32Array(2 * n); this.back = new Uint8Array(2 * n);
    for (const b of blocks) for (const [l, t, r, bot] of b.rows)
      for (let y = Math.max(0, Math.ceil((b.y + t - 9) / C)); y <= (b.y + bot + 9) / C; y++) this.shut.fill(1, y * this.w + Math.max(0, Math.ceil((b.x + l - 9) / C)), y * this.w + Math.floor((b.x + r + 9) / C) + 1);
  }
  /** The line found last had to run along another one. */
  shared = false;
  private ends(ax: number, ay: number, bx: number, by: number) {
    const C = this.C, sx = Math.round(ax / C), ex = Math.round(bx / C), sy = Math.ceil((ay + 9) / C);
    let ey = Math.floor((by - 9) / C);
    if (sy > ey && sy - ey <= 1) ey = sy;
    return { sx, sy, ex, ey };
  }
  /** Where a line starts and ends: others had better not pass right there, nor run along the last stretch down to the card. */
  keep(ax: number, ay: number, bx: number, by: number, card: number) {
    const { sx, sy, ex, ey } = this.ends(ax, ay, bx, by);
    this.used[sy * this.w + sx]! |= 4; this.used[ey * this.w + ex]! |= 4;
    for (let y = ey + 1; y <= card / this.C; y++) for (const x of [ex, ex + lean(bx)]) this.used[y * this.w + x]! |= 2;
  }
  find(ax: number, ay: number, bx: number, by: number): number[] | undefined {
    const W = this.w, { sx, sy, ex, ey } = this.ends(ax, ay, bx, by);
    const run = ++this.run, heap = new Heap(), goal = ey * W + ex, start = (sy * W + sx) * 2 + 1;
    const guess = (c: number) => Math.abs((c % W) - ex) + Math.abs(Math.floor(c / W) - ey);
    this.cost[start] = 0; this.seen[start] = run; this.back[start] = 9;
    heap.push(guess(start >> 1), start);
    const D = [-1, 1, -W, W], ls = lean(ax), le = lean(bx);
    for (let steps = 0; heap.size && steps < 400000; steps++) {
      const at = heap.pop(), c = at >> 1, lane = at & 1, now = this.cost[at]!;
      if (c === goal) { this.shared = now >= SHARED; return this.trace(at, ax, ay, bx, by); }
      if (heap.last > now + guess(c) + 0.01) continue;
      for (let d = 0; d < 4; d++) {
        const to = c + D[d]!, up = d > 1 ? 1 : 0;
        if (to < 0 || to >= this.shut.length || (!up && Math.floor(to / W) !== Math.floor(c / W))) continue;
        if (this.shut[to] && to !== goal) continue;
        // along another line, or turning on one, only when there is no other way at all; across one is fine
        const turn = up !== lane, cost = now + 1 + (turn ? (this.used[c]! & 3 ? 7 + SHARED : 7) : 0) + (this.used[to]! & (up ? 2 : 1) || (up && ((le && to % W === ex && this.used[to + le]! & 2) || (ls && to % W === sx && this.used[to + ls]! & 2))) ? SHARED : 0) + (this.used[to]! & 4 && to !== goal ? 12 : 0) + (d === 2 ? 0.6 : 0), key = to * 2 + up;
        if (this.seen[key] === run && this.cost[key]! <= cost) continue;
        this.seen[key] = run; this.cost[key] = cost; this.back[key] = d * 2 + lane;
        heap.push(cost + guess(to), key);
      }
    }
    return undefined;
  }
  private trace(at: number, ax: number, ay: number, bx: number, by: number): number[] {
    const W = this.w, D = [-1, 1, -W, W], cells: number[] = [];
    for (let k = at; ; ) {
      const c = k >> 1, b = this.back[k]!;
      cells.push(c);
      this.used[c]! |= k & 1 ? 2 : 1;
      if (b === 9) break;
      this.used[c]! |= b & 1 ? 2 : 1; // a corner takes both ways
      k = (c - D[b >> 1]!) * 2 + (b & 1);
    }
    cells.reverse();
    const pts: [number, number][] = [[ax, ay]], corner = (c: number) => pts.push([(c % W) * this.C, Math.floor(c / W) * this.C]), across = (i: number) => cells.length > 1 && Math.abs(cells[i]! - cells[i - 1]!) === 1;
    if (across(1)) corner(cells[0]!);
    for (let i = 1; i < cells.length - 1; i++) if (cells[i]! - cells[i - 1]! !== cells[i + 1]! - cells[i]!) corner(cells[i]!);
    if (across(cells.length - 1)) corner(cells.at(-1)!);
    pts.push([bx, by]);
    // the stretches moved to where the cards are stand closer to the next lane: that one is taken too
    for (const [x, from, step] of [[ax, 0, 1], [bx, cells.length - 1, -1]] as const) {
      const side = lean(x);
      if (side) for (let i = from; cells[i] !== undefined && cells[i]! % W === cells[from]! % W; i += step) this.used[cells[i]! + side]! |= 2;
    }
    // the first and last stretch run exactly where the cards are
    if (pts.length > 2) {
      if (Math.abs(pts[1]![0] - ax) < this.C) pts[1]![0] = ax; else pts.splice(1, 0, [ax, pts[1]![1]]);
      const z = pts.length - 2;
      if (Math.abs(pts[z]![0] - bx) < this.C) pts[z]![0] = bx; else pts.splice(z + 1, 0, [bx, pts[z]![1]]);
    } else if (Math.abs(ax - bx) > 0.5) pts.splice(1, 0, [ax, (ay + by) / 2], [bx, (ay + by) / 2]);
    return pts.flat();
  }
}

class Heap {
  private k: number[] = []; private v: number[] = []; last = 0;
  get size() { return this.k.length; }
  push(k: number, v: number) {
    let i = this.k.length;
    this.k.push(k); this.v.push(v);
    while (i) { const p = (i - 1) >> 1; if (this.k[p]! <= k) break; this.k[i] = this.k[p]!; this.v[i] = this.v[p]!; i = p; }
    this.k[i] = k; this.v[i] = v;
  }
  pop(): number {
    this.last = this.k[0]!;
    const out = this.v[0]!, k = this.k.pop()!, v = this.v.pop()!, n = this.k.length;
    if (n) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && this.k[c + 1]! < this.k[c]!) c++; if (this.k[c]! >= k) break; this.k[i] = this.k[c]!; this.v[i] = this.v[c]!; i = c; }
      this.k[i] = k; this.v[i] = v;
    }
    return out;
  }
}

/** What is taken, in cells: per row the stretches from left to right, [first, last, first, last, …], never touching. */
class Grid {
  private rows: (number[] | undefined)[] = []; /** Which row the first one is. */ private y0 = 0;
  private bx: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  box() { return this.bx; }
  fill(s: Int32Array, dx: number, dy: number) {
    const b = this.bx;
    for (let i = 0; i < s.length; i += 3) {
      const y = s[i]! + dy, from = s[i + 1]! + dx, to = s[i + 2]! + dx;
      if (from < b[0]) b[0] = from; if (y < b[1]) b[1] = y; if (to > b[2]) b[2] = to; if (y > b[3]) b[3] = y;
      if (!this.rows.length) this.y0 = y;
      if (y < this.y0) { const more = this.y0 - y + 200; this.rows = [...new Array<undefined>(more), ...this.rows]; this.y0 -= more; }
      while (this.rows.length <= y - this.y0) this.rows.push(undefined);
      const r = this.rows[y - this.y0];
      if (!r) { this.rows[y - this.y0] = [from, to]; continue; }
      // all it overlaps or touches become one with it
      const a = after(r, from - 1), z = before(r, to + 1);
      if (a > z) r.splice(a, 0, from, to);
      else r.splice(a, z - a + 2, Math.min(from, r[a]!), Math.max(to, r[z + 1]!));
    }
  }
  /** The free spot nearest to the wish. side: -1 = should not go lower than the wish, 1 = not higher. */
  nearest(s: Int32Array, wx: number, wy: number, cx: number, cy: number, side: number): [number, number] {
    const n = s.length / 3, order = Int32Array.from({ length: n }, (_, i) => i * 3), { rows, y0 } = this, high = rows.length;
    let best: [number, number] = [wx, wy], bestD = Infinity;
    // height by height, away from the wish; along each one, past whatever is in the way in one step
    const along = (dy: number, extra: number, dir: 1 | -1) => {
      for (let dx = 0; ; ) {
        const d = Math.hypot(dx * cx, dy * cy) + extra;
        if (d >= bestD) return;
        let jump = 0;
        for (let q = 0; q < n && !jump; q++) {
          const i = order[q]!, y = s[i]! + wy + dy - y0, r = y >= 0 && y < high ? rows[y] : undefined;
          if (!r) continue;
          const from = s[i + 1]! + wx + dx, to = s[i + 2]! + wx + dx, wide = to - from;
          // on to the first gap that is wide enough
          if (dir > 0) {
            let k = before(r, to);
            if (k < 0 || r[k + 1]! < from) continue;
            while (k + 2 < r.length && r[k + 2]! - r[k + 1]! - 2 < wide) k += 2;
            jump = r[k + 1]! + 1 - from;
          } else {
            let k = after(r, from);
            if (k >= r.length || r[k]! > to) continue;
            while (k > 0 && r[k]! - r[k - 1]! - 2 < wide) k -= 2;
            jump = to - r[k]! + 1;
          }
          if (q) { order.copyWithin(1, 0, q); order[0] = i; } // what was in the way is likely to be again
        }
        if (!jump) { bestD = d; best = [wx + dx, wy + dy]; return; }
        dx += dir * jump;
      }
    };
    for (let k = 0; k * cy < bestD; k++) for (const dy of k ? [k * (side || 1), -k * (side || 1)] : [0]) {
      const extra = dy * side < 0 ? 4 * k * cy : 0;
      if (Math.abs(dy * cy) + extra >= bestD) continue;
      along(dy, extra, 1); along(dy, extra, -1);
    }
    return best;
  }
}
/** Of the stretches, the last one that begins at x or before it; -2 without one. */
function before(r: number[], x: number): number {
  let lo = 0, hi = r.length >> 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (r[2 * m]! <= x) lo = m + 1; else hi = m; }
  return 2 * lo - 2;
}
/** The first one that ends at x or after it; the length without one. */
function after(r: number[], x: number): number {
  let lo = 0, hi = r.length >> 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (r[2 * m + 1]! < x) lo = m + 1; else hi = m; }
  return 2 * lo;
}
