// Which spot on the map a place of the tree is. Careful rather than clever:
// "clear" is only said when the name fits, the areas around it fit, and there
// is no other spot it could be. The rest is for the user to look at.

import { placeKey, shorter } from "./names";
import { km, type Hit, type Register, type Spot } from "./register";

export type Verdict =
  /** One spot, and everything fits. */
  | "clear"
  /** One spot, but something about it is less certain (why says what). */
  | "check"
  /** Several spots with this name fit. */
  | "several"
  /** Not in the register, but the place around it is: a rough position. */
  | "around"
  /** Nothing found, or only the country. */
  | "none";
export type Why =
  /** One letter off, or only another name of it in a list without regions. */ | "spelling"
  /** Found without its first or last word. */ | "shorter name"
  /** A hill, a bay or a building has the name. */ | "nature"
  /** It lies in something that is not in the register. */ | "unknown area"
  /** Close by, but in another area; borders move. */ | "just outside"
  | "country guessed" | "no area";
export interface PlaceMatch { verdict: Verdict; spot?: Spot; /** The others it may be, the likeliest first. */ others?: Spot[]; why?: Why; /** It is a holding, house or church there. */ part?: true }

/** Spots nearer to each other than this are the same place, on the map twice (a village and its church). */
const SAME = 3;
const RANK: Record<Spot["kind"], number> = { region: 0, area: 1, town: 2, church: 3, farm: 3, island: 4, other: 5 };
const isArea = (s: Spot) => s.kind === "region" || s.kind === "area";
/** 1 for the largest areas, 5 for the smallest. */
const level = (s: Spot) => Number(/^ADM(\d)/.exec(s.code)?.[1] ?? 6);

/** The best of each place among them, the likeliest first. */
function apart(hits: Spot[]): Spot[] {
  const out: Spot[] = [];
  for (const s of [...hits].sort((a, b) => RANK[a.kind] - RANK[b.kind] || (isArea(a) ? level(a) - level(b) : 0) || Number(a.gone) - Number(b.gone) || b.people - a.people))
    if (!out.some((o) => km(o, s) <= (isArea(o) ? Math.max(SAME, o.reach) : SAME) && (!isArea(s) || level(s) >= level(o)))) out.push(s);
  return out;
}

/** names: the place and what it lies in, the smallest first, without the country. */
export class Matcher {
  private done = new Map<string, PlaceMatch>();
  constructor(private reg: Register) {}

  match(names: readonly string[], /** Other places lie in it: it is an area. */ holds = false): PlaceMatch {
    const id = `${holds ? 1 : 0}${names.join("\u0001")}`;
    let m = this.done.get(id);
    if (!m) this.done.set(id, (m = this.work(names, holds)));
    return m;
  }

  /** Whether a spot lies in an area, or by a town. */
  private inside(s: Spot, a: Spot): boolean {
    if (s.id === a.id) return false;
    if (!isArea(a)) return km(s, a) <= (a.kind === "island" ? 25 : 12);
    if (!a.code.startsWith("ADM") || !a.codes.length) return km(s, a) <= a.reach;
    if (!a.gone && !s.gone) return a.codes.every((c, i) => s.codes[i] === c);
    if (s.gone && a.codes.every((c, i) => s.codes[i] === c)) return true;
    const d = km(s, a);
    if (d > a.reach) return false;
    if (!a.gone || s.gone) return true;
    // the area is no more: its places are now in what its middle is in, and no other old area is much nearer
    const now = this.reg.now(a).slice(0, a.kind === "region" ? 1 : 2);
    return now.every((c, i) => s.codes[i] === c) && !this.reg.beside(a).some((b) => b.gone && km(s, b) * 1.3 + 2 < d);
  }

  /** The areas around an area whose own borders are not known, so that what is said to lie in it lies in those too. */
  private larger(rest: readonly string[]): Spot[] {
    return rest.flatMap((_, i) => { const m = this.match(rest.slice(i), true); return m.verdict === "clear" && m.spot && isArea(m.spot) ? [m.spot] : []; });
  }

