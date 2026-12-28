// Turning place texts into the place hierarchy. Shared by every importer, so
// "Haugen, Sunndal, Møre og Romsdal, Norge" from GEDCOM and the same title from
// Gramps end up as the same records: Norge once, Møre og Romsdal once (lying in
// Norge), and so on.

import { newId, type Id, type Place, type Tree } from "./tree";

/** Key for a place path: parts trimmed, compared without case. */
export function placeKey(parts: string[]): string {
  return parts.map((s) => s.trim().toLowerCase()).join(", ");
}

export function splitPlaceTitle(title: string): string[] {
  return title.split(",").map((s) => s.trim()).filter((s, i, a) => s || i < a.length - 1);
}

/**
 * Finds or creates the places for a title, largest first, and returns the
 * innermost place's id. `cache` maps path keys to ids; keep one per import.
 */
export class PlaceBuilder {
  readonly byKey = new Map<string, Id>();
  constructor(private tree: Tree) {}

  fromTitle(title: string): Id | undefined {
    const parts = splitPlaceTitle(title);
    if (!parts.length) return undefined;
    let parentId: Id | undefined;
    let id: Id | undefined;
    for (let i = parts.length - 1; i >= 0; i--) {
      const key = placeKey(parts.slice(i));
      id = this.byKey.get(key);
      if (!id) {
        id = newId();
        const p: Place = { id, name: parts[i] || "(blank)", enclosedBy: parentId ? [{ placeId: parentId }] : [], noteIds: [], citationIds: [], mediaRefs: [] };
        this.tree.places.set(id, p);
        this.byKey.set(key, id);
      }
      parentId = id;
    }
    return id;
  }
}
