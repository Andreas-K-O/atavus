// Lists › Marked private: everything others can't see, in one table, with the
// mark taken off for one or many. A row opens where it can be changed.

import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { displayName, msg, say, t, tn, years, type Collection, type MarkedKind, type MarkedRow } from "@atavus/model";
import { api, errorText, onTreeChange } from "./api";
import { Dialog } from "./editors";
import { includesAll, Kinds, ListPage, NoteDialog, Text, useKinds, type ListProps } from "./Lists";
import { MediaEditor } from "./Media";
import type { ProfileSection } from "./PersonActions";
import { privateHint } from "./Private";
import type { Column } from "./Table";

const KINDS = {
  persons: msg("Person"), families: msg("Family"), events: msg("Fact"), details: msg("Detail"), notes: msg("Note"), media: msg("Photo or document"), places: msg("Place"),
  sources: msg("Source"), citations: msg("Page in a source"), repositories: msg("Archive"), links: msg("Someone who isn't family"),
} satisfies Record<MarkedKind, unknown>;
const SECTION: Partial<Record<MarkedKind, ProfileSection>> = { events: "events", details: "details", links: "others", citations: "sources", families: "family" };
type Row = Omit<MarkedRow, "kind"> & { kind: string; of: MarkedKind };

export function MarkedList({ graph, onClose, onPerson, onOpen }: Omit<ListProps, "onPerson"> & { onPerson: (id: string, section?: ProfileSection) => void; /** A place, a source or an archive, on its own page. */ onOpen: (c: Collection, id: string) => void }) {
  const [data, setData] = useState<MarkedRow[]>(), [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    const load = () => void api.marked().then((d) => { if (live) { setData(d); setError(undefined); } }, (e) => live && setError(errorText(e)));
    load();
    const off = onTreeChange(load);
    return () => { live = false; off(); };
  }, []);
  const [q, setQ] = useState(""), [kind, setKind] = useState(""), [ticked, setTicked] = useState(new Set<string>()), [showing, setShowing] = useState<Row[]>(), [open, setOpen] = useState<{ c: "notes" | "media"; id: string }>();
  const all = useMemo(() => data?.map((r): Row => {
    const p = r.kind === "persons" ? graph.persons.get(r.rec) : undefined;
    return { ...r, of: r.kind, kind: say(KINDS[r.kind]), ...(p && { what: `${displayName(p)} ${years(p)}`.trim() }) };
  }), [data, graph]);
  const kinds = useKinds(all);
  const cols = useMemo((): Column<Row>[] => [
    { id: "what", label: t("What"), width: 260, grow: 3, text: (r) => r.what, cell: (r) => <strong>{r.what}</strong> },
    { id: "kind", label: t("Kind"), width: 130, grow: 0.8, text: (r) => r.kind },
    { id: "on", label: t("Belongs to"), width: 220, grow: 2.4, text: (r) => r.on ?? "" },
  ], []);
  const dq = useDeferredValue(q);
  const rows = useMemo(() => { const fits = includesAll(dq); return (all ?? []).filter((r) => (!kind || r.kind === kind) && (!fits || fits(`${r.what} ${r.on ?? ""}`))); }, [all, dq, kind]);
  const picked = useMemo(() => (all ?? []).filter((r) => ticked.has(r.id)), [all, ticked]);
  const go = (r: Row) => {
    if (r.c === "notes" || r.c === "media") setOpen({ c: r.c, id: r.rec });
    else if (r.c === "places" || r.c === "sources" || r.c === "repositories") onOpen(r.c, r.rec);
    else if (r.personId && graph.persons.has(r.personId)) onPerson(r.personId, SECTION[r.of]);
  };
  return (
    <>
      <ListPage name="private" title={t("Marked private")} noun={{ none: t("Nothing is marked private. You can do that where you edit a person, a fact, a detail, a note, a photo, a place or a source."), count: (n) => tn(n, "{n} thing", "{n} things") }}
        all={all} rows={rows} cols={cols} first={{ col: "kind" }} shows={[]} show="" onShow={() => {}} error={error} onOpen={go} onClose={onClose} onReset={q || kind ? () => { setQ(""); setKind(""); } : undefined}
        ticked={ticked} onTick={setTicked}
        filters={<><Text label={t("Search")} value={q} onChange={setQ} wide /><Kinds kinds={kinds} value={kind} onChange={setKind} /></>}
        more={!!all?.length && <p className="muted ls-hint">{privateHint()}</p>}
        actions={picked.length > 0 && (
          <span className="ls-acts">
            <strong>{t("{n} ticked", { n: picked.length })}</strong>
            <button onClick={() => setShowing(picked)}>{t("No longer private…")}</button>
            <button className="link" onClick={() => setTicked(new Set())}>{t("Clear")}</button>
          </span>
        )} />
      {showing && (
        <Dialog title={tn(showing.length, "Let others see this?", "Let others see these {n}?")} saveLabel={t("No longer private")} onClose={() => setShowing(undefined)} onSave={async () => { await api.edit({ cmd: "private.off", marks: showing.map((r) => r.id) }); setTicked(new Set()); }}>
          <div className="rm-names">
            {showing.slice(0, 12).map((r) => <span key={r.id}>{r.what} <span className="muted small">{[r.kind, r.on].filter(Boolean).join(" · ")}</span></span>)}
            {showing.length > 12 && <span className="muted">{tn(showing.length - 12, "and {n} more", "and {n} more")}</span>}
          </div>
          <p>{t("Everyone who can look at the tree sees them from then on. Living people stay hidden from those who may not see them.")}</p>
          <p className="muted small">{t("One change: a single undo (Ctrl+Z) brings it all back.")}</p>
        </Dialog>
      )}
      {open?.c === "notes" && <NoteDialog id={open.id} onClose={() => setOpen(undefined)} onPerson={(id) => { setOpen(undefined); onPerson(id); }} />}
      {open?.c === "media" && <MediaEditor mediaId={open.id} graph={graph} onClose={() => setOpen(undefined)} onPerson={onPerson} />}
    </>
  );
}
