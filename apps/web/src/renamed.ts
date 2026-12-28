// What the browser remembers (theme, last tree and the like) was kept under the
// program's earlier name. Carried over once.

try {
  for (const k of Object.keys(localStorage)) if (/^oftb[.-]/.test(k)) {
    const now = k.replace(/^oftb/, "atavus");
    if (localStorage.getItem(now) === null) localStorage.setItem(now, localStorage.getItem(k)!);
    localStorage.removeItem(k);
  }
} catch { /* no storage here */ }

export {};
