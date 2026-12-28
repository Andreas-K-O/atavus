// A small made-up family to look around in. Nobody in it is real.

import { parseDateInput } from "./date-input";
import { emptyTree, type EventType, type Id, type Sex, type Tree } from "./tree";

// id, given name, surname, sex, born, where, died, where, occupation
const PEOPLE: [Id, string, string, Sex, string, string, string?, string?, string?][] = [
  ["p1", "Edmund", "Hartwell", "M", "3 Feb 1868", "whitby", "19 Nov 1941", "york", "Shipbuilder"],
  ["p2", "Clara", "Penrose", "F", "about 1871", "truro", "7 Jan 1950", "york"],
  ["p3", "Émile", "Laurier", "M", "22 Aug 1870", "lyon", "4 Oct 1932", "lyon", "Baker"],
  ["p4", "Odette", "Marchand", "F", "11 May 1874", "annecy", "1948", "lyon"],
  ["p5", "Arthur", "Hartwell", "M", "14 Jun 1896", "whitby", "2 Mar 1975", "york", "Teacher"],
  ["p6", "Beatrice", "Hartwell", "F", "30 Sep 1899", "york", "12 Dec 1988", "york", "Botanist"],
  ["p7", "Frederick", "Hartwell", "M", "8 Apr 1902", "york", "15 Apr 1902", "york"],
  ["p8", "Hélène", "Laurier", "F", "17 Mar 1901", "lyon", "28 Jul 1990", "york", "Seamstress"],
  ["p9", "Marcel", "Laurier", "M", "5 Dec 1904", "lyon", "1967", "annecy", "Baker"],
  ["p10", "Samuel", "Whitlock", "M", "1893", "bristol", "between 1960 and 1965", "bristol"],
  ["p11", "Rose", "Hartwell", "F", "9 Jan 1926", "york", "3 Jun 2011", "bristol", "Nurse"],
  ["p12", "Julian", "Hartwell", "M", "21 Oct 1929", "york", "16 Feb 2004", "lyon", "Engineer"],
  ["p13", "Vera", "Hartwell", "F", "21 Oct 1929", "york", "1 Sep 2015", "york"],
  ["p14", "Ingrid", "Falk", "F", "6 May 1933", "bristol", "24 Aug 2019", "lyon", "Translator"],
  ["p15", "Thomas", "Averill", "M", "13 Jul 1922", "bristol", "30 Nov 1999", "bristol", "Carpenter"],
  ["p16", "Nora", "Hartwell", "F", "2 Apr 1961", "lyon", undefined, undefined, "Architect"],
  ["p17", "Philip", "Hartwell", "M", "18 Aug 1964", "lyon"],
  ["p18", "David", "Averill", "M", "27 Feb 1952", "bristol"],
  ["p19", "Leo", "Castell", "M", "10 Nov 1959", "annecy"],
  ["p20", "Maya", "Castell", "F", "25 Jan 1990", "lyon"],
  ["p21", "Simon", "Castell", "M", "12 Sep 1993", "lyon"],
];
// parents, married, where, children
const FAMILIES: [Id, Id, string, string, Id[]][] = [
  ["p1", "p2", "16 May 1895", "whitby", ["p5", "p6", "p7"]],
  ["p3", "p4", "3 Jun 1899", "lyon", ["p8", "p9"]],
  ["p5", "p8", "29 Dec 1924", "lyon", ["p11", "p12", "p13"]],
  ["p10", "p6", "1931", "york", []],
  ["p15", "p11", "4 Aug 1949", "bristol", ["p18"]],
  ["p12", "p14", "10 Sep 1958", "lyon", ["p16", "p17"]],
  ["p19", "p16", "20 Jun 1987", "annecy", ["p20", "p21"]],
];
const PLACES: [Id, string, string, number?, number?, Id?][] = [
  ["en", "England", "Country"], ["fr", "France", "Country"],
  ["whitby", "Whitby", "Town", 54.486, -0.613, "en"], ["york", "York", "City", 53.96, -1.08, "en"], ["truro", "Truro", "City", 50.263, -5.051, "en"], ["bristol", "Bristol", "City", 51.455, -2.587, "en"],
  ["lyon", "Lyon", "City", 45.76, 4.84, "fr"], ["annecy", "Annecy", "City", 45.899, 6.129, "fr"],
];

export function exampleTree(): Tree {
  const t = emptyTree("Example family"), rest = () => ({ noteIds: [] as Id[], citationIds: [] as Id[], mediaRefs: [] });
  for (const [id, name, type, lat, long, within] of PLACES) t.places.set(id, { id, name, type, enclosedBy: within ? [{ placeId: within }] : [], ...(lat !== undefined && { lat, long }), ...rest() });
  let n = 0;
  const event = (type: EventType, date?: string, placeId?: Id, description?: string) => {
    const id = `e${++n}`;
    t.events.set(id, { id, type, ...(date && { date: parseDateInput(date).value }), ...(placeId && { placeId }), ...(description && { description }), ...rest() });
    return { eventId: id, role: "primary" as const };
  };
  for (const [id, given, surname, sex, born, where, died, diedAt, work] of PEOPLE) {
    t.persons.set(id, { id, sex, names: [{ given, surnames: [{ name: surname }] }], ...rest(),
      eventRefs: [event("birth", born, where), ...(work ? [event("occupation", undefined, undefined, work)] : []), ...(died ? [event("death", died, diedAt)] : [])] });
  }
  FAMILIES.forEach(([a, b, date, where, children], i) => t.families.set(`f${i}`, { id: `f${i}`, type: "married", fatherId: a, motherId: b, children: children.map((personId) => ({ personId })), eventRefs: [event("marriage", date, where)], ...rest() }));
  t.notes.set("n1", { id: "n1", type: "general", text: "This family is made up. Change anything you like: nothing here is real, and every change can be undone.", format: "plain" } as never);
  t.persons.get("p16")!.noteIds.push("n1");
  t.meta.homePersonId = "p20";
  return t;
}
