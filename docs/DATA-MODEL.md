# Data model: the rules

How family tree data is stored and the rules that keep it from getting tangled.
Code: `packages/model/src` (`tree.ts` types, `refs.ts` links, `index-tree.ts`
back-links, `check.ts` checker, `places.ts` place hierarchy).

## 1. Shared things are records, stored once

Anything that more than one person, event or source can point at is a
**record** in its own collection (a table in `tree.sqlite`):

| Collection | What | Linked from |
|---|---|---|
| `persons` | a person | families (as partner or child) |
| `families` | a couple and/or their children | (root) |
| `events` | birth, marriage, census, … | persons, families (with a role: one census event can list a whole household) |
| `places` | farm, parish, municipality, county, country | events, other places ("lies in") |
| `sources` | a church book, census, website | citations |
| `citations` | "page 12 of this source, quality high" | any record that it supports |
| `repositories` | archive or library holding sources | sources |
| `notes` | free text | any record |
| `media` | photo or document file | any record (with an optional crop) |

So "Sunndal" is **one** place record. Every event in Sunndal points at it, and
farms in Sunndal say they lie in it. Renaming it, adding coordinates or
merging a duplicate is one change, not hundreds.

This matches Gramps. One difference: places in Gramps are often flat (full
texts, no "lies in" links). Atavus splits those texts into a hierarchy on import
(`PlaceBuilder`), so the same text from GEDCOM or Gramps gives the same records,
and equal texts (ignoring case and spacing) become one place. A Gramps tree
that already has a place hierarchy is taken over as it is.

## 2. Small values are embedded

Values that belong to one record and are never shared live **inside** it:
a person's names, attributes (`RIN`, reference numbers), dates, a child's
relation to each parent (birth, adopted, step, foster) and the crop of a
photo on a card. They have no ids of their own and are edited with their owner.

Rule of thumb: if two records could ever want to point at the same thing, it's
a record; otherwise it's embedded.

Some embedded details worth knowing:

- **Names** have a list of surnames, as in Gramps: a Norwegian name is often a
  patronymic plus a farm name ("Olsen" + "Haugen"), each with its origin.
- **Event links** (`EventRef`) carry what differs per participant: role, age
  at the event, own notes. The event itself (date, place, description) is
  shared, so one census event can list a whole household.
- **Photo links** (`MediaRef`) carry the crop used for that person's card
  (`region`), and where in the picture they are (`mark`: a dot or a square). `cut`
  ties a portrait to the larger photo it was cut from, and `paper` says it is a
  record about them, never a portrait by itself.
- **Links to others** (`Person.links`): a neighbour, an employer, a friend. Kept on
  one of the two and shown on both profiles, never in the tree.
- **Private** (`private`) can be on a person, a fact, a detail, a note, a photo, a source or a place. The server leaves
  those out of what people who can only look are sent.
- **Tags** (`Person.tags`) are only names: a tag exists as long as someone has it.
  They are working notes, left out of what people who can only look are sent.

## 3. Every link is stored once, on one side

A link lives on exactly one record:

- the **family** holds its partners and children (`fatherId`, `motherId`,
  `children`); the person does not list their families;
- the **event** holds its place; the **person or family** holds its events;
- the **citation** holds its source; the **place** holds what it lies in.

The other direction ("which families is Kari a child in", "which events
happened in Sunndal", "who cites this church book") is **derived** in memory by
`buildIndex` (about 0.1 s for the whole tree) and never stored. Two copies of a
link can disagree; one copy can't. (Gramps stores both sides, which is why it
needs "Check and Repair".)

Where the derived order isn't enough, a person holds an **ordering hint**
only: `preferredParentFamilyId` (which parents the tree shows) and
`familyOrder` (order of their own families). The checker rejects hints that
point at families the person isn't in.

## 4. One list of all links

`refs.ts` (`mapRefs`) is the single place that knows every link field of every
record type. Everything that needs links goes through it: the index, the
checker, deleting ("this place is still used by 12 events"), merging (repoint
every link from B to A, then delete B) and the exporters.

**Adding a link field:** add it to the type in `tree.ts` and to `mapRefs`. A
guard (`undeclaredLinks`, run in the tests and after import) fails if a record
holds another record's id in a field `mapRefs` doesn't know.

## 5. The checker

`checkTree` runs after every import, in the tests, and when someone opens Check the data.

- **Errors** (the tree is broken): a link to a missing record, a duplicate id,
  the same person as both partners, a child listed twice, a person who is their
  own child or their own ancestor, a place that lies inside itself, an ordering
  hint pointing at the wrong family.
- **Warnings** (worth a look): records nothing uses, people without a name,
  empty families.

The same tree can give more warnings from a GEDCOM file than from a Gramps
package: Gramps' GEDCOM export drops the links from many notes to their citations.

## 6. Nothing is lost

Each record has `ref`: the id it had in the source (GEDCOM `@I123@` or the
Gramps ID), and `uid` for MyHeritage/Gramps `_UID`. Anything an importer
doesn't understand goes into `raw` on the record it belongs to, as the original
tags, and the import report counts it. An exporter writes `raw` back.

## 7. What is not in the tree itself

- **Suggestions**, saved filters and the settings of a tree are in its `tree.sqlite` too, but
  not as records: they are not exported as GEDCOM or Gramps. Files sent along with a suggestion wait in
  `suggested/`, and become `media` when it is approved.
- **Accounts** and the **keys of AI apps** (`assistants.json`, as hashes) are beside the
  trees, not in them.

## 8. Changing the model later

- `tree.sqlite` stores each record as a JSON document plus `id` and `ref`
  columns, one table per collection. New optional fields need no database
  change.
- The `meta` table has `schema_version`. A change that alters existing
  records (renaming a field, splitting one) gets a numbered migration in
  `packages/store` that rewrites the documents once when an older tree is
  opened. A tree from a newer version is refused, not damaged.
- All edits go through one module of commands (`packages/model/src/edit.ts`:
  change names, save or remove an event, notes, details; and in
  `relations.ts`: add a person as a relative, link two people, take a link
  away, change how a child is related, move a child to another couple,
  remove a person) that keeps these rules. A command works on copies of the
  records it touches and returns a **Change**: a label for the history and,
  per record, the whole record before and after (null when it doesn't
  exist). Applying, undoing and redoing are the same step (put `after` or
  `before`). The server writes a change's records and its history row
  (`changes` table, schema 2: `undone` marks undone changes until a new
  change replaces them) in one transaction. The importers, the server and
  the UI never change records directly.
- A command only sets the fields it is about: sources, notes, photos and raw
  import data on an edited name or record are carried over. Removing an
  event also removes its notes and citations when nothing else uses them;
  places are shared and stay.
- Links between people live in families only, so linking means putting a
  person into a family (as partner 1 or 2, or as a child) and unlinking
  means taking them out. Nobody may become their own ancestor, partner or
  child. A family left with fewer than two people goes, with the events and
  notes only it used (the change records them, so undo restores them). A
  removed person's links go, and their own events and notes with them;
  relatives, places, sources, photos and events shared with others stay.
  Ordering hints (`preferredParentFamilyId`, `familyOrder`) are cleared when
  the family they name is left.
