// What this page is busy with: every request to the server, and work done in
// the browser itself. Working.tsx shows it when it takes more than a moment.

export interface Doing { id: number; kind: string; label: string; at: number; done?: number; total?: number }
const now = new Map<number, Doing>(), listeners = new Set<() => void>();
let count = 0;
const changed = () => { for (const fn of listeners) fn(); };

export const doingNow = () => [...now.values()];
/** Told when something begins or ends. */
export function onDoing(fn: () => void) { listeners.add(fn); return () => void listeners.delete(fn); }

/** Do something that is shown as going on until it ends. `kind`: the same as the server's for the same work, so that it is shown once. */
export async function doing<T>(kind: string, label: string, fn: (tell: (done: number, total: number) => void) => Promise<T>): Promise<T> {
  const mine: Doing = { id: ++count, kind, label, at: Date.now() };
  now.set(mine.id, mine); changed();
  try { return await fn((done, total) => { mine.done = done; mine.total = total; }); } finally { now.delete(mine.id); changed(); }
}
