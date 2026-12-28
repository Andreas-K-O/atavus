// A person's profile page: everything about them, and where it is edited.
// One page at a time, chosen in the menu at the left (a list to pick from on a
// phone): what is recorded, the family, and what can be done. Each edit is saved at once and can be
// undone (Ctrl+Z, or the history in the top bar).

import { may } from "./me";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { BIOGRAPHY, PERSONAL_FACTS, keptWord, count, lifeInShort, listOf, MISSING, msg, say, t, tn, type LifeLine, type Marked, type Missing, type Todo, type Owner, type Profile, type ProfileEvent, type ProfileLink, type ProfileNote, type ProfileSource } from "@atavus/model";
import { api, onTreeChange } from "./api";
import { Avatar } from "./Avatar";
import { DetailsEditor, EventEditor, NamesEditor, isPersonalFact, NoteEditor } from "./editors";
import { CitationEditor, SourceEditor, type CiteChoice } from "./Sources";
import { ageText, Cites, excerpt, Fact, Family, Gallery, isPicture, Row, Section, SourceList } from "./parts";
import { AddMedia, MediaEditor } from "./Media";
import { canSearch, PersonActions, type PersonActionProps, type ProfileSection } from "./PersonActions";
import { ChartTiles, Cross, Nav } from "./Menus";
import { HowRelated, KinLine } from "./Kinship";
import { opensOnClick } from "./forms";
import { MergeWith } from "./Merge";
import { LinkDialog, OtherPeople } from "./OtherPeople";
import { OtherSites } from "./OtherSites";
import { mediaThumbUrl, PhotoViewer } from "./PhotoViewer";
import { RichNote } from "./RichNote";
import { PrivateTag } from "./Private";
import { addChoices, useOutside, type AddChoice } from "./Relatives";
import { StarButton } from "./Stars";
import { TodoDialog, TodoItem } from "./Todo";
import { PersonTags } from "./Labels";
import { rich } from "./words";

export interface PageProps extends PersonActionProps {
  personId: string;
  homeId?: string;
  /** The page shown. */
  section: ProfileSection;
  /** Open a chart or report about them. */
  onChart: (id: string) => void;
  onClose: () => void;
}

type Editing =
  | { kind: "event"; event?: ProfileEvent; initialKind?: string }
  | { kind: "names" }
  | { kind: "link"; link?: ProfileLink }
  | { kind: "details" }
  | { kind: "note"; note?: ProfileNote; biography?: boolean }
  | { kind: "cite"; citation?: ProfileSource; target?: number }
  | { kind: "source"; id: string }
  | { kind: "todo"; todo?: Todo }
  | { kind: "addMedia" }
  | { kind: "media"; id: string };

const isPersonal = (e: ProfileEvent) => e.type === "custom" && (isPersonalFact(e.edit?.customType) || PERSONAL_FACTS.some((k) => say(k) === e.label));

