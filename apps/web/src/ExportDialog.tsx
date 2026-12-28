// Export: choose a format, what goes in and how photos come along; the server
// writes the file, reads it back to check it, and offers it for download.

import { useBackCloses } from "./back-forward";
import { treeUrl } from "./tree-address";
import { useEffect, useRef, useState } from "react";
import { count as n, decimal, ago, say, type Marked, t, tn, msg, displayName, type FamilyGraph } from "@atavus/model";
import { api, errorText, type ExportOptions, type ExportResultInfo } from "./api";
import { Field } from "./editors";
import { useFilterInfo } from "./Filters";

type Format = ExportOptions["format"];
const FORMATS: { id: Format; label: Marked; text: Marked; packed: Marked }[] = [
  { id: "gedcom551", label: msg("GEDCOM 5.5.1"), text: msg("Read by nearly every family tree program and website. The best choice for sharing or moving the tree."), packed: msg(".zip with a media folder") },
  { id: "gedcom7", label: msg("GEDCOM 7"), text: msg("The newer GEDCOM standard. Keeps a little more, but fewer programs read it yet."), packed: msg(".gdz, GEDCOM 7's own zip") },
  { id: "gramps", label: msg("Gramps XML"), text: msg("For Gramps. Keeps nearly everything, including place history and photo crops."), packed: msg(".gpkg, Gramps' package") },
  { id: "atavus", label: msg("Atavus archive"), text: msg("A complete copy, for another Atavus or as a backup. Keeps everything, history included."), packed: msg(".atavus") },
];
const SCOPES: [NonNullable<ExportOptions["scope"]>["kind"], Marked][] = [
  ["all", msg("The whole tree")], ["ancestors", msg("Ancestors of")], ["descendants", msg("Descendants of")], ["both", msg("Ancestors and descendants of")],
];

const size = (b: number) => (b > 1e9 ? t("{n} GB", { n: decimal(b / 1e9) }) : b > 1e6 ? t("{n} MB", { n: decimal(b / 1e6) }) : t("{size} kB", { size: Math.max(1, Math.round(b / 1e3)) }));