  private work(names: readonly string[], holds: boolean): PlaceMatch {
    if (!names.length) return { verdict: "none" };
    const { key, part } = placeKey(names[0]!), rest = names.slice(1), extra = part ? { part: true as const } : {};
    // the nearest area around it that is known, and whether any in between is not
    let around: PlaceMatch | undefined, skipped = false, from = 0;
    for (let i = 0; i < rest.length; i++) {
      const m = this.match(rest.slice(i), true);
      if (m.spot && (m.verdict === "clear" || (m.verdict === "check" && m.why !== "nature" && m.why !== "no area"))) { around = m; from = i + 1; break; }
      skipped = true;
    }
    const a = around?.spot, all = key.length > 1 ? this.reg.find(key) : [], outer = a && !(a.code.startsWith("ADM") && !a.gone) ? this.larger(rest.slice(from)) : [], within = (h: Hit) => !a || (this.inside(h.spot, a) && outer.every((o) => this.inside(h.spot, o)));
    const lived = (l: Hit[]) => l.filter((h) => h.spot.kind !== "other"), exact = all.filter((h) => !h.close);
    // from what fits best to what fits least; the first that gives anything is it
    const tries: [Why | undefined, () => Hit[]][] = [
      [undefined, () => lived(exact).filter(within)],
      ["spelling", () => all.filter((h) => h.close && (a ? within(h) : h.spot.kind === "region"))],
      ["just outside", () => (!a ? [] : a.kind !== "region" ? lived(exact).filter((h) => km(h.spot, a) <= Math.min(60, Math.max(20, a.reach * 1.2)))
        // a region that is no more, whose point may be far from its middle: anywhere in the region it became part of
        : a.gone ? lived(exact).filter((h) => !!h.spot.codes[0] && h.spot.codes[0] === this.reg.now(a)[0]) : [])],
      ["nature", () => (a || !rest.length ? exact.filter(within) : [])],
    ];
    let hits: Hit[] = [], why: Why | undefined;
    for (const [w, get] of tries) { hits = get(); why = w; if (hits.length) break; }
    if (!hits.length) return this.rough(key, a, holds, extra, within);
    if (!why) why = skipped ? "unknown area" : around?.verdict === "check" ? around.why : undefined;
    let spots = hits.map((h) => h.spot);
    // right under a region or the country, or with places in it, it is an area; else it is a spot in one
    const areas = spots.filter(isArea), top = !rest.length, wide = holds || top || a?.kind === "region";
    if (areas.length && wide) {
      const regions = top ? areas.filter((s) => s.kind === "region") : [], best = apart(regions.length ? regions : areas);
      // a county counts for more than a parish of the same name
      spots = best.filter((s) => level(s) === level(best[0]!));
      // the town itself, when nothing lies in it
      const area = spots[0]!, town = !holds && spots.length === 1 && hits.map((h) => h.spot).filter((s) => s.kind === "town" && s.people >= 1000 && km(s, area) <= area.reach).sort((x, y) => y.people - x.people)[0];
      if (town) spots = [town];
    } else { if (areas.length < spots.length) spots = spots.filter((s) => !isArea(s)); spots = apart(spots); }
    // a town that is far larger than the others is meant when nothing says otherwise
    const byPeople = [...spots].sort((x, y) => y.people - x.people);
    if (spots.length > 1 && byPeople[0]!.people >= (top ? 50000 : 200) && byPeople[1]!.people * 10 <= byPeople[0]!.people) spots = [byPeople[0]!];
    const spot = spots[0]!;
    if (spots.length > 1) return { verdict: "several", spot, others: spots.slice(1), ...(why && { why }), ...extra };
    if (!why && ((top && !isArea(spot) && spot.people < 1000) || (wide && holds && !top && (spot.kind === "farm" || spot.kind === "church") && a?.kind === "region"))) why = "no area";
    // a list of towns has no states: "Wisconsin" would be a town that is also called that
    if (!why && this.reg.townsOnly && placeKey(spot.name).key !== key) why = "spelling";
    return { verdict: why ? "check" : "clear", spot, ...(why && { why }), ...extra };
  }

  /** Not there under its own name: what it is called after, or else what it lies in. */
  private rough(key: string, a: Spot | undefined, holds: boolean, extra: { part?: true }, within: (h: Hit) => boolean): PlaceMatch {
    const { house, less } = shorter(key), named = (k: string) => apart(this.reg.find(k).filter((h) => !h.close && h.spot.kind !== "other" && within(h)).map((h) => h.spot));
    if (house && !holds) { const s = named(house); if (s.length === 1) return { verdict: "around", spot: s[0]!, part: true }; }
    // "Upper Hill" may be on the map as "Hill"; only within a small area, and only if there is one
    if (a && a.kind !== "region") for (const k of less) { const s = named(k).filter((x) => x.id !== a.id && !isArea(x)); if (s.length === 1) return { verdict: "check", why: "shorter name", spot: s[0]!, ...extra }; }
    return a && a.kind !== "region" ? { verdict: "around", spot: a, ...extra } : { verdict: "none" };
  }
}
