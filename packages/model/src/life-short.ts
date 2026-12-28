// A life in a few lines: born, married, children, work, lived, died. Worked out
// from the profile, so it shows no more than the profile itself does.

import type { PersonRef, Profile, ProfileEvent } from "./profile";
import { msg, say, t, tn, type Marked } from "./words";

export interface LifeLine {
  kind: "born" | "partner" | "children" | "work" | "lived" | "died";
  label: string;
  /** Said first: an occupation, a cause of death. */
  text?: string;
  date?: string;
  place?: string;
  age?: string;
  /** The parents, the partner or the children. */
  people: PersonRef[];
  cites: number[];
  /** The fact behind the line, to edit it. */
  event?: ProfileEvent;
}

const BORN = ["birth", "christening", "baptism"], DIED = ["death", "burial", "cremation"], HOMES = ["residence", "census"];
const VERBS: Record<string, Marked> = { birth: msg("Born"), christening: msg("Christened"), baptism: msg("Baptised"), death: msg("Died"), burial: msg("Buried"), cremation: msg("Cremated") };
const years = (es: ProfileEvent[]) => {
  const ys = es.flatMap((e) => /\b\d{3,4}\b/.exec(e.date)?.[0] ?? []);
  return ys.length ? (ys[0] === ys.at(-1) ? ys[0]! : `${ys[0]}–${ys.at(-1)}`) : "";
};
/** The same text once, with the years it was said of: "Farmer 1865–1890". */
function gathered(es: ProfileEvent[], textOf: (e: ProfileEvent) => string | undefined): string {
  const by = new Map<string, ProfileEvent[]>();
  for (const e of es) { const x = textOf(e)?.trim(); if (x) by.set(x, [...(by.get(x) ?? []), e]); }
  return [...by].map(([x, l]) => [x, years(l)].filter(Boolean).join(" ")).join(" · ");
}

export function lifeInShort(p: Profile): LifeLine[] {
  const own = p.events.filter((e) => e.kind === "own" && !e.role), out: LifeLine[] = [];
  const first = (types: string[]) => { for (const type of types) { const e = own.find((x) => x.type === type); if (e) return e; } return undefined; };
  const line = (e: ProfileEvent, more: Partial<LifeLine> & Pick<LifeLine, "kind" | "label">): LifeLine =>
    ({ date: e.date || undefined, place: e.place, age: e.age, people: [], cites: e.cites, event: e, ...more });

  const born = first(BORN), parents = p.parents[0], from = [parents?.father, parents?.mother].filter((x): x is PersonRef => !!x);
  if (born) out.push(line(born, { kind: "born", label: say(VERBS[born.type]!), people: from, age: undefined }));
  else if (from.length) out.push({ kind: "born", label: t("Born"), people: from, cites: [] });

  for (const f of p.families) {
    const wed = p.events.find((e) => e.kind === "family" && e.type === "marriage" && e.edit?.owner.id === f.familyId);
    const people = f.partner ? [f.partner] : [];
    if (wed) out.push(line(wed, { kind: "partner", label: t("Married"), people }));
    else if (f.partner) out.push({ kind: "partner", label: f.type ?? t("Partner"), people, cites: [] });
    if (f.children.length) out.push({ kind: "children", label: f.children.length > 1 ? tn(f.children.length, "{n} child", "{n} children") : t("Child"), people: f.children, cites: [] });
  }

  const jobs = own.filter((e) => e.type === "occupation"), homes = own.filter((e) => HOMES.includes(e.type) && e.place);
  const cites = (es: ProfileEvent[]) => [...new Set(es.flatMap((e) => e.cites))].sort((a, b) => a - b);
  const work = gathered(jobs, (e) => e.description), lived = gathered(homes, (e) => e.place);
  if (work) out.push({ kind: "work", label: t("Work"), text: work, people: [], cites: cites(jobs) });
  if (lived) out.push({ kind: "lived", label: t("Lived in"), text: lived, people: [], cites: cites(homes) });

  const died = first(DIED);
  if (died) out.push(line(died, { kind: "died", label: say(VERBS[died.type]!), text: died.cause, age: p.stats.age ?? died.age }));
  return out;
}
