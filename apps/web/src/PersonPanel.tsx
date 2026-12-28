// The person panel beside the tree: the basics (who, when, where, close
// family, the start of the biography). Everything else, and editing, is on
// the person's profile page.

import { may } from "./me";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { t, tn, type FamilyGraph, type Profile } from "@atavus/model";
import type { TreeView } from "@atavus/treeview";
import { api, onTreeChange } from "./api";
import { PersonTags } from "./Labels";
import { Avatar } from "./Avatar";
import { EventEditor, NoteEditor } from "./editors";
import { PrivateTag } from "./Private";
import { ageText, excerpt, Family, Row, Section } from "./parts";
import { KinLine } from "./Kinship";
import { PhotoViewer } from "./PhotoViewer";
import { QuickEdit } from "./QuickEdit";
import { familyTools, type AddChoice } from "./Relatives";
import { askPanel } from "./forms";
import { PersonActions, type ProfileSection } from "./PersonActions";
import { StarButton } from "./Stars";
import { rich } from "./words";

export interface PanelProps {
  personId: string;
  /** A page lies over it. */ covered?: boolean;
  canGoBack: boolean;
  isFocus: boolean;
  isHome: boolean;
  copies: number;
  onBack: () => void;
  onClose: () => void;
  /** Show another person in the panel (and select them in the tree). */
  onPerson: (id: string) => void;
  onFocus: () => void;
  onJump: () => void;
  onHome: () => void;
  /** Open their profile, at one of its pages. */
  onSection: (s: ProfileSection) => void;
  view: TreeView;
  graph: FamilyGraph;
  homeId?: string;
  /** Open the add-a-relative form for the person shown. */
  onAdd: (c?: AddChoice) => void;
  /** Open the edit form at once: asked for in the menu of a card. */
  edit: boolean;
  onEditing: () => void;
}

const quiet = (s: ReactNode) => <span className="muted">{s}</span>;
/** Facts worth seeing at a glance: the latest of each of these, after birth and death. */
const KEY_FACTS = ["occupation", "residence", "education"];

