// Each tree has an address of its own (/t/<folder>/…). The page belongs to the
// tree in its address: everything it reads, changes or shows goes there, also
// when another tree is open in another tab.

/** The tree of this page as in the address; undefined at the start address. */
export const TREE = /^\/t\/([^/]+)/.exec(location.pathname)?.[1];

/** The same, as the server knows it. */
export const here = () => safe(TREE!);

/** The address of something of this tree: treeUrl("/api/graph"). */
export const treeUrl = (path: string) => `/t/${TREE}${path}`;

export const addressOf = (id: string) => `/t/${encodeURIComponent(id)}/`;
/** Whether this page shows that tree. */
export const isHere = (id: string) => !!TREE && safe(TREE) === id;
const safe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

// what this browser remembers: the tree used last, and where each one was left
const LAST = "atavus.tree", at = (tree: string) => `atavus.at.${safe(tree)}`;
export function rememberTree() { try { if (TREE) localStorage.setItem(LAST, safe(TREE)); } catch { /* the server knows one too */ } }
export function lastTree(): string | null { try { return localStorage.getItem(LAST); } catch { return null; } }
export function rememberSpot(hash: string) { try { if (TREE) localStorage.setItem(at(TREE), hash); } catch { /* it opens at the home person */ } }
/** Opened without a place in the address: back to where this tree was left. */
export function backToSpot() {
  if (!TREE || location.hash.length > 1) return;
  try { const h = localStorage.getItem(at(TREE)); if (h) history.replaceState(null, "", `#${h}`); } catch { /* it opens at the home person */ }
}
