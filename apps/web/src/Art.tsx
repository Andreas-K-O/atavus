// A small drawing of every list, chart and report, for the Lists & charts page:
// 60 by 44, in the theme's colours (.art in app.css).

const box = (x: number, y: number, w: number, h: number, c = "n") => `<rect class="a${c}" x="${x}" y="${y}" width="${w}" height="${h}" rx="1.5"/>`, ln = (d: string) => `<path d="${d}"/>`, txt = (x: number, y: number, w: number) => `<path class="at" d="M${x} ${y}h${w}"/>`, sheet = (s: string) => `<rect class="ap" x="13" y="2" width="34" height="40" rx="2"/>${s}`;
const ring = (r0: number, r1: number, n: number) => Array.from({ length: n }, (_, i) => { const a = Math.PI + (Math.PI * i) / n, b = Math.PI + (Math.PI * (i + 1)) / n, q = (r: number, a: number) => `${(30 + r * Math.cos(a)).toFixed(1)} ${(37 + r * Math.sin(a)).toFixed(1)}`; return `<path class="a${i % 2 ? "f" : "m"}" d="M${q(r0, a)}L${q(r1, a)}A${r1} ${r1} 0 0 1 ${q(r1, b)}L${q(r0, b)}A${r0} ${r0} 0 0 0 ${q(r0, a)}"/>`; }).join("");
const ART: Record<string, string> = {
  people: [0,1,2].map((i) => box(8, 5 + i * 12, 9, 9, i % 2 ? "f" : "m") + txt(21, 8 + i * 12, 28) + txt(21, 12 + i * 12, 16)).join(""),
  families: ln("M25 13H35M30 13V27M17 27H43M17 27V31M43 27V31") + box(9, 7, 16, 11, "m") + box(35, 7, 16, 11, "f") + box(10, 30, 14, 9, "f") + box(36, 30, 14, 9, "m"),
  events: [0,1,2].map((i) => `<circle class="as" cx="12" cy="${9 + i * 13}" r="3"/>` + txt(20, 7 + i * 13, 12) + txt(20, 12 + i * 13, 28)).join("") + ln("M12 12V19M12 25V32"),
  places: ln("M12 9V35M12 19H20M12 35H20") + txt(8, 7, 24) + txt(23, 19, 26) + txt(23, 35, 20) + ln("M26 21V27H32") + txt(35, 27, 14),
  sources: `<rect class="ap" x="10" y="6" width="18" height="32" rx="1.5"/><rect class="ap" x="32" y="6" width="18" height="32" rx="1.5"/>` + [12,17,22].map((y) => txt(13, y, 12) + txt(35, y, 12)).join("") + box(35, 28, 8, 5, "s"),
  media: box(8, 5, 20, 15, "m") + box(32, 5, 20, 15, "f") + box(8, 24, 20, 15, "f") + box(32, 24, 20, 15, "m") + ln("M10 18L16 11L20 15L23 13L27 18"),
  notes: `<path class="ap" d="M12 4H42L48 10V40H12Z"/>` + [13,19,25,31].map((y, i) => txt(17, y, [20, 26, 22, 14][i]!)).join(""),
  todos: [0,1,2].map((i) => box(9, 5 + i * 12, 9, 9) + txt(23, 10 + i * 12, [26, 20, 24][i]!)).join("") + ln("M11 9L13 11L17 6M11 21L13 23L17 18"),
  suggestions: `<path class="as" d="M8 7H44V29H24L15 37V29H8Z"/>` + txt(14, 15, 24) + txt(14, 21, 16),
  worth: [[10, 6, "m"], [30, 6, "f"], [10, 24, "f"]].map(([x, y, c]) => box(x as number, y as number, 14, 12, c as string)).join("") + `<circle class="as" cx="38" cy="28" r="8"/>` + ln("M44 34L51 41"),
  chart: ln("M30 6V12M14 12H46M14 12V18M30 12V18M46 12V18M8 24H20M8 24V30M20 24V30M14 21V24M40 24H52M40 24V30M52 24V30M46 21V24") + box(26, 3, 8, 5) + [10,26,42].map((x, i) => box(x, 17, 8, 5, i % 2 ? "f" : "m")).join("") + [4,16,36,48].map((x, i) => box(x, 30, 8, 5, i % 2 ? "m" : "f")).join("") + [26].map((x) => box(x, 30, 8, 5, "m")).join("") + ln("M30 22V30"),
  pedigree: ln("M17 22H22M22 12V32M22 12H25M22 32H25M38 12H42M42 7V17M42 7H45M42 17H45M38 32H42M42 27V37M42 27H45M42 37H45") + box(4, 18, 13, 8) + box(25, 8, 13, 8, "m") + box(25, 28, 13, 8, "f") + [4,14,24,34].map((y, i) => box(45, y, 12, 6, i % 2 ? "f" : "m")).join(""),
  "descendant-chart": ln("M30 11V16M12 16H48M12 16V20M30 16V20M48 16V20M12 27V31M5 31H19M5 31V33M19 31V33M48 27V31M41 31H55M41 31V33M55 31V33") + box(23, 4, 14, 8) + box(6, 20, 12, 7, "f") + box(24, 20, 12, 7, "m") + box(42, 20, 12, 7, "f") + [1,15,37,51].map((x, i) => box(x, 33, 8, 6, i % 2 ? "f" : "m")).join(""),
  hourglass: ln("M12 9L24 20M48 9L36 20M24 26L12 35M30 26V35M36 26L48 35") + box(6, 4, 13, 7, "m") + box(41, 4, 13, 7, "f") + box(23, 18, 14, 8) + box(6, 33, 13, 7, "f") + box(24, 33, 13, 7, "m") + box(41, 33, 13, 7, "f"),
  fan: ring(9, 17, 2) + ring(17, 25, 4) + ring(25, 33, 8) + `<path class="an" d="M22 37A8 8 0 0 1 38 37Z"/>`,
  timeline: ln("M6 38H54M14 38V41M30 38V41M46 38V41") + box(7, 6, 26, 5, "m") + box(15, 14, 28, 5, "f") + box(27, 22, 20, 5, "m") + box(37, 30, 16, 5, "f"),
  map: `<path class="ap" d="M6 9L22 4L38 9L54 4V35L38 40L22 35L6 40Z"/>` + ln("M22 4V35M38 9V40M14 28Q24 16 32 24T46 16") + ([[14, 28], [32, 24], [46, 16]] as const).map(([x, y]) => `<circle class="as" cx="${x}" cy="${y}" r="3"/>`).join(""),
  relationship: ln("M30 9L14 21M30 9L46 21M14 21V35M46 21V35") + box(24, 4, 12, 8) + box(8, 18, 12, 7, "m") + box(40, 18, 12, 7, "f") + box(8, 32, 12, 7, "s") + box(40, 32, 12, 7, "s"),
  "person-report": sheet(box(17, 6, 9, 10, "m") + txt(29, 8, 13) + txt(29, 13, 9) + [21,26,31,36].map((y, i) => txt(17, y, [26, 22, 25, 14][i]!)).join("")),
  "family-sheet": sheet(box(17, 6, 12, 8, "m") + box(31, 6, 12, 8, "f") + [20,26,32,37].map((y) => ln(`M17 ${y}H43`)).join("") + ln("M26 20V37")),
  "ancestor-report": sheet([0,1,2,3,4,5].map((i) => txt(17 + (i % 3) * 3, 8 + i * 6, 3) + txt(22 + (i % 3) * 3, 8 + i * 6, 16)).join("")),
  "descendant-report": sheet([0,1,2,2,1,2].map((d, i) => txt(17 + d * 4, 8 + i * 6, 3) + txt(22 + d * 4, 8 + i * 6, 12)).join("")),
  calendar: `<rect class="ap" x="9" y="5" width="42" height="35" rx="2"/>` + ln("M9 13H51M19.5 13V40M30 13V40M40.5 13V40M9 22H51M9 31H51") + box(21, 15, 7, 5, "f") + box(42, 24, 7, 5, "m") + box(11, 33, 7, 5, "s"),
  statistics: ln("M8 5V39H54") + ([[13, 14], [21, 22], [29, 28], [37, 18], [45, 9]] as const).map(([x, h], i) => box(x, 39 - h, 6, h, i % 2 ? "f" : "m")).join(""),
  book: `<path class="ap" d="M30 9Q20 4 7 7V36Q20 33 30 38Q40 33 53 36V7Q40 4 30 9Z"/>` + ln("M30 9V38") + [15,20,25].map((y) => txt(12, y, 13)).join("") + box(35, 14, 13, 12, "f") };

export const Art = ({ of }: { of: string }) => <svg className="art" viewBox="0 0 60 44" aria-hidden dangerouslySetInnerHTML={{ __html: ART[of] ?? "" }} />;