export function ExportDialog({ graph, personId, people, onClose }: { graph: FamilyGraph; personId?: string; /** Picked people: only them, unless changed. */ people?: string[]; onClose: () => void }) {
  const [format, setFormat] = useState<Format>("gedcom551");
  const [scope, setScope] = useState<NonNullable<ExportOptions["scope"]>["kind"] | `f:${string}`>(people ? "people" : "all");
  const { info } = useFilterInfo(), saved = info?.saved.find((f) => `f:${f.id}` === scope), [fits, setFits] = useState<number>();
  useEffect(() => { let live = true; setFits(undefined); if (saved) api.filter(saved).then((ids) => live && setFits(ids.length), () => {}); return () => { live = false; }; }, [saved]);
  const [gens, setGens] = useState("");
  const [living, setLiving] = useState<NonNullable<ExportOptions["living"]>>("full");
  const [photos, setPhotos] = useState<NonNullable<ExportOptions["photos"]>>("links");
  const [privateRecords, setPrivate] = useState(true);
  const [notes, setNotes] = useState(true);
  const [sources, setSources] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<ExportResultInfo>();
  const box = useRef<HTMLDivElement>(null);
  const person = personId ? graph.persons.get(personId) : undefined;
  /** Someone's relatives, up to so many generations. */
  const branch = scope !== "all" && scope !== "people" && !scope.startsWith("f:");
  const fmt = FORMATS.find((f) => f.id === format)!;

  useBackCloses(() => { if (!busy) onClose(); });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) { e.stopPropagation(); onClose(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [onClose, busy]);

  const run = async () => {
    setBusy(true); setError(undefined);
    try {
      const g = Number(gens), ids = saved && (await api.filter(saved));
      if (scope.startsWith("f:") && !saved) throw new Error(t("That filter is no longer there."));
      if (ids && !ids.length) throw new Error(t("Nobody fits the filter “{name}” now.", { name: saved!.name }));
      setResult(await api.exportTree({
        format, photos, living, privateRecords, notes, sources,
        scope: ids ? { kind: "people", ids } : scope === "people" && people ? { kind: "people", ids: people } : scope === "all" || scope === "people" || !personId ? { kind: "all" } : { kind: scope as "both", personId, ...(Number.isInteger(g) && g > 0 ? { gens: g } : {}) },
      }));
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <div className="dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="dialog wide export" ref={box} role="dialog" aria-label={t("Export")}>
        <h2>{result ? t("Export ready") : t("Export the tree")}</h2>
        {!result ? (
          <div className="dialog-body">
            <div className="formats" role="radiogroup" aria-label={t("Format")}>
              {FORMATS.map((f) => (
                <button key={f.id} type="button" role="radio" aria-checked={format === f.id} className={`format${format === f.id ? " on" : ""}`} onClick={() => setFormat(f.id)}>
                  <strong>{say(f.label)}{f.id === "gedcom551" && <span className="tag">{t("Recommended")}</span>}</strong>
                  <span className="muted small">{say(f.text)}</span>
                </button>
              ))}
            </div>
            <div className="qe-grid two">
              <Field label={t("Who")}>
                <select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
                  {people && <option value="people">{tn(people.length, "The person picked", "The {n} people picked")}</option>}
                  {SCOPES.map(([v, l]) => <option key={v} value={v} disabled={v !== "all" && !person}>{v === "all" || !person ? say(l) : `${say(l)} ${displayName(person)}`}</option>)}
                  {!!info?.saved.length && <optgroup label={t("Saved filters")}>{info.saved.map((f) => <option key={f.id} value={`f:${f.id}`}>{f.name}</option>)}</optgroup>}
                </select>
              </Field>
              {branch && (
                <Field label={t("Generations")} hint={t("Empty: all of them")}>
                  <input type="number" min={1} max={100} value={gens} onChange={(e) => setGens(e.target.value)} placeholder={t("All")} />
                </Field>
              )}
            </div>
            {saved && fits !== undefined && <p className="muted small">{tn(fits, "1 person fits this filter now.", "{n} people fit this filter now.")}</p>}
            {(scope === "people" || saved) && <p className="muted small">{t("Only these people, and the families where at least two of them belong together.")}</p>}
            {branch && scope !== "ancestors" && <p className="muted small">{t("Descendants come with their partners.")}</p>}
            {!person && !people && <p className="muted small">{t("To export a branch, select someone in the tree first.")}</p>}
            <div className="qe-grid two">
              <Field label={t("Living people")} hint={t("Living: no death recorded, born less than 110 years ago (worked out from relatives when there are no dates)")}>
                <select value={living} onChange={(e) => setLiving(e.target.value as typeof living)}>
                  <option value="full">{t("Everything about them")}</option>
                  <option value="name">{t("Names only")}</option>
                  <option value="exclude">{t("Leave them out")}</option>
                </select>
              </Field>
              <Field label={t("Photos and documents")} hint={photos === "files" ? t("Packed with the tree: {packed}", { packed: say(fmt.packed) }) : photos === "links" ? t("The file names, pointing where each photo was when imported") : undefined}>
                <select value={photos} onChange={(e) => setPhotos(e.target.value as typeof photos)}>
                  <option value="files">{t("Included")}</option>
                  <option value="links">{t("Links only")}</option>
                  <option value="none">{t("Leave them out")}</option>
                </select>
              </Field>
            </div>
            <div className="checks">
              <label className="check"><input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} />{" "}{t("Notes")}</label>
              <label className="check"><input type="checkbox" checked={sources} onChange={(e) => setSources(e.target.checked)} />{" "}{t("Sources")}</label>
              <label className="check"><input type="checkbox" checked={privateRecords} onChange={(e) => setPrivate(e.target.checked)} />{" "}{t("Records marked private")}</label>
            </div>
            <p className="muted small">{t("After writing the file, Atavus reads it back and compares it with the tree, so you know it is complete.")}</p>
          </div>
        ) : (
          <ExportReport r={result} />
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {result && <button type="button" onClick={() => setResult(undefined)}>{t("Export again")}</button>}
          <span className="grow" />
          <button type="button" onClick={onClose} disabled={busy}>{result ? t("Close") : t("Cancel")}</button>
          {result
            ? <a className="button primary" href={treeUrl(result.url)} download={result.name}>{t("Download ({size})", { size: size(result.bytes) })}</a>
            : <button type="button" className="primary" disabled={busy} onClick={() => void run()} data-autofocus>{busy ? t("Exporting and checking…") : t("Export")}</button>}
        </div>
      </div>
    </div>
  );
}

function ExportReport({ r }: { r: ExportResultInfo }) {
  const v = r.verify;
  const losses = Object.entries(r.losses).sort((a, b) => b[1] - a[1]);
  const left = Object.entries(r.leftOut).filter(([, x]) => x > 0);
  return (
    <div className="dialog-body export-report">
      <p className={`verdict ${v.ok ? "ok" : "bad"}`}>
        {v.ok ? t("✓ Checked: the file was read back and holds everything that was meant to go in.") : t("⚠ The check found differences between the file and the tree.")}
      </p>
      <p><strong>{r.name}</strong> <span className="muted">· {size(r.bytes)}</span></p>
      <p className="muted small">
        {r.reduced > 0 ? left.length > 0 ? t("{n} people, {families} families, {events} events, {places} places, {sources} sources, {notes} notes, {media} photos and documents. {living} living people with names only. Left out: {list}.", { n: n(r.counts.persons), families: n(r.counts.families), events: n(r.counts.events), places: n(r.counts.places), sources: n(r.counts.sources), notes: n(r.counts.notes), media: n(r.counts.media), living: n(r.reduced), list: left.map(([k, x]) => `${n(x)} ${k}`).join(", ") }) : t("{n} people, {families} families, {events} events, {places} places, {sources} sources, {notes} notes, {media} photos and documents. {living} living people with names only.", { n: n(r.counts.persons), families: n(r.counts.families), events: n(r.counts.events), places: n(r.counts.places), sources: n(r.counts.sources), notes: n(r.counts.notes), media: n(r.counts.media), living: n(r.reduced) }) : left.length > 0 ? t("{n} people, {families} families, {events} events, {places} places, {sources} sources, {notes} notes, {media} photos and documents. Left out: {list}.", { n: n(r.counts.persons), families: n(r.counts.families), events: n(r.counts.events), places: n(r.counts.places), sources: n(r.counts.sources), notes: n(r.counts.notes), media: n(r.counts.media), list: left.map(([k, x]) => `${n(x)} ${k}`).join(", ") }) : t("{n} people, {families} families, {events} events, {places} places, {sources} sources, {notes} notes, {media} photos and documents.", { n: n(r.counts.persons), families: n(r.counts.families), events: n(r.counts.events), places: n(r.counts.places), sources: n(r.counts.sources), notes: n(r.counts.notes), media: n(r.counts.media) })}
      </p>
      {v.media && <p className="muted small">{v.media.damaged.length ? v.media.missing.length ? t("Photo files: {n} of {all} in the file, each one checked, {damaged} damaged, {missing} missing.", { n: n(v.media.found), all: n(v.media.expected), damaged: v.media.damaged.length, missing: v.media.missing.length }) : t("Photo files: {n} of {all} in the file, each one checked, {damaged} damaged.", { n: n(v.media.found), all: n(v.media.expected), damaged: v.media.damaged.length }) : v.media.missing.length ? t("Photo files: {n} of {all} in the file, each one checked, {missing} missing.", { n: n(v.media.found), all: n(v.media.expected), missing: v.media.missing.length }) : t("Photo files: {n} of {all} in the file, each one checked.", { n: n(v.media.found), all: n(v.media.expected) })}</p>}
      {r.missingFiles > 0 && <p className="muted small">{t("{n} photos have no file in the tree's media folder, so they could not be included.", { n: n(r.missingFiles) })}</p>}
      {!v.ok && (
        <ul className="report-list bad">
          {v.checks.filter((c) => !c.ok).map((c) => <li key={c.what}>{t("{what}: {expected} expected, {found} read back", { what: ago(c.what), expected: n(c.expected), found: n(c.found) })}</li>)}
          {v.differences.map((d) => <li key={d.what}>{ago(d.what)}: {n(d.count)} <span className="muted">({d.examples.map(ago).join(", ")})</span></li>)}
        </ul>
      )}
      {losses.length > 0 && (
        <details>
          <summary>{r.format === "atavus" ? t("What this export doesn't keep ({n})", { n: losses.length }) : t("What this format doesn't keep ({n})", { n: losses.length })}</summary>
          <ul className="report-list">{losses.map(([what, x]) => <li key={what}>{ago(what)}: {n(x)}</li>)}</ul>
          <p className="muted small">{t("These are left out by the format itself, not lost by mistake. The Atavus archive keeps everything.")}</p>
        </details>
      )}
      <details>
        <summary>{t("Counts checked")}</summary>
        <ul className="report-list">{v.checks.map((c) => <li key={c.what}>{c.ok ? "✓" : "✗"} {ago(c.what)}: {n(c.found)}{c.note ? <span className="muted"> ({ago(c.note)})</span> : null}</li>)}</ul>
      </details>
      <p className="muted small">{t("The server keeps the last 5 exports. Took {n} s.", { n: decimal((r.ms.select + r.ms.write + r.ms.verify) / 1000) })}</p>
    </div>
  );
}
