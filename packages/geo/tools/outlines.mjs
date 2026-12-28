// Makes the outlines of the map from Natural Earth (public domain), 1:10m:
//   node packages/geo/tools/outlines.mjs <folder with the .geojson files> <folder to write to>
// It needs ne_10m_admin_0_countries, ne_10m_lakes and
// ne_10m_admin_1_states_provinces_lines, from
// https://github.com/nvkelso/natural-earth-vector/tree/master/geojson
//
// Countries are cut into arcs where they meet, so a border is there once and
// stays the same for both sides when it is made simpler. packages/geo/src/
// outlines.ts reads the files; the format is described there.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const [from, to] = process.argv.slice(2);
if (!to) { console.error("Say which folder to read and which to write to."); process.exit(1); }
const read = (n) => JSON.parse(readFileSync(join(from, `${n}.geojson`), "utf8")).features;

// the map is a square of 2^20 units (Mercator, as other maps on the web)
const SIZE = 2 ** 20, TOP = 84.5;
const project = ([long, lat]) => {
  const y = Math.min(TOP, Math.max(-TOP, lat)) * (Math.PI / 180);
  return [Math.round(((long + 180) / 360) * SIZE), Math.round((0.5 - Math.log(Math.tan(Math.PI / 4 + y / 2)) / (2 * Math.PI)) * SIZE)];
};
const line = (coords) => { const out = []; for (const c of coords) { const p = project(c), q = out.at(-1); if (!q || q[0] !== p[0] || q[1] !== p[1]) out.push(p); } return out; };
const parts = (g) => (!g ? [] : g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : g.type === "LineString" ? [[g.coordinates]] : g.type === "MultiLineString" ? g.coordinates.map((l) => [l]) : []);
const area = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a / 2); };
/** Douglas and Peucker, without recursion. */
function simpler(p, tol) {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length), todo = [[0, p.length - 1]], t2 = tol * tol;
  keep[0] = keep[p.length - 1] = 1;
  while (todo.length) {
    const [a, b] = todo.pop(), [ax, ay] = p[a], dx = p[b][0] - ax, dy = p[b][1] - ay, len = dx * dx + dy * dy;
    let far = 0, at = 0;
    for (let i = a + 1; i < b; i++) {
      const x = p[i][0] - ax, y = p[i][1] - ay, k = len ? Math.max(0, Math.min(1, (x * dx + y * dy) / len)) : 0, d = (x - k * dx) ** 2 + (y - k * dy) ** 2;
      if (d > far) { far = d; at = i; }
    }
    if (far > t2) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

// ---- countries: rings, then arcs between the points where neighbours change
const key = (p) => p[0] * 2 ** 21 + p[1];
const countries = read("ne_10m_admin_0_countries").map((f) => {
  const p = f.properties, code = [p.ISO_A2_EH, p.ISO_A2, p.WB_A2].find((c) => /^[A-Z]{2}$/.test(c ?? "")) ?? "";
  const rings = parts(f.geometry).flat().map((r) => { const l = line(r); if (key(l[0]) === key(l.at(-1))) l.pop(); return l; }).filter((r) => r.length > 2);
  return { code, name: p.NAME_EN || p.NAME, at: project([p.LABEL_X, p.LABEL_Y]), zoom: p.MIN_LABEL, rings };
});
const sides = new Map();
for (const c of countries) for (const r of c.rings) r.forEach((p, i) => {
  const a = key(r[(i + r.length - 1) % r.length]), b = key(r[(i + 1) % r.length]), k = key(p), s = `${Math.min(a, b)},${Math.max(a, b)}`, had = sides.get(k);
  if (had === undefined) sides.set(k, s); else if (had !== s) sides.set(k, "");
});
const arcs = [], known = new Map();
/** The number of an arc; as ~n when it runs the other way. */
function arc(p) {
  const id = p.map(key).join(), had = known.get(id);
  if (had !== undefined) { arcs[had < 0 ? ~had : had].uses++; return had; }
  const n = arcs.push({ p, uses: 1 }) - 1;
  known.set([...p].reverse().map(key).join(), ~n); known.set(id, n);
  return n;
}
for (const c of countries) c.rings = c.rings.map((r) => {
  const cuts = r.flatMap((p, i) => (sides.get(key(p)) === "" ? [i] : [])), size = area(r);
  if (!cuts.length) {
    // a ring by itself starts at its lowest point, the same for an enclave and the hole it fills
    let low = 0; r.forEach((p, i) => { if (key(p) < key(r[low])) low = i; });
    const t = [...r.slice(low), ...r.slice(0, low)];
    let far = 0, at = 0; t.forEach((p, i) => { const d = (p[0] - t[0][0]) ** 2 + (p[1] - t[0][1]) ** 2; if (d > far || (d === far && key(p) > key(t[at]))) { far = d; at = i; } });
    return { size, arcs: [arc(t.slice(0, at + 1)), arc([...t.slice(at), t[0]])] };
  }
  return { size, arcs: cuts.map((a, i) => { const b = cuts[(i + 1) % cuts.length]; return arc(b > a ? r.slice(a, b + 1) : [...r.slice(a), ...r.slice(0, b + 1)]); }) };
});
const lakes = read("ne_10m_lakes").flatMap((f) => parts(f.geometry).flat().map((r) => { const l = line(r); return { p: l, size: area(l), rank: f.properties.scalerank ?? 9 }; })).filter((l) => l.p.length > 3);
const states = read("ne_10m_admin_1_states_provinces_lines").flatMap((f) => parts(f.geometry).flat().map((l) => ({ p: line(l), zoom: f.properties.MIN_ZOOM ?? f.properties.min_zoom ?? 5 }))).filter((l) => l.p.length > 1);

// ---- writing
class Out {
  bytes = [];
  n(v) { while (v > 127) { this.bytes.push((v % 128) | 128); v = Math.floor(v / 128); } this.bytes.push(v); }
  z(v) { this.n(v < 0 ? -v * 2 - 1 : v * 2); }
  points(p, unit) {
    const q = []; for (const [x, y] of p) { const a = Math.round(x / unit), b = Math.round(y / unit), l = q.at(-1); if (!l || l[0] !== a || l[1] !== b) q.push([a, b]); }
    if (q.length === 1) q.push(q[0]);
    this.n(q.length); let x = 0, y = 0;
    for (const [a, b] of q) { this.z(a - x); this.z(b - y); x = a; y = b; }
    return q.length;
  }
}
function write(name, { unit, tol, least, lake, state }) {
  const o = new Out(), used = new Map(), order = [];
  let points = 0;
  const kept = countries.map((c) => {
    const big = Math.max(...c.rings.map((r) => r.size));
    // small islands go in the coarse one, but never all of a country
    return { ...c, rings: c.rings.filter((r) => r.size >= least || r.size === big).map((r) => r.arcs.map((a) => { const n = a < 0 ? ~a : a; if (!used.has(n)) { used.set(n, order.length); order.push(n); } const k = used.get(n); return a < 0 ? ~k : k; })) };
  });
  o.n(unit);
  o.n(order.length);
  for (const n of order) { o.n(arcs[n].uses > 1 ? 1 : 0); points += o.points(simpler(arcs[n].p, tol), unit); }
  o.n(kept.length);
  for (const c of kept) {
    const name8 = Buffer.from(c.name, "utf8");
    o.n(c.code ? c.code.charCodeAt(0) : 0); o.n(c.code ? c.code.charCodeAt(1) : 0);
    o.n(name8.length); o.bytes.push(...name8);
    o.n(Math.round(c.at[0] / unit)); o.n(Math.round(c.at[1] / unit)); o.n(Math.round((c.zoom ?? 5) * 10));
    o.n(c.rings.length);
    for (const r of c.rings) { o.n(r.length); for (const a of r) o.z(a); }
  }
  const ls = lakes.filter((l) => l.size >= lake), ss = state === undefined ? [] : states.filter((s) => s.zoom <= state);
  o.n(ls.length); for (const l of ls) points += o.points(simpler(l.p, tol), unit);
  o.n(ss.length); for (const s of ss) points += o.points(simpler(s.p, tol), unit);
  const b = Buffer.from(o.bytes);
  writeFileSync(join(to, name), b);
  console.log(name, `${kept.length} countries, ${order.length} arcs (${order.filter((n) => arcs[n].uses > 1).length} borders), ${ls.length} lakes, ${ss.length} lines within countries, ${points} points, ${Math.round(b.length / 1024)} KB (${Math.round(gzipSync(b).length / 1024)} KB packed)`);
}
write("world-far.bin", { unit: 32, tol: 330, least: 400_000, lake: 4_000_000 });
write("world-mid.bin", { unit: 8, tol: 90, least: 25_000, lake: 250_000, state: 5 });
write("world-near.bin", { unit: 4, tol: 12, least: 0, lake: 1_500, state: 9 });
