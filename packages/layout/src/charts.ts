// Every kind of chart there is. A new chart is one more entry here: the menu,
// the chart page with its choices, the server and the PDF all go by this list.

import { tn, msg, type Marked } from "@atavus/model";
import type { FamilyGraph, Life } from "@atavus/model";
import { makeChart, type ChartData } from "./chart";
import { FAN_COLOURS, fanChart } from "./fan";
import { shownChart, type Opened } from "./shown";
import { personChart } from "./person-chart";
import { TIME_WHO, timelineChart, type HistorySet } from "./timeline";

/** Something the reader can choose. Every value is a number; for a yes or no 1 or 0. */
export interface ChartOption {
  id: string;
  label: Marked;
  /** Leave out for a yes or no. over: only offered when the tree has more people than this. */
  choices?: { value: number; label: Marked | (() => string); over?: number }[];
  start: number;
  /** Only offered with these choices made. */
  when?(v: ChartValues): boolean;
}
export type ChartValues = Record<string, number>;
/** What a chart may need to know beyond who is related to whom. */
export interface ChartFacts { /** The birthplace and the places it lies in, smallest first. */ born(id: string): string[]; life(id: string): Life; /** Whom the user picked, for a kind that takes picked people. */ picked?: readonly string[]; /** What is open on the screen. */ open?: Opened; history: { sets: HistorySet[]; always: ReadonlySet<string> } }
export interface ChartKind {
  /** In the address of the chart and in the menu; stays the same for good. */
  id: string;
  /** Marked with msg(), as the hint is: show them with say(). */ label: Marked;
  hint: Marked;
  /** About one person, who can be chosen; otherwise around the home person. */
  person: boolean;
  /** Takes long enough on a big tree to need a thread of its own. */
  slow?: boolean;
  /** Shows dates or places in its colours, so it is made again after any change, not only when the family changes. */
  facts?: boolean;
  /** With these choices it is about people picked one by one. */
  picks?(v: ChartValues): boolean;
  /** Shows what happened in the world. */
  history?: true;
  options: ChartOption[];
  make(g: FamilyGraph, person: string, v: ChartValues, facts?: ChartFacts): ChartData;
}

const ALL = 99;
const gens = (v: number) => (v >= ALL ? Infinity : v);
const generations = (id: string, label: Marked, start: number, from: number, to: number): ChartOption => ({
  id, label, start, choices: [...Array.from({ length: to - from + 1 }, (_, i) => ({ value: from + i, label: () => tn(from + i, "{n} generation", "{n} generations") })), { value: ALL, label: msg("All generations") }],
});
const direction = (start: number): ChartOption => ({ id: "sideways", label: msg("Direction"), start, choices: [{ value: 0, label: msg("Upright") }, { value: 1, label: msg("Sideways") }] });
const partners: ChartOption = { id: "partners", label: msg("Partners"), start: 1 };

