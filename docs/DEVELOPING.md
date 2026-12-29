# Working on the code

To just run the program, see [DOCKER.md](DOCKER.md). How records and links are
stored is in [DATA-MODEL.md](DATA-MODEL.md).

## What you need

[Node](https://nodejs.org/) 22.13 or newer, and pnpm, which comes with it: `corepack enable`. The right version
of pnpm is fetched by itself.

## Layout

```
apps/api/          server: the folder with the trees, accounts, API, card photos, serves the built web app
apps/web/          the app (React + Vite); its look is one file of tokens: src/themes/
apps/desktop/      the program for Windows (Electron)
packages/model/    data model, tree checker, layout graph, search, labels
packages/store/    tree folder (SQLite + media), file import, cli
packages/gedcom/   GEDCOM import and export, synthetic test-tree generator
packages/gramps/   Gramps XML / .gpkg import and export
packages/layout/   focus-centred tree layout (pure logic)
packages/treeview/ the interactive tree (pan, zoom, expand), no framework
packages/geo/      the offline map: positions, countries, what is drawn
docker/            compose.yaml for the ready-made image, and try.mjs, which tries a finished one
languages/         every text of the program (atavus.pot) and the translations
docs/              DATA-MODEL.md: how records and links are stored; DOCKER.md; LANGUAGES.md; PRIVACY.md; ROADMAP.md
private-test/      your real trees and photos: never committed (git-ignored)
```

## Run from the code

```
pnpm install
pnpm dev:api      # server on http://localhost:5181
pnpm dev:web      # the app on http://localhost:5182 (asks the server for data)
pnpm test
pnpm typecheck
pnpm texts        # after changing any text people read: see LANGUAGES.md
pnpm speed        # is anything slower than before? (made-up tree of 16,000)
```

The server reads its settings from `.env` in the repo root (git-ignored):

```
ATAVUS_TREES=private-test/trees # folder with one folder for each tree; default trees/
ATAVUS_TREE=private-test/tree   # optional: one more tree folder, wherever it is
PORT=5181                     # optional
HOST=127.0.0.1                # optional; 0.0.0.0 to reach it from other machines
```

Each tree has its own address, `/t/<folder>/`; `/` goes to the one used last.
Trees open when asked for and close when not used for half an hour.

Edits are saved at once and can be undone (Ctrl+Z / Ctrl+Y, or History in
the top bar). Before the first change of each hour the server copies the whole
tree file to `<tree>/backups/` (the newest 10 are kept, then one for
each day and each month; Settings › Backups can change that).

To try editing without touching the real tree, point `.env.scratch` at a copy
(`ATAVUS_TREE=private-test/tree-scratch`) and run `pnpm --filter @atavus/api dev:scratch`
instead of `pnpm dev:api`.

The connection for AI apps (MCP) is in `apps/api/src/assistants/`: `tools.ts` is the
one list of what they can ask, `mcp.ts` the protocol, `extension.ts` the file for
Claude Desktop. To add a tool, add it to that list and a line to the test.

For a single program without Vite: `pnpm build`, then `pnpm start` serves the
app and the API together on port 5181.

`pnpm portable` makes the program for a computer of one's own, which runs without
installing anything, in `release/Atavus`: the server, and Electron for a window of its own
(`apps/desktop`). It fetches Electron the first time and ends by trying the server inside it.
The user's trees are in a folder they choose the first time (`apps/desktop/src/home.ts`); set
`ATAVUS_DATA` to another folder to try it without being asked. Made for Windows; Linux isn't tried yet.

`pnpm msstore` makes the package for the Microsoft Store of it, `release/Atavus.msix`. That needs
Microsoft's own tools: which ones is at the top of `apps/desktop/store.mjs`.

The ready-made Docker image is built by GitHub (`.github/workflows/docker.yml`) for ordinary
PCs and ARM. A tag such as `v1.2.3` makes that version and `latest`, and must be the `version` in
`package.json`, which Settings › About Atavus shows; started by hand it makes
`edge`. It is published only if all tests pass and the image works on both.

Electron has a browser in it, which needs its security updates: raise its version in
`apps/desktop/package.json` before each release and at least every other month.

## Private data

Real family data (GEDCOM, Gramps exports, photos, databases) never goes in
git: everyone can read this repository, and git keeps all history. Put it in
`private-test/`, which is ignored. Tests use synthetic people only.

## Importing a tree

In the app: Settings › Import and export. Or from the command line:

```
pnpm --filter @atavus/store cli import <file.gpkg|file.gramps|file.ged> <tree folder> [--replace]
pnpm --filter @atavus/store cli check <tree folder>
pnpm --filter @atavus/store cli compare <tree A> <tree B>
```

A tree folder holds `tree.sqlite` and `media/`. Keep real trees in
`private-test/` (git-ignored). The import prints a report: every count in the
file against what was imported, anything kept as raw data, and the tree
checker's findings.
