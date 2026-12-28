// Pieces of a person's profile, shared by the side panel and the profile page.

import { useState, type ReactNode } from "react";
import { keptWord, count, msg, partLines, say, t, tn, type Marked, type Profile, type ProfileEvent, type ProfileSource, type PersonRef } from "@atavus/model";
import { Avatar } from "./Avatar";
import { opensOnClick } from "./forms";
import { DocTile } from "./Media";
import { may } from "./me";
import { mediaFileUrl, mediaThumbUrl } from "./PhotoViewer";
import { PrivateTag } from "./Private";
import { RichNote } from "./RichNote";
import { rich } from "./words";

export const Section = ({ title, id, children, actions }: { title: string; id?: string; children: ReactNode; actions?: ReactNode }) => (
  <section className="psec" id={id}>
    <h3>{title}{actions && <span className="sec-actions">{actions}</span>}</h3>
    {children}
  </section>
);

export const Row = ({ k, children }: { k: ReactNode; children: ReactNode }) => (<><dt>{k}</dt><dd>{children}</dd></>);

/** Source numbers after a fact: click to see the source. */
export function Cites({ ns, onSource }: { ns: number[]; onSource: (n: number) => void }) {
  return ns.length ? <sup className="cites">{ns.map((n) => <button key={n} onClick={() => onSource(n)} title={t("Source {n}", { n: String(n) })}>{n}</button>)}</sup> : null;
}

const word = (sex: string, m: Marked, f: Marked, u: Marked) => say(sex === "M" ? m : sex === "F" ? f : u);
const PARTNER = [msg("Husband"), msg("Wife"), msg("Partner")] as const, CHILD = [msg("Son"), msg("Daughter"), msg("Child")] as const, SIBLING = [msg("Brother"), msg("Sister"), msg("Sibling")] as const;
const FATHERS_SIDE = [msg("Half-brother · father's side"), msg("Half-sister · father's side"), msg("Half-sibling · father's side")] as const;
const MOTHERS_SIDE = [msg("Half-brother · mother's side"), msg("Half-sister · mother's side"), msg("Half-sibling · mother's side")] as const;
/** An age as the server says it, "abt. 84". */
export const ageText = (age: string) => (age.startsWith("abt. ") ? t("abt. {date}", { date: age.slice(5) }) : age);

/** One entry on the timeline. With onEdit, the person's own (and family) facts get a pencil, and open with a click. */
export function Fact({ e, onPerson, cites, onEdit }: { e: ProfileEvent; onPerson: (id: string) => void; cites: ReactNode; onEdit?: (e: ProfileEvent) => void }) {
  const year = /\b(\d{3,4})\b/.exec(e.date)?.[1];
  const rel = e.kind === "relative" ? e.relative : undefined;
  return (
    <li className={`fact ${e.kind} t-${e.type}${onEdit && e.edit ? " opens" : ""}`} onClick={onEdit && e.edit ? opensOnClick(() => onEdit(e)) : undefined}>
      <div className="when">
        <div className="yr">{year ?? "—"}</div>
        {e.age && <div className="age" title={e.age.startsWith("abt.") ? t("About: one of the dates is not exact") : undefined}>{e.age === "<1" ? t("<1 yr") : t("age {age}", { age: e.age.replace("abt. ", "~") })}</div>}
      </div>
      <div className="what">
        <div className="lbl">
          {e.label}{e.role && <span className="muted"> ({e.role})</span>}
          {e.description && e.kind !== "relative" && <>: <span className="desc">{e.description}</span></>}
          {cites}<PrivateTag on={e.private} />
          {onEdit && e.edit && <button className="edit-btn" onClick={() => onEdit(e)} title={t("Edit {label}", { label: e.label })} aria-label={t("Edit {label}", { label: e.label })}>✎</button>}
        </div>
        {rel && <button className="person-link" onClick={() => onPerson(rel.person.id)}><Avatar person={rel.person} size={20} /> {rel.person.name}</button>}
        {e.kind === "family" && e.relative && <div className="muted">{rich("with {name}", { name: <button className="link" onClick={() => onPerson(e.relative!.person.id)}>{e.relative.person.name}</button> })}</div>}
        {e.whose && <div className="muted">{rich("of {name}", { name: <Names of={e.whose.map((person) => ({ person, name: person.name }))} onPerson={onPerson} and /> }, "whose fact it is")}</div>}
        {e.date && <div className="muted">{e.date}</div>}
        {e.place && (
          <div className="place">
            {e.place}<PrivateTag on={e.placePrivate} />
            {e.geo && <a className="map" href={`https://www.openstreetmap.org/?mlat=${e.geo[0]}&mlon=${e.geo[1]}#map=13/${e.geo[0]}/${e.geo[1]}`} target="_blank" rel="noopener noreferrer" title={t("Open in OpenStreetMap")}>{t("map")}</a>}
          </div>
        )}
        {e.cause && <div className="muted">{t("Cause: {cause}", { cause: e.cause })}</div>}
        {e.agency && <div className="muted">{e.agency}</div>}
        {partLines(e.people ?? []).map((x) => <div key={x.role} className="muted">{x.role}: <Names of={x.people} onPerson={onPerson} /></div>)}
        {e.attributes.map((a, i) => <div key={i} className="muted">{keptWord(a.type)}: {a.value}<PrivateTag on={a.private} /></div>)}
        {e.notes.map((n) => <RichNote key={n.id} note={n} />)}
      </div>
    </li>
  );
}

