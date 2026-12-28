// A chart as it leaves the house: only the people on it, with details of some
// left out, and no trace of the tree's own ids.

import { t, displayName, emptyGraph, type FamilyGraph } from "@atavus/model";
import type { ChartData } from "./chart";
import { FAN_COLOURS } from "./fan";
import { closedTime } from "./timeline";

/** What a chart file (PDF or web page) shows of the people in `hide`: names without dates, places and photos, or not even names. */
export interface Withhold { hide: ReadonlySet<string>; names: boolean }

/** Copies of the chart and its people without what is withheld. Ids become plain numbers. */
export function shared(chart: ChartData, g: FamilyGraph, { hide, names }: Withhold): { chart: ChartData; graph: FamilyGraph; /** New id → the tree's own. */ was: Map<string, string> } {
  const no = new Map(chart.ids.map((id, i) => [id, String(i)])), graph = emptyGraph(), here = (ids: string[]) => ids.flatMap((id) => no.get(id) ?? []);
  const fams = new Map<string, string>(), fam = (ids: string[]) => ids.flatMap((id) => { const f = g.families.get(id); if (!f) return []; if (!fams.has(id)) fams.set(id, `f${fams.size}`); return fams.get(id)!; });
  for (const old of chart.ids) {
    const p = g.persons.get(old), id = no.get(old)!;
    if (!p) continue;
    const less = hide.has(old);
    graph.persons.set(id, {
      id, sex: p.sex, deceased: p.deceased, childOf: fam(p.childOf), partnerIn: fam(p.partnerIn),
      given: less && !names ? t("Living") : p.given, surname: less && !names ? "" : p.surname, birth: less ? "" : p.birth, death: less ? "" : p.death,
      ...(p.photo && !less && { photo: "1" }),
    });
  }
  for (const [old, id] of fams) { const f = g.families.get(old)!; graph.families.set(id, { id, partners: here(f.partners), children: here(f.children) }); }
  const out: ChartData = { ...chart, ids: chart.ids.map((id) => no.get(id)!), around: no.get(chart.around) ?? "" };
  if (chart.time) {
    // where a bar is tells the dates: those withheld have none, and the rest is placed anew
    const { time, size } = closedTime(chart.time, (i) => hide.has(chart.ids[i]!), hide);
    Object.assign(out, size, { time });
  }
  if (chart.fan) {
    // the colours and their key would give away where someone was born, or their name
    const f = chart.fan, cells = [...f.cells], hidden = (i: number) => hide.has(chart.ids[cells[i]!]!);
    let legend = f.legend;
    if (f.by === FAN_COLOURS.born) {
      for (let i = 0; i < cells.length; i += 4) if (hidden(i)) cells[i + 3] = 0;
      const used = new Set(cells.filter((_, i) => i % 4 === 3));
      legend = legend.filter((l) => used.has(l.colour));
      if (used.has(0) && !legend.some((l) => !l.colour)) legend = [...legend, { colour: 0, label: t("Not known") }];
    } else if (f.by === FAN_COLOURS.known) {
      for (let i = 0; i < cells.length; i += 4) if (hidden(i)) cells[i + 3] = 0;
    } else if (f.by === FAN_COLOURS.lines) {
      legend = legend.map((l) => { const i = cells.findIndex((_, k) => k % 4 === 0 && cells[k + 1] === 2 && cells[k + 2] === l.colour - 1), p = graph.persons.get(out.ids[cells[i]!]!); return p ? { ...l, label: displayName(p) } : l; });
    }
    out.fan = { ...f, cells, legend };
  }
  return { chart: out, graph, was: new Map([...no].map(([old, id]) => [id, old])) };
}
