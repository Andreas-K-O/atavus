// Synthetic family tree generator: made-up people only, safe to use in tests and
// demos. Produces GEDCOM text with the awkward cases a real tree has: several
// partners, adoptions, cousin marriages (pedigree collapse), big and empty
// families, people without dates.

export interface SyntheticOptions {
  persons?: number;
  seed?: number;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MALE = ["Ola", "Per", "Hans", "Lars", "Nils", "Anders", "Johan", "Ole", "Knut", "Erik", "Jon", "Peder", "Halvor", "Gunnar", "Arne", "Bjørn", "Tor", "Sverre", "Even", "Ivar", "Magnus", "Sigurd", "Henrik", "Jakob", "Martin"];
const FEMALE = ["Kari", "Anne", "Marit", "Ingrid", "Berit", "Guri", "Sigrid", "Ragnhild", "Astrid", "Maren", "Karen", "Elise", "Helga", "Liv", "Solveig", "Gunhild", "Inger", "Randi", "Tone", "Hilde", "Ida", "Nora", "Emma", "Sofie", "Thea"];
const SURNAMES = ["Haugen", "Bakken", "Lien", "Dahl", "Moen", "Berg", "Strand", "Lund", "Nygård", "Solberg", "Brekke", "Aas", "Myhre", "Rønning", "Vik", "Holm", "Eide", "Hagen", "Sæther", "Lie", "Foss", "Tveit", "Lunde", "Bråten", "Kvam", "Rud", "Ødegård", "Nes", "Skog", "Fjeld"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

interface SP { id: string; sex: "M" | "F"; given: string; surname: string; born: number; died?: number; famc: { fam: string; pedi?: string }[]; fams: string[]; datesKnown: number }
interface SF { id: string; husb: string; wife: string; married: number; chil: string[] }

export function syntheticGedcom(opts: SyntheticOptions = {}): string {
  const target = opts.persons ?? 16000;
  const r = rng(opts.seed ?? 42);
  const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)]!;
  const persons: SP[] = [];
  const fams: SF[] = [];
  let pid = 0, fid = 0;

  const person = (sex: "M" | "F", born: number, surname: string): SP => {
    const lifespan = 20 + Math.floor(r() * 70);
    const p: SP = {
      id: `I${++pid}`, sex, given: pick(sex === "M" ? MALE : FEMALE) + (r() < 0.2 ? ` ${pick(sex === "M" ? MALE : FEMALE)}` : ""),
      surname, born, famc: [], fams: [], datesKnown: born < 1750 ? r() : 0.5 + r(),
    };
    if (born + lifespan < 2026) p.died = born + lifespan;
    persons.push(p);
    return p;
  };
  const family = (h: SP, w: SP, married: number): SF => {
    const f: SF = { id: `F${++fid}`, husb: h.id, wife: w.id, married, chil: [] };
    h.fams.push(f.id); w.fams.push(f.id); fams.push(f);
    return f;
  };
  // An outsider who marries in, sometimes with a few generations of their own ancestors.
  const giveParents = (p: SP, depth: number) => {
    if (depth <= 0 || r() > 0.55) return;
    const fb = p.born - 22 - Math.floor(r() * 15);
    const father = person("M", fb, p.surname);
    const mother = person("F", fb + Math.floor(r() * 6) - 2, pick(SURNAMES));
    const f = family(father, mother, fb + 22);
    f.chil.push(p.id); p.famc.push({ fam: f.id });
    giveParents(father, depth - 1);
    giveParents(mother, depth - 1);
  };

  const queue: SP[] = [];
  for (let i = 0; i < 8; i++) {
    const born = 1640 + Math.floor(r() * 30);
    const sur = pick(SURNAMES);
    const h = person("M", born, sur);
    const w = person("F", born + 2, pick(SURNAMES));
    const f = family(h, w, born + 24);
    queue.push(h); // h starts the descent; children are added below
    (h as SP & { _fam?: SF })._fam = f;
  }

