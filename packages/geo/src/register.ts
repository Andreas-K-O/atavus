// A register of places: a country's file from GeoNames, with only the lines
// kept that a tree may mean. The same code reads every country.

import { FUZZY, lessOne, nearly, placeKey } from "./names";

/** What a place is, as far as matching cares. */
export type SpotKind = "region" | "area" | "town" | "church" | "farm" | "island" | "other";
export interface Spot {
  id: number; name: string; lat: number; long: number; kind: SpotKind; code: string;
  /** Codes of the areas it lies in, the largest first. */
  codes: string[];
  people: number;
  /** GeoNames' class: A area, P town, S building, T hill, H water, L and V land. */ cls: string;
  /** An area that is no more: its places have other codes now. */
  gone: boolean;
  /** How far its places are from it, in km (areas only). */
  reach: number;
  /** The areas it lies in, written out to show. */ within?: string;
}
export interface Hit { spot: Spot; /** The name is one letter off. */ close: boolean }
export interface Register { country: string; /** The names of the areas a spot lies in, the smallest first. */ lies(s: Spot): string[]; spots: number; /** Of an area that is no more: the codes its places have now, and the other areas of its kind. */ now(a: Spot): string[]; /** Areas of the same kind, to see which one is nearest. */ beside(a: Spot): Spot[]; /** Only towns: it cannot say what is not there. */ townsOnly: boolean; find(key: string): Hit[] }

const kindOf = (cls: string, code: string): SpotKind | undefined =>
  cls === "A" ? (/^ADM1H?$/.test(code) ? "region" : /^(PCL|ZN|TERR)/.test(code) ? undefined : "area")
  : cls === "P" ? "town"
  : cls === "S" ? (/^(CH|MSTY|CVNT|PRSH|CTR[RM])/.test(code) ? "church" : /^(FRM|EST|HSE|MNR|CSTL|HMSD|RNCH|PLN)/.test(code) ? "farm" : "other")
  : code === "RGN" || code === "RGNH" || code === "PRSH" ? "area" : code === "LCTY" ? "town" : /^ISL/.test(code) ? "island" : cls === "T" || cls === "H" || cls === "L" || cls === "V" ? "other" : undefined;

const RAD = Math.PI / 180;
/** Distance in km, good enough within a country. */
export function km(a: { lat: number; long: number }, b: { lat: number; long: number }): number {
  const x = (((b.long - a.long + 540) % 360) - 180) * Math.cos(((a.lat + b.lat) / 2) * RAD), y = b.lat - a.lat;
  return Math.hypot(x, y) * 111.2;
}

/**
 * Reads a file line by line; wanted: the keys of all names in the tree, so
 * the rest of a large country need not be kept.
 */
