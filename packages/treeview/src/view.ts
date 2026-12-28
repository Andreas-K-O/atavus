// The interactive family tree: layout, animation, pan/zoom, clicks and the
// expand/collapse badges, drawn by one of the renderers. No framework: the web
// app wraps it, and reads what it needs through events and getters.

import { listOf, msg, say, t, type ChildRelation, type FamilyGraph, type GraphPerson, type Marked } from "@atavus/model";
import { DEFAULT_LAYOUT, layoutFamily, type Layout, type LayoutNode, type LayoutOptions } from "@atavus/layout";
import { bindCamera, calm, FEEL, Mover, type Camera } from "./camera";
import { movesOf } from "./moves";
import { openedOf, type Opened } from "@atavus/layout/shown";
import { stepFrom, type Way } from "./steps";
import { canvasRenderer, domRenderer, readTheme, setsLabel, BADGE_H, CARD_H, type Action, type Item, type Renderer, type Theme } from "./render";

export type RendererKind = "dom" | "canvas";

/** The layout settings a user can change (the rest is internal state). */
export type ViewSettings = Pick<LayoutOptions, "ancestorGens" | "descendantGens" | "siblingDescendantGens" | "halfSiblingGens" | "autoCollapse" | "compactFromGen">;
export const DEFAULT_SETTINGS: ViewSettings = {
  ancestorGens: DEFAULT_LAYOUT.ancestorGens, descendantGens: DEFAULT_LAYOUT.descendantGens,
  siblingDescendantGens: DEFAULT_LAYOUT.siblingDescendantGens, halfSiblingGens: DEFAULT_LAYOUT.halfSiblingGens, autoCollapse: DEFAULT_LAYOUT.autoCollapse,
  compactFromGen: DEFAULT_LAYOUT.compactFromGen,
};

export interface TreeViewOptions {
  renderer?: RendererKind;
  /** URL of a person's card photo; undefined = initials. */
  photoUrl?: (p: GraphPerson, size?: number) => string | undefined;
  settings?: Partial<ViewSettings>;
}

export interface TreeViewEvents {
  /** A person was selected (single click) or the selection was cleared. */
  select?: (personId: string | undefined) => void;
  /** The focus person changed (double click, or focusOn). */
  focus?: (personId: string) => void;
  /** The people picked with Ctrl- or Shift-click changed. */
  pick?: (personIds: string[]) => void;
  /** A right-click (or a long press) on a card, at this place in the window. Without it the browser's own menu comes. */
  menu?: (personId: string, x: number, y: number) => void;
  /** The mouse came over a card (the key says which, when someone is shown more than once), or left it. */
  hover?: (card: { personId: string; key: string; copies: number } | undefined) => void;
}

/** Space around a tree that is shown whole. */
/** On the switch between sets of parents. */
const PARENT_KINDS: Record<ChildRelation, Marked> = {
  birth: msg("birth", "parents"), adopted: msg("adopted", "parents"), step: msg("step", "parents"), foster: msg("foster", "parents"), sponsored: msg("sponsored", "parents"), unknown: msg("unknown", "parents"),
};
const EDGE = 32;
/** Names on cards can still be read well. */
export const READABLE = 0.55;
/** The text size chosen in Look: 1, or more. */
export const textSize = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-size")) || 1;
/** A zoom for that text size: larger text is a nearer view. */
export const near = (s: number) => Math.min(1.5, s * textSize());

