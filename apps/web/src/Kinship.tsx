// Lists & charts › How are we related?: two people, every way they are
// related in words, and the chosen way drawn as a small chart. KinLine is the
// short form for the panel and the profile: what someone is to the home person.

import { useEffect, useMemo, useRef, useState } from "react";
import { listOf, tn, t, displayName, years, type FamilyGraph, type Kinship, type KinStep, type KinWay } from "@atavus/model";
import { api, errorText, onTreeChange } from "./api";
import { Avatar } from "./Avatar";
import { ToolPage } from "./Menus";
import { Dialog } from "./editors";
import { PersonPicker } from "./Relatives";

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const firstName = (graph: FamilyGraph, id: string) => { const p = graph.persons.get(id); return p ? p.given.trim().split(/\s+/)[0] || displayName(p) : ""; };

function useKinship(a?: string, b?: string) {
  const [got, setGot] = useState<{ key: string; kin: Kinship }>();
  const [error, setError] = useState<string>();
  const [version, setVersion] = useState(0);
  useEffect(() => onTreeChange(() => setVersion((v) => v + 1)), []);
  const key = `${a}|${b}|${version}`;
  useEffect(() => {
    setError(undefined);
    if (!a || !b || a === b) return;
    let live = true;
    api.kinship(a, b).then((kin) => live && setGot({ key, kin })).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [key, a, b]);
  return { kin: got?.key === key ? got.kin : undefined, error };
}

/** "Great-grandfather of Kari", as a link to the whole answer. Nothing when it is the home person or there is no way. */
export function KinLine({ graph, homeId, personId, onOpen }: { graph: FamilyGraph; homeId?: string; personId: string; onOpen: () => void }) {
  const { kin } = useKinship(homeId, personId);
  const w = kin?.ways[0];
  if (!w || !homeId) return null;
  // a long string of marriages says little in one line
  const far = w.steps.filter((s) => s.by === "partner").length > 2;
  const blood = w.kind === "marriage" ? kin.ways.find((x) => x.kind === "blood") : undefined;
  return (
    <button className="link kin-line" onClick={onOpen} title={t("How are they related?")}>
      {far ? t("Related to {name} through marriages", { name: firstName(graph, homeId) }) : t("{relative} of {name}", { relative: upper(w.words), name: firstName(graph, homeId) })}{blood && t(", and {words}", { words: blood.words })}
    </button>
  );
}

// ---------------------------------------------------------------- the page

export const KinshipPage = ({ onClose, ...props }: Parameters<typeof HowRelated>[0] & { onClose: () => void }) => (
  <ToolPage name="kin-page" label={t("How are we related?")} onClose={onClose}><HowRelated {...props} /></ToolPage>
);

/** Two people and every way they are related: on its own page, and on the profile of the second. */
export function HowRelated({ graph, homeId, startA, startB, onPerson, onReport }: { graph: FamilyGraph; homeId?: string; startA?: string; startB?: string; onPerson: (id: string) => void; /** The two of them as a report. */ onReport?: (a: string, b: string) => void }) {
  const [a, setA] = useState(startA ?? homeId);
  const [b, setB] = useState(startB !== (startA ?? homeId) ? startB : undefined);
  const [picking, setPicking] = useState<"a" | "b" | undefined>();
  const [at, setAt] = useState(0);
  const { kin, error } = useKinship(a, b);
  useEffect(() => setAt(0), [kin]);
  const have = (id?: string) => (id ? graph.persons.get(id) : undefined);
  const A = have(a), B = have(b);
  const way = kin?.ways[at] ?? kin?.ways[0];
  const side = (which: "a" | "b") => {
    const p = which === "a" ? A : B;
    return (
      <div className="kin-side">
        {p ? <button className="dp-person link" onClick={() => onPerson(p.id)}><Avatar person={p} size={44} /><span><strong>{displayName(p)}</strong><br /><span className="muted small">{years(p) || t("No dates")}</span></span></button> : <span className="muted">{t("No one chosen")}</span>}
        <button className={p ? "" : "primary"} onClick={() => setPicking(which)}>{p ? t("Change…") : t("Choose…")}</button>
      </div>
    );
  };
  return (
    <>
      <div className="kin-pair">
        {side("a")}
        <button className="kin-swap" disabled={!a && !b} onClick={() => { setA(b); setB(a); }} title={t("Swap the two")} aria-label={t("Swap the two")}>⇄</button>
        {side("b")}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!A || !B ? <p className="muted">{t("Choose two people to see how they are related.")}</p>
        : a === b ? <p className="muted">{t("That is the same person twice.")}</p>
        : !kin ? !error && <div className="spinner" />
        : !way ? <p className="kin-said">{t("There is no known way from {name} to {name2}: not by descent, and not through marriages.", { name: displayName(A), name2: displayName(B) })}</p> : (
          <>
            <div>
              <p className="kin-said">{t("{name} is {said}.", { name: displayName(B), said: way.said })}</p>
              {way.words !== way.back && <p className="muted">{t("{name} is {relative}.", { name: displayName(A), relative: way.saidBack })}</p>}
              <SharedLine way={way} graph={graph} />
              {onReport && <button className="kin-report" onClick={() => onReport(A.id, B.id)} title={t("The line between them, with everyone in it, to print or save")}>{t("Report…")}</button>}
            </div>
            {kin.ways.length > 1 && (
              <div>
                <h2>{kin.more ? t("Related in more than {n} ways", { n: kin.ways.length }) : t("Related in {n} ways", { n: kin.ways.length })}</h2>
                <ul className="kin-ways">
                  {kin.ways.map((w, i) => (
                    <li key={i}><button className={w === way ? "on" : ""} aria-pressed={w === way} onClick={() => setAt(i)}>
                      <strong>{upper(w.words)}</strong><span className="muted small">{through(w, graph)}</span>
                    </button></li>
                  ))}
                </ul>
                {kin.more && <p className="muted small">{t("The nearest ones are listed.")}</p>}
              </div>
            )}
            <KinChart way={way} graph={graph} onPerson={onPerson} />
          </>
        )}
      {picking && (
        <PickDialog graph={graph} title={picking === "a" ? t("Who?") : t("Related to whom?")} exclude={picking === "a" ? b : a} onClose={() => setPicking(undefined)}
          onPick={(id) => { (picking === "a" ? setA : setB)(id); setPicking(undefined); }} />
      )}
    </>
  );
}

