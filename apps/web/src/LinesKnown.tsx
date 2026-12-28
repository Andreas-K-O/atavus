// What to look for › How complete is it?: the home person's ancestors,
// generation by generation, for everyone or the line of one grandparent. A
// number with something missing opens the list of who that is.

import { lower } from "./words";
import { tn, say, type Marked, t, msg } from "@atavus/model";
import { useState } from "react";
import type { AncestorLine, LinesKnown, WorthKind } from "@atavus/model";

const WHOSE: Record<AncestorLine, Marked> = { "": msg("All ancestors"), ff: msg("Father's father"), fm: msg("Father's mother"), mf: msg("Mother's father"), mm: msg("Mother's mother") };
/** Rows before "Show all": further back it is a few of thousands. */
const FIRST = 10;
/** With more places than this in a generation, how many people there are says more than how many places they fill. */
const PLACES = 10_000;

export function generation(n: number): string {
  if (n === 1) return t("Parents");
  if (n === 2) return t("Grandparents");
  return n === 3 ? t("Great-grandparents") : n === 4 ? t("Great-great-grandparents") : t("{n}× great-grandparents", { n: n - 2, less: n - 3, away: n });
}
export const lineWords = (line: AncestorLine, known?: LinesKnown) => {
  if (!line) return t("ancestors");
  const name = known?.lines.find((l) => l.line === line)?.name;
  return (name ? t("the line of {whose}, {name}", { whose: lower(say(WHOSE[line])), name }) : t("the line of {whose}", { whose: lower(say(WHOSE[line])) }));
};

const KINDS: [WorthKind, Marked][] = [["birth", msg("Date of birth")], ["place", msg("Place of birth")], ["death", msg("Date of death")], ["source", msg("A source")]];

export function LinesPage({ known, start, onLine, onList }: { known: LinesKnown; start: AncestorLine; onLine: (l: AncestorLine) => void; onList: (line: AncestorLine, gen: number, kind: WorthKind) => void }) {
  const [line, setLine] = useState(start), [all, setAll] = useState(false);
  if (!known.home) return <p className="muted">{t("Choose a home person first: this counts their ancestors. It is under Settings › Name, home and dates.")}</p>;
  const at = known.lines.find((l) => l.line === line) ?? known.lines[0]!, rows = all ? at.rows : at.rows.slice(0, FIRST);
  return (
    <div className="ck-cols">
      <nav className="ck-kinds" aria-label={t("Which line")}>
        <div>
          <span className="field-label">{t("Ancestors of {home}", { home: known.home })}</span>
          {known.lines.map((l) => (
            <button key={l.line} className={l.line === at.line ? "on" : ""} aria-current={l.line === at.line} onClick={() => { setLine(l.line); onLine(l.line); }}>
              <span>{say(WHOSE[l.line])}{l.line && <span className="muted small"><br />{l.name ?? t("Not known")}</span>}</span><span className="muted">{l.known.toLocaleString()}</span>
            </button>
          ))}
        </div>
      </nav>
      <section>
        {!at.rows.length ? <p className="muted">{at.line ? t("Nobody is known on this line yet.") : t("No ancestors are known yet.")}</p> : <>
          <div className="lk-wrap"><table className="lk">
            <thead><tr><th scope="col">{t("Generation")}</th><th scope="col">{t("Known")}</th>{KINDS.map(([k, label]) => <th key={k} scope="col">{say(label)}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => {
              const before = at.rows[i - 1], lost = before?.missing.parents ?? 0;
              const text = r.could <= PLACES ? t("{known} of {could}", { known: r.known, could: r.could }) : tn(r.different, "{n} person", "{n} people");
              return (
                <tr key={r.gen}>
                  <th scope="row">{generation(r.gen)}</th>
                  <td>{r.could <= PLACES && <progress max={r.could} value={r.known} aria-hidden="true" />}{r.known < r.could && lost ? <button className="link" title={t("Who in the generation after has a parent missing: {lost}", { lost })} onClick={() => onList(at.line, before!.gen, "parents")}>{text}</button> : text}</td>
                  {KINDS.map(([k]) => {
                    if (!r.people) return <td key={k} className="muted">–</td>;
                    const n = r.missing[k], have = t("{n} of {people}", { n: r.people - n, people: r.people });
                    return <td key={k}>{n ? <button className="link" title={t("Missing for {n}: see who", { n })} onClick={() => onList(at.line, r.gen, k)}>{have}</button> : <span title={t("Nothing missing")}>✓ {have}</span>}</td>;
                  })}
                </tr>
              );
            })}</tbody>
          </table></div>
          {at.rows.length > FIRST && <button className="link" onClick={() => setAll(!all)}>{all ? t("Show fewer") : t("Show all {n} generations", { n: at.rows.length })}</button>}
          <p className="muted small">{t("A number in colour shows who is missing something. Someone who is an ancestor in more than one way counts once for each place they fill under Known, and once elsewhere. People who may be living, and those without a first name, are not looked for.")}</p>
        </>}
      </section>
    </div>
  );
}
