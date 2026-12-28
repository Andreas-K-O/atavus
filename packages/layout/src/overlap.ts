// Test help: where lines on a chart run on top of each other, or so close that they look like one.
import type { ChartData } from "./chart";

export interface Overlap { kind: "links" | "inner"; upright: boolean; at: number; from: number; to: number; a: number; b: number }
export function overlaps(c: ChartData, apart = 5, least = 5): Overlap[] {
  const lanes = new Map<string, { at: number; from: number; to: number; who: number; inner: boolean }[]>(), out: Overlap[] = [];
  const add = (p: number[], who: number, inner: boolean) => {
    for (let i = 0; i + 3 < p.length; i += 2) {
      const up = Math.abs(p[i]! - p[i + 2]!) < 0.6, at = up ? p[i]! : p[i + 1]!, a = up ? p[i + 1]! : p[i]!, b = up ? p[i + 3]! : p[i + 2]!, s = { at, from: Math.min(a, b), to: Math.max(a, b), who, inner };
      if (s.to - s.from < least) continue;
      const k = Math.floor(at / apart);
      for (const q of [k - 1, k, k + 1]) for (const o of lanes.get(`${up}${q}`) ?? []) {
        if (o.who === who || (o.inner && inner) || Math.abs(o.at - at) >= apart) continue;
        const from = Math.max(o.from, s.from), to = Math.min(o.to, s.to);
        if (to - from >= least) out.push({ kind: o.inner || inner ? "inner" : "links", upright: up, at, from, to, a: o.who, b: who });
      }
      const key = `${up}${k}`;
      (lanes.get(key) ?? lanes.set(key, []).get(key)!).push(s);
    }
  };
  let n = c.links.length;
  for (const b of c.blocks) for (const l of b.l) add(l, n++, true);
  c.links.forEach((l, i) => add(l.p, i, false));
  return out;
}