function PickDialog({ graph, title, exclude, onPick, onClose }: { graph: FamilyGraph; title: string; exclude?: string; onPick: (id: string) => void; onClose: () => void }) {
  return <Dialog title={title} onClose={onClose} onSave={() => {}} readOnly><PersonPicker graph={graph} exclude={exclude} onPick={onPick} label={t("Find them by name")} /></Dialog>;
}

const nameOf = (graph: FamilyGraph, id: string) => { const p = graph.persons.get(id); return p ? displayName(p) : "?"; };
const topOf = (w: KinWay) => (w.up && w.up[0] && w.up[1] ? w.steps[w.up[0]] : undefined);
const couple = (s: KinStep, graph: FamilyGraph) => listOf([s.id, s.with].filter((x): x is string => !!x).map((id) => nameOf(graph, id)));
function through(w: KinWay, graph: FamilyGraph): string {
  const top = topOf(w);
  if (top) return t("through {name}", { name: couple(top, graph) });
  if (w.kind === "marriage") return w.steps.length > 2 ? t("through marriage") : "";
  return w.steps.length > 2 ? t("through {name}", { name: nameOf(graph, w.steps[w.up![0] ? 1 : w.steps.length - 2]!.id) }) : "";
}
function SharedLine({ way, graph }: { way: KinWay; graph: FamilyGraph }) {
  const top = topOf(way);
  if (!top) return null;
  const gens = (n: number) => tn(n, "{n} generation", "{n} generations");
  const [x, y] = way.up!, first = firstName(graph, way.steps[0]!.id), last = firstName(graph, way.steps.at(-1)!.id);
  return (
    <p className="muted">
      {x === y ? t("They share {top}, {generations} up from both.", { top: couple(top, graph), generations: gens(x) }) : t("They share {top}, {generations} up from {first} and {others} up from {last}.", { top: couple(top, graph), generations: gens(x), first, others: gens(y), last })}
    </p>
  );
}

// ---------------------------------------------------------------- the drawing