/** People in a line of text; those in the tree can be opened. */
function Names({ of, onPerson, and }: { of: { person?: PersonRef; name: string }[]; onPerson: (id: string) => void; and?: boolean }) {
  return <>{of.map((x, i) => <span key={i}>{i > 0 && (and ? ` ${t("and", undefined, "between two names")} ` : ", ")}{x.person ? <button className="link" onClick={() => onPerson(x.person!.id)}>{x.name}</button> : x.name}</span>)}</>;
}

export function PersonRow({ r, role, onPerson }: { r: PersonRef; role?: string; onPerson: (id: string) => void }) {
  return (
    <button className="prow" onClick={() => onPerson(r.id)}>
      <Avatar person={r} size={34} />
      <span className="nm">{r.name}<span className="muted">{r.years}</span></span>
      {role && <span className="role">{role}</span>}
    </button>
  );
}

/** Edit menus for the Family section (Relatives.tsx familyTools); without them it only shows. */
export interface FamilyTools {
  parents: (f: Profile["parents"][number]) => ReactNode;
  /** Below a set of parents: e.g. offering to add the adoption. */
  parentsNote?: (f: Profile["parents"][number]) => ReactNode;
  family: (f: Profile["families"][number]) => ReactNode;
  child: (f: Profile["families"][number], c: Profile["families"][number]["children"][number]) => ReactNode;
}

export function Family({ p, onPerson, tools }: { p: Profile; onPerson: (id: string) => void; tools?: FamilyTools }) {
  if (!p.parents.length && !p.families.length) return <p className="muted">{t("No family yet.")}{may.edit && ` ${t("“+ Add relative” adds parents, a partner or a child.")}`}</p>;
  return (
    <div className="family">
      {p.parents.map((f, i) => (
        <div key={f.familyId} className="fgroup">
          <h4>{t("Parents")}{f.relation && <span className="muted"> · {f.relation}</span>}
            {i === 0 && p.parents.length > 1 && <span className="muted" title={t("The parents shown in the tree")}> · {t("main", undefined, "parents")}</span>}{tools?.parents(f)}</h4>
          {f.father && <PersonRow r={f.father} role={t("Father")} onPerson={onPerson} />}
          {f.mother && <PersonRow r={f.mother} role={t("Mother")} onPerson={onPerson} />}
          {!f.father && !f.mother && <p className="muted">{t("Parents not recorded")}</p>}
          {tools?.parentsNote?.(f)}
          {f.siblings.length > 0 && <>
            <h4>{t("Siblings")} <span className="muted">{count(f.siblings.length)}</span></h4>
            {f.siblings.map((s) => <PersonRow key={s.id} r={s} role={word(s.sex, ...SIBLING)} onPerson={onPerson} />)}
          </>}
          {!!f.halfSiblings?.length && <>
            <h4>{t("Half-siblings")} <span className="muted">{count(f.halfSiblings.length)}</span></h4>
            {f.halfSiblings.map((s) => (
              <PersonRow key={`${s.via.id}-${s.id}`} r={s} onPerson={onPerson}
                role={word(s.sex, ...(s.via.id === f.father?.id ? FATHERS_SIDE : MOTHERS_SIDE))} />
            ))}
          </>}
        </div>
      ))}
      {p.families.map((f) => (
        <div key={f.familyId} className="fgroup">
          <h4>{f.partner ? word(f.partner.sex, ...PARTNER) : t("Family")}{f.type && <span className="muted"> · {f.type}</span>}{tools?.family(f)}</h4>
          {f.partner ? <PersonRow r={f.partner} onPerson={onPerson} /> : <p className="muted">{t("Partner not recorded")}</p>}
          {f.children.length > 0 && <>
            <h4>{t("Children")} <span className="muted">{count(f.children.length)}</span></h4>
            {f.children.map((c) => (
              <div key={c.id} className="prow-wrap">
                <PersonRow r={c} role={[word(c.sex, ...CHILD), c.relation].filter(Boolean).join(" · ")} onPerson={onPerson} />
                {tools?.child(f, c)}
              </div>
            ))}
          </>}
        </div>
      ))}
    </div>
  );
}

