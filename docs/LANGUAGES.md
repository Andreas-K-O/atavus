# Languages

English is written in the code. Every other language is one text file in
[`languages/`](../languages): `nb.po` is Norwegian, `sv.po` Swedish, `da.po` Danish, `de.po` German, `nl.po` Dutch,
`fr.po` French, `es.po` Spanish, `pt-BR.po` Portuguese (Brazil) and `it.po` Italian. What a file doesn't have is
shown in English, so a language can be used long before it is finished.

Each person chooses their language in **Settings › Look** or before signing in, for their own browser. Someone who is
there for the first time gets the language their browser asks for, when at least four fifths of it is translated.
What people write in the tree (names, notes, places, their own facts) is never translated.

## Add or improve a language

With the code at hand, `pnpm texts de` makes `languages/de.po`, with everything in it and the right number of forms. Later it says how far you are.
Without it:

1. Take [`languages/atavus.pot`](../languages/atavus.pot), the list of every text.
   Open it in [Poedit](https://poedit.net) (free) or any other program for `.po` files, choose *new translation*,
   and save it as the code of your language: `de.po`, `pt-BR.po`. A plain text editor works too.
2. Translate as much as you like, in any order.
3. Put the file in the folder `languages` beside the folder with the trees (with Docker `/data/languages`, on Windows in the
   folder shown at the bottom of Settings › Manage trees; `ATAVUS_LANGUAGES` can name another). It can be chosen at once, and a change to the file shows when the page is loaded again.
   A file there goes over the one the program comes with, text by text, so it can also hold just the few you want to be different.

### Where to begin

These come back everywhere. Decide on them first, and use the same word each time:

| English | What it is | nb | sv | da | de | nl | fr | es | pt-BR | it |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| fact | anything known about someone: a birth, a trade, a move | opplysning | uppgift | oplysning | Angabe | gegeven | fait | dato | fato | fatto |
| source | a church book, a census, a website | kilde | källa | kilde | Quelle | bron | source | fuente | fonte | fonte |
| citation | the place in a source where it says so | kildehenvisning | källhänvisning | kildehenvisning | Fundstelle | bronvermelding | citation | cita | citação | citazione |
| repository | where a source is kept | arkiv | arkiv | arkiv | Archiv | archief | dépôt | repositorio | repositório | archivio |
| note | free text | notat | anteckning | note | Notiz | notitie | note | nota | nota | nota |
| home person | who the tree is drawn around | hovedperson | huvudperson | hovedperson | Hauptperson | hoofdpersoon | personne principale | persona principal | pessoa principal | persona principale |
| tag | a label of your own on people | merkelapp | etikett | etiket | Markierung | label | étiquette | etiqueta | etiqueta | etichetta |
| tag someone | say who is where in a photo | merke | tagga | tagge | markieren | taggen | identifier | etiquetar | marcar | segnare |
| backup | a copy of the tree to go back to | sikkerhetskopi | säkerhetskopia | sikkerhedskopi | Sicherung | back-up | sauvegarde | copia de seguridad | backup | backup |
| you | how people are spoken to | du | du | du | Sie | je | vous | tú | você | tu |

The tests stop on a text in these languages that speaks to people in another way, or has another word for *fact* or *home person*.

Then the menus, the tree and the profile (`Menus.tsx`, `packages/treeview`, `ProfilePage.tsx`, `labels.ts`), as people see those most.
A draft made by a machine is fine to start from, but someone who speaks the language must read it: old words for relatives, trades and
church records are where it goes wrong. Leave a text empty rather than guess: English is shown then.

`X-Draft: yes` at the top of a file marks it as a draft: the list of languages says so, and Settings › Look asks for mistakes to be reported.
Take that line away when someone who speaks the language has read it all. All but Norwegian are such drafts now.

Good to know:

- `{name}`, `{n}` and the like are filled in by the program. Keep them as they are, and put them where your language wants them.
- `<a>…</a>` and `<m>…</m>` mark a part of the sentence, such as a link. Keep both ends, around the words that belong there.
- `{less}`, `{next}` and the like are the number itself, one lower or higher. Use whichever fits: "2× great-grandparents" is "{less}× tippoldeforeldre" in Norwegian.
  `{away}` is how many generations there are to the ancestor or descendant, for languages without such a word: "förfader {away} generationer bakåt" in Swedish.
- `{of}` can be used in place of `{whose}` or `{cousin}` where "of the" depends on who it is: German has "vom {whose}" for a man and
  "von der {whose}" for a woman, in the texts "of {whose} (a man)" and "of {whose} (a woman)".
- Write small words in full before something that is filled in: "Profil de {name}". For French, Spanish and Italian the program shortens or changes them by what
  comes after ("d’Anna", "Bo e Inés", "dello zio"). Another language that needs this gets its own rule in `packages/model/src/words.ts` (`MEETING`).
- Texts marked *history* are lines of the change history. They can stand inside each other ("Added birth for Ada"); the first letter is made small by itself.
- Texts marked *kinship* are names of relatives. There is one for each way that some language tells apart (a father's father and a mother's father). When a needed one is missing, English is shown.
- Those marked *kinship, if there is a word for it* are only for languages that have one: *farbror* for a father's brother, *Großcousine* for a second cousin who is a woman.
  Leave the others empty: the general word is used, and they don't count as missing.
- With numbers there is a line for each form your language has: two in German, three in Polish.
  Which is which is in the line `Plural-Forms` at the top, which Poedit writes; any order is fine.
- A note such as *relation* or *between two names* says where a text is used, when the same English word means several things.
- *Words to search by* are never shown. They are what people may type to find a page: write what yours would.
- When the English changes, the old translation is marked *needs work* (fuzzy) and English is shown until someone has looked at it.
- A line that leaves out a `{…}` or half a `<…>` is not used. Nothing in a file can run or change the page: it is only text.
- `Language-Name` at the top is what the language is called in the list, if its usual name isn't right.

## What works in which languages

| | |
| --- | --- |
| Pages, reports, books | every language that is written from left to right |
| Dates, numbers, lists of names, countries | follow the language by themselves |
| Charts as PDF | Latin, Greek and Cyrillic letters, and Vietnamese |
| Not planned | Languages written from right to left (Hebrew, Arabic), and those with scripts of South and East Asia. Western languages come first, perhaps Eastern ones later. Names in any script can still be written in a tree; only the PDF of a chart shows such letters as "?" (save it as a picture (SVG) instead) |
| Can't be told apart | whether it is a man or a woman, in sentences such as "{name} was added". Choose words that fit both |

Names are put in as they are written, so a language that bends names has to build its sentences around them.

## For those who change the code

New text is written so that it can be translated from the first day, and the tests fail when it isn't. In short:

| For | Write |
| --- | --- |
| a text | `t("Show in tree")` |
| with something in it | `t("Family tree: {name}", { name })` |
| with a number | `tn(n, "{n} photo", "{n} photos")` |
| with a link or bold in it (web) | `rich("You can use one of the <a>notes</a>", { a: (s) => <button>{s}</button> })` |
| in a table at the top of a file | `msg("Lists")` there, and `say(it)` where it is shown |
| several things in a sentence | `listOf(names)`, `eitherOf(years)` |
| a number with decimals | `decimal(n)` |
| a line of the history, a note on a backup | `did("Added {what} for {whose}", …)`, `didN(…)`; `ago(line)` where it is shown |
| one English word with two meanings | `t("Title", undefined, "nobility")` |

- **Whole sentences.** Never glue words together: the order differs between languages. Not `t("Born") + " in " + place`.
- **Written out.** `t(variable)` can't be found by those who translate. Use `msg` and `say`.
- **Not `n === 1 ? … : …`.** Some languages have three forms or more, some have one. `tn` knows.
- **Not at the top of a file.** `t` there runs once, before the language is known. `msg` marks the text and `say` shows it; the type check stops one
  that is shown, or put into a text, without `say`.
- **Never compare with a shown text**, or save one in a tree. Use the key.
- **Anything kept for later** (a cache) must be kept for each language: `packCode()`.
- **Words that are offered and kept in the tree** (Hobbies, Neighbour) are kept in English: `keptWord()` shows one, `toKeep()` turns what was
  picked into what is kept. Their lists are in `labels.ts`; two in one list must not get the same translation.
- Texts that aren't for reading (a name of a font, a stored value) get `// not shown` at the end of the line.
- What goes into files and into the history is English: `inEnglish`, `writeEnglish`, `asEnglish(fn)`. A line made with `did` is kept in English and
  shown in the language of whoever reads it, so two people can read the same history in two languages. Commands run in English.
- **In a file where `t` is the tree**, import it as `t as t_`.
- **Names of countries and languages, dates, sorting** (web): `countryName`, `languageName`, `locale` in `apps/web/src/words.tsx`. Numbers: `count(n)`, not `n.toLocaleString()`, which follows the computer.
- **Room.** Other languages need about a third more. Let buttons and labels grow or wrap, and give them no fixed width.
- **Errors for the user** are `t(…)` too. Those only a broken client can cause stay English.
- **Relatives** come from `kinship.ts` in English and from `kin-words.ts` in other languages, which has the whole way between two people to choose words from.
- **What happened in the world** (the timeline) is in `packages/layout/src/history/*.json`, and collected from there.
- Texts for AI assistants are English.

Then run

```
pnpm texts
```

which brings `atavus.pot` and every language up to date, and says what is wrong. `apps/api/src/languages/languages.test.ts` checks that it was done, that each
translation is whole, and that no file has more untranslatable texts than before. `languages/not-yet.json` has how many are still left in each file from before
there were languages. The numbers may only go down: a file that isn't there must have none.

How it works: `packages/model/src/words.ts` looks a text up in the language that is on. The page has one, from `/api/languages/<code>`. The server uses
the one each request asks for (the cookie `atavus-language`), so names of facts, dates and the like come in the right language too. Dates can be typed as they are shown.