const CARD = { w: 244, h: 58, gapX: 40, gapY: 30 };
interface Placed { id: string; col: number; row: number; words?: string; end?: boolean }
interface Line { d: string; wed?: boolean; dashed?: boolean }

/** Up goes up, down goes down, and a turn or a marriage moves one column on: nothing can cross. */
function place(steps: KinStep[], w: number) {
  const cards: Placed[] = [], lines: Line[] = [];
  const X = (col: number) => col * (w + CARD.gapX) + w / 2, Y = (row: number) => row * (CARD.h + CARD.gapY);
  let col = 0, row = 0;
  let from = { x: X(0), y: 0 }; // where a line down to a child starts
  steps.forEach((s, i) => {
    const before = { col, row }, turn = s.by === "up" && steps[i + 1]?.by === "down";
    if (s.by === "up") row--; else if (s.by === "down") row++; else if (s.by === "partner") col++;
    if (s.by === "partner") lines.push({ d: `M${X(before.col) + w / 2} ${Y(row) + CARD.h / 2}H${X(col) - w / 2}`, wed: true, dashed: s.bond === "former" });
    if (s.by === "down") {
      const mid = Y(row) - CARD.gapY / 2;
      lines.push({ d: `M${from.x} ${from.y}V${mid}H${X(col)}V${Y(row)}`, dashed: !!s.social });
    }
    const card = { id: s.id, col, row, words: s.words, end: i === 0 || i === steps.length - 1 };
    if (turn) {
      const x = X(col + 0.5), mid = Y(row) + CARD.h + CARD.gapY / 2;
      if (s.with) {
        cards.push(card, { id: s.with, col: col + 1, row, words: s.withWords });
        lines.push({ d: `M${X(col) + w / 2} ${Y(row) + CARD.h / 2}H${X(col + 1) - w / 2}`, wed: true });
        from = { x, y: Y(row) + CARD.h / 2 };
      } else {
        cards.push({ ...card, col: col + 0.5 });
        from = { x, y: Y(row) + CARD.h };
      }
      lines.push({ d: `M${from.x} ${from.y}V${mid}H${X(col)}V${Y(row + 1)}`, dashed: !!s.social });
      col++;
      return;
    }
    cards.push(card);
    if (s.by === "up") lines.push({ d: `M${X(col)} ${Y(row) + CARD.h}V${Y(before.row)}`, dashed: !!s.social });
    from = { x: X(col), y: Y(row) + CARD.h };
  });
  const top = Math.min(...cards.map((c) => c.row)), rows = Math.max(...cards.map((c) => c.row)) - top + 1, cols = Math.max(...cards.map((c) => c.col)) + 1;
  return { cards, lines, top: Y(top), x: (c: Placed) => c.col * (w + CARD.gapX), y: (c: Placed) => Y(c.row), width: cols * (w + CARD.gapX) - CARD.gapX, height: rows * (CARD.h + CARD.gapY) - CARD.gapY };
}

function KinChart({ way, graph, onPerson }: { way: KinWay; graph: FamilyGraph; onPerson: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(1000);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setRoom(e!.contentRect.width));
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);
  // on a phone two columns should still fit
  const w = Math.max(140, Math.min(CARD.w, (room - CARD.gapX - 4) / 2));
  const c = useMemo(() => place(way.steps, w), [way, w]);
  return (
    <div className="kin-chart" ref={box}>
      <div style={{ width: c.width, height: c.height }}>
        <svg width={c.width} height={c.height} viewBox={`0 ${c.top} ${c.width} ${c.height}`} aria-hidden="true">
          {c.lines.map((l, i) => <path key={i} d={l.d} className={l.wed ? "wed" : ""} strokeDasharray={l.dashed ? "5 4" : undefined} />)}
        </svg>
        {c.cards.map((k) => {
          const p = graph.persons.get(k.id);
          return p && (
            <button key={k.id} className={`kin-card ${p.sex}${k.end ? " end" : ""}`} style={{ left: c.x(k), top: c.y(k) - c.top, width: w, height: CARD.h }} onClick={() => onPerson(k.id)}
              title={[displayName(p), years(p), k.words].filter(Boolean).join("\n")}>
              {w > 170 && <Avatar person={p} size={36} />}
              <span><strong>{displayName(p)}</strong><span className="small">{years(p)}</span>{k.words && <span className="small kin-is">{k.words}</span>}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
