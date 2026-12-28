// Editing who is related to whom: the "+" on the selected card,
// the add-a-relative form (a new person, or someone already in the tree), the
// link menus in the panel's Family section, and removing a person. Each action
// is one command (model/relations.ts): saved at once, undone with Ctrl+Z.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { familyTypeLabel, listOf, relationLabel, tn,
  alikeIndex, alikePeople, displayName, inEnglish, msg, say, t, type Marked, parseDateInput, search, years,
  type AlikeResult, type Likely, type ChildRelation, type EditCommand, type FamilyGraph, type FamilyType, type GraphPerson, type Profile, type Relation, type Sex,
} from "@atavus/model";
import type { TreeView } from "@atavus/treeview";
import { useBrought, type Brought } from "./Brought";
import { api, errorText } from "./api";
import { lower, rich } from "./words";
import { Avatar } from "./Avatar";
import { DateField, Dialog, Field, placeInput, PlaceField, type PlaceValue } from "./editors";
import { decided, versionShown } from "./together";
import { askMergeFamilies, sameFamilies } from "./MergeMore";
import { useSearchIndex } from "./search-index";

// ---------------------------------------------------------------- what can be added

export interface AddChoice {
  as: Relation;
  label: Marked;
  sex: Sex;
  /** The family to add into; "new" = a new one; undefined = let the dialog (or the server) choose. */
  familyId?: string | "new";
  hint?: Marked;
}

const nameOf = (g: FamilyGraph, id: string | undefined) => {
  const p = id ? g.persons.get(id) : undefined;
  return p ? displayName(p) : t("someone unknown");
};
export const partnersOf = (g: FamilyGraph, fid: string | undefined) =>
  (fid ? g.families.get(fid)?.partners ?? [] : []).map((id) => g.persons.get(id)).filter((p): p is GraphPerson => !!p);

/** The relatives that can be added to a person, in menu order. */
export function addChoices(g: FamilyGraph, id: string): AddChoice[] {
  const p = g.persons.get(id);
  if (!p) return [];
  const out: AddChoice[] = [];
  const pf = p.childOf[0];
  const parents = partnersOf(g, pf);
  // with one parent recorded, both are offered: the other may be of either sex (two mothers)
  if (parents.length < 2) out.push({ as: "parent", label: msg("Father"), sex: "M", familyId: pf }, { as: "parent", label: msg("Mother"), sex: "F", familyId: pf });
  out.push({ as: "partner", label: msg("Partner"), sex: p.sex === "M" ? "F" : p.sex === "F" ? "M" : "U" });
  out.push({ as: "child", label: msg("Son"), sex: "M" }, { as: "child", label: msg("Daughter"), sex: "F" });
  out.push({ as: "sibling", label: msg("Brother"), sex: "M", familyId: pf }, { as: "sibling", label: msg("Sister"), sex: "F", familyId: pf });
  if (parents.length) out.push({ as: "parent", label: msg("Other parents"), sex: "M", familyId: "new", hint: msg("Adoptive, step or foster parents") });
  return out;
}

/** A menu of the relatives that can be added; `onPick()` with nothing: find someone in the tree first. */
export function AddMenu({ graph, personId, onPick, onClose, style }: {
  graph: FamilyGraph; personId: string; onPick: (c?: AddChoice) => void; onClose: () => void; style?: React.CSSProperties;
}) {
  const box = useRef<HTMLDivElement>(null);
  useOutside(box, onClose);
  useLayoutEffect(() => { // near the bottom of the window it opens higher up, so that all of it can be reached
    const b = box.current, host = b?.offsetParent;
    if (b && host && style?.top !== undefined) b.style.top = `${Math.max(4, Math.min(Number(style.top), host.clientHeight - b.offsetHeight - 6))}px`;
  }, [style?.top]);
  useLayoutEffect(() => { if (style?.position !== "static") keepInside(box.current); }, [style?.position]);
  const choices = addChoices(graph, personId);
  return (
    <div className="add-menu" ref={box} style={style} role="menu" aria-label={t("Add a relative of {name}", { name: nameOf(graph, personId) })}>
      <div className="muted small">{t("Add to {name}", { name: nameOf(graph, personId) })}</div>
      {choices.map((c) => (
        <button key={say(c.label)} role="menuitem" className={`am-${c.sex}`} title={c.hint && say(c.hint)} onClick={() => onPick(c)}>
          <span className="am-dot" />{say(c.label)}
        </button>
      ))}
      <button role="menuitem" className="am-link" onClick={() => onPick()}>{t("Someone already in the tree…")}</button>
    </div>
  );
}

/** A menu under a button near the edge of the panel moves in, so that nothing in it is cut off. */
export function keepInside(menu: HTMLElement | null) {
  if (!menu) return;
  menu.style.translate = "";
  const around = menu.closest(".panel, .page"), r = menu.getBoundingClientRect();
  const left = around ? around.getBoundingClientRect().left + around.clientLeft : 0, right = left + (around?.clientWidth ?? innerWidth);
  const by = r.left < left + 8 ? left + 8 - r.left : Math.min(0, right - 8 - r.right);
  if (by) menu.style.translate = `${Math.round(by)}px 0`;
}

