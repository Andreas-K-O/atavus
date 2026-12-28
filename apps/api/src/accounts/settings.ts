// Whether people sign in, and where their accounts are.

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "../../../../..");
export const accountsFile = (env = process.env) => (env.ATAVUS_ACCOUNTS ? resolve(root, env.ATAVUS_ACCOUNTS) : join(dirname(resolve(root, env.ATAVUS_TREES ?? "trees")), "accounts.sqlite"));

/** The names of this computer, for itself. */
export const HERE = /^(localhost|127\.\d+\.\d+\.\d+|::1)$/;
/** On a server people sign in; on one's own computer, where nobody else can reach it, they don't. ATAVUS_LOGIN says otherwise. */
export function loginWanted(env: Record<string, string | undefined>): boolean {
  const v = env.ATAVUS_LOGIN?.trim().toLowerCase();
  if (v === "on" || v === "off") return v === "on";
  if (v) throw new Error("ATAVUS_LOGIN is on or off.");
  return !HERE.test(env.HOST ?? "127.0.0.1");
}
