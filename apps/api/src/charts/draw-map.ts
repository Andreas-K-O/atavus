// The family map in the tree view's look: the same cards, colours and rounded
// lines, on a light ground per family.

import { cardWidth, CHART_CARD, type ChartData } from "@atavus/layout/chart";
import { dashes } from "@atavus/layout/lines";
import { hslHex } from "@atavus/layout/fan";
import { displayName, years, type FamilyGraph, t as t_ } from "@atavus/model";
import { fit, type Canvas } from "./canvas";

export const PAPER = "#f3ede2", INK = "#2b241d", SOFT = "#6d6152", LINE = "#7a6a57", ACCENT = "#2f5d50";
export const PEOPLE = {
  M: { card: "#dfe7ee", edge: "#4c6a8a", tag: "#c9d6e2" },
  F: { card: "#f3e0d7", edge: "#a2563f", tag: "#e8c9bb" },
  U: { card: "#ebe5da", edge: "#8a8172", tag: "#dcd3c4" },
};
// one light ground per branch around the home person
const HUES = [32, 205, 130, 325, 265, 52, 175, 10, 225, 95, 295, 155];
const ground = (a: number) => (a === 0 ? "#fff6da" : a < 0 ? "#e6e1d7" : hslHex(HUES[(a - 1) % HUES.length]!, 0.45, 0.86));

export function drawMap(c: Canvas, m: ChartData, g: FamilyGraph, x: { /** Behind the chart; none on paper, to save ink. */ paper?: string; homeId?: string; photo?: (id: string) => Buffer | undefined }) {
  const H = CHART_CARD.h, R = 9, PAD = 11;
  if (x.paper) c.rect(0, 0, m.w, m.h, { fill: x.paper });
  for (const { a, r } of m.blocks) {
    const col = ground(a), q = 16;
    for (let i = 0; i < r.length; i += 4) {
      const [l, t, right, bot] = [r[i]!, r[i + 1]!, r[i + 2]!, r[i + 3]!], up = i >= 4, down = i + 4 < r.length;
      // a corner is round where the row sticks out from its neighbour
      c.round(l - PAD, t - PAD, right - l + 2 * PAD, bot - t + 2 * PAD, [
        !up || l < r[i - 4]! - 1 ? q : 0, !up || right > r[i - 2]! + 1 ? q : 0, !down || right > r[i + 6]! + 1 ? q : 0, !down || l < r[i + 4]! - 1 ? q : 0], col);
    }
  }
  const cards = m.blocks.flatMap((b) => { const out: { id: string; x: number; y: number; W: number; away: boolean }[] = [], W = cardWidth(b); for (let i = 0; i < b.c.length; i += 4) out.push({ id: m.ids[b.c[i]!]!, x: b.c[i + 1]!, y: b.c[i + 2]!, W, away: b.c[i + 3] === 1 }); return out; });
  const at = new Map(cards.filter((k) => !k.away).map((k) => [k.id, k]));
  // everywhere someone is drawn, where they live first
  const places = new Map<string, typeof cards>();
  for (const away of [false, true]) for (const k of cards) if (k.away === away) (places.get(k.id) ?? places.set(k.id, []).get(k.id)!).push(k);
  const around = (k: { x: number; y: number }) => ({ x: k.x - 700, y: k.y - 450, w: 1400 + CHART_CARD.w, h: 900 + H });

  for (const b of m.blocks) {
    for (const l of b.l) c.line(l, 12, 1.6, LINE);
    for (const l of b.d ?? []) for (const s of dashes(l, 5, 4)) c.line(s, 0, 1.6, LINE);
  }
  for (const l of m.links) {
    // where it crosses the family's own lines, those are broken: it has nothing to do with them
    const lx = l.p.at(-2)!, y = l.p.at(-1)!;
    if (y - l.gate > 30) c.rect(lx - 5, l.gate, 10, y - l.gate, { fill: ground(m.blocks[l.to]!.a) });
    c.line(l.p, 12, 1.6, LINE);
  }
  for (const card of cards) {
    const { id, x: X, y: Y, W, away } = card, narrow = W < CHART_CARD.w, third = Math.round(W * 0.34);
    const p = g.persons.get(id);
    if (!p) continue;
    const k = PEOPLE[p.sex as "M"] ?? PEOPLE.U, home = id === x.homeId && !away;
    if (home) c.round(X - 3, Y - 3, W + 6, H + 6, R + 3, ACCENT);
    c.round(X, Y, W, H, R, away ? "#b9b0a1" : k.edge);
    c.round(X + 1, Y + 1, W - 2, H - 2, R - 1, away ? PAPER : k.card);
    const pic = away ? undefined : x.photo?.(id);
    if (pic) c.image(pic, X + 1, Y + 1, third - 1, H - 2, R - 1);
    else if (!away) {
      c.round(X + 1, Y + 1, third - 1, H - 2, [R - 1, 0, 0, R - 1], k.tag);
      const initials = [p.given, p.surname].map((s) => s.trim()[0] ?? "").join("").toUpperCase() || "?";
      c.text(X + third / 2, Y + H / 2 + 6, initials, { size: narrow ? 14 : 17, color: k.edge, align: "center" });
    }
    const tx = X + (away ? (narrow ? 7 : 12) : third + (narrow ? 6 : 9)), room = X + W - (narrow ? 5 : 9) - tx - (p.deceased && !away ? 8 : 0);
    const rows = ([[p.given || displayName(p), narrow ? 12 : 13, INK, true], [p.surname, narrow ? 11.5 : 12.5, INK, false], [away && !narrow ? `${years(p)}  ${t_("(elsewhere)")}`.trim() : years(p), narrow ? 10 : 11, SOFT, false]] as const).filter(([t]) => t);
    let ty = Y + H / 2 - (rows.length * 16) / 2 + 12;
    for (const [t, size, color, bold] of rows) { c.text(tx, ty, fit(t, size, room, bold), { size, color: away ? SOFT : color, bold, italic: away && !bold }); ty += 16; }
    if (p.deceased && !away) { c.rect(X + W - 11.5, Y + H - 17, 1.2, 10, { fill: SOFT }); c.rect(X + W - 14, Y + H - 14, 6, 1.2, { fill: SOFT }); }
    if (away) { const to = at.get(id); if (to) c.link(X, Y, W, H, around(to)); }
    const all = places.get(id)!, n = all.indexOf(card);
    if (all.length > 1) {
      // drawn with other relatives as well: "2/5", a tag that goes to the next place
      const t = `${n + 1}/${all.length}`, w = Math.max(26, 10 + t.length * 6.5), tx = X + W - w + 7;
      c.round(tx, Y - 9, w, 18, 4, "#333333");
      c.text(tx + w / 2, Y + 4, t, { size: 11, color: "#ffffff", bold: true, align: "center" });
      c.link(tx - 3, Y - 12, w + 6, 24, around(all[(n + 1) % all.length]!));
    }
  }
}