export function PersonPanel(props: PanelProps) {
  const { personId } = props;
  const [profile, setProfile] = useState<Profile>();
  const [error, setError] = useState<string>();
  const [viewer, setViewer] = useState<number>();
  const [attempt, setAttempt] = useState(0);
  const [quick, setQuick] = useState(false);
  const [bioEditor, setBioEditor] = useState(false);
  const [fact, setFact] = useState<string>(); // a new fact of this kind, being added
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { setQuick(false); setBioEditor(false); }, [personId]);
  useEffect(() => { if (props.edit) { setQuick(true); props.onEditing(); } }, [props.edit]);

  useEffect(() => onTreeChange(() => setAttempt((a) => a + 1)), []);
  useEffect(() => {
    let live = true;
    setError(undefined);
    api.person(personId).then((p) => {
      if (!live) return;
      setProfile((old) => {
        if (old?.person.id !== p.person.id) scroller.current?.scrollTo({ top: 0 });
        return p;
      });
    }).catch((e: Error) => live && setError(e.message));
    return () => { live = false; };
  }, [personId, attempt]);

  if (error) return (
    <aside className="panel" inert={props.covered} aria-label={t("Summary")}><PanelBar {...props} />
      <div className="pad"><p className="error" role="alert">{t("Can't load this person. Is the server running?")}</p><p className="muted small">{error}</p>
        <button onClick={() => setAttempt(attempt + 1)}>{t("Try again")}</button></div>
    </aside>
  );
  const p = profile?.person.id === personId ? profile : undefined;
  if (!p) return <aside className="panel" inert={props.covered} aria-label={t("Summary")}><PanelBar {...props} /><div className="pad"><div className="spinner" /></div></aside>;

  const name = p.names[0];
  const keyFacts = KEY_FACTS.map((type) => p.events.filter((e) => e.type === type && e.kind === "own").at(-1)).filter((e): e is NonNullable<typeof e> => !!e && !!(e.description || e.date || e.place));
  const bio = p.biography ? excerpt(p.biography.html) : undefined;
  const todos = may.edit ? p.todos.filter((x) => !x.done).length : 0;
  const counts = [
    p.stats.facts && tn(p.stats.facts, "{n} fact", "{n} facts"), p.stats.photos && tn(p.stats.photos, "{n} photo", "{n} photos"), p.sources.length && tn(p.sources.length, "{n} source", "{n} sources"),
    p.notes.length && tn(p.notes.length, "{n} note", "{n} notes"), todos && tn(todos, "{n} to-do", "{n} to-dos"),
  ].filter(Boolean);
  const when = (x: { date: string; place?: string }) => [x.date, x.place && t("in {place}", { place: x.place })].filter(Boolean).join(" ");

  return (
    <aside className="panel" inert={props.covered} aria-label={t("{name}: summary", { name: p.person.name })}>
      <PanelBar {...props} />
      <div className="panel-scroll" ref={scroller}>
        <header className="ph-head">
          <Avatar person={p.person} size={88} onClick={p.media.length ? () => setViewer(0) : undefined} />
          <div className="who">
            <h2>{name?.full ?? p.person.name} <StarButton id={personId} name={p.person.name} there={(x) => props.graph.persons.has(x)} /><PrivateTag on={p.private} /></h2>
            {name?.call && <div className="muted">{t("Called {name}", { name: name.call })}</div>}
            {name?.nickname && <div className="muted">“{name.nickname}”</div>}
            <div className="life">
              {p.birth && <div>{rich("<m>Born</m> {when}", { m: quiet, when: when(p.birth) })}</div>}
              {p.death && <div>{rich("<m>Died</m> {when}", { m: quiet, when: when(p.death) })}{p.stats.age && <span className="muted">, {t("age {age}", { age: ageText(p.stats.age) })}</span>}</div>}
              {!p.birth && !p.death && <div className="muted">{t("No dates")}</div>}
              <KinLine graph={props.graph} homeId={props.homeId} personId={personId} onOpen={() => props.onSection("related")} />
            </div>
            <PersonTags personId={personId} tags={p.tags} quiet />
          </div>
        </header>
        <div className="ph-actions">
          <button className="primary" onClick={() => props.onSection("overview")} title={t("All facts, biography, photos and sources")}>{t("Profile")}</button>
          {may.edit && <button className={quick ? "on" : ""} onClick={() => { if (!quick) setQuick(true); else if (!askPanel(() => setQuick(false))) setQuick(false); }} title={t("Names, birth and death, here in the panel")}>✎ {t("Edit")}</button>}
          <PersonActions p={p} graph={props.graph} view={props.view} isHome={props.isHome} inTree={props.isFocus} copies={props.copies} onJump={props.onJump}
            onAdd={props.onAdd} onShowInTree={props.onFocus} onSection={props.onSection} onHome={props.onHome} onPerson={props.onPerson} />
        </div>

        {quick && <QuickEdit key={p.person.id} p={p} onDone={() => setQuick(false)} onBiography={() => setBioEditor(true)} />}
        <div className="pad">
          {keyFacts.length > 0 && (
            <dl className="facts key-facts">
              {keyFacts.map((e) => <Row key={e.id} k={e.label}>{[e.description, e.date, e.place].filter(Boolean).join(" · ")}</Row>)}
            </dl>
          )}

          {bio && (
            <Section title={t("Biography")}>
              <p className="bio-excerpt">{bio} <button className="link" onClick={() => props.onSection("biography")}>{t("Read more")}</button></p>
            </Section>
          )}

          <Section title={t("Family")}>
            <Family p={p} onPerson={props.onPerson} tools={may.edit ? familyTools(p, props.graph, props.onAdd, setFact) : undefined} />
          </Section>

          {counts.length > 0 && (
            <p className="muted small panel-more">
              {counts.join(" · ")} — <button className="link" onClick={() => props.onSection("overview")}>{t("see the profile")}</button>
            </p>
          )}
        </div>
      </div>
      {viewer !== undefined && <PhotoViewer media={p.media} self={p.person} graph={props.graph} start={viewer} onClose={() => setViewer(undefined)} onPerson={props.onPerson} />}
      {fact && <EventEditor graph={props.graph} owner={{ kind: "person", id: p.person.id }} familyOwners={[]} initialKind={fact} onClose={() => setFact(undefined)} />}
      {bioEditor && <NoteEditor owner={{ kind: "person", id: p.person.id }} note={p.biography} biography onClose={() => setBioEditor(false)} />}
    </aside>
  );
}

function PanelBar({ canGoBack, onBack, onClose }: PanelProps) {
  return (
    <div className="panel-bar">
      <button className="icon" onClick={onBack} disabled={!canGoBack} aria-label={t("Back")} title={t("Back to the previous person")}>‹</button>
      <span className="muted">{t("Summary")}</span>
      <button className="icon" onClick={onClose} aria-label={t("Close")} title={t("Close (Esc)")}>×</button>
    </div>
  );
}
