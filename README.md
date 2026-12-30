# <img src="apps/web/public/icon.svg" width="40" height="40" align="top" alt=""> Atavus

**Your family's story, on your own computer.**

Somebody in every family ends up with the shoebox: the photos nobody has written
on, the letters, the great-aunt who "went to America". This is a place to put it
all together as a tree you can wander around in and keep.

*Atavus* is Latin for a distant forefather.

**[Try the demo](https://atavus.andreasolsen.no)** · **[Download for Windows](../../releases)** · **[Set it up with Docker](#on-a-home-server-or-any-computer-with-docker)**

![The tree, with a summary of the person you have chosen](docs/images/tree.png)

> **Not released yet.** The program is in daily use, but things can still change.

## Why another one?

I wanted a family tree program that suited the way I work, and couldn't quite find
one. The websites are lovely to use, but your family lives on someone else's
server, often behind a subscription. The programs that keep everything at home can
hold every detail, but take a while to learn.

So I started on a small tool for my own tree. It grew into something much larger,
and now I want to share it. It tries to be the easy one *and* the one that is yours:

- **It stays at home.** No subscription, no advertising, no DNA kits. It works
  without the internet and goes online only when you ask it to.
- **It keeps up.** Speed is tested with a tree of 16,000 people, so yours can grow.
- **It lets you leave.** Everything can be taken out again as GEDCOM or Gramps.
- **It isn't built around one country.** Dates, names and places are written the
  way they are where your family comes from.

## Key features

**The tree**
- One big tree you can drag, zoom and unfold, with photos in it
- Add parents, partners, children and siblings right from the tree
- Undo and redo for every change, with a history of what was done
- Several trees side by side, each on its own

**People and sources**
- Facts, several names, biographies, notes, photos and documents
- Faces found in your photos on your own computer: portraits with the face in the middle and who is who in a group
- People tagged in a photo with a square or a dot: point at a face or at a name to see who is where
- Close family of those already in a photo offered first, so a group is quickly named
- Face tags from MyHeritage come along from its own file or by way of Gramps
- Witnesses and godparents on a fact, and neighbours, employers and friends beside the family
- Sources with the right boxes for church books, censuses, graves, newspapers and more
- Adopted, step and foster children and half-siblings
- Uncertain dates such as "about", "before" and "between"

**Charts and reports**
- Pedigree, descendant, hourglass and fan charts, a timeline and an offline map
- Lists of people by filter or tag, the history of a farm or parish, and a form
  for a relative to fill in
- Relatives, how two people are related, a family's timeline, a surname, and what
  each source says
- Person reports, family sheets, statistics and a whole family book, to print or
  to edit in Word or LibreOffice
- PDF, print, pictures, or a chart as one web page to send to someone

**Research**
- How complete each line is, what to look for next, and a to-do list, also on
  paper to take to an archive
- Links that search FamilySearch, Geni, WikiTree and other sites for a person
- Checks for impossible dates, duplicates and broken data
- Filters you put together yourself, such as "born in York before 1850, without a source", kept under a name
- Tags of your own on people
- Find and replace, and changes to many people at once

**With an AI app you already have** (only if you want to)
- Connect Claude, Codex, LM Studio and others over MCP: they look people up, read your scans and suggest
- It can never change the tree: what it suggests waits for you with its source
- Works with a model on your own computer too

**Sharing and safety**
- Accounts that can look or edit and read-only links without an account
- A calendar of birthdays that relatives' phones keep up to date by themselves
- Living people hidden from those who only look
- Private marks on people, facts, notes, photos, sources and places: only those who can edit see them
- Suggestions from relatives for you to approve one by one or many together
- Automatic backups with a second copy where you want it

**In and out**
- GEDCOM and Gramps both ways, with a report after every import
- Files from relatives compared with your tree before anything is added; the next one from them shows only what is new

## What it's like to use

### Wander around

Drag, zoom, open a branch and see where it goes. When you find someone missing,
add them right there next to their family. Made a mistake? Every change can be
undone.

### Get to know people

A person is more than two dates. Give them their story, photos, documents and
notes, and write down where you found each thing. Real families are welcome:
half-siblings and adopted, step and foster children are shown as what they are.

![Someone's profile](docs/images/profile.png)

### Put it on the wall

Fan charts, pedigrees, descendants, an hourglass, a timeline and a map. Reports
and family sheets for the folder or a whole family book for the next reunion.
Print them or save them as PDF.

![A fan chart](docs/images/fan.png)

### Find the next clue

See how far back each line goes and where it stops, with ideas for what to look
for next. The program also spots the mother born after her own child, the same
person entered twice, and works out how any two people are related.

### Ask an assistant

Already use Claude or run a model on your own computer? Connect it to a tree and
ask: "Which of my ancestors have no parents yet?" or "Read this church record. Is it
the same Anna?" It looks things up, reads the scan and suggests what to add, with
the source. You read it all on one page and say yes or no.

![Suggestions, and what would change if they are approved](docs/images/suggestions.png)

Nothing is connected until you do it. Living people are hidden from it unless you
say otherwise, and what you marked private is never shown. What an assistant reads
does go to the company behind it unless the model runs on your own computer. And
check its work like anyone's: it can misread a record and still sound sure.

### Bring the family in

Send a link that only shows the tree or give relatives an account of their own.
Those who can only look can still suggest changes, and you decide. Living people
are hidden from them unless you say otherwise.

### Sleep well

Backups are made by themselves while you work with a second copy in another
folder if you choose one.

### Make it comfortable

Light or dark, a choice of fonts, larger text, less movement. It can be used with
the keyboard alone and is made to work with screen readers.

![The dark theme](docs/images/dark.png)

## Try it

There is a made-up example family to play with so you can look around before
you type in a single name.

### On Windows (test version)

Atavus opens in its own window, like any other program.

1. Download `Atavus-Windows.zip` from the newest version under
   [Releases](../../releases).
2. Unpack all of it to a folder, for example in Documents.
3. Double-click `Atavus.exe`.

The first time, it asks where to keep your trees and photos and suggests
`C:\Users\<you>\Atavus`. Moving to another computer means copying that one folder.

To update, unpack the newer version to a new folder. Your trees are not in the program's
folder, so the old one can be deleted.

Windows may warn that it doesn't know the program because it isn't signed yet:
"More info", then "Run anyway". It is a test version, so keep your old program
and files until you are sure of this one. To build it yourself, see
[docs/DEVELOPING.md](docs/DEVELOPING.md).

### On a home server or any computer with Docker

You need [Docker](https://docs.docker.com/get-started/get-docker/) with Compose. It
works on ordinary computers and on ARM, such as a Raspberry Pi with a 64-bit system.
Make a folder and in it a file called `compose.yaml`:

```yaml
services:
  atavus:
    image: ghcr.io/andreas-k-o/atavus:latest
    container_name: atavus
    init: true
    restart: unless-stopped
    ports:
      - "5181:5181"
    environment:
      TZ: Europe/London   # your time zone
    volumes:
      - atavus-data:/data
    stop_grace_period: 1m
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL

volumes:
  atavus-data:
    name: atavus-data
```

Then, in that folder:

```
docker compose up -d
```

There is also [one with every setting](docker/compose.yaml), such as signing in through
another service and e-mail; the trees are kept in the same place with both.

Open <http://localhost:5181> and **make your account right away**: the first one
there becomes the owner. Before you let others in, read
[docs/DOCKER.md](docs/DOCKER.md): accounts, https, backups and updates.

## Moving from another program

| | Import | Export |
|---|---|---|
| GEDCOM (`.ged`), which nearly every program can write | Yes | 5.5.1 and 7 |
| Gramps (`.gramps`, `.gpkg`) | Yes | Yes |
| This program's own archive (`.atavus`), with everything in it | Yes | Yes |

After an import you get a report of what was in the file and what became of it.
Keep your old file until you have looked through it.

## Good to know

- The program is in English and Norwegian, with drafts of Swedish, Danish, German,
  Dutch, French, Spanish, Portuguese (Brazil) and Italian. More languages can be
  added, one text file for each: see [docs/LANGUAGES.md](docs/LANGUAGES.md).
- What Atavus keeps, and the few times it goes online: [docs/PRIVACY.md](docs/PRIVACY.md).
- Phones can be used to look at the tree. Editing needs a bigger screen.
- Charts and the map can't be read out by a screen reader yet; the reports can.

## Taking part

Found a mistake or have an idea? Open an issue; code from others is not taken in
yet ([CONTRIBUTING.md](CONTRIBUTING.md)). How to run and change it for yourself is
in [docs/DEVELOPING.md](docs/DEVELOPING.md), and what may come next in
[docs/ROADMAP.md](docs/ROADMAP.md). **Never attach a real family
tree or a picture of one:** it has details about living people. Show the problem
in the example family instead.

## Made with AI

Atavus is made by one person with help from Claude Code. The ideas and decisions are
human. Most of the code, the texts and the translations are written by Claude.

Every version is tested automatically before it is published, but mistakes can still slip
through. Keep backups, and tell if something is wrong.

The program itself doesn't send your tree to any AI unless you connect one yourself.

## Thanks to

- [GeoNames](https://www.geonames.org/) for place names (CC BY 4.0)
- [Natural Earth](https://www.naturalearthdata.com/) for the map (public domain)
- [Gramps](https://gramps-project.org/), whose way of keeping records this
  program's own is modelled on
- the makers of the fonts, all under the SIL Open Font License

## Support Atavus

Atavus is free, and everything in it works whether you give or not. If you
like it, you can [give a small amount on Ko-fi](https://ko-fi.com/andreasko).

## Licence

Atavus is free software under the [GNU Affero General Public License](LICENSE),
version 3 or later. In short: use it for anything, change it and give it to others.
If you pass on a changed version or let others use one over a network, share its
code under the same licence and give it another name. The details are in
[NOTICE](NOTICE). Your trees, photos and reports are yours, whatever you do with them.