/** onClose undefined: closed already, so Esc and clicks are left to others. */
export function useOutside(ref: React.RefObject<HTMLElement | null>, onClose: (() => void) | undefined) {
  useEffect(() => {
    if (!onClose) return;
    const down = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    const t = setTimeout(() => addEventListener("pointerdown", down, true));
    addEventListener("keydown", key, true);
    return () => { clearTimeout(t); removeEventListener("pointerdown", down, true); removeEventListener("keydown", key, true); };
  }, [ref, onClose]);
}

// ---------------------------------------------------------------- the "+" on a card

/** On the card the mouse is over: nobody has to be chosen first. The chosen one (`not`) has its own. */
export function HoverPlus({ view, graph, not, onPick }: { view: TreeView; graph: FamilyGraph; not?: string; onPick: (personId: string, c?: AddChoice) => void }) {
  const [at, setAt] = useState<{ personId: string; key: string; copies: number }>(), held = useRef(false), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const leave = () => { timer.current = setTimeout(() => { if (!held.current) setAt(undefined); }, 250); }; // time to get from the card to its corner
    view.events.hover = (card) => { clearTimeout(timer.current); if (held.current) return; if (card) setAt(card); else leave(); };
    return () => { clearTimeout(timer.current); view.events.hover = undefined; };
  }, [view]);
  if (!at || at.personId === not || !graph.persons.has(at.personId)) return null;
  return <CardPlus key={at.key} view={view} graph={graph} personId={at.personId} cardKey={at.key} copies={at.copies} hover
    onHold={(on) => { held.current = on; clearTimeout(timer.current); if (!on) timer.current = setTimeout(() => setAt(undefined), 250); }} onPick={(c) => { held.current = false; setAt(undefined); onPick(at.personId, c); }} />;
}

