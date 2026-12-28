// What the server is busy with, in whatever tree: for the sign in the corner of
// the app. Anything that can take more than a moment goes through `working`.

export type WorkKind = "import" | "bring-in" | "export" | "copy" | "restore" | "chart" | "book" | "lists" | "matches" | "faces" | "tree-copy" | "tree-delete";
export interface Work {
  id: string; kind: WorkKind; label: string;
  /** Name of the tree it is for. */ tree?: string;
  /** How far, when that is known. */ done?: number; total?: number;
  /** How long it has been going. */ ms: number;
}

const now = new Map<number, Omit<Work, "id" | "ms"> & { at: number }>();
let count = 0;

/** Do something that is shown as going on until it ends, however it ends. */
export async function working<T>(w: Pick<Work, "kind" | "label" | "tree">, fn: (tell: (done: number, total: number) => void) => Promise<T>): Promise<T> {
  const id = ++count, mine = { ...w, at: Date.now() } as Omit<Work, "id" | "ms"> & { at: number };
  now.set(id, mine);
  try { return await fn((done, total) => { mine.done = done; mine.total = total; }); } finally { now.delete(id); }
}

/** The oldest first. */
export const workNow = (): Work[] => [...now].map(([id, { at, ...w }]) => ({ id: String(id), ...w, ms: Date.now() - at }));
