// The accounts back from a backup, on the server itself (in Docker; from the project: node --import tsx src/accounts/restore.ts); it may go on running:
//   node restore.mjs            the backups there are
//   node restore.mjs <file>     go back to this one (its name, or a path)
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { Accounts } from "./accounts";
import { accountsFile } from "./settings";

const accounts = new Accounts(accountsFile()), name = process.argv[2];
try {
  if (!name) {
    const list = accounts.backups();
    console.log(list.length ? list.map((b) => b.file).join("\n") : "There are no backups of the accounts yet.");
  } else {
    const here = join(accounts.backupDir, name), r = accounts.restore(!/[\\/]/.test(name) && existsSync(here) ? here : resolve(name));
    console.log(`Done: ${r.users} accounts, ${r.owners} of them owners. Everyone has to sign in again.`);
  }
} catch (e) { console.error((e as Error).message); process.exitCode = 1; }
accounts.close();