export function ProfilePage(props: PageProps) {
  const { personId, onSection } = props, nav = useContext(Nav);
  const [profile, setProfile] = useState<Profile>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<Editing>();
  const [todoError, setTodoError] = useState<string>();
  const [viewer, setViewer] = useState<number>();
  const [flash, setFlash] = useState<number>();
  const [relatives, setRelatives] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);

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

  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [props.section]);
  // a source number was clicked: its page is open by now
  useEffect(() => {
    if (flash === undefined) return;
    document.getElementById(`src-${flash}`)?.scrollIntoView({ block: "center" });
    const timer = setTimeout(() => setFlash(undefined), 1600);
    return () => clearTimeout(timer);
  }, [flash, props.section]);

  const p = profile?.person.id === personId ? profile : undefined;
  const owner: Owner = { kind: "person", id: personId };
  const familyOwners = useMemo(() => (p?.families ?? []).map((f) => ({ id: f.familyId, label: f.partner ? t("with {name}", { name: f.partner.name }) : t("Family without a partner") })), [p]);

  const showSource = (n: number) => {
    setFlash(n);
    onSection("sources");
  };
  const cites = (ns: number[]) => <Cites ns={ns} onSource={showSource} />;

  if (error) return (
    <div className="page"><Cross onClose={props.onClose} />
      <div className="page-msg"><p className="error" role="alert">{t("Can't load this person.")}</p><p className="muted small">{error}</p><button onClick={() => setAttempt(attempt + 1)}>{t("Try again")}</button></div>
    </div>
  );
  if (!p) return <div className="page"><Cross onClose={props.onClose} /><div className="page-msg"><div className="spinner" /></div></div>;

  const name = p.names[0];
  const timeline = p.events.filter((e) => !isPersonal(e) && (relatives || e.kind !== "relative"));
  const personal = p.events.filter(isPersonal);
  const birthEvent = p.events.find((e) => e.kind === "own" && (e.type === "birth" || e.type === "christening" || e.type === "baptism"));
  const deathEvent = p.events.find((e) => e.kind === "own" && (e.type === "death" || e.type === "burial"));
  const s = p.stats, todos = p.todos.filter((x) => !x.done);
  // what a new source can be for: the person, each name, each own or family fact
  const citeChoices: CiteChoice[] = [
    { target: { kind: "person", id: personId }, label: t("The person as a whole") },
    ...p.names.map((n, nameIndex) => ({ target: { kind: "person" as const, id: personId, nameIndex }, label: `${n.type}: ${n.full}` })),
    ...p.attributes.map((a) => ({ target: { kind: "person" as const, id: personId, attributeIndex: a.index }, label: `${keptWord(a.type)}: ${a.value}` })),
    ...p.links.map((l) => ({ target: { kind: "person" as const, id: l.of ? l.person.id : personId, link: { to: l.of ? personId : l.person.id, relation: l.relation } }, label: l.of ? t("{fact} of {name}", { fact: l.relation, name: l.person.name }) : `${l.relation}: ${l.person.name}` })),
    ...p.events.filter((e) => e.kind !== "relative" && e.edit).map((e) => ({
      target: { kind: "event" as const, id: e.id },
      label: [e.relative && e.kind === "family" ? t("{fact} (with {name})", { fact: e.label, name: e.relative.person.name }) : e.whose?.length ? t("{fact} of {name}", { fact: e.label, name: listOf(e.whose.map((x) => x.name)) }) : e.label, e.date, e.description].filter(Boolean).join(" · "),
    })),
  ];
  const edit = (e: Editing) => setEditing(e);
  const fix = (what: Missing) => {
    if (what.startsWith("birth")) edit({ kind: "event", event: birthEvent, initialKind: "birth" });
    else if (what.startsWith("death")) edit({ kind: "event", event: deathEvent, initialKind: "death" });
    else if (what === "photo") edit({ kind: "addMedia" });
    else if (what === "sources") edit({ kind: "cite" });
  };
  // someone who is only "Living" here isn't missing anything: it is kept from who looks
  const flag = s.missing.length > 0 && !(p.person.name === t("Living") && !may.living) && (
    <MissingFlag key={personId} missing={s.missing} choices={may.edit ? addChoices(props.graph, personId).filter((c) => c.as === "parent" && c.familyId !== "new") : []} onParent={(c) => props.onAdd(c)} onFix={fix} />
  );

  const groups: { title: string; items: [ProfileSection, string, number?][] }[] = [
    { title: t("Person"), items: [
      ["overview", t("Overview")], ["biography", t("Biography")], ["events", t("Facts"), s.facts], ["personal", t("Personal"), personal.length],
      ["names", t("Names"), p.names.length], ["details", t("Details"), p.attributes.length], ["notes", t("Notes"), p.notes.length],
      ["photos", t("Photos and documents"), p.media.length], ["sources", t("Sources"), p.sources.length], ["records", t("Record details")],
    ] },
    { title: t("Family"), items: [["family", t("Family")], ["others", t("Other people"), p.links.length], ["related", t("How are we related?")]] },
    { title: t("Find and do"), items: [
      ...(may.edit ? [["todo", t("To do"), todos.length] as [ProfileSection, string, number]] : []),
      ["charts", t("Charts and reports")],
      ...(canSearch(p) ? [["sites", t("Search on other sites")] as [ProfileSection, string]] : []),
      ...(may.edit ? [["merge", t("Merge with…")] as [ProfileSection, string]] : []),
    ] },
  ];
  const at = groups.some((g) => g.items.some(([id]) => id === props.section)) ? props.section : "overview"; // not everyone has every page

  // the one thing most often done on a page, in the same place on all of them
  const mains: Partial<Record<ProfileSection, [string, () => void]>> = {
    overview: [t("+ Add a fact"), () => edit({ kind: "event" })],
    events: [t("+ Add a fact"), () => edit({ kind: "event" })],
    biography: p.biography ? [t("✎ Edit the biography"), () => edit({ kind: "note", note: p.biography, biography: true })] : [t("Write a biography"), () => edit({ kind: "note", biography: true })],
    personal: [t("+ Add something personal"), () => edit({ kind: "event", initialKind: "p:Hobbies" })],
    names: [t("✎ Edit names"), () => edit({ kind: "names" })],
    details: p.attributes.length ? [t("✎ Edit details"), () => edit({ kind: "details" })] : [t("+ Add a detail"), () => edit({ kind: "details" })],
    notes: [t("+ Add a note"), () => edit({ kind: "note" })],
    photos: [t("+ Add a photo"), () => edit({ kind: "addMedia" })],
    sources: [t("+ Add a source"), () => edit({ kind: "cite" })],
    others: [t("+ Someone they knew"), () => edit({ kind: "link" })],
    todo: [t("+ To do"), () => edit({ kind: "todo" })],
  };
  const main = may.edit ? mains[at] : undefined;
  const todoList = (l: Todo[]) => <ul className="ck-list">{l.map((x) => <TodoItem key={x.id} personId={personId} todo={x} onEdit={() => edit({ kind: "todo", todo: x })} onError={setTodoError} />)}</ul>;
  const pictures = p.media.filter(isPicture), life = lifeInShort(p);
  const numbers = [
    s.siblings && tn(s.siblings, "{n} sibling", "{n} siblings"), s.children && tn(s.children, "{n} child", "{n} children"), s.grandchildren && tn(s.grandchildren, "{n} grandchild", "{n} grandchildren"),
    s.descendants && (s.descendantGenerations > 1 ? tn(s.descendants, "{n} descendant in {generations} generations", "{n} descendants in {generations} generations", { generations: s.descendantGenerations }) : tn(s.descendants, "{n} descendant", "{n} descendants")),
    s.ancestors && (s.ancestorGenerations > 1 ? tn(s.ancestors, "{n} known ancestor, {generations} generations back", "{n} known ancestors, {generations} generations back", { generations: s.ancestorGenerations }) : tn(s.ancestors, "{n} known ancestor", "{n} known ancestors")),
  ].filter(Boolean);

  return (
    <div className="page profile" role="region" aria-label={t("Profile of {name}", { name: p.person.name })}>
      <Cross onClose={props.onClose} />
      <div className="page-scroll" ref={scroller}>
        <div className="set-cols">
          <nav className="set-nav" aria-label={t("Pages of the profile")}>
            {groups.map((g) => (
              <div key={g.title}>
                <span className="field-label">{g.title}</span>
                {g.items.map(([id, label, n]) => (
                  <button key={id} className={id === at ? "on" : ""} aria-current={id === at ? "page" : undefined} onClick={() => onSection(id)}><span>{label}</span>{n ? <span className="muted">{count(n)}</span> : null}</button>
                ))}
              </div>
            ))}
          </nav>
          {/* the same, where there is no room beside the page */}
          <select className="set-pick" aria-label={t("Page of the profile")} value={at} onChange={(e) => onSection(e.target.value as ProfileSection)}>
            {groups.map((g) => <optgroup key={g.title} label={g.title}>{g.items.map(([id, label, n]) => <option key={id} value={id}>{label}{n ? ` (${n})` : ""}</option>)}</optgroup>)}
          </select>

          <div className="page-main">
            <div className="hero-actions">
              {main && <button className="primary" onClick={main[1]}>{main[0]}</button>}
              <PersonActions p={p} {...props} inProfile addFirst={at === "family"} />
            </div>
            <header className={`hero ${p.sex}${at === "overview" ? "" : " short"}`}>
              <Avatar person={p.person} size={at === "overview" ? 120 : 56} onClick={p.media.some(isPicture) ? () => setViewer(0) : undefined} />
              <div className="hero-text">
                <h1>{name?.full ?? p.person.name}{cites([...p.cites, ...(name?.cites ?? [])])}{may.edit && <button className="edit-btn" onClick={() => edit({ kind: "names" })} title={t("Names and sex")} aria-label={t("Edit names and sex")}>✎</button>}<PrivateTag on={p.private} /> <StarButton id={personId} name={p.person.name} there={(x) => props.graph.persons.has(x)} /></h1>
                {at === "overview" ? <>
                {(name?.call || name?.nickname) && <div className="muted">{[name.call && t("Called {name}", { name: name.call }), name.nickname && `“${name.nickname}”`].filter(Boolean).join(" · ")}</div>}
                {p.names.length > 1 && <div className="muted small">{t("Also: {names}", { names: p.names.slice(1).map((n) => n.full).join(" · ") })}</div>}
                <div className="life">
                  <div>{[s.lifespan ?? p.person.years, s.age && (p.death ? s.age === "<1" ? t("lived less than a year") : t("lived to {age}", { age: ageWords(s.age) }) : inWords(s.age))].filter(Boolean).join(" · ") || <span className="muted">{t("No dates")}</span>} {flag}</div>
                  {!p.death && p.livingSet === false && p.person.years !== t("Deceased") && <div className="muted">{t("Deceased")}</div>}
                  <KinLine graph={props.graph} homeId={props.homeId} personId={personId} onOpen={() => onSection("related")} />
                </div>
                <PersonTags personId={personId} tags={p.tags} />
                </> : <div className="muted">{p.stats.lifespan || p.person.years} {flag}</div>}
              </div>
            </header>
            <h2 className="sr">{groups.flatMap((g) => g.items).find(([id]) => id === at)?.[1]}</h2>

            {at === "overview" && <>
              <Section title={t("The life in short")}>
                {life.length > 0 ? <dl className="life-short">{life.map((l, i) => (
                  <div key={i} className={`ls-${l.kind}`}><dt>{l.label}</dt><dd>
                    <LifeText l={l} onPerson={props.onPerson} />{cites(l.cites)}<PrivateTag on={l.event?.private} />
                    {may.edit && l.event && <button className="edit-btn" onClick={() => edit({ kind: "event", event: l.event })} title={t("Edit {label}", { label: l.event.label })} aria-label={t("Edit {label}", { label: l.event.label })}>✎</button>}
                  </dd></div>
                ))}</dl> : <p className="muted">{t("Nothing recorded about the life yet.")}{may.edit && ` ${t("“+ Add a fact” is where to start: a birth, a job, a place they lived.")}`}</p>}
                {p.biography && <p className="bio-excerpt">{excerpt(p.biography.html, 600)} <button className="link" onClick={() => onSection("biography")}>{t("Read it all")}</button></p>}
              </Section>
              {may.edit && todos.length > 0 && <Section title={t("To do")} actions={<button className="link" onClick={() => onSection("todo")}>{todos.length > 3 ? t("All {n}", { n: todos.length }) : t("Open")}</button>}>{todoList(todos.slice(0, 3))}</Section>}
              {pictures.length > 0 && <Section title={t("Photos")} actions={<button className="link" onClick={() => onSection("photos")}>{pictures.length > STRIP ? tn(pictures.length, "All {n} photos", "All {n} photos") : t("Photos and documents")}</button>}>
                <div className="photo-strip">{pictures.slice(0, STRIP).map((m, i) => <button key={m.id} className="thumb" onClick={() => setViewer(i)} title={m.title ?? ""}><img src={mediaThumbUrl(m)} alt={m.title ?? ""} loading="lazy" /></button>)}</div>
              </Section>}
              {numbers.length > 0 && <p className="numbers">{numbers.join(" · ")}</p>}
            </>}
            {at === "biography" && <Section title={t("Biography")}>
              {p.biography ? <div className="bio-full"><PrivateTag on={p.biography.private} /><RichNote note={p.biography} /></div> : !may.edit ? <p className="muted">{t("No biography yet.")}</p> : (
                <div className="empty">
                  <p className="muted">{t("No biography yet. A few lines about the life: where they lived, what they did, what people remember.")}</p>
                  {p.notes.length > 0 && <span className="muted small">{rich("You can also use one of the <a>notes</a> (“Use as biography”)", { a: (s) => <button className="link" onClick={() => onSection("notes")}>{s}</button> })}</span>}
                </div>
              )}
            </Section>}
            {at === "events" && <Section title={t("Facts")} actions={
              <label className="check small"><input type="checkbox" checked={relatives} onChange={(e) => setRelatives(e.target.checked)} /> {t("relatives' births and deaths")}</label>}>
              {timeline.length ? <ol className="timeline">{timeline.map((e) => <Fact key={e.id} e={e} onPerson={props.onPerson} cites={cites(e.cites)} onEdit={may.edit ? (ev) => edit({ kind: "event", event: ev }) : undefined} />)}</ol>
                : <p className="muted">{t("No facts yet.")}{may.edit && ` ${t("Add a birth, a marriage, a job, a move, or anything else you know.")}`}</p>}
            </Section>}
            {at === "personal" && <Section title={t("Personal")}>
              {personal.length ? (
                <div className="personal">
                  {personal.map((e) => (
                    <div key={e.id} className={`pcard${may.edit ? " opens" : ""}`} onClick={may.edit ? opensOnClick(() => edit({ kind: "event", event: e })) : undefined}>
                      <div className="pcard-head">{e.label}{cites(e.cites)}<PrivateTag on={e.private} />{may.edit && <button className="edit-btn" onClick={() => edit({ kind: "event", event: e })} aria-label={t("Edit {label}", { label: e.label })}>✎</button>}</div>
                      <div className="pcard-body">{e.description || <span className="muted">—</span>}</div>
                    </div>
                  ))}
                </div>
              ) : <p className="muted">{t("Hobbies, favourite music, books, food, places they loved, anecdotes…")}{!may.edit && ` ${t("Nothing here yet.")}`}</p>}
            </Section>}
            {at === "family" && <Section title={t("Family")}>
              <Family p={p} onPerson={props.onPerson} />
            </Section>}
            {at === "others" && <Section title={t("Other people")}>
              <OtherPeople p={p} cites={cites} onPerson={props.onPerson} onEdit={may.edit ? (link) => edit({ kind: "link", link }) : undefined} />
            </Section>}
            {at === "names" && <Section title={t("Names")}>
              <dl className="facts">
                {p.names.map((n, i) => (
                  <Row key={i} k={n.type}>
                    {n.full}{cites(n.cites)}
                    {(n.call || n.nickname || n.date) && <span className="muted"> · {[n.call && t("called {name}", { name: n.call }), n.nickname && `“${n.nickname}”`, n.date].filter(Boolean).join(" · ")}</span>}
                  </Row>
                ))}
              </dl>
            </Section>}
            {at === "details" && <Section title={t("Details")}>
              {p.attributes.length ? <dl className="facts">{p.attributes.map((a, i) => <Row key={i} k={keptWord(a.type)}>{a.value}{cites(a.cites)}<PrivateTag on={a.private} />
                {may.edit && <button className="link small row-act" onClick={() => edit({ kind: "cite", target: citeChoices.findIndex((c) => "attributeIndex" in c.target && c.target.attributeIndex === a.index) })}>{t("+ Source")}</button>}</Row>)}</dl>
                : <p className="muted">{t("Physical description, nationality, eye colour…")}{!may.edit && ` ${t("Nothing here yet.")}`}</p>}
            </Section>}
            {at === "notes" && <Section title={t("Notes")}>
              {p.notes.length ? p.notes.map((n) => (
                <div key={n.id} className="note-item">
                  <div className="note-item-bar">
                    <span className="note-label">{n.type ? keptWord(n.type) : t("Note")}</span><PrivateTag on={n.private} />
                    {may.edit && !p.biography && <button className="link" onClick={() => void api.edit({ cmd: "note.save", owner, noteId: n.id, type: BIOGRAPHY })}>{t("Use as biography")}</button>}
                    {may.edit && <button className="link" onClick={() => edit({ kind: "note", note: n })}>{t("✎ Edit")}</button>}
                  </div>
                  <RichNote note={n} />
                </div>
              )) : <p className="muted">{t("No notes yet.")}{may.edit && ` ${t("A note is for anything that isn't a fact: what you found, what you wonder about.")}`}</p>}
              {p.importNotes.length > 0 && (
                <details className="tech"><summary>{t("Gramps import log ({n})", { n: p.importNotes.length })}</summary>{p.importNotes.map((n) => <RichNote key={n.id} note={n} />)}</details>
              )}
            </Section>}
            {at === "todo" && <Section title={t("To do")}>
              {todoError && <p className="error" role="alert">{todoError}</p>}
              {p.todos.length ? todoList([...todos, ...p.todos.filter((x) => x.done)]) : <p className="muted">{t("Nothing on the list. Note here what you still want to find out: “find the confirmation”, “ask about the photo”.")}</p>}
            </Section>}
            {at === "photos" && <Section title={t("Photos and documents")}>
              <Gallery p={p} onOpen={setViewer} onEdit={may.edit ? (id) => edit({ kind: "media", id }) : undefined} />
            </Section>}
            {at === "sources" && <Section title={t("Sources")}>
              <SourceList sources={p.sources} flash={flash} onEdit={may.edit ? (c) => edit({ kind: "cite", citation: c }) : undefined} />
            </Section>}
            {at === "records" && <Section title={t("Record details")}>
              <dl className="facts">{p.technical.map((x, i) => <Row key={i} k={x.label}><code>{x.value}</code></Row>)}</dl>
            </Section>}
            {at === "related" && <Section title={t("How are we related?")}>
              <div className="kin-page"><HowRelated key={personId} graph={props.graph} homeId={props.homeId} startB={personId} onPerson={props.onPerson} /></div>
            </Section>}
            {at === "charts" && <Section title={t("Charts and reports")}><ChartTiles onOpen={props.onChart} /></Section>}
            {at === "sites" && <Section title={t("Search on other sites")}><OtherSites key={personId} personId={personId} choices={citeChoices} sources={p.sources} onSites={() => nav.open("search-sites")} /></Section>}
            {at === "merge" && <Section title={t("Merge with…")}><MergeWith key={personId} personId={personId} graph={props.graph} onDone={(kept) => { if (kept === personId) onSection("overview"); else props.onPerson(kept); }} /></Section>}
          </div>
        </div>
      </div>

      {editing?.kind === "addMedia" && <AddMedia owner={owner} ownerName={p.person.name} onClose={() => setEditing(undefined)} />}
      {editing?.kind === "media" && <MediaEditor mediaId={editing.id} graph={props.graph} onClose={() => setEditing(undefined)} onPerson={props.onPerson} />}
      {viewer !== undefined && <PhotoViewer media={p.media.filter(isPicture)} self={p.person} graph={props.graph} start={viewer} onClose={() => setViewer(undefined)} onPerson={props.onPerson} />}
      {editing?.kind === "event" && (
        <EventEditor key={editing.event?.id ?? "new"} graph={props.graph} event={editing.event} initialKind={editing.initialKind}
          owner={editing.event?.edit?.owner ?? owner} familyOwners={familyOwners} onClose={() => setEditing(undefined)} />
      )}
      {editing?.kind === "link" && <LinkDialog graph={props.graph} personId={personId} name={p.person.name} link={editing.link} onClose={() => setEditing(undefined)} />}
      {editing?.kind === "names" && (
        <NamesEditor personId={personId} names={p.names.map((n) => n.input)} sex={p.sex} living={p.livingSet} livingDerived={p.living} onClose={() => setEditing(undefined)} />
      )}
      {editing?.kind === "details" && <DetailsEditor owner={owner} details={p.attributes} onClose={() => setEditing(undefined)} />}
      {editing?.kind === "cite" && (
        <CitationEditor citation={editing.citation} choices={citeChoices} defaultTarget={editing.target} onClose={() => setEditing(undefined)}
          onSource={(id) => setEditing({ kind: "source", id })} />
      )}
      {editing?.kind === "source" && <SourceEditor sourceId={editing.id} onClose={() => setEditing(undefined)} />}
      {editing?.kind === "todo" && <TodoDialog personId={personId} name={p.person.name} todo={editing.todo} onClose={() => setEditing(undefined)} />}
      {editing?.kind === "note" && <NoteEditor owner={owner} note={editing.note} biography={editing.biography} onClose={() => setEditing(undefined)} />}
    </div>
  );
}