export const CHARTS: ChartKind[] = [
  {
    id: "chart", label: msg("The whole tree"), hint: msg("Everyone on one big chart to zoom around in"), person: false, slow: true,
    options: [{ id: "people", label: msg("Who is on the chart"), start: 0, choices: [{ value: 0, label: msg("Everyone") }, ...[100, 300, 1000, 3000].map((n) => ({ value: n, label: () => tn(n, "The {n} closest to home", "The {n} closest to home"), over: n }))] }],
    make: (g, person, v) => makeChart(g, person, v.people),
  },
  {
    id: "pedigree", label: msg("Pedigree chart"), hint: msg("The ancestors of one person"), person: true,
    options: [generations("up", msg("Generations"), 4, 2, 12), direction(1)],
    make: (g, person, v) => personChart(g, person, { up: gens(v.up!), down: 0, sideways: !!v.sideways, partners: false, onward: !!v.sideways }),
  },
  {
    id: "descendant-chart", label: msg("Descendant chart"), hint: msg("Everyone descended from one person"), person: true,
    options: [generations("down", msg("Generations"), 4, 1, 10), direction(0), partners],
    make: (g, person, v) => personChart(g, person, { up: 0, down: gens(v.down!), sideways: !!v.sideways, partners: !!v.partners }),
  },
  {
    id: "hourglass", label: msg("Hourglass chart"), hint: msg("Ancestors above one person, descendants below"), person: true,
    options: [generations("up", msg("Up"), 4, 1, 10), generations("down", msg("Down"), 3, 1, 10), direction(0), partners],
    make: (g, person, v) => personChart(g, person, { up: gens(v.up!), down: gens(v.down!), sideways: !!v.sideways, partners: !!v.partners }),
  },
  {
    id: "fan", label: msg("Fan chart"), hint: msg("Ancestors in rings around one person"), person: true, facts: true,
    options: [
      { id: "up", label: msg("Generations"), start: 5, choices: [2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ value: n, label: () => tn(n, "{n} generation", "{n} generations") })) },
      { id: "span", label: msg("Shape"), start: 180, choices: [{ value: 180, label: msg("Half circle") }, { value: 270, label: msg("Three quarters") }, { value: 360, label: msg("Full circle") }] },
      { id: "by", label: msg("Colours"), start: FAN_COLOURS.sex, choices: [
        { value: FAN_COLOURS.sex, label: msg("Colour by sex") }, { value: FAN_COLOURS.lines, label: msg("Colour by grandparent") },
        { value: FAN_COLOURS.born, label: msg("Colour by birthplace") }, { value: FAN_COLOURS.known, label: msg("Colour by known dates") }] },
    ],
    make: (g, person, v, facts) => fanChart(g, person, { up: v.up!, span: v.span!, by: v.by!, born: facts?.born }),
  },
  {
    id: "timeline", label: msg("Timeline"), hint: msg("Lives side by side on a line of years, with history"), person: true, facts: true, history: true, picks: (v) => v.who === TIME_WHO.picked,
    options: [
      { id: "who", label: msg("Whose lives"), start: TIME_WHO.family, choices: [{ value: TIME_WHO.family, label: msg("The family") }, { value: TIME_WHO.up, label: msg("Ancestors") }, { value: TIME_WHO.down, label: msg("Descendants") }, { value: TIME_WHO.picked, label: msg("People I pick") }] },
      { id: "generations", label: msg("Generations"), start: 4, choices: [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15].map((n) => ({ value: n, label: () => tn(n, "{n} generation", "{n} generations") })), when: (v) => v.who === TIME_WHO.up || v.who === TIME_WHO.down },
      { id: "partners", label: msg("Partners"), start: 1, when: (v) => v.who === TIME_WHO.down },
      { id: "history", label: msg("History", "what happened in the world"), start: 1 },
    ],
    make: (g, person, v, facts) => timelineChart(g, person, { who: v.who!, generations: v.generations!, partners: !!v.partners, picked: facts?.picked, life: facts?.life, history: v.history ? facts?.history : undefined }),
  },
];

/** The tree as it is open on the screen. Not in the menu: it is what "Print…" by the tree makes. */
export const SHOWN: ChartKind = {
  id: "shown", label: msg("Family tree"), hint: msg("The tree as it is open on the screen"), person: true, options: [],
  make: (g, person, _v, facts) => shownChart(g, person, facts?.open),
};

export const chartKind = (id: string) => (id === SHOWN.id ? SHOWN : CHARTS.find((k) => k.id === id));
/** The choices as asked for; what is missing or not on offer becomes the usual value. */
export function readValues(k: ChartKind, asked: Record<string, unknown>): ChartValues {
  return Object.fromEntries(k.options.map((o) => {
    const v = asked[o.id] === undefined ? NaN : Number(asked[o.id]);
    return [o.id, (o.choices?.map((c) => c.value) ?? [0, 1]).includes(v) ? v : o.start];
  }));
}