  const unmarried: SP[] = [];
  let qi = 0;
  while (qi < queue.length && persons.length < target) {
    const p = queue[qi++]!;
    let families: SF[] = [];
    const pre = (p as SP & { _fam?: SF })._fam;
    if (pre) families = [pre];
    else {
      if (p.died !== undefined && p.died - p.born < 18) continue;
      if (r() > 0.82) { unmarried.push(p); continue; }
      const marriages = r() < 0.09 ? 2 : 1;
      for (let m = 0; m < marriages; m++) {
        const year = p.born + 20 + Math.floor(r() * 12) + m * 14;
        if (year > 2024) break;
        let partner: SP | undefined;
        if (r() < 0.06) { // cousin or other relative from the pool: pedigree collapse
          // a relative from the same family line (same surname), but not a sibling
          const cand = unmarried.findIndex((u) => u.sex !== p.sex && u.surname === p.surname && Math.abs(u.born - p.born) < 8 && u.famc[0]?.fam !== p.famc[0]?.fam);
          if (cand >= 0) partner = unmarried.splice(cand, 1)[0];
        }
        if (!partner) {
          partner = person(p.sex === "M" ? "F" : "M", p.born + Math.floor(r() * 8) - 4, pick(SURNAMES));
          giveParents(partner, 3);
        }
        families.push(p.sex === "M" ? family(p, partner, year) : family(partner, p, year));
      }
    }
    for (const f of families) {
      const h = persons[Number(f.husb.slice(1)) - 1]!;
      const roll = r();
      const n = roll < 0.12 ? 0 : roll < 0.9 ? 1 + Math.floor(r() * 5) : 6 + Math.floor(r() * 7);
      for (let c = 0; c < n && persons.length < target; c++) {
        const born = f.married + 1 + c * 2 + Math.floor(r() * 2);
        if (born > 2025) break;
        const kid = person(r() < 0.5 ? "M" : "F", born, h.surname);
        const adopted = r() < 0.02;
        kid.famc.push(adopted ? { fam: f.id, pedi: "adopted" } : { fam: f.id });
        f.chil.push(kid.id);
        queue.push(kid);
      }
    }
  }

  const date = (year: number, known: number) => {
    if (known < 0.35) return undefined; // unknown date
    if (known < 0.55) return `ABT ${year}`;
    if (known < 0.75) return `${year}`;
    return `${1 + Math.floor(r() * 28)} ${pick(MONTHS)} ${year}`;
  };

  const out: string[] = ["0 HEAD", "1 SOUR ATAVUS-SYNTHETIC", "1 GEDC", "2 VERS 5.5.1", "2 FORM LINEAGE-LINKED", "1 CHAR UTF-8"];
  for (const p of persons) {
    out.push(`0 @${p.id}@ INDI`, `1 NAME ${p.given} /${p.surname}/`, `2 GIVN ${p.given}`, `2 SURN ${p.surname}`, `1 SEX ${p.sex}`);
    const b = date(p.born, p.datesKnown);
    if (b) out.push("1 BIRT", `2 DATE ${b}`);
    if (p.died !== undefined) {
      out.push("1 DEAT");
      const d = date(p.died, p.datesKnown);
      if (d) out.push(`2 DATE ${d}`);
    }
    for (const c of p.famc) { out.push(`1 FAMC @${c.fam}@`); if (c.pedi) out.push(`2 PEDI ${c.pedi}`); }
    for (const f of p.fams) out.push(`1 FAMS @${f}@`);
  }
  for (const f of fams) {
    out.push(`0 @${f.id}@ FAM`, `1 HUSB @${f.husb}@`, `1 WIFE @${f.wife}@`, "1 MARR", `2 DATE ${f.married}`);
    for (const c of f.chil) out.push(`1 CHIL @${c}@`);
  }
  out.push("0 TRLR");
  return out.join("\n") + "\n";
}