/** A round "+" that follows a card around the tree, opening the add menu. */
export function CardPlus({ view, graph, personId, cardKey, copies, hover, onHold, onPick }: {
  view: TreeView; graph: FamilyGraph; personId: string; /** This card of theirs, when there are more. */ cardKey?: string; copies: number; hover?: boolean; /** The mouse is on it, or its menu is open. */ onHold?: (on: boolean) => void; onPick: (c?: AddChoice) => void;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  useEffect(() => {
    const place = () => {
      const b = btn.current;
      if (!b) return;
      const r = view.cardRect(personId, cardKey);
      const w = view.element.clientWidth, h = view.element.clientHeight;
      const show = r && r.h >= 26 && r.x + r.w > 0 && r.x < w && r.y + r.h > 0 && r.y < h;
      b.style.display = show ? "" : "none";
      if (show) b.style.transform = `translate(${Math.round(r.x + r.w - 11)}px, ${Math.round(copies > 1 ? r.y + r.h / 2 - 12 : r.y - 11)}px)`; // "×2" has the corner
    };
    place();
    return view.onFrame(place);
  }, [view, personId, cardKey, copies]);
  const shut = () => { setMenu(undefined); onHold?.(false); };
  useEffect(() => setMenu(undefined), [personId]);
  return (
    <>
      <button ref={btn} className={`card-plus${hover ? " hover" : ""}`} tabIndex={hover ? -1 : undefined} aria-label={t("Add a relative of {name}", { name: nameOf(graph, personId) })} title={t("Add a relative: father, mother, partner, child, sibling")}
        onPointerEnter={() => onHold?.(true)} onPointerLeave={() => { if (!menu) onHold?.(false); }}
        onClick={(e) => {
          const host = view.element.getBoundingClientRect(), r = e.currentTarget.getBoundingClientRect();
          setMenu(menu ? undefined : { x: Math.min(r.left - host.left, host.width - 210), y: r.bottom - host.top + 4 });
        }}>+</button>
      {menu && <AddMenu graph={graph} personId={personId} style={{ left: menu.x, top: menu.y }} onClose={shut}
        onPick={(c) => { setMenu(undefined); onPick(c); }} />}
    </>
  );
}

// ---------------------------------------------------------------- the add form

const deceasedGuess = (g: FamilyGraph, anchor: GraphPerson, as: Relation) => {
  if (as !== "parent") return false;
  const y = Number(/\d{4}/.exec(anchor.birth)?.[0]);
  return anchor.deceased || (!!y && y < 1945);
};

/** Add a relative: a new person (the basics), or someone already in the tree. */
/** Filled in from a suggestion, which is approved when it is saved. */
export interface SuggestedRelative { id: string; given: string; surname: string; birthDate: string; deathDate: string; dead: boolean; birthPlace: PlaceValue; deathPlace: PlaceValue; text?: string; brought: Brought }
export function AddRelativeDialog({ graph, personId, choice, suggested, onClose }: { graph: FamilyGraph; personId: string; choice: AddChoice; suggested?: SuggestedRelative; onClose: () => void }) {
  const anchor = graph.persons.get(personId)!;
  const [tab, setTab] = useState<"new" | "existing">("new");
  const famOptions = familyOptions(graph, anchor, choice);
  const [familyId, setFamilyId] = useState<string | undefined>(choice.familyId ?? famOptions.find((o) => o.preferred)?.id ?? famOptions[0]?.id);
  const fam = familyId && familyId !== "new" ? graph.families.get(familyId) : undefined;
  const surnameGuess = choice.as === "parent" ? (choice.sex === "M" ? anchor.surname : "")
    : choice.as === "sibling" ? anchor.surname
    : choice.as === "child" ? (anchor.sex === "M" ? anchor.surname : partnersOf(graph, fam?.id).find((x) => x.id !== anchor.id && x.sex === "M")?.surname ?? anchor.surname)
    : "";
  const [given, setGiven] = useState(suggested?.given ?? "");
  const [surname, setSurname] = useState(suggested ? suggested.surname : surnameGuess);
  const [sex, setSex] = useState<Sex | "">(choice.sex); // "": still to be chosen, for the next one
  /** Those added with "Add and another". */
  const [added, setAdded] = useState<string[]>([]);
  const several = !suggested && (choice.as === "child" || choice.as === "sibling");
  const [bDate, setBDate] = useState(suggested?.birthDate ?? "");
  const [bPlace, setBPlace] = useState<PlaceValue>(suggested?.birthPlace ?? null);
  const [deceased, setDeceased] = useState(() => suggested?.dead || deceasedGuess(graph, anchor, choice.as));
  const [dDate, setDDate] = useState(suggested?.deathDate ?? "");
  const [dPlace, setDPlace] = useState<PlaceValue>(suggested?.deathPlace ?? null);
  const [picked, setPicked] = useState<string>();
  const [otherParent, setOtherParent] = useState<string>(); // a child's other parent, picked from the tree
  const [rel, setRel] = useState<ChildRelation>(choice.familyId === "new" && choice.as === "parent" ? "adopted" : "birth");
  const pickingOther = familyId === PICK_OTHER;
  const [lookFor, setLookFor] = useState(""); // carried to the picker when someone found is chosen instead
  const nameIndex = useMemo(() => alikeIndex(graph), [graph]);
  const alike = useMemo(() => {
    const b = yearTyped(bDate), d = deceased ? yearTyped(dDate) : undefined;
    return alikePeople(graph, nameIndex, { given, surname, sex: sex || "U", born: b?.year, bornAbout: b?.about, died: d?.year, anchorId: personId, as: choice.as });
  }, [graph, nameIndex, given, surname, sex, bDate, dDate, deceased, personId, choice.as]);
  const from = useBrought(suggested?.brought, "relative");
  const useThis = (id: string | undefined, name: string) => { setPicked(id); setLookFor(name); setTab("existing"); };

  const forWhom = displayName(anchor), title = added.length ? ANOTHER[choice.as === "father" || choice.as === "mother" ? "parent" : choice.as](forWhom)
    : choice.familyId === "new" && choice.as === "parent" ? t("Add other parents for {name}", { name: forWhom }) : t("Add a {relation} for {name}", { relation: lower(say(choice.label)), name: forWhom });
  const save = async () => {
    if (pickingOther && !otherParent) throw new Error(t("Pick the other parent from the list."));
    const fid = pickingOther ? undefined : familyId as string | undefined;
    const how = { ...(pickingOther ? { otherParentId: otherParent } : {}), ...(choice.as !== "partner" && rel !== "birth" ? { rel } : {}) };
    let cmd: EditCommand;
    if (tab === "existing") {
      if (!picked) throw new Error(t("Pick someone from the list."));
      cmd = { cmd: "relation.add", personId, as: choice.as, relativeId: picked, familyId: fid, ...how };
      if (from.cites.length) cmd = { cmd: "batch", commands: [cmd, ...from.cites.map((c): EditCommand => ({ cmd: "citation.save", target: { kind: "person", id: picked }, ...c }))] };
    } else {
      if (!given.trim() && !surname.trim()) throw new Error(t("Give a first or last name."));
      const death = deceased && (dDate.trim() || dPlace);
      cmd = {
        cmd: "person.add", relative: { personId, as: choice.as, familyId: fid, ...how },
        person: {
          given, surname, sex: sex as Sex, birthDate: bDate || undefined, birthPlace: placeInput(bPlace) ?? undefined,
          ...(death ? { deathDate: dDate || undefined, deathPlace: placeInput(dPlace) ?? undefined } : {}),
          // "living" is worked out from the dates; only "deceased, no dates" needs saying
          ...(deceased && !death ? { living: false } : {}),
          ...(from.cites.length && { cites: from.cites }),
        },
      };
    }
    await api.edit(cmd, suggested?.id, from.scan);
  };
  /** The parents, the surname and the kind of relation stay; so does living or deceased. Whether it is a son or a daughter is asked again. */
  const another = async () => {
    const before = new Set(anchor.partnerIn);
    await save();
    decided(versionShown()); // our own change is no news to this form
    const name = tab === "existing" ? nameOf(graph, picked) : [given, surname].map((s) => s.trim()).filter(Boolean).join(" ");
    setAdded((l) => [...l, name]);
    setGiven(""); setSex(""); setBDate(""); setBPlace(null); setDDate(""); setDPlace(null); setPicked(undefined); setLookFor("");
    // a child with an unknown other parent made a family: the next one belongs in it too
    if (choice.as === "child" && familyId === "new") {
      const made = (await api.graph()).persons.get(personId)?.partnerIn.filter((f) => !before.has(f)) ?? [];
      if (made.length === 1) setFamilyId(made[0]);
    }
    setTimeout(() => document.querySelector<HTMLElement>("form.dialog [data-autofocus]")?.focus());
  };

  return (
    <Dialog title={title} onClose={onClose} onSave={save} saveLabel={suggested ? t("Approve and add") : t("Add")} another={several ? { label: t("Add and another"), run: another, some: added.length > 0 } : undefined}>
      {added.length > 0 && <p className="added" role="status">{t("Added: {names}", { names: added.join(", ") })}</p>}
      {suggested?.text && <p className="sg-said">{suggested.text}</p>}
      <div className="seg add-rel" role="tablist">
        <button type="button" role="tab" className={tab === "new" ? "on" : ""} onClick={() => setTab("new")}>{t("New person")}</button>
        <button type="button" role="tab" className={tab === "existing" ? "on" : ""} onClick={() => { setTab("existing"); setTimeout(() => document.querySelector<HTMLInputElement>(".picker input")?.focus()); }}>{t("Someone already in the tree")}</button>
      </div>
      <LinkFields graph={graph} anchor={anchor} as={choice.as} options={famOptions} family={familyId} onFamily={setFamilyId} other={otherParent} onOther={setOtherParent} rel={rel} onRel={setRel} />
      {choice.hint && <p className="muted small">{t("{hint}: a second set of parents, kept apart from the first.", { hint: say(choice.hint) })}</p>}
      {rel === "adopted" && <p className="muted small">{t("The date and place of the adoption can be added as a fact afterwards (Adoption, on the profile).")}</p>}
      {tab === "new" ? (
        <>
          <div className="qe-grid">
            <Field label={t("Given names")}><input data-autofocus value={given} onChange={(e) => setGiven(e.target.value)} /></Field>
            <Field label={t("Sex")}>
              <select value={sex} required onChange={(e) => setSex(e.target.value as Sex)}>
                {!sex && <option value="">{t("Choose")}</option>}
                <option value="M">{t("Male")}</option><option value="F">{t("Female")}</option><option value="X">{t("Other")}</option><option value="U">{t("Unknown")}</option>
              </select>
            </Field>
          </div>
          <Field label={t("Surname")}><input value={surname} onChange={(e) => setSurname(e.target.value)} /></Field>
          <div className="qe-grid two">
            <DateField label={t("Birth date")} value={bDate} onChange={setBDate} />
            <div className="seg small" role="radiogroup" aria-label={t("Living or deceased")}>
              <button type="button" role="radio" aria-checked={!deceased} className={!deceased ? "on" : ""} onClick={() => setDeceased(false)}>{t("Living")}</button>
              <button type="button" role="radio" aria-checked={deceased} className={deceased ? "on" : ""} onClick={() => setDeceased(true)}>{t("Deceased")}</button>
            </div>
          </div>
          <MaybeThem graph={graph} alike={alike} anchor={anchor} what={lower(say(choice.label))} onUse={useThis} name={`${given} ${surname}`.trim()} />
          <PlaceField label={t("Birth place")} value={bPlace} onChange={setBPlace} />
          {deceased && <>
            <DateField label={t("Death date")} value={dDate} onChange={setDDate} />
            <PlaceField label={t("Death place")} value={dPlace} onChange={setDPlace} />
          </>}
          {!suggested && <p className="muted small">{t("Everything else (other names, facts, photos, sources) goes on the profile.")}</p>}
        </>
      ) : (
        <PersonPicker key={`${lookFor} ${added.length}`} start={lookFor} graph={graph} exclude={personId} picked={picked} onPick={setPicked} label={pickingOther ? t("The child") : t("Name")} />
      )}
      {from.fields(tab === "new" ? given.trim() || t("this person") : t("whoever you pick"))}
    </Dialog>
  );
}

/** Which family a link goes into, and how the child in it is related: in the add form and in LinkTo.tsx. */
export function LinkFields({ graph, anchor, as, child = displayName(anchor), options, family, onFamily, other, onOther, rel, onRel }: {
  graph: FamilyGraph; anchor: GraphPerson; as: Relation; child?: string; options: FamOption[]; family?: string; onFamily: (id: string | undefined) => void;
  other?: string; onOther: (id: string) => void; rel: ChildRelation; onRel: (r: ChildRelation) => void;
}) {
  return (
    <>
      {options.length > 1 && (
        <Field label={as === "child" ? t("Other parent") : as === "partner" ? t("Family") : as === "sibling" ? t("Parents") : t("Together with")}>
          <select value={family ?? ""} onChange={(e) => onFamily(e.target.value || undefined)}>
            {options.map((o) => <option key={o.id ?? ""} value={o.id ?? ""}>{o.label}</option>)}
          </select>
        </Field>
      )}
      {family === PICK_OTHER && (
        <div className="sub-pick">
          <PersonPicker graph={graph} exclude={anchor.id} picked={other} onPick={onOther} label={t("Find them by name")} autoFocus={false} />
        </div>
      )}
      {as !== "partner" && (
        <Field label={as === "parent" ? t("How {child} is related to them", { child }) : as === "sibling" ? t("How they are related to the parents") : t("How the child is related")}>
          <select value={rel} onChange={(e) => onRel(e.target.value as ChildRelation)}>
            {CHILD_RELS.map((v) => <option key={v} value={v}>{v === "birth" ? t("Birth (biological)") : relationLabel(v)}</option>)}
          </select>
        </Field>
      )}
    </>
  );
}

const ANOTHER: Record<"parent" | "partner" | "child" | "sibling", (name: string) => string> = {
  parent: (name) => t("Add another parent for {name}", { name }), partner: (name) => t("Add another partner for {name}", { name }),
  child: (name) => t("Add another child for {name}", { name }), sibling: (name) => t("Add another sibling for {name}", { name }),
};
const yearTyped = (text: string) => { const { value, understood } = parseDateInput(text), y = understood ? value?.start?.y : undefined; return y ? { year: y, about: value?.mod !== "exact" } : undefined; };

/** Whoever is in the tree already and may be the one being added. */
function MaybeThem({ graph, alike, anchor, what, name, onUse }: {
  graph: FamilyGraph; alike: AlikeResult; anchor: GraphPerson; what: string; name: string; onUse: (id: string | undefined, name: string) => void;
}) {
  const { likely, named } = alike, few = named.length <= 3 && !likely.length;
  const shown = few ? named : likely.slice(0, 3), more = likely.length + named.length - shown.length;
  if (!shown.length && !more) return null;
  const look = (s: ReactNode) => <button type="button" className="link" onClick={() => onUse(undefined, name)}>{s}</button>;
  return (
    <div className="maybe" role="status">
      {shown.length > 0 && <strong>{tn(shown.length, "This might be someone already in the tree", "This might be one of these, already in the tree")}</strong>}
      <ul>{shown.map((a) => {
        const p = graph.persons.get(a.id)!, parents = partnersOf(graph, p.childOf[0]);
        return (
          <li key={a.id}>
            <Avatar person={p} size={30} />
            <span className="nm">{displayName(p)} <span className="muted">{years(p)}</span>
              <span className="muted small">{a.already ? t("Already here as {name}'s {relation}", { name: displayName(anchor), relation: what }) : [a.reasons.join(", "), parents.length ? t("child of {names}", { names: listOf(parents.map(displayName)) }) : ""].filter(Boolean).join(" · ")}</span></span>
            {!a.already && <button type="button" onClick={() => onUse(a.id, displayName(p))}>{t("Use this person")}</button>}
          </li>
        );
      })}</ul>
      {more > 0 && <p className="small">{shown.length ? tn(more, "{n} more person in the tree with a name like this.", "{n} more people in the tree with a name like this.") : tn(more, "{n} person in the tree with a name like this.", "{n} people in the tree with a name like this.")}{" "}
        {shown.length ? look(t("Look among them")) : rich("<a>Look among them</a>, or add a birth year to see who fits", { a: look })}</p>}
    </div>
  );
}

export interface FamOption { id?: string; label: string; preferred?: boolean }
/** The "other parent" choice that opens a person picker. */
export const PICK_OTHER = "pick-other";

/** Which family the new link goes into, when there is a choice. */
export function familyOptions(g: FamilyGraph, anchor: GraphPerson, c: AddChoice): FamOption[] {
  const famLabel = (fid: string) => {
    const ps = partnersOf(g, fid);
    return ps.length ? listOf(ps.map(displayName)) : t("unknown parents");
  };
  if (c.as === "child") {
    if (c.familyId && c.familyId !== "new") return []; // asked for from a family's menu
    const opts: FamOption[] = anchor.partnerIn.map((fid) => {
      const other = partnersOf(g, fid).find((x) => x.id !== anchor.id);
      return { id: fid, label: other ? displayName(other) : t("Not known (the children with no other parent)") };
    });
    opts.push({ id: "new", label: anchor.partnerIn.length ? t("Not known, or not in the tree yet") : t("Not known yet") });
    opts.push({ id: PICK_OTHER, label: t("Someone else already in the tree…") });
    return opts;
  }
  if (c.as === "partner") {
    const open = anchor.partnerIn.filter((fid) => partnersOf(g, fid).length < 2);
    if (!open.length) return [];
    return [
      ...open.map((fid) => {
        const n = g.families.get(fid)?.children.length ?? 0;
        return { id: fid, label: tn(n, "Other parent of {name}'s child with no other parent", "Other parent of {name}'s {n} children with no other parent", { name: displayName(anchor) }), preferred: n > 0 };
      }),
      { id: undefined, label: t("A new partner (a family of their own)") },
    ];
  }
  if (c.as === "parent") {
    // which parent the new one is paired with: any set with a free place, or a set of their own
    const open = anchor.childOf.filter((fid) => partnersOf(g, fid).length < 2);
    if (!open.length) return [];
    return [
      ...open.map((fid) => {
        const ps = partnersOf(g, fid);
        const rel = g.families.get(fid)?.relation?.[anchor.id];
        return { id: fid, label: (ps.length ? displayName(ps[0]!) : t("The parents' family (no parents recorded yet)")) + (rel && rel !== "birth" ? ` (${lower(relationLabel(rel))})` : "") };
      }),
      { id: "new", label: t("No one: a separate set of parents") },
    ];
  }
  if (c.familyId === "new") return [];
  if (anchor.childOf.length > 1) return anchor.childOf.map((fid) => ({ id: fid, label: t("Child of {names}", { names: famLabel(fid) }) }));
  return [];
}

/** Find someone in the tree by name; their years and parents tell people with the same name apart. */
export function PersonPicker({ graph, exclude, picked, onPick, label = t("Name"), autoFocus = true, start = "", onName, nameLabel, focusNow, likely }: {
  graph: FamilyGraph; exclude?: string; picked?: string; onPick: (id: string) => void; label?: string; autoFocus?: boolean; /** Looked for at first. */ start?: string;
  /** What was typed can also be taken as it is; nameLabel is how that is offered. */ onName?: (name: string) => void; nameLabel?: (q: string) => ReactNode; /** Opened in a form that is there already. */ focusNow?: boolean;
  /** Offered before anything is typed, and first among those found. */ likely?: Likely[];
}) {
  const index = useSearchIndex(graph);
  const [q, setQ] = useState(start);
  const hits = useMemo(() => {
    if (!q.trim() && likely) return likely.slice(0, 8).map((l) => l.id);
    const all = q.trim() ? search(index, q, likely ? 400 : 40).filter((id) => id !== exclude) : [], near = new Set(likely?.map((l) => l.id));
    const found = near.size ? [...all.filter((id) => near.has(id)), ...all.filter((id) => !near.has(id))] : all;
    // whoever is picked stays in sight, also among many with the same name
    return (picked && q === start && graph.persons.has(picked) ? [picked, ...found.filter((id) => id !== picked)] : found).slice(0, 12);
  }, [index, q, exclude, picked, start, graph, likely]);
  const parentsText = (p: GraphPerson) => {
    const as = likely?.find((l) => l.id === p.id)?.as;
    if (as) return as;
    const ps = partnersOf(graph, p.childOf[0]);
    return ps.length ? t("child of {names}", { names: listOf(ps.map(displayName)) }) : "";
  };
  return (
    <div className="picker">
      <Field label={label}><input type="search" autoFocus={focusNow} data-autofocus={autoFocus || undefined} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Type a name")} spellCheck={false} /></Field>
      <div className="sr" role="status">{q.trim() && hits.length ? t("{n} found", { n: hits.length }) : ""}</div>
      {likely && !q.trim() && hits.length > 0 && <span className="muted small">{t("Close family:")}</span>}
      <ul className="pick-list" role="listbox" aria-label={likely && !q.trim() ? t("Close family") : t("People found")}>
        {q.trim() && !hits.length && !onName && <li className="muted" role="status">{t("No one found")}</li>}
        {hits.map((id) => {
          const p = graph.persons.get(id)!;
          return (
            <li key={id} role="none">
              <button type="button" role="option" aria-selected={picked === id} className={picked === id ? "on" : ""} onClick={() => onPick(id)}>
                <Avatar person={p} size={30} />
                <span className="nm">{displayName(p)} <span className="muted">{years(p)}</span>
                  <span className="muted small">{parentsText(p)}</span></span>
              </button>
            </li>
          );
        })}
        {onName && q.trim() && <li role="none"><button type="button" role="option" aria-selected={false} onClick={() => onName(q.trim())}><span>{nameLabel?.(q.trim())}</span></button></li>}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- link menus in the panel

export interface MenuItem { label: string; run: () => Promise<unknown>; confirm?: string; danger?: boolean }

/** A "⋯" button with a few actions; risky ones ask first, in the menu itself. */
export function LinkMenu({ title, items, extra }: { title: string; items: MenuItem[]; extra?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<MenuItem>();
  const [error, setError] = useState<string>();
  const box = useRef<HTMLDivElement>(null);
  const close = () => { setOpen(false); setAsking(undefined); setError(undefined); };
  useOutside(box, open ? close : undefined);
  const go = async (it: MenuItem) => {
    if (it.confirm && asking !== it) { setAsking(it); return; }
    try { await it.run(); close(); } catch (e) { setError(errorText(e)); }
  };
  return (
    <span className="link-menu" ref={box}>
      <button className="lm-btn" aria-label={title} title={title} onClick={(e) => { e.stopPropagation(); if (open) close(); else setOpen(true); }}>⋯</button>
      {open && (
        <div className="lm-pop" role="menu">
          {extra}
          {items.map((it) => (
            <div key={it.label}>
              <button role="menuitem" className={it.danger ? "danger-quiet" : ""} onClick={() => void go(it)}>{it.label}</button>
              {asking === it && (
                <div className="lm-ask">
                  <p>{it.confirm}</p>
                  <div><button className="danger" onClick={() => void go(it)}>{it.label}</button> <button onClick={() => setAsking(undefined)}>{t("No")}</button></div>
                </div>
              )}
            </div>
          ))}
          {error && <p className="error small">{error}</p>}
        </div>
      )}
    </span>
  );
}

const CHILD_RELS: ChildRelation[] = ["birth", "adopted", "step", "foster", "sponsored", "unknown"];
const relations = () => CHILD_RELS.map((v): [ChildRelation, string] => [v, relationLabel(v)]);
const FAMILY_TYPES: FamilyType[] = ["married", "unmarried", "civil", "unknown"];
const partnerships = () => FAMILY_TYPES.map((v): [FamilyType, string] => [v, v === "unknown" ? t("Not recorded") : familyTypeLabel(v)]);

function Choose<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => Promise<unknown> }) {
  const [error, setError] = useState<string>();
  return (
    <label className="lm-select">
      <span>{label}</span>
      <select value={value} onChange={(e) => void onChange(e.target.value as T).catch((x) => setError(errorText(x)))}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {error && <span className="error small">{error}</span>}
    </label>
  );
}

const edit = (c: EditCommand) => api.edit(c);

/** The menus for the panel's Family section (see parts.tsx Family). */
/** "Merge with …": the person's other families that could be the same one, entered twice. */
const mergeItems = (graph: FamilyGraph, fid: string, among: string[]): MenuItem[] => sameFamilies(graph, fid, among).map((id) => {
  const f = graph.families.get(id)!, kids = f.children.length;
  return { label: t("Merge with the family of {names} ({children})…", { names: listOf(partnersOf(graph, id).map(displayName)) || t("unknown parents"), children: kids ? tn(kids, "{n} child", "{n} children") : t("no children") }), run: async () => askMergeFamilies(fid, id) };
});

export function familyTools(p: Profile, graph: FamilyGraph, onAdd: (c: AddChoice) => void, onFact?: (kind: string) => void) {
  const me = p.person;
  const familyEvents = (fid: string) => p.events.filter((e) => e.kind === "family" && e.edit?.owner.id === fid).length;

  return {
    parents: (f: Profile["parents"][number]) => {
      const others = new Set<string>();
      for (const pid of [f.father?.id, f.mother?.id]) for (const fid of pid ? graph.persons.get(pid)?.partnerIn ?? [] : []) if (fid !== f.familyId) others.add(fid);
      for (const fid of graph.persons.get(me.id)?.childOf ?? []) others.delete(fid);
      const names = listOf([f.father?.name, f.mother?.name].filter((x) => x !== undefined)) || t("these parents");
      return (
        <LinkMenu title={t("Change the link to these parents")} extra={
          <Choose label={t("Relation")} value={f.rel ?? "birth"} options={relations()}
            onChange={(v) => edit({ cmd: "child.set", familyId: f.familyId, personId: me.id, fatherRel: v, motherRel: v })} />
        } items={[
          ...(p.parents.length > 1 && f.familyId !== p.parents[0]!.familyId ? [{
            label: t("Make these the main parents (shown in the tree)"),
            run: () => edit({ cmd: "parents.prefer", personId: me.id, familyId: f.familyId }),
          }] : []),
          ...[...others].map((fid) => ({
            label: t("Move to: child of {names}", { names: listOf(partnersOf(graph, fid).map(displayName)) || t("unknown parents") }),
            run: () => edit({ cmd: "child.move", personId: me.id, fromFamilyId: f.familyId, toFamilyId: fid }),
          })),
          ...mergeItems(graph, f.familyId, graph.persons.get(me.id)?.childOf ?? []),
          { label: t("Remove as child of {names}", { names }), danger: true,
            confirm: t("{name} is no longer listed as the child of {names}. Everyone stays in the tree.", { name: me.name, names }),
            run: () => edit({ cmd: "relation.remove", familyId: f.familyId, personId: me.id }) },
        ]} />
      );
    },
    parentsNote: (f: Profile["parents"][number]) =>
      f.rel === "adopted" && onFact && !p.events.some((e) => e.kind === "own" && e.type === "adoption") ? (
        <p className="small"><button className="link" onClick={() => onFact("adoption")}>{t("+ Add the adoption (date, place)")}</button></p>
      ) : null,
    family: (f: Profile["families"][number]) => {
      const fam = graph.families.get(f.familyId);
      const nKids = f.children.length, nEvents = familyEvents(f.familyId);
      const items: MenuItem[] = [{ label: f.partner ? t("Add a child with {name}", { name: f.partner.name }) : t("Add a child"), run: async () => onAdd({ as: "child", label: msg("Child"), sex: "U", familyId: f.familyId }) }, ...mergeItems(graph, f.familyId, graph.persons.get(me.id)?.partnerIn ?? [])];
      if (f.partner) items.push({
        label: t("Unlink {name} as partner", { name: f.partner.name }), danger: true,
        confirm: [
          t("{name} and {other} are no longer linked as partners; both stay in the tree.", { name: f.partner.name, other: me.name }),
          nKids ? tn(nKids, "{name} is then no longer listed as parent of their child.", "{name} is then no longer listed as parent of their {n} children.", { name: f.partner.name }) : "",
          !nKids && nEvents ? tn(nEvents, "Their family's fact (like a marriage) goes too.", "Their family's {n} facts (like a marriage) go too.") : "",
        ].filter(Boolean).join(" "),
        run: () => edit({ cmd: "relation.remove", familyId: f.familyId, personId: f.partner!.id }),
      });
      else if (fam && !nKids) items.push({ label: t("Remove this empty family"), danger: true, run: () => edit({ cmd: "relation.remove", familyId: f.familyId, personId: me.id }) });
      return (
        <LinkMenu title={t("Change this partnership")} items={items} extra={f.partner && (
          <Choose label={t("Partnership")} value={f.kind} options={partnerships()} onChange={(v) => edit({ cmd: "family.update", familyId: f.familyId, type: v })} />
        )} />
      );
    },
    child: (f: Profile["families"][number], c: Profile["families"][number]["children"][number]) => (
      <LinkMenu title={t("Change the link to {name}", { name: c.name })} extra={
        <Choose label={t("Relation to {name}", { name: me.name })} value={c.rel ?? "birth"} options={relations()}
          onChange={(v) => edit({ cmd: "child.set", familyId: f.familyId, personId: c.id, parent: { id: me.id, rel: v } })} />
      } items={[
        { label: t("Remove {name} as child", { name: c.name }), danger: true,
          confirm: t("{name} is no longer listed as the child of {names}. Everyone stays in the tree.", { name: c.name, names: listOf([me.name, f.partner?.name].filter((x) => x !== undefined)) }),
          run: () => edit({ cmd: "relation.remove", familyId: f.familyId, personId: c.id }) },
      ]} />
    ),
  };
}

// ---------------------------------------------------------------- removing a person

export function RemovePersonDialog({ p, view, graph, onClose }: { p: Profile; view: TreeView; graph: FamilyGraph; onClose: () => void }) {
  const parents = p.parents.reduce((n, f) => n + (f.father ? 1 : 0) + (f.mother ? 1 : 0), 0);
  const partners = p.families.filter((f) => f.partner).length;
  const children = p.families.reduce((n, f) => n + f.children.length, 0);
  const links = [parents && tn(parents, "{n} parent", "{n} parents"), partners && tn(partners, "{n} partner", "{n} partners"), children && tn(children, "{n} child", "{n} children")].filter((x) => x !== 0);
  const own = p.events.filter((e) => e.kind === "own").length + p.notes.length + (p.biography ? 1 : 0);
  const remove = async () => {
    // don't let the tree jump away: if this is the focus, a close relative takes over first
    if (view.focusId === p.person.id) {
      const next = [...p.families.map((f) => f.partner?.id), ...p.parents.flatMap((f) => [f.father?.id, f.mother?.id]), ...p.families.flatMap((f) => f.children.map((c) => c.id))]
        .find((id) => id && graph.persons.has(id));
      if (next) view.focusOn(next);
    }
    await api.edit({ cmd: "person.remove", personId: p.person.id });
  };
  return (
    <Dialog title={t("Remove {name} from the tree?", { name: p.person.name })} onClose={onClose} onSave={remove} saveLabel={t("Remove")} saveDanger>
      <p>{links.length ? t("{name} has {relatives}. The links go; the people stay.", { name: p.person.name, relatives: listOf(links) }) : t("{name} has no family links.", { name: p.person.name })}</p>
      {own > 0 && <p>{t("Their own facts and notes ({n}) are removed with them. Places, sources and photos stay, as do facts shared with others.", { n: own })}</p>}
      <p className="muted small">{t("You can undo this (Ctrl+Z).")}</p>
    </Dialog>
  );
}