/** Cards on their way to their places; the camera moves by itself. */
interface Anim { from: Item[]; to: Item[]; start: number }
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export class TreeView {
  private graph: FamilyGraph | undefined;
  private _focusId = "";
  private _layout: Layout | undefined;
  private items: Item[] = [];
  private readonly mover = new Mover({ size: () => [this.el.clientWidth, this.el.clientHeight], range: () => [0.05, 2.5],
    dip: 0.3, // further out hundreds of cards change their look (lodFor), which takes long
    changed: () => (this.dirty = true) });
  private get cam() { return this.mover.cam; }
  private renderer: Renderer;
  private rendererKind: RendererKind;
  private cull = true;
  private readonly expanded = new Set<string>();
  private readonly collapsed = new Set<string>();
  private readonly expandedUp = new Set<string>();
  private readonly collapsedUp = new Set<string>();
  /** Which set of parents is shown for people with more than one (view only; the data's main set is the default). */
  private readonly parentChoice = new Map<string, string>();
  private readonly opts: LayoutOptions;
  private theme: Theme;
  private _selected: string | undefined;
  private picked: ReadonlySet<string> = new Set();
  private anim: Anim | undefined;
  /** The card last clicked or gone to, for people with several. */
  private at: string | undefined;
  /** The view is going to someone who became the middle of the tree. */
  private centring = false;
  /** Where the view was before it made room, and where it went. */
  private back: { was: Camera; now: Camera } | undefined;
  /** Until the light on people just added or brought back goes out. */
  private unmark: ReturnType<typeof setTimeout> | undefined;
  private dirty = true;
  private raf = 0;
  private lastClick: { id: string; t: number } | undefined;
  private readonly photoUrl: (p: GraphPerson, size?: number) => string | undefined;
  private readonly cleanup: (() => void)[] = [];
  readonly events: TreeViewEvents = {};
  private readonly frames = new Set<() => void>();
  /** Called after every drawn frame, for things that follow the cards; returns how to stop it. */
  onFrame(f: () => void): () => void { this.frames.add(f); return () => { this.frames.delete(f); }; }
  private over?: string;
  /** Timings of the last layout and frame, and cards drawn. */
  readonly live = { layoutMs: 0, frameMs: 0, drawn: 0 };

  constructor(private readonly el: HTMLElement, options: TreeViewOptions = {}) {
    el.classList.add("atavus-tree");
    this.photoUrl = options.photoUrl ?? (() => undefined);
    this.theme = readTheme(el);
    this.opts = {
      ...DEFAULT_LAYOUT, ...options.settings, cardW: this.theme.cardWidth, compactW: this.theme.cardWidthCompact,
      expanded: this.expanded, collapsed: this.collapsed, expandedUp: this.expandedUp, collapsedUp: this.collapsedUp,
      parentChoice: this.parentChoice,
    };
    this.rendererKind = options.renderer ?? "dom";
    this.renderer = this.makeRenderer(this.rendererKind);
    this.bindInput();
    const loop = (t: number) => { this.tick(t); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  // ---------------------------------------------------------------- public

  /** The element the tree is drawn in. */
  get element() { return this.el; }
  get focusId() { return this._focusId; }
  get selectedId() { return this._selected; }
  get layout() { return this._layout; }
  /** What is open now, for making the same tree elsewhere. */
  get opened(): Opened { return openedOf(this.opts, new Set(this._layout?.nodes.map((n) => n.personId))); }
  get settings(): ViewSettings {
    const { ancestorGens, descendantGens, siblingDescendantGens, halfSiblingGens, autoCollapse, compactFromGen } = this.opts;
    return { ancestorGens, descendantGens, siblingDescendantGens, halfSiblingGens, autoCollapse, compactFromGen };
  }

  /** Show a (new) tree, centred on `focusId`. */
  setGraph(graph: FamilyGraph, focusId: string) {
    this.graph = graph;
    this._layout = undefined;
    this.clearBranches();
    this.select(undefined);
    this.relayout(focusId, false);
    this.mover.set(this.centred(near(0.8)));
  }

  /**
   * The same tree with changed data (after an edit or undo): keeps the focus,
   * opened and closed branches, the selection and the camera; cards glide to
   * their new places, anchored on the selected person (the one being edited).
   * If the focus person is gone, the selected one or `fallbackFocus` takes over.
   */
  updateGraph(graph: FamilyGraph, fallbackFocus?: string) {
    if (!this.graph) return;
    const added = [...graph.persons.keys()].filter((id) => !this.graph!.persons.has(id));
    this.graph = graph;
    // a choice of parents that no longer applies (the set went, or became the main one) is dropped
    for (const [pid, fid] of this.parentChoice) {
      const sets = graph.persons.get(pid)?.childOf ?? [];
      if (!sets.includes(fid) || sets[0] === fid) this.parentChoice.delete(pid);
    }
    if (this._selected && !graph.persons.has(this._selected)) this.select(undefined);
    if ([...this.picked].some((id) => !graph.persons.has(id))) this.pick([...this.picked].filter((id) => graph.persons.has(id)));
    const fallback = fallbackFocus && graph.persons.has(fallbackFocus) ? fallbackFocus : undefined;
    const focus = graph.persons.has(this._focusId) ? this._focusId : this._selected ?? fallback ?? graph.persons.keys().next().value;
    if (!focus) return;
    const anchor = this._selected && this.items.some((i) => i.person.id === this._selected) ? this._selected : focus;
    this.relayout(focus, true, anchor);
    if (added.length && added.length <= 20) this.mark(added); // more is an import, not something to look for
  }

  /** Light up the cards of these people for a moment, so that one sees where they are. */
  private mark(ids: string[]) {
    clearTimeout(this.unmark);
    this.renderer.setFresh?.(new Set(ids));
    this.unmark = setTimeout(() => this.renderer.setFresh?.(new Set()), 2500);
  }

  /**
   * Make a person the focus and start afresh from them (opened/closed branches
   * reset). The selection stays (the app's panel may show someone not in the tree).
   * least: at this zoom or nearer.
   */
  focusOn(personId: string, least = 0) {
    if (!this.graph?.persons.has(personId)) return;
    this.clearBranches();
    this.relayout(personId, true, personId, least);
  }

  /** Select a person (their card gets highlighted); undefined clears. */
  select(personId: string | undefined) {
    if (personId === this._selected) return;
    this._selected = personId;
    this.renderer.setSelected(personId);
    this.dirty = true;
    this.events.select?.(personId);
  }

  /** Pick these people (their cards get marked), to act on together; [] clears. */
  pick(personIds: string[]) {
    if (!personIds.length && !this.picked.size) return;
    this.picked = new Set(personIds);
    this.renderer.setPicked(this.picked);
    this.dirty = true;
    this.events.pick?.(personIds);
  }

  /** Expand or collapse a branch, keeping the clicked card where it is on screen. */
  toggle(personId: string, action: Action, fromKey?: string) {
    if (action === "jump") return this.jumpToTree(personId);
    if (action === "cycle") return this.nextCopy(personId, fromKey);
    if (action === "parents") return this.nextParents(personId);
    if (action === "expand") { this.collapsed.delete(personId); this.expanded.add(personId); }
    else if (action === "collapse") { this.expanded.delete(personId); this.collapsed.add(personId); }
    else if (action === "up") { this.collapsedUp.delete(personId); this.expandedUp.add(personId); }
    else { this.expandedUp.delete(personId); this.collapsedUp.add(personId); }
    this.relayout(this._focusId, true, personId);
  }

  /** Show the next set of parents of a person with more than one (birth, adoptive, …), keeping their card in place. */
  nextParents(personId: string) {
    const sets = this.graph?.persons.get(personId)?.childOf ?? [];
    if (sets.length < 2) return;
    const at = Math.max(0, sets.indexOf(this.parentChoice.get(personId) ?? sets[0]!));
    const next = sets[(at + 1) % sets.length]!;
    if (next === sets[0]) this.parentChoice.delete(personId); else this.parentChoice.set(personId, next);
    this.collapsedUp.delete(personId); // the parents were asked for: show them
    this.relayout(this._focusId, true, personId);
  }

  /** Glide to the copy of a repeated person that carries their ancestors, and select it. */
  jumpToTree(personId: string) {
    const nodes = this._layout?.nodes ?? [];
    const target = nodes.find((n) => n.personId === personId && n.parentsShown) ?? nodes.find((n) => n.personId === personId && !n.treeElsewhere);
    if (!target) return;
    this.at = target.key;
    this.glideTo(target.x, target.y, Math.max(this.cam.s, near(READABLE)));
    this.select(personId);
  }

  /**
   * If the person's card is (partly) out of sight, glide it into view.
   * `coveredBottom`: pixels at the bottom of the view hidden by something on
   * top (a sheet on small screens).
   */
  reveal(personId: string, coveredBottom = 0) {
    // where the card and the view will be once they have stopped moving
    const cam = this.mover.goal, at = this.cardOf(personId, cam);
    if (!at) return;
    const r = this.rectOf(at, cam);
    const m = 24, W = this.el.clientWidth, H = this.el.clientHeight - coveredBottom;
    if (r.x >= m && r.y >= m && r.x + r.w <= W - m && r.y + r.h <= H - m) return;
    this.glideTo(at.x, at.y, cam.s, Math.max(H, CARD_H) / 2);
  }

  /**
   * Something came up beside the tree (the panel), and the view lost `lost`
   * pixels of its width: a tree that was in sight as a whole moves over, and
   * gets a little smaller if need be. Else that person's card stays in sight.
   */
  makeRoom(personId: string, lost: number, coveredBottom = 0) {
    const cam = this.mover.goal, b = this.bounds(), W = this.el.clientWidth, H = this.el.clientHeight;
    this.back = undefined;
    // on its way to someone, for the width there was
    if (this.mover.moving && this.centring) { this.mover.fly(this.centred(), FEEL.glide); return; }
    const m = 8, inside = (c: Camera, w: number, h: number) => b.x0 * c.s + c.x >= m && b.x1 * c.s + c.x <= w - m && b.y0 * c.s + c.y >= m && b.y1 * c.s + c.y <= h - m;
    if (lost > 0 && !coveredBottom && inside(cam, W + lost, H) && !inside(cam, W, H)) {
      const s = Math.min(cam.s, (W - 2 * EDGE) / (b.x1 - b.x0));
      if (s >= READABLE || s === cam.s) {
        const y = H / 2 - ((H / 2 - cam.y) / cam.s) * s, room = W - EDGE - b.x1 * s;
        const to = { s, x: Math.max(EDGE - b.x0 * s, Math.min(room, W / 2 - ((W / 2 - cam.x) / cam.s) * s)), y };
        this.back = { was: cam, now: to };
        this.mover.fly(to, FEEL.glide);
        return;
      }
    }
    this.reveal(personId, coveredBottom);
  }
  /** It went away again: back to where the tree was, unless someone moved it since. */
  giveBack() {
    const b = this.back, c = this.mover.goal;
    this.back = undefined;
    if (b && Math.abs(c.x - b.now.x) < 1 && Math.abs(c.y - b.now.y) < 1 && Math.abs(c.s - b.now.s) < 0.001) this.mover.fly(b.was, FEEL.glide);
  }

  /** The whole tree in the window. */
  fit() {
    const b = this.bounds(), W = this.el.clientWidth, H = this.el.clientHeight;
    if (!this._layout) return;
    const s = Math.max(0.05, Math.min(1, (W - 2 * EDGE) / (b.x1 - b.x0), (H - 2 * EDGE) / (b.y1 - b.y0)));
    this.mover.fly({ s, x: W / 2 - ((b.x0 + b.x1) / 2) * s, y: H / 2 - ((b.y0 + b.y1) / 2) * s }, FEEL.glide);
  }

  /** An arrow key went down: moves for as long as it is held. True: it was an arrow key. */
  steer(key: string) { return this.mover.steer(key); }

  /** From the selected card to the one that way, and select it; parents not shown yet are opened. */
  step(way: Way) {
    const at = this._selected && this.cardOf(this._selected, this.mover.goal);
    if (!at) return;
    const find = (from: LayoutNode) => stepFrom(from, way, this._layout!.nodes, this._layout!.edges);
    let next = find(at);
    if (!next && way === "up" && at.hiddenParents) {
      this.toggle(at.personId, "up", at.key);
      const now = this._layout!.nodes.find((n) => n.key === at.key);
      next = now && find(now);
    }
    if (!next) return;
    this.at = next.key;
    this.select(next.personId);
    this.reveal(next.personId);
  }

  /** The card of this person that was last chosen, else the one nearest the middle. */
  private cardOf(personId: string, cam: Camera): LayoutNode | undefined {
    const all = this._layout?.nodes.filter((n) => n.personId === personId) ?? [];
    return all.find((n) => n.key === this.at) ?? this.nearest(all, cam);
  }
  /** Around all cards, with their badges. */
  private bounds() {
    const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    for (const n of this._layout?.nodes ?? []) {
      b.x0 = Math.min(b.x0, n.x - n.w / 2); b.x1 = Math.max(b.x1, n.x + n.w / 2);
      b.y0 = Math.min(b.y0, n.y - CARD_H / 2); b.y1 = Math.max(b.y1, n.y + CARD_H / 2);
    }
    return b;
  }

  /**
   * Glide to the next card showing this person (reading order: top to bottom,
   * left to right, wrapping round), and select them. `fromKey`: the card the
   * user clicked; without it, the copy nearest the middle of the view.
   */
  nextCopy(personId: string, fromKey?: string) {
    const copies = this.items.filter((i) => i.person.id === personId).sort((a, b) => a.y - b.y || a.x - b.x);
    if (copies.length < 2) return;
    let at = copies.findIndex((i) => i.key === fromKey);
    if (at < 0) {
      const cx = (this.el.clientWidth / 2 - this.cam.x) / this.cam.s, cy = (this.el.clientHeight / 2 - this.cam.y) / this.cam.s;
      at = copies.reduce((best, c, i) => (Math.hypot(c.x - cx, c.y - cy) < Math.hypot(copies[best]!.x - cx, copies[best]!.y - cy) ? i : best), 0);
    }
    const next = copies[(at + 1) % copies.length]!;
    this.at = next.key;
    this.glideTo(next.x, next.y, Math.max(this.cam.s, near(READABLE)));
    this.select(personId);
  }

  /** Move the camera smoothly so world point (x, y) lands in the middle (or at screen height sy) at zoom s. */
  private glideTo(x: number, y: number, s: number, sy = this.el.clientHeight / 2) {
    this.mover.fly({ s, x: this.el.clientWidth / 2 - x * s, y: sy - y * s });
  }

  /** Change layout settings (generations shown, compact cards, auto-collapse). */
  setSettings(s: Partial<ViewSettings>) {
    Object.assign(this.opts, s);
    if (this._focusId) this.relayout(this._focusId, true);
  }

  /** How many cards show this person in the current view. */
  copiesOf(personId: string) {
    return this._layout?.nodes.filter((n) => n.personId === personId).length ?? 0;
  }

  /** Screen rectangle (relative to the view element) of a person's card nearest the middle, or of the card with this key. */
  cardRect(personId: string, key?: string): { x: number; y: number; w: number; h: number } | undefined {
    const best = (key !== undefined && this.items.find((i) => i.key === key && i.person.id === personId)) || this.nearest(this.items.filter((i) => i.person.id === personId), this.cam);
    return best && this.rectOf(best, this.cam);
  }
  private nearest<T extends { x: number; y: number }>(cards: T[], cam: Camera): T | undefined {
    const cx = this.el.clientWidth / 2, cy = this.el.clientHeight / 2;
    let best: T | undefined, bd = Infinity;
    for (const it of cards) {
      const d = Math.hypot(it.x * cam.s + cam.x - cx, it.y * cam.s + cam.y - cy);
      if (d < bd) { bd = d; best = it; }
    }
    return best;
  }
  private rectOf(c: { x: number; y: number; w: number }, { x, y, s }: Camera) {
    return { x: (c.x - c.w / 2) * s + x, y: (c.y - CARD_H / 2) * s + y, w: c.w * s, h: CARD_H * s };
  }

  /** Centre the focus person at zoom s. */
  centre(s = this.cam.s) { this.mover.fly(this.centred(s), FEEL.glide); this.centring = true; }

  zoomBy(factor: number) { this.mover.zoomBy(factor); }

  /** Read the theme's tokens again (after the look changed) and redraw. */
  refreshTheme() {
    this.theme = readTheme(this.el);
    this.opts.cardW = this.theme.cardWidth;
    this.opts.compactW = this.theme.cardWidthCompact;
    this.renderer.destroy();
    this.renderer = this.makeRenderer(this.rendererKind);
    if (this._focusId) this.relayout(this._focusId, false);
    this.renderer.setSelected(this._selected);
    this.renderer.setPicked(this.picked);
    this.dirty = true;
  }

  setRenderer(kind: RendererKind) {
    if (kind === this.rendererKind) return;
    this.renderer.destroy();
    this.rendererKind = kind;
    this.renderer = this.makeRenderer(kind);
    this.renderer.setItems(this.items);
    this.renderer.setSelected(this._selected);
    this.renderer.setPicked(this.picked);
    this.dirty = true;
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.unmark);
    for (const f of this.cleanup) f();
    this.renderer.destroy();
    this.el.classList.remove("atavus-tree", "dragging");
  }

  /** Measuring and testing handles (used from the browser console and by checks). */
  get debug() {
    return {
      live: this.live,
      cam: () => this.cam,
      items: () => this.items,
      setCull: (c: boolean) => { this.cull = c; this.dirty = true; },
      lookAt: (x: number, y: number, s = 0.8) => this.mover.set({ s, x: this.el.clientWidth / 2 - x * s, y: this.el.clientHeight / 2 - y * s }),
      mover: this.mover,
      frameCost: (kind: "pan" | "zoom", n = 120) => this.frameCost(kind, n),
      layoutCost: (n = 200) => {
        if (!this.graph) return {};
        const ids = [...this.graph.persons.keys()].slice(0, n);
        const t0 = performance.now();
        let cards = 0;
        for (const id of ids) cards += layoutFamily(this.graph, id, this.opts).nodes.length;
        return { avgMs: +((performance.now() - t0) / n).toFixed(3), avgCards: Math.round(cards / n) };
      },
    };
  }

  // ---------------------------------------------------------------- internals

  private makeRenderer(kind: RendererKind) {
    return kind === "dom" ? domRenderer(this.el, this.theme) : canvasRenderer(this.el, () => (this.dirty = true), this.theme);
  }

  /** The "⇄" switch: what it says and its tooltip. */
  private setsOf(person: GraphPerson): Item["parentSets"] {
    const g = this.graph!;
    const sets = person.childOf;
    const shown = Math.max(0, sets.indexOf(this.parentChoice.get(person.id) ?? sets[0]!));
    const kind = (fid: string) => {
      const r = g.families.get(fid)?.relation?.[person.id];
      return say(PARENT_KINDS[r ?? "birth"]);
    };
    const who = (fid: string) => {
      const names = (g.families.get(fid)?.partners ?? []).map((id) => g.persons.get(id)).filter(Boolean).map((p) => `${p!.given} ${p!.surname}`.trim());
      return names.length ? listOf(names) : t("unknown parents");
    };
    const next = sets[(shown + 1) % sets.length]!, kinds = sets.map(kind), twice = new Set(kinds).size < kinds.length;
    return {
      label: setsLabel(kinds, shown),
      other: shown !== 0,
      title: [
        t("{n} sets of parents: {kinds}.", { n: sets.length, kinds: kinds.join(", ") }),
        shown === 0 ? t("Showing {names} ({kind}, the main ones).", { names: who(sets[shown]!), kind: kind(sets[shown]!) }) : t("Showing {names} ({kind}).", { names: who(sets[shown]!), kind: kind(sets[shown]!) }),
        t("Click to show {names} ({kind}).", { names: who(next), kind: kind(next) }),
        ...(twice ? [t("Two sets of the same kind can mean the parents were entered twice: see Settings › Possible duplicates.")] : []),
      ].join(" "),
    };
  }

  private clearBranches() {
    this.expanded.clear(); this.collapsed.clear(); this.expandedUp.clear(); this.collapsedUp.clear();
  }

  private itemsOf(l: Layout): Item[] {
    const g = this.graph!;
    return l.nodes.map((n) => {
      const person = g.persons.get(n.personId)!;
      const it: Item = {
        key: n.key, person, role: n.role, duplicate: n.duplicate, copies: n.copies,
        hiddenChildren: n.hiddenChildren, childrenShown: n.childrenShown, hiddenParents: n.hiddenParents,
        parentsShown: n.parentsShown, treeElsewhere: n.treeElsewhere, compact: n.compact, w: n.w,
        x: n.x, y: n.y, alpha: 1,
      };
      if ((n.role === "focus" || n.role === "ancestor") && person.childOf.length > 1) it.parentSets = this.setsOf(person);
      const photo = this.photoUrl(person);
      if (photo) { it.photo = photo; const large = this.photoUrl(person, 256); if (large && large !== photo) it.photoLarge = large; }
      return it;
    });
  }

  /**
   * Camera around the focus card: in the middle (a little below centre, so more
   * ancestors fit), but moved so the tree doesn't leave empty screen on one side
   * while running off the other. A tree that fits is centred whole.
   */
  private centred(s = this.mover.goal.s): Camera {
    const l = this._layout;
    const f = l?.nodes.find((n) => n.role === "focus");
    const W = this.el.clientWidth, H = this.el.clientHeight;
    let x = W / 2 - (f?.x ?? 0) * s, y = H / 2 + 60 * s - (f?.y ?? 0) * s;
    if (l?.nodes.length) {
      const m = 24 + BADGE_H * s; // margin, with room for the badges
      const { x0, x1, y0, y1 } = this.bounds();
      const fit = (pos: number, lo: number, hi: number, size: number) =>
        (hi - lo) * s <= size - 2 * m
          ? size / 2 - ((lo + hi) / 2) * s // fits: centre it
          : Math.min(m - lo * s, Math.max(size - m - hi * s, pos)); // doesn't: no empty edge
      x = fit(x, x0, x1, W);
      y = fit(y, y0, y1, H);
    }
    return { x, y, s };
  }

  /**
   * Lay out around `newFocus`. With animation, every card moves from where it is
   * to where it goes. The `anchor` person stays put on screen; when the focus
   * changes, the camera then glides to centre the new focus. Someone who drags
   * or zooms meanwhile has the camera; the cards go on to their places.
   */
  private relayout(newFocus: string, animate: boolean, anchor = newFocus, least = 0) {
    if (!this.graph) return;
    const t0 = performance.now();
    const next = layoutFamily(this.graph, newFocus, this.opts);
    this.live.layoutMs = performance.now() - t0;
    const focusChanged = newFocus !== this._focusId;

    if (!animate || !this._layout) {
      this._layout = next; this._focusId = newFocus;
      this.items = this.itemsOf(next);
      this.renderer.setItems(this.items);
      this.dirty = true;
      if (focusChanged) this.events.focus?.(newFocus);
      return;
    }
    // move the new layout so the anchor's card lands exactly where it is now
    let sx = 0, sy = 0, held = false;
    for (const id of [anchor, newFocus, this._focusId]) { // someone who is gone cannot hold the rest
      const was = this.items.find((i) => i.person.id === id && i.role !== "partner") ?? this.items.find((i) => i.person.id === id);
      const now = next.nodes.find((n) => n.personId === id && n.role !== "partner") ?? next.nodes.find((n) => n.personId === id);
      if (was && now) { sx = was.x - now.x; sy = was.y - now.y; held = true; break; }
    }
    for (const n of next.nodes) { n.x += sx; n.y += sy; }
    const to = this.itemsOf(next);

    const oldEdges = this._layout.edges;
    this._layout = next; this._focusId = newFocus;
    const fits = this.inSight();
    if (focusChanged || !held || this.mover.goal.s < least) { this.mover.fly(this.centred(Math.max(least, this.mover.goal.s)), FEEL.cards); this.centring = true; this.back = undefined; }
    const arrives = this.inSight();
    if (calm() || !FEEL.cards) this.arrive();
    else {
      this.anim = { ...movesOf(this.items, oldEdges, to, next.edges, (i) => fits(i) || arrives(i)), start: 0 };
      this.items = this.anim.from.map((i) => ({ ...i }));
      this.renderer.setItems(this.items);
      this.dirty = true;
    }
    if (focusChanged) this.events.focus?.(newFocus);
  }

  /** What can be seen once the view has stopped, with a little around it. */
  private inSight(): (i: { x: number; y: number }) => boolean {
    const { x, y, s } = this.mover.goal, w = this.el.clientWidth, h = this.el.clientHeight, m = 150;
    return (i) => i.x * s + x > -m && i.x * s + x < w + m && i.y * s + y > -m && i.y * s + y < h + m;
  }

  /** Every card is in its place. */
  private arrive() {
    this.anim = undefined;
    this.items = this.itemsOf(this._layout!);
    this.renderer.setItems(this.items);
    this.dirty = true;
  }

  private tick(now: number) {
    this.mover.step(now);
    if (!this.mover.moving) this.centring = false;
    const a = this.anim;
    if (a) {
      a.start ||= now - 16; // the first picture already shows it
      const t = Math.min(1, (now - a.start) / FEEL.cards);
      const e = ease(t);
      for (let i = 0; i < this.items.length; i++) {
        const f = a.from[i]!, g = a.to[i]!, it = this.items[i]!;
        it.x = f.x + (g.x - f.x) * e; it.y = f.y + (g.y - f.y) * e; it.alpha = f.alpha + (g.alpha - f.alpha) * e;
      }
      if (t >= 1) this.arrive();
      this.dirty = true;
    }
    if (this.dirty && this._layout) {
      const t0 = performance.now();
      this.live.drawn = this.renderer.frame(this.items, this._layout.edges, this.cam, this.cull).drawn;
      this.live.frameMs = performance.now() - t0;
      this.dirty = false;
      for (const f of this.frames) f();
    }
  }

  private bindInput() {
    const el = this.el;
    const on = <K extends keyof HTMLElementEventMap>(t: EventTarget, type: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(type, f as EventListener, o);
      this.cleanup.push(() => t.removeEventListener(type, f as EventListener, o));
    };
    const hand = bindCamera(el, this.mover, { click: (e, stopped) => this.click(e, stopped), hover: (e) => this.hoverAt(e.pointerType === "touch" ? undefined : e) });
    on(el, "pointerleave", () => this.hoverAt(undefined));
    this.cleanup.push(hand.off);
    on(el, "contextmenu", (e) => {
      const hit = this.events.menu && this.hitAt(e);
      if (!hit) return;
      e.preventDefault();
      hand.cancel(); // letting go after a long press is not a click
      this.mover.stop();
      this.events.menu!(hit.item.person.id, e.clientX, e.clientY);
    });
    const ro = new ResizeObserver(() => (this.dirty = true));
    ro.observe(el);
    this.cleanup.push(() => ro.disconnect());
  }

  /** The card under the mouse, and its button there if any. */
  private hitAt(e: MouseEvent) {
    const r = this.el.getBoundingClientRect();
    let hit = this.renderer.pick(e.clientX - r.left, e.clientY - r.top, this.items, this.cam);
    if (!hit) {
      const t = document.elementFromPoint(e.clientX, e.clientY);
      const card = t?.closest(".card") as HTMLElement | null;
      const item = this.items.find((i) => i.key === card?.dataset.key);
      if (item) hit = { item, action: (t?.closest(".badge, .rep, .sets") as HTMLElement | null)?.dataset.action as Action | undefined };
    }
    return hit;
  }

  private hoverAt(e: PointerEvent | undefined) {
    if (!this.events.hover) return;
    const it = e && this.hitAt(e)?.item;
    if (it?.key === this.over) return;
    this.over = it?.key;
    this.events.hover(it && { personId: it.person.id, key: it.key, copies: it.copies });
  }

  /** stopped: the press stopped the view, which was still moving. */
  private click(e: PointerEvent, stopped: boolean) {
    const hit = this.hitAt(e);
    if (!hit) { if (!stopped) this.select(undefined); return; }
    if (this.anim && !this._layout!.nodes.some((n) => n.key === hit.item.key)) return; // it is fading away
    const id = hit.item.person.id;
    this.at = hit.item.key;
    if (hit.action) { this.toggle(id, hit.action, hit.item.key); return; }
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      this.pick(this.picked.has(id) ? [...this.picked].filter((x) => x !== id) : [...this.picked, id]);
      return;
    }
    // click: select; double click: focus on the person
    const now = performance.now();
    if (this.lastClick && this.lastClick.id === id && now - this.lastClick.t < 350 && id !== this._focusId) {
      this.lastClick = undefined;
      this.focusOn(id);
      return;
    }
    this.lastClick = { id, t: now };
    this.select(this._selected === id ? undefined : id);
  }

  /**
   * Frame cost without relying on requestAnimationFrame (which a hidden tab
   * throttles): draws n frames synchronously while panning or zooming, forcing
   * style and layout after each one. Paint is not included.
   */
  private frameCost(kind: "pan" | "zoom", n: number) {
    if (!this._layout) return {};
    const base = this.centred(0.8);
    const ts: number[] = [];
    const w = this.el.clientWidth, h = this.el.clientHeight;
    let drawn = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      let c: Camera;
      if (kind === "pan") c = { ...base, x: base.x + Math.sin(t * Math.PI * 2) * 3000, y: base.y + Math.sin(t * Math.PI * 4) * 300 };
      else {
        const s = 0.8 * Math.exp(-Math.sin(t * Math.PI) * 2.6);
        c = { s, x: w / 2 - ((w / 2 - base.x) / base.s) * s, y: h / 2 - ((h / 2 - base.y) / base.s) * s };
      }
      const t0 = performance.now();
      drawn = Math.max(drawn, this.renderer.frame(this.items, this._layout.edges, c, this.cull).drawn);
      void this.el.getBoundingClientRect();
      for (const c2 of this.el.querySelectorAll(".card")) { void (c2 as HTMLElement).offsetTop; break; }
      ts.push(performance.now() - t0);
    }
    this.mover.set(base);
    const s = [...ts].sort((a, b) => a - b);
    return { kind, renderer: this.rendererKind, maxCardsDrawn: drawn, avgMs: +(s.reduce((a, b) => a + b, 0) / n).toFixed(2), p95ms: +s[Math.floor(n * 0.95)]!.toFixed(2), worstMs: +s.at(-1)!.toFixed(2) };
  }
}