/** Photos on the overview. */
const STRIP = 8;
const ageWords = (age: string) => (age.startsWith("abt. ") ? t("about {age}", { age: age.slice(5) }) : age);
const inWords = (age: string) => (age === "<1" ? t("age less than a year") : t("age {age}", { age: ageWords(age) }));

/** What a line of the life says: "12 May 1901 in Lyon, to X and Y". */
function LifeText({ l, onPerson }: { l: LifeLine; onPerson: (id: string) => void }) {
  const names = l.people.map((x, i) => <span key={x.id}>{i > 0 && (l.kind === "born" ? ` ${t("and", undefined, "between two names")} ` : ", ")}<button className="link" onClick={() => onPerson(x.id)}>{x.name}</button>{l.kind === "children" && x.years && <span className="muted"> {x.years}</span>}</span>);
  const when = [l.date, l.place && t("in {place}", { place: l.place })].filter(Boolean).join(" ");
  const age = l.age && (l.kind === "died" || l.kind === "partner") ? <span className="muted">{when ? ", " : ""}{inWords(l.age)}</span> : null;
  if (l.kind === "work" || l.kind === "lived") return <>{l.text}</>;
  if (l.kind === "born") return <>{when}{names.length > 0 && <span>{when && ", "}{rich("to {parents}", { parents: names }, "born to them")}</span>}</>;
  if (l.kind === "partner") return <>{names}{when && names.length > 0 && ", "}{when}{age}</>;
  return <>{names}{when}{age}{l.text && <span className="muted"> · {l.text}</span>}</>;
}

