// Tree checker: the rules every tree must keep. Runs after every import, in
// tests, and later after edits. "error" = the tree is broken; "warning" =
// worth a look (Gramps trees often have some).

import { buildIndex, type TreeIndex } from "./index-tree";
import { forEachRef } from "./refs";
import { COLLECTIONS, type Collection, type Id, type Tree } from "./tree";

export interface Problem {
  severity: "error" | "warning";
  kind: string;
  collection: Collection;
  id: Id;
  message: string;
}

/** Records that are fine with nothing linking to them. */
const ROOTS = new Set<Collection>(["persons", "families", "sources", "repositories"]);

export function checkTree(t: Tree, ix: TreeIndex = buildIndex(t)): Problem[] {
  const out: Problem[] = [];
  const add = (severity: Problem["severity"], kind: string, collection: Collection, id: Id, message: string) =>
    out.push({ severity, kind, collection, id, message });

  // every record: its id is its key, and every link points at something that exists
  const seenIds = new Map<Id, Collection>();
  for (const c of COLLECTIONS) {
    for (const [key, obj] of t[c]) {
      const id = (obj as { id: Id }).id;
      if (id !== key) add("error", "id-mismatch", c, key, `stored under ${key} but has id ${id}`);
      const other = seenIds.get(id);
      if (other) add("error", "duplicate-id", c, id, `id also used in ${other}`);
      seenIds.set(id, c);
      forEachRef(c, obj, (target, ref, field) => {
        if (!t[target].has(ref)) add("error", "dangling-link", c, id, `${field} points at missing ${target} ${ref}`);
      });
    }
  }

  // families
  for (const f of t.families.values()) {
    if (f.fatherId && f.fatherId === f.motherId) add("error", "self-partner", "families", f.id, "same person is both partners");
    const kids = new Set<Id>();
    for (const c of f.children) {
      if (kids.has(c.personId)) add("error", "duplicate-child", "families", f.id, `child ${c.personId} listed twice`);
      kids.add(c.personId);
      if (c.personId === f.fatherId || c.personId === f.motherId) add("error", "own-child", "families", f.id, `${c.personId} is both partner and child`);
    }
    if (!f.fatherId && !f.motherId && !f.children.length) add("warning", "empty-family", "families", f.id, "family has no members");
  }

  // people
  for (const p of t.persons.values()) {
    if (!p.names.length) add("warning", "no-name", "persons", p.id, "person has no name");
    if (p.preferredParentFamilyId && !ix.parentFamilies.get(p.id)?.includes(p.preferredParentFamilyId))
      add("error", "bad-preferred-parents", "persons", p.id, "preferred parents are a family the person isn't a child in");
    for (const fid of p.familyOrder ?? [])
      if (!ix.partnerFamilies.get(p.id)?.includes(fid)) add("error", "bad-family-order", "persons", p.id, `familyOrder lists ${fid}, where the person isn't a partner`);
  }

  // nobody is their own ancestor
  const state = new Map<Id, 1 | 2>(); // 1 = on the current path, 2 = done
  const parentsOf = (pid: Id) => (ix.parentFamilies.get(pid) ?? []).flatMap((fid) => {
    const f = t.families.get(fid);
    return f ? [f.fatherId, f.motherId].filter((x): x is Id => !!x) : [];
  });
  for (const start of t.persons.keys()) {
    if (state.has(start)) continue;
    const stack: { id: Id; next: Id[] }[] = [{ id: start, next: parentsOf(start) }];
    state.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const n = top.next.pop();
      if (n === undefined) { state.set(top.id, 2); stack.pop(); continue; }
      const s = state.get(n);
      if (s === 1) { add("error", "own-ancestor", "persons", n, "person is their own ancestor"); continue; }
      if (s === 2) continue;
      state.set(n, 1);
      stack.push({ id: n, next: parentsOf(n) });
    }
  }

  // places: no loops in "lies in"
  for (const p of t.places.values()) {
    const seen = new Set<Id>([p.id]);
    let cur = p.enclosedBy[0]?.placeId;
    while (cur) {
      if (seen.has(cur)) { add("error", "place-loop", "places", p.id, "place lies inside itself"); break; }
      seen.add(cur);
      cur = t.places.get(cur)?.enclosedBy[0]?.placeId;
    }
  }

  // records nothing uses
  for (const c of COLLECTIONS) {
    if (ROOTS.has(c)) continue;
    for (const id of t[c].keys()) {
      if (!ix.usedBy.has(id)) add("warning", "unused", c, id, `${c.replace(/s$/, "")} is not used by anything`);
    }
  }
  return out;
}

/** Counts per severity and kind, for reports. */
export function summarize(problems: Problem[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of problems) {
    const k = `${p.severity}: ${p.kind}${p.kind === "unused" ? ` ${p.collection}` : ""}`;
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

/**
 * Guard: every string in a record that equals the id of another record must be
 * a link declared in refs.ts. Fails if a new link field is added to the model
 * but not to mapRefs.
 */
export function undeclaredLinks(t: Tree): string[] {
  const all = new Set<string>();
  for (const c of COLLECTIONS) for (const id of t[c].keys()) all.add(id);
  const out: string[] = [];
  for (const c of COLLECTIONS) {
    for (const obj of t[c].values()) {
      const declared: string[] = [];
      forEachRef(c, obj, (_t, id) => declared.push(id));
      const found: string[] = [];
      const walk = (v: unknown, key: string) => {
        if (typeof v === "string") { if (key !== "id" && all.has(v)) found.push(v); }
        else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
        else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
      };
      walk(obj, "");
      const rest = [...declared];
      for (const f of found) {
        const i = rest.indexOf(f);
        if (i < 0) out.push(`${c} ${(obj as { id: string }).id}: link to ${f} not declared in refs.ts`);
        else rest.splice(i, 1);
      }
    }
  }
  return out;
}
