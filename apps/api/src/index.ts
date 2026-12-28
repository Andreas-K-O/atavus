// Starts the server.
//   ATAVUS_TREES  folder with one folder for each tree; default "trees"
//   ATAVUS_TREE   one more tree folder (tree.sqlite + media/), wherever it is
//   PORT        default 5181
//   HOST        default 127.0.0.1 (use 0.0.0.0 in Docker)
//   ATAVUS_LOGIN     on or off: whether people sign in; default off when only this computer can reach it, else on
//   ATAVUS_ACCOUNTS  the file with the accounts; default accounts.sqlite beside the trees folder
//   ATAVUS_URL       the address people open it at, such as https://family.example.org
//   ATAVUS_TRUST_PROXY  address of a reverse proxy in front, so that the address of each visitor is known
//   ATAVUS_OIDC_…    signing in through another service (accounts/oidc.ts, docs/DOCKER.md)
//   ATAVUS_MAIL_…    a mail server, to tell people about suggestions (accounts/mail.ts, docs/DOCKER.md)
//   ATAVUS_PLACES  folder for the place lists of countries, shared by all trees; default "geonames" beside the trees
//   ATAVUS_BACKUPS  folder meant for second copies, suggested in the app; set in Docker
//   ATAVUS_LANGUAGES  folder for languages people add themselves (docs/LANGUAGES.md); default "languages" beside the trees folder
//   ATAVUS_WEB    built web app folder; default apps/web/dist
//   ATAVUS_MOVABLE  set by the program with a window of its own: the folder it can move the trees from (apps/desktop)
import { accessSync, constants, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Accounts } from "./accounts/accounts";
import { Assistants } from "./assistants/keys";
import { mailFrom } from "./accounts/mail";
import { oidcFrom } from "./accounts/oidc";
import { accountsFile, HERE, loginWanted } from "./accounts/settings";
import { buildServer } from "./server";
import { Trees } from "./trees";

const root = resolve(fileURLToPath(import.meta.url), "../../../..");
const at = (path: string | undefined) => (path ? resolve(root, path) : undefined);
const folder = at(process.env.ATAVUS_TREES ?? "trees")!;
try { mkdirSync(folder, { recursive: true }); accessSync(folder, constants.R_OK | constants.W_OK); } catch (e) {
  const who = process.getuid?.();
  console.error(`The folder for the trees, ${folder}, can't be used: ${(e as Error).message}.${who === undefined ? "" : ` It must belong to the user this runs as (${who}:${process.getgid!()}).`}`);
  process.exit(1);
}
const trees = new Trees({ folder, single: at(process.env.ATAVUS_TREE), placesDir: at(process.env.ATAVUS_PLACES) });
const accounts = loginWanted(process.env) ? new Accounts(accountsFile()) : undefined;
const server = await buildServer(trees, {
  accounts, assistants: new Assistants(folder), oidc: accounts && oidcFrom(process.env), mail: accounts && mailFrom(process.env), url: process.env.ATAVUS_URL, trustProxy: process.env.ATAVUS_TRUST_PROXY,
  local: !accounts && !process.env.ATAVUS_URL && HERE.test(process.env.HOST ?? "127.0.0.1"),
  languages: at(process.env.ATAVUS_LANGUAGES) ?? join(folder, "../languages"),
  home: process.env.ATAVUS_MOVABLE ? { dir: process.env.ATAVUS_MOVABLE, ask: (language) => console.log(`atavus: move the trees ${language}`) } : undefined, // to apps/desktop, not shown
  webDir: process.env.ATAVUS_WEB ?? resolve(root, "apps/web/dist"), logger: true });
await server.listen({ port: Number(process.env.PORT ?? 5181), host: process.env.HOST ?? "127.0.0.1" });
const all = trees.list();
server.log.info(`${all.length} ${all.length === 1 ? "tree" : "trees"}${accounts ? (accounts.empty ? "; the first person to open the program makes the owner's account" : `; ${accounts.users().length} can sign in`) : "; no login"}`);
trees.start();
// the accounts: a backup beside them when something changed, and in the second folder of each tree
const keepAccounts = async () => { try { const file = accounts?.backup(); if (file) await trees.keepBeside(file); } catch (e) { server.log.error(e, "The accounts could not be backed up"); } };
if (accounts) { setTimeout(keepAccounts, 60_000).unref(); setInterval(keepAccounts, 60 * 60_000).unref(); }
// the one opened last is the one most likely asked for: have it ready
if (all[0] && !all[0].problem) trees.use(all[0].id, "server").then(({ tree, done }) => { server.log.info(`Tree "${tree.id}": ${tree.state.tree.persons.size} people, loaded in ${tree.state.loadMs} ms`); done(); }, (e) => server.log.error(e));
let stopping = false;
const stop = async () => { if (stopping) return; stopping = true; await server.close(); await trees.close(); accounts?.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
// started by apps/desktop: Windows has no signal to ask it to stop, so it stops when that lets go
if (process.env.ATAVUS_STOP_WITH_PARENT) process.stdin.on("end", stop).on("error", stop).resume();