const NONE: Record<Missing, Marked> = {
  birthDate: msg("No birth date"), birthPlace: msg("No birth place"), deathDate: msg("No death date"), deathPlace: msg("No death place"),
  parents: msg("No parents"), father: msg("No father"), mother: msg("No mother"), photo: msg("No photo"), sources: msg("No sources"),
};
/** What isn't recorded about them, small beside the years: "No sources", "3 things missing". A click says what, each with a way to add it. */
function MissingFlag({ missing, choices, onParent, onFix }: { missing: Missing[]; choices: AddChoice[]; onParent: (c: AddChoice) => void; onFix: (what: Missing) => void }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLSpanElement>(null), close = () => setOpen(false);
  useOutside(box, open ? close : undefined);
  const pick = (act: () => void) => () => { close(); act(); };
  const parent = (m: Missing) => m === "parents" || m === "father" || m === "mother";
  return (
    <span className="miss" ref={box}>
      <button className="miss-flag" aria-expanded={open} title={t("What is not recorded yet")} onClick={() => setOpen(!open)}>{missing.length > 1 ? tn(missing.length, "{n} thing missing", "{n} things missing") : say(NONE[missing[0]!])}</button>
      {open && (
        <div className="lm-pop" role={may.edit ? "menu" : undefined}>
          <span className="muted small">{may.edit ? t("Not recorded yet. Choose one to add it:") : t("Not recorded yet:")}</span>
          {!may.edit ? <ul>{missing.map((m) => <li key={m}>{say(MISSING[m])}</li>)}</ul> : missing.flatMap((m) => (parent(m)
            ? choices.map((c) => <button key={say(c.label)} role="menuitem" onClick={pick(() => onParent(c))}>+ {say(c.label)}</button>)
            : [<button key={m} role="menuitem" onClick={pick(() => onFix(m))}>+ {say(MISSING[m])}</button>]))}
        </div>
      )}
    </span>
  );
}