export class RegisterReader {
  private named = new Map<string, string>();
  private near = new Map<string, string[]>();
  private hits = new Map<string, Map<Spot, boolean>>();
  private areas = new Map<string, Spot[]>();
  private at = new Map<string, number[]>();
  private spots = 0;
  constructor(private country: string, private wanted: ReadonlySet<string>, private townsOnly = false) {
    for (const k of wanted) if (k.length >= FUZZY && !this.townsOnly) for (const l of [k, ...lessOne(k)]) (this.near.get(l) ?? this.near.set(l, []).get(l)!).push(k);
  }
  line(l: string) {
    const f = l.split("\t");
    if (f.length < 15 || f[8] !== this.country) return;
    this.spots++;
    const kind = kindOf(f[6]!, f[7]!), lat = Number(f[4]), long = Number(f[5]), codes = [f[10]!, f[11]!, f[12]!, f[13]!];
    while (codes.length && (!codes.at(-1) || codes.at(-1) === "00")) codes.pop();
    if (!kind || !Number.isFinite(lat) || !Number.isFinite(long)) return;
    // where the places of each area are, to know how far it reaches (every fourth place will do)
    if (kind !== "region" && kind !== "area" && this.spots % 4 === 0) for (let n = 1; n <= Math.min(2, codes.length); n++) { const k = codes.slice(0, n).join("."); (this.at.get(k) ?? this.at.set(k, []).get(k)!).push(lat, long); }
    let spot: Spot | undefined;
    const add = (key: string, close: boolean) => {
      spot ??= { id: Number(f[0]), name: f[1]!, lat, long, kind, code: f[7]!, cls: f[6]!, codes, people: Number(f[14]) || 0, gone: /H$/.test(f[7]!) && (kind === "area" || kind === "region"), reach: 0 };
      const m = this.hits.get(key) ?? this.hits.set(key, new Map()).get(key)!;
      m.set(spot, (m.get(spot) ?? true) && close);
    };
    const main = placeKey(f[1]!).key;
    if (this.wanted.has(main)) add(main, false);
    if (f[3]) for (const a of f[3].split(",")) { const k = placeKey(a).key; if (this.wanted.has(k)) add(k, false); }
    // one letter off: the name itself only, and nothing that is no place to live
    if (kind !== "other" && main.length >= FUZZY - 1) for (const s of [main, ...lessOne(main)]) for (const k of this.near.get(s) ?? []) if (k !== main && nearly(k, main)) add(k, true);
    if (kind === "region" || kind === "area") { const s = spot ?? { id: Number(f[0]), name: f[1]!, lat, long, kind, code: f[7]!, cls: f[6]!, codes, people: 0, gone: /H$/.test(f[7]!), reach: 0 }, c = f[7]!;
      if (/^ADM[1-4]$/.test(c) && codes.length) this.named.set(codes.join("."), f[1]!);
      (this.areas.get(c) ?? this.areas.set(c, []).get(c)!).push(s); }
  }
  done(): Register {
    // an area reaches as far as nearly all of its places; one that is no more, as far as others of its kind
    for (const [code, list] of this.areas) {
      const known: number[] = [];
      for (const s of list) {
        const p = !s.gone && this.at.get(s.codes.join("."));
        if (!p || p.length < 20 || (s.kind === "region") !== (s.codes.length === 1)) continue;
        const d: number[] = [];
        for (let i = 0; i < p.length; i += 2) d.push(km(s, { lat: p[i]!, long: p[i + 1]! }));
        d.sort((a, b) => a - b);
        known.push((s.reach = d[Math.floor(d.length * 0.97)]! * 1.1));
      }
      known.sort((a, b) => a - b);
      this.typical.set(code, known[Math.floor(known.length * 0.8)] ?? 0);
    }
    for (const [code, list] of this.areas) for (const s of list) s.reach ||= this.typical.get(code.replace(/H$/, "")) || (s.kind === "region" ? 150 : code.startsWith("RGN") ? 80 : 25);
    const hits = new Map([...this.hits].map(([k, m]) => [k, [...m].map(([spot, close]) => ({ spot, close }))]));
    this.near.clear();
    const now = new Map<Spot, string[]>(), level = (c: string) => c.replace(/H$/, "");
    const places = [...this.at].filter(([k]) => k.includes(".") || !this.at.size).map(([k, p]) => ({ codes: k.split("."), p }));
    return {
      lies: (s) => {
        const out: string[] = [];
        for (let n = Math.min(3, s.codes.length); n > 0; n--) { const x = this.named.get(s.codes.slice(0, n).join(".")); if (x && x !== s.name && !out.includes(x)) out.push(x); }
        return out;
      },
      now: (a) => {
        let c = now.get(a);
        if (!c) {
          // what most places near its middle belong to
          let most = 0;
          c = [];
          for (const { codes, p } of places) { let n = 0; for (let i = 0; i < p.length; i += 2) if (Math.abs(p[i]! - a.lat) < 0.06 && km(a, { lat: p[i]!, long: p[i + 1]! }) < 6) n++; if (n > most) { most = n; c = codes; } }
          now.set(a, c);
        }
        return c;
      },
      beside: (a) => [...(this.areas.get(level(a.code)) ?? []), ...(this.areas.get(`${level(a.code)}H`) ?? [])].filter((x) => x !== a),
      country: this.country, spots: this.spots, townsOnly: this.townsOnly, find: (k) => hits.get(k) ?? [] };
  }
  private typical = new Map<string, number>();
}