const PAGE = 60;
/** The person's photos and documents. `onOpen` gets the index among the pictures (for the viewer). */
export function Gallery({ p, onOpen, onEdit }: { p: Profile; onOpen: (i: number) => void; onEdit?: (mediaId: string) => void }) {
  const [shown, setShown] = useState(PAGE);
  if (!p.media.length) return <p className="muted">{t("No photos or documents yet.")}{may.edit && ` ${t("Add pictures, scans or PDF files.")}`}</p>;
  const pictures = p.media.filter(isPicture);
  return (
    <div>
      <div className="gallery">
        {p.media.slice(0, shown).map((m) => (
          <div key={m.id} className="thumb-wrap">
            {isPicture(m)
              ? <button className="thumb" onClick={() => onOpen(pictures.indexOf(m))} title={m.title ?? ""}><img src={mediaThumbUrl(m)} alt={m.title ?? ""} loading="lazy" /></button>
              : <a className="thumb doc" href={mediaFileUrl(m)} target="_blank" rel="noopener noreferrer" title={m.title ?? ""}><DocTile name={m.title ?? m.mime ?? "file"} /></a>}
            <PrivateTag on={m.private} />
            {onEdit && <button className="thumb-edit" onClick={() => onEdit(m.id)} aria-label={t("Edit, tag people, crop")} title={t("Edit, tag people, crop")}>✎</button>}
          </div>
        ))}
      </div>
      {shown < p.media.length && <button className="more" onClick={() => setShown(shown + PAGE * 2)}>{tn(p.media.length - shown, "Show more ({n} left)", "Show more ({n} left)")}</button>}
    </div>
  );
}
export const isPicture = (m: { mime?: string }) => (m.mime ?? "image/").startsWith("image/");

export function SourceList({ sources, flash, onEdit }: { sources: ProfileSource[]; flash?: number; onEdit?: (s: ProfileSource) => void }) {
  if (!sources.length) return <p className="muted">{t("No sources yet. A source says where a fact comes from: a church book, a census, a letter, a website.")}</p>;
  return (
    <ol className="sources">
      {sources.map((s) => (
        <li key={s.n} id={`src-${s.n}`} className={flash === s.n ? "flash" : ""}>
          <span className="n">{s.n}</span>
          <div>
            <div className="title">{s.title}<PrivateTag on={s.private} />{onEdit && <button className="edit-btn" onClick={() => onEdit(s)} aria-label={t("Edit source {n}", { n: String(s.n) })} title={t("Edit this source")}>✎</button>}</div>
            {(s.author || s.pubInfo) && <div className="muted">{[s.author, s.pubInfo].filter(Boolean).join(" · ")}</div>}
            <dl className="facts small">
              {s.page && <Row k={t("Where")}><Where page={s.page} /></Row>}
              {s.date && <Row k={t("Date")}>{s.date}</Row>}
              {s.confidence && <Row k={t("Confidence")}>{s.confidence}</Row>}
              {s.repository && <Row k={t("Held by")}>{s.repository}</Row>}
              {s.on.length > 0 && <Row k={t("For", undefined, "what a source is for")}>{s.on.map((o) => o.label).join(", ")}</Row>}
            </dl>
            {s.text && <p className="cite-text">{s.text}</p>}
            {s.notes.map((n) => <RichNote key={n.id} note={n} label={n.type && keptWord(n.type)} />)}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** The first `max` characters of a note's text, for previews. */
export function excerpt(html: string, max = 320): string {
  // an inert document: nothing in it loads or runs
  const doc = new DOMParser().parseFromString(html.replace(/<\/(p|div|li|h\d)>/g, " </$1>").replace(/<br\s*\/?>/g, " "), "text/html");
  const t = (doc.body.textContent ?? "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max).replace(/\s+\S*$/, "")}…` : t;
}

/** Where in a source: a web address in it can be opened. */
export function Where({ page }: { page: string }) {
  const m = /https?:\/\/[^\s<>"]+/.exec(page);
  if (!m) return <>{page}</>;
  return <>{page.slice(0, m.index)}<a className="os-long" href={m[0]} target="_blank" rel="noopener noreferrer">{m[0].replace(/^https?:\/\/(www\.)?/, "")}</a>{page.slice(m.index + m[0].length)}</>;
}
