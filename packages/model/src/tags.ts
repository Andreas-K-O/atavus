// Tags: labels of one's own on people ("Check in the church book",
// "Emigrated"). Only their names are kept, on each person: a tag is there for
// as long as someone has it. They are for those who edit; whoever can only
// look is never sent them (hide-living.ts).

import { t as t_, did, didN } from "./words";
import { EditError, personName, str, type Tx } from "./edit";
import { compareText } from "./locale";
import type { Id, Person, Tree } from "./tree";

const LONGEST = 60, MOST = 50;
export interface TagCount { name: string; people: number }

/** Every tag in use, by name. */
export function tagList(t: Tree): TagCount[] {
  const n = new Map<string, number>();
  for (const p of t.persons.values()) for (const x of p.tags ?? []) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].map(([name, people]) => ({ name, people })).sort((a, b) => compareText(a.name, b.name));
}
/** The same tag, however it is written: "emigrated" is "Emigrated". */
export const tagKey = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

export type TagCommand =
  /** Put tags on people, or take them off. */
  | { cmd: "tags.change"; personIds: Id[]; add?: string[]; remove?: string[] }
  /** Another name for a tag, on everyone who has it; the name of another tag makes them one. null: take it off everyone. */
  | { cmd: "tag.rename"; tag: string; to: string | null };

function nameFor(v: unknown, there: Map<string, string>): string {
  const s = str(v, t_("Tag"), 200)?.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!s) throw new EditError(t_("Give the tag a name."));
  if (s.length > LONGEST) throw new EditError(t_("A tag has at most {n} letters.", { n: LONGEST }));
  return there.get(tagKey(s)) ?? s;
}
const spelled = (t: Tree) => new Map(tagList(t).map((x) => [tagKey(x.name), x.name]));
function put(p: Person, tags: string[]) { if (tags.length) p.tags = [...tags].sort(compareText); else delete p.tags; }
const people = (n: number) => didN(n, "{n} person", "{n} people");

export function tagsChange(tx: Tx, c: Extract<TagCommand, { cmd: "tags.change" }>): string {
  if (!Array.isArray(c.personIds) || !c.personIds.length) throw new EditError(t_("Choose someone first."));
  const list = (v: unknown): unknown[] => { if (v !== undefined && !Array.isArray(v)) throw new EditError(t_("Tags must be a list.")); return (v as unknown[] | undefined) ?? []; };
  const there = spelled(tx.t), add = [...new Map(list(c.add).map((x) => nameFor(x, there)).map((x) => [tagKey(x), x])).values()], off = new Set(list(c.remove).map((x) => tagKey(nameFor(x, there))));
  if (!add.length && !off.size) throw new EditError(t_("Nothing to do."));
  const ids = [...new Set(c.personIds)];
  let changed = 0;
  for (const id of ids) {
    const was = tx.peek<Person>("persons", id);
    if (!was) throw new EditError(t_("Someone in the list no longer exists. Look again."));
    const kept = (was.tags ?? []).filter((x) => !off.has(tagKey(x))), had = new Set(kept.map(tagKey)), now = [...kept, ...add.filter((x) => !had.has(tagKey(x)))];
    if (now.length === (was.tags?.length ?? 0) && now.length === kept.length) continue;
    if (now.length > MOST) throw new EditError(t_("{name} would have more than {n} tags.", { name: personName(was), n: MOST }));
    put(tx.get<Person>("persons", id), now);
    changed++;
  }
  const all = (l: string[]) => l.map((x) => `“${x}”`).join(", "), whose = ids.length === 1 ? personName(tx.peek<Person>("persons", ids[0])) : people(changed);
  const gone = [...off].map((k) => there.get(k) ?? k);
  return add.length && gone.length ? did("Changed the tags of {whose}", { whose }) : add.length ? did("Tagged {whose} {tags}", { whose, tags: all(add) }) : did("Took {tags} off {whose}", { tags: all(gone), whose });
}

export function tagRename(tx: Tx, c: Extract<TagCommand, { cmd: "tag.rename" }>): string {
  const from = tagKey(str(c.tag, t_("Tag"), 200) ?? ""), there = spelled(tx.t), was = there.get(from);
  if (!was) throw new EditError(t_("That tag is no longer there."));
  // written another way it is still the same tag
  there.delete(from);
  const to = c.to === null ? undefined : nameFor(c.to, there), joins = to !== undefined && there.has(tagKey(to));
  let n = 0;
  for (const p of tx.t.persons.values()) {
    if (!p.tags?.some((x) => tagKey(x) === from)) continue;
    const rest = p.tags.filter((x) => tagKey(x) !== from && (!to || tagKey(x) !== tagKey(to)));
    put(tx.get<Person>("persons", p.id), to ? [...rest, to] : rest);
    n++;
  }
  return !to ? did("Took the tag “{tag}” off {whose}", { tag: was, whose: people(n) }) : joins ? did("Made the tag “{tag}” one with “{to}”", { tag: was, to }) : did("Renamed the tag “{tag}” to “{to}”", { tag: was, to });
}
