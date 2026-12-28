// For an owner who can't sign in any more, on the server itself (in Docker; from the project: node --import tsx src/accounts/reset.ts):
//   node reset.mjs            the accounts there are
//   node reset.mjs <user>     a link to choose a new password
import { Accounts } from "./accounts";
import { accountsFile } from "./settings";

const accounts = new Accounts(accountsFile()), name = process.argv[2], u = name ? accounts.byUsername(name) : undefined;
if (u) console.log(`For ${u.name}, for two days. Open the program at its usual address, with this after it:\n\n  /join#${accounts.resetLink(u.id, "the server").token}\n`);
else {
  if (name) console.log(`Nobody has the user name ${name}.`);
  for (const x of accounts.users()) console.log(`${x.username}\t${x.name}${x.owner ? "\towner" : ""}`);
}
accounts.close();
