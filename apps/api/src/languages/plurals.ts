// Which form of a number a language file means by its first, second and third.
// Its line "Plural-Forms" says so with a small sum, "n==1 ? 0 : n%10>=2 && … ? 1 : 2",
// and programs for translators don't all put them in the same order. It is
// worked out here, never run.

import { pluralForms } from "@atavus/model";

type Sum = (n: number) => number;
const OPS: Record<string, [strength: number, (a: number, b: number) => number]> = {
  "||": [1, (a, b) => Number(!!a || !!b)], "&&": [2, (a, b) => Number(!!a && !!b)], "==": [3, (a, b) => Number(a === b)], "!=": [3, (a, b) => Number(a !== b)],
  "<": [4, (a, b) => Number(a < b)], ">": [4, (a, b) => Number(a > b)], "<=": [4, (a, b) => Number(a <= b)], ">=": [4, (a, b) => Number(a >= b)],
  "+": [5, (a, b) => a + b], "-": [5, (a, b) => a - b], "*": [6, (a, b) => a * b], "/": [6, (a, b) => Math.trunc(a / b)], "%": [6, (a, b) => a % b],
};
function sum(text: string): Sum | undefined {
  const parts = text.match(/\d+|n|\|\||&&|[=!<>]=|[<>+\-*/%?:!()]|\S/g) ?? [];
  if (!parts.length || parts.length > 400) return undefined;
  let at = 0;
  const need = (x: string) => { if (parts[at++] !== x) throw new Error(x); };
  const one = (): Sum => {
    const p = parts[at++];
    if (p === "n") return (n) => n;
    if (p === "!") { const x = one(); return (n) => Number(!x(n)); }
    if (p === "(") { const x = choice(); need(")"); return x; }
    if (p && /^\d+$/.test(p)) { const v = Number(p); return () => v; }
    throw new Error(p);
  };
  const both = (least: number): Sum => {
    let a = one();
    for (let op = OPS[parts[at]!]; op && op[0] >= least; op = OPS[parts[at]!]) { at++; const x = a, b = both(op[0] + 1), [, f] = op; a = (n) => f(x(n), b(n)); }
    return a;
  };
  const choice = (): Sum => {
    const is = both(1);
    if (parts[at] !== "?") return is;
    at++;
    const yes = choice(); need(":"); const no = choice();
    return (n) => (is(n) ? yes(n) : no(n));
  };
  try { const x = choice(); return at === parts.length ? x : undefined; } catch { return undefined; }
}

/** How many forms a file has, and which it uses for a number; undefined when it doesn't say, or not in a way that can be read. */
export function saidForms(line: string | undefined): { count: number; of: Sum } | undefined {
  const m = /^\s*nplurals\s*=\s*(\d)\s*;\s*plural\s*=\s*([^;]+);?\s*$/.exec(line ?? ""), of = m && sum(m[2]!), count = Number(m?.[1]);
  if (!of || !count) return undefined;
  for (let n = 0; n <= 200; n++) { const i = of(n); if (!(Number.isInteger(i) && i >= 0 && i < count)) return undefined; }
  return { count, of };
}

/** The forms of a file in the order the program has them (pluralForms). */
export function inOrder(code: string, line: string | undefined): (to: string[]) => string[] {
  const said = saidForms(line), rules = new Intl.PluralRules(code);
  if (!said) return (to) => to;
  const from = pluralForms(code).map((form) => {
    const n = new Array<number>(said.count).fill(0);
    for (let i = 0; i <= 200; i++) if (rules.select(i) === form) n[said.of(i)]!++;
    return n.indexOf(Math.max(...n));
  });
  return (to) => from.map((i) => to[i] ?? to.at(-1)!);
}

// what the line says in most languages, the plainest first
const LINES = [
  "nplurals=1; plural=0;", "nplurals=2; plural=(n != 1);", "nplurals=2; plural=(n > 1);", "nplurals=2; plural=(n%10!=1 || n%100==11);",
  "nplurals=3; plural=(n==1 ? 0 : n>=2 && n<=4 ? 1 : 2);", "nplurals=3; plural=(n==1 ? 0 : n==2 ? 1 : 2);",
  "nplurals=3; plural=(n==1 ? 0 : n%10>=2 && n%10<=4 && (n%100<12 || n%100>14) ? 1 : 2);",
  "nplurals=3; plural=(n%10==1 && n%100!=11 ? 0 : n%10>=2 && n%10<=4 && (n%100<12 || n%100>14) ? 1 : 2);",
  "nplurals=3; plural=(n%10==1 && (n%100<11 || n%100>19) ? 0 : n%10>=2 && (n%100<11 || n%100>19) ? 1 : 2);",
  "nplurals=3; plural=(n==1 ? 0 : n==0 || (n%100>=1 && n%100<=19) ? 1 : 2);",
  "nplurals=3; plural=(n%10==0 || (n%100>=11 && n%100<=19) ? 0 : n%10==1 && n%100!=11 ? 1 : 2);",
  "nplurals=4; plural=(n%100==1 ? 0 : n%100==2 ? 1 : n%100==3 || n%100==4 ? 2 : 3);",
  "nplurals=4; plural=(n==1 || n==11 ? 0 : n==2 || n==12 ? 1 : n>2 && n<20 ? 2 : 3);",
  "nplurals=5; plural=(n==1 ? 0 : n==2 ? 1 : n>=3 && n<=6 ? 2 : n>=7 && n<=10 ? 3 : 4);",
  "nplurals=6; plural=(n==0 ? 0 : n==1 ? 1 : n==2 ? 2 : n%100>=3 && n%100<=10 ? 3 : n%100>=11 ? 4 : 5);",
  "nplurals=6; plural=(n==0 ? 0 : n==1 ? 1 : n==2 ? 2 : n==3 ? 3 : n==6 ? 4 : 5);",
];
/** The line for a language; undefined when none of these fits it. */
export function formsLine(code: string): string | undefined {
  const forms = pluralForms(code), rules = new Intl.PluralRules(code);
  return LINES.find((line) => { const s = saidForms(line)!; if (s.count !== forms.length) return false; for (let n = 0; n <= 200; n++) if (forms[s.of(n)] !== rules.select(n)) return false; return true; });
}
